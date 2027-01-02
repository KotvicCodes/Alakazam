// wrapped in an IIFE so its top-level names stay private: all content scripts
// share one scope, so bare top-level declarations across files would collide
export const api = (function () {
    //! Purchasing
    // Build a view of what is buyable, ask the strategy engine for the best next
    // purchase, execute it, then do it again until there is nothing worth buying.
    //
    // That drain loop is the point. The old version made exactly one purchase per
    // cycle and its cycle took seconds, so cookies piled up unspent. Now a tick
    // keeps buying while the strategy still says buy, bounded by three things:
    //
    //   - the scheduler's click budget, so one module cannot hog the frame
    //   - a time slice, so a long drain cannot stall the next tick
    //   - a projected balance, tracked locally because the game redraws its cookie
    //     counter on its own loop and would otherwise report a stale bank
    //
    // The view is assembled from three sources with very different costs, and only
    // the cheap one is on this path:
    //   - measure/live.js  every pass, sub-millisecond: bank, CpS, prices
    //   - measure/catalog  whatever the tooltip rotation has read so far
    //   - measure/save     fallback counts when the live count cannot be read

    const { simulateClick } = window.Alakazam.safety.input('purchase')
    const { decide } = window.Alakazam.strategy
    const { live, catalog, save, store, registry, act, clicks, income } = window.Alakazam
    const { BASE_PRODUCTION } = window.Alakazam.data.buildings

    const INTERVAL_MS = 250
    const SLICE_MS = 150 // never spend longer than this in one drain
    const MAX_ACTIONS = 12 // and never more purchases than this either

    // the game rebuilds the store on its draw loop rather than on purchase, so
    // give it a frame before re-reading prices that a purchase just changed
    const REDRAW_MS = 35

    //! The first minutes of a new run
    // An ascension hands back a whole run's worth of upgrades to re-earn, and the
    // prestige it paid for means they come back fast: for a while the store refills
    // quicker than anything can read it. Scoring one upgrade costs a tooltip hover,
    // so the drain loop below spends that entire period identifying crates while
    // the cookies pile up unspent, and there are far too many to keep up with.
    //
    // The game has its own answer, unlocked by the heavenly upgrade "Inspired
    // checklist": one button that buys every upgrade in the store, cheapest first.
    // Inside this window that is both quicker and very nearly the same answer,
    // because everything on offer is trivially cheap against what the run is
    // earning, so the order it is bought in hardly matters. Once the growth
    // flattens out the ordering starts to matter again, the window closes, and the
    // strategy engine goes back to picking upgrades against buildings one at a
    // time.
    //
    // It is a window rather than a permanent switch for exactly that reason: later
    // in a run, buying every affordable upgrade on sight is worse than weighing
    // each one against a building, which is the whole job of strategy/score.js.

    //* BUY_ALL_WINDOW_MS
    // How much of a new run is swept rather than picked through.
    //
    // Five minutes, because that is about how long a returning run takes to buy
    // back most of what it lost, and erring short is the cheap direction: the
    // strategy engine simply takes over sooner. Erring long means buying upgrades
    // that should have been weighed against a building first.
    //
    // Nothing about this timing is load bearing for the grandmapocalypse, which
    // would otherwise be the thing to worry about with a button that buys
    // everything. Game.storeBuyAll skips the tech pool outright and the research
    // that starts it is tech, so it is out of reach for the whole window and not
    // only for the first few minutes of it.
    const BUY_ALL_WINDOW_MS = 5 * 60 * 1000

    // the store refills continuously, so the button is worth pressing briskly.
    // More often than this is just noise on the page.
    const BUY_ALL_EVERY_MS = 2000

    let bought = 0
    let lastBuyAllAt = 0
    let buyAllPresses = 0

    //* buildView
    // the shape the strategy engine scores. `bank` is passed in so the drain loop
    // can score against what it knows it has left rather than what the counter on
    // screen has got round to showing.
    function buildView(bank) {
        const globals = live.readGlobals()
        const left = Number.isFinite(bank) ? Math.min(bank, globals.cookies) : globals.cookies
        // what turning the golden switch off again costs is spoken for
        const balance = left - window.Alakazam.goldenSwitch.holding()

        const buildings = act.store.unitProducts().map(p => {
            const record = save.building(p.index)
            // autosaves lag purchases; a valid rendered count includes this drain
            const owned = Number.isInteger(p.owned) && p.owned >= 0 ? p.owned : record?.amount
            return {
                index: p.index,
                name: p.name,
                price: p.price,
                owned,
                perUnitCps: catalog.buildingCps(p.index),
                baseCps: BASE_PRODUCTION[p.name.toLowerCase()],
                affordable: balance >= p.price,
                element: p.element
            }
        })

        // a crate the tooltip rotation has not reached yet is simply not a
        // candidate this pass; it will be within a few seconds
        const upgrades = []
        for (const crate of live.readUpgradeCrates()) {
            const known = catalog.upgradeFor(crate.key)
            if (!known) continue
            upgrades.push({
                key: crate.key,
                name: known.name,
                price: known.price,
                kind: known.kind,
                description: known.description,
                affordable: balance >= known.price,
                element: crate.element
            })
        }

        const reserve = bankReserve(globals.cps)
        if (reserve) {
            // compare like with like: the reserve is priced on production with no
            // buff running, and a tooltip read during a Frenzy is not
            for (const b of buildings) {
                const share = catalog.buildingShare(b.index)
                if (Number.isFinite(share)) b.perUnitCps = share * reserve.baseCps
            }
        }

        const saved = save.trusted() ? save.get() : null
        return {
            timestamp: Date.now(),
            reserve,
            stock: stockOutlook(reserve, saved?.upgrades),
            // which milestones are left, and how much milk is worth
            won: saved?.achievements || null,
            owned: saved?.upgrades || null,
            ascensionMode: saved?.scalars.ascensionMode,
            auras: saved ? [saved.scalars.dragonAura, saved.scalars.dragonAura2] : [],
            dragonLevel: saved?.scalars.dragonLevel,
            prestige: saved?.scalars.prestige,
            // Aura gloves makes a click worth more for every level of the cursors
            cursorLevel: (saved && save.building(0)?.level) || 0,
            slots: (saved && save.minigame('pantheon')?.slots) || [],
            ...globals,
            cookies: balance,
            // passive production is what the game shows; clicking is measured on
            // top of it, and click upgrades are scored against that
            clickCps: clicks.clickCps(),
            // the rate the game registers, not the rate we dispatch
            clicksPerSecond: clicks.clicksPerSecond(),
            effectiveCps: clicks.effectiveCps(globals.cps),
            buildings,
            upgrades
        }
    }

    //* bankReserve
    // what the bank is worth to golden cookies right now, or null when there is no
    // reason to hold any of it: the module that clicks them is off, the save that
    // says which luck upgrades are owned cannot be trusted, or none can appear.
    function bankReserve(cps) {
        if (!store.moduleEnabled('shimmers') || !save.trusted()) return null
        const s = save.get()
        const measured = income.stats()
        // the smoothed unbuffed rate, but only while something is distorting the
        // live one: it trails a run that is still growing
        const distorted = window.Alakazam.buffs.foreign() && measured.baseCps > 0
        const baseCps = income.grossCps(distorted ? measured.baseCps : cps)
        return window.Alakazam.strategy.reserve.model({
            upgrades: s.upgrades,
            goldensOff: window.Alakazam.goldenSwitch.goldensOff(),
            elderWrath: s.scalars.elderWrath,
            baseCps,
            incomeMult: measured.measured ? 1 + measured.goldenCps / Math.max(1, measured.baseCps) : 1
        })
    }

    //* leverage
    // Everything that comes in for each cookie of plain production. Clicks and golden
    // cookies multiply production, in a long combo by a hundred and more, so a building
    // brings in that many times what it makes itself. What stock returns is not multiplied
    // by anything.
    const PLASTIC_MOUSE = 75

    function leverage(upgrades) {
        const { measured, baseCps, goldenCps } = income.stats()
        if (!measured || !(baseCps > 0)) return 1
        // without the mouse upgrades a click is worth the same whatever the buildings make
        const clicked = upgrades?.[PLASTIC_MOUSE]?.bought ? clicks.clickCps() : 0
        return 1 + (goldenCps + clicked) / baseCps
    }

    //* stockOutlook
    // what the market has to offer, at a rate that compares with the plain production the
    // planner gives the buildings
    function stockOutlook(reserve, upgrades) {
        const scale = (reserve?.incomeMult || 1) / leverage(upgrades)
        return window.Alakazam.market.outlook().map(({ rate, size }) => ({ rate: rate * scale, size }))
    }

    //* next
    // What the store is being saved for, and how long that will take, or null when it is
    // nothing in particular. The stock market leaves the money for it alone.
    const NEXT_MS = 10000
    let pending = null

    function next() {
        return pending && Date.now() - pending.at < NEXT_MS ? pending : null
    }

    function note(decision, view) {
        const { action, target, payback } = decision || {}
        const saving = action === 'wait' && target && !target.affordable
        const income = Math.max(1, view?.effectiveCps || view?.cps || 0)
        pending = saving
            ? {
                  at: Date.now(),
                  payback: payback / leverage(view.owned),
                  seconds: (target.price - view.cookies) / income
              }
            : null
    }

    function wait(ms) {
        return window.Alakazam.safety.wait('purchase', ms)
    }

    //! Buy all

    //* runAge
    // how long this run has been going, from the save's own start date, which the
    // game resets on every ascension.
    //
    // NaN when the save cannot be read. That is deliberately not treated as "young
    // enough": without a start date there is no way to tell a fresh run from an
    // established one, and sweeping the store of an established run is the case
    // this window exists to stay out of.
    function runAge() {
        const s = save.get()
        const fromSave = s.ok && s.run && s.run.startDate ? Date.now() - s.run.startDate : NaN

        // The save is rewritten on autosave, so for up to a minute after an
        // ascension it still carries the previous run's start date and this would
        // read a brand new run as an old one -- which is why the sweep used to
        // begin a minute into a run rather than at the top of it. The ascension
        // module notes the moment it reincarnated, and that is available at once.
        const noted = store.get('runStartedAt', 0)
        const fromNote = noted > 0 ? Date.now() - noted : NaN

        // the younger of the two readings is the fresher information. A note left
        // by an earlier ascension is simply older than the save and loses.
        if (!Number.isFinite(fromSave)) return fromNote
        if (!Number.isFinite(fromNote)) return fromSave
        return Math.min(fromSave, fromNote)
    }

    function inBuyAllWindow() {
        const age = runAge()
        return age >= 0 && age < BUY_ALL_WINDOW_MS
    }

    //* buyAll
    // Press the game's own "Buy all upgrades" button.
    //
    // It only exists once "Inspired checklist" is owned, so on a save without it
    // this quietly does nothing and the drain loop is the whole story, as before.
    //
    // What it buys is the game's decision, and it is a safe one: Game.storeBuyAll
    // skips anything in the vault, anything in the toggle pool, and anything in
    // the tech pool. The research that starts the grandmapocalypse is tech, so the
    // one purchase Alakazam holds back by name is one this button cannot make.
    function buyAll(lease) {
        const own = !lease
        lease = lease || window.Alakazam.transactions.acquire('purchase')
        if (!lease) return false
        try {
            if (!lease.valid() || catalog.purchaseSafety() || !inBuyAllWindow()) return false
            if (Date.now() - lastBuyAllAt < BUY_ALL_EVERY_MS) return false
            // the button does not know that some of the bank is spoken for
            if (window.Alakazam.goldenSwitch.holding() > 0) return false
            const button = document.getElementById('storeBuyAllButton')
            if (!button) return false
            lastBuyAllAt = Date.now()
            buyAllPresses++
            simulateClick(button)
            return true
        } finally {
            if (own) lease.release()
        }
    }

    //! The drain loop

    async function drain(ctx, lease) {
        // the sweep goes first: it is one click and it changes what the drain loop
        // below can afford, so reading the bank before it would be reading a number
        // that is about to be spent
        if (buyAll(lease)) await wait(REDRAW_MS)

        const deadline = Date.now() + SLICE_MS
        let balance = live.readGlobals().cookies
        let actions = 0
        let decision = null

        while (lease.valid() && actions < MAX_ACTIONS && Date.now() < deadline) {
            if (!(await act.store.ready(lease)) || !lease.valid()) break
            if (!ctx.budget.take(1)) break

            const view = buildView(balance)
            decision = decide(view)
            note(decision, view)

            if (decision.action === 'buyUpgrade') {
                const target = live.readUpgradeCrates().find(c => c.key === decision.target.key)
                if (!target || !lease.valid()) break
                simulateClick(target.element)
                const executed = await window.Alakazam.transactions.until(
                    lease,
                    () => !live.readUpgradeCrates().some(c => c.key === target.key)
                )
                if (!executed) break
                balance -= decision.target.price
                bought++
                actions++
                continue
            }

            if (decision.action === 'buyBuilding') {
                const amount = decision.amount || 1
                const result = await act.store.buy(decision.target, amount, view.cookies, lease)
                if (!result.bought) {
                    // the rendered bulk price came in over budget: our estimate was
                    // optimistic. stop here rather than retrying the same number.
                    decision = { ...decision, reason: `${decision.reason} - ${result.reason}` }
                    break
                }
                balance -= result.cost
                bought += result.amount
                actions++
                await wait(REDRAW_MS)
                continue
            }

            break
        }

        window.__alakazam.decision = decision
        window.__alakazam.lastDrain = { actions, balance }
        window.__alakazam.buyAll = {
            sweeping: inBuyAllWindow() && !!document.getElementById('storeBuyAllButton'),
            minutesLeft: Math.max(0, (BUY_ALL_WINDOW_MS - runAge()) / 60000),
            presses: buyAllPresses
        }
    }

    async function tick(ctx) {
        const { chainPossible } = window.Alakazam.shimmers
        const { claiming } = window.Alakazam.goldenSwitch
        if (chainPossible() || claiming()) return
        const lease = window.Alakazam.transactions.acquire('purchase')
        if (!lease) return
        // either may also come up while a purchase is waiting for the store to redraw,
        // so whatever is checked before spending checks them as well
        const held = lease.valid
        lease.valid = () => held() && !chainPossible() && !claiming()
        try {
            await act.store.withBulk('buy', 1, () => drain(ctx, lease), lease)
        } finally {
            lease.release()
        }
    }

    registry.register({ name: 'purchase', interval: INTERVAL_MS, tick })

    return {
        buildView,
        buyAll,
        next,
        reserve: () => bankReserve(live.readGlobals().cps),
        inBuyAllWindow,
        runAge,
        totalBought: () => bought,
        BUY_ALL_WINDOW_MS
    }
})()
window.Alakazam.purchase = api
