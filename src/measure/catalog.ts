// wrapped in an IIFE so its top-level names stay private: all content scripts
// share one scope, so bare top-level declarations across files would collide
export const api = (function () {
    //! Tooltip Catalog
    // The cold path. Some numbers exist only in the game's hover tooltips: exact
    // per-unit building production, and every upgrade's name, price and effect.
    // Reading one means physically moving the pointer onto an element and waiting
    // for the game to draw, so it is expensive and it is visible to the player.
    //
    // Three rules make that affordable:
    //
    //   1. One at a time. Only one tooltip can be shown, so a mutex guards the
    //      hover. Nothing else in the extension may hover.
    //   2. A little at a time. Each tick refreshes one building and a couple of
    //      unseen upgrades, round robin, instead of sweeping everything. The whole
    //      store still comes round in a few seconds, and no single pass is long.
    //   3. Never over the player. If a real mouse moved recently we skip the tick
    //      entirely, so Alakazam does not yank the tooltip out from under someone
    //      reading it. Real events carry isTrusted; ours never do.
    //
    // Purchases do not wait on any of this. Prices come from the product faces in
    // measure/live.js, so a stale catalog only makes scoring slightly out of date,
    // never a purchase wrong.

    const { hoverOff } = window.Alakazam.input
    const { parseGameNumber, firstNumberIn } = window.Alakazam.parse
    const { live, registry } = window.Alakazam

    const SETTLE_MS = 90 // the game draws its tooltip on its own loop, not on hover
    const TICK_MS = 400
    const USER_GRACE_MS = 1500 // how long to stay off the tooltip after a real move
    const CRATES_PER_TICK = 2
    const UPGRADE_TTL_MS = 5 * 60 * 1000

    const buildingCache = new Map() // product index -> { cps, total, at }
    const upgradeCache = new Map() // crate key   -> { name, price, description, kind, at }

    let lastUserMoveAt = 0
    let hovering = false
    let nextBuilding = 0
    let hovers = 0
    let run = null

    //! Staying out of the player's way

    // capture phase so we see the move before the game does. our own dispatched
    // events report isTrusted false, which is exactly the discriminator we need.
    document.addEventListener(
        'mousemove',
        event => {
            if (event.isTrusted) lastUserMoveAt = Date.now()
        },
        true
    )

    function userIsBusy() {
        return Date.now() - lastUserMoveAt < USER_GRACE_MS
    }

    //! The hover mutex

    function settle() {
        return new Promise(resolve => setTimeout(resolve, SETTLE_MS))
    }

    //* readTooltip
    // hovers an element, lets the game populate #tooltip, reads it, hovers off.
    // returns null rather than throwing when the lock is already held.
    async function readTooltip(el, ctx = window.Alakazam.safety.scope('catalog')) {
        ctx.check()
        if (!el || hovering || userIsBusy()) return null
        const lease = window.Alakazam.safety.acquire('tooltip', ctx.owner)
        if (!lease) return null
        hovering = true
        try {
            ctx.input('hoverOn', el)
            await settle()
            ctx.check()
            if (!lease.valid()) return null
            const tip = document.getElementById('tooltip')
            const priceEl = tip ? tip.querySelector<HTMLElement>('.price') : null
            const nameEl = tip ? tip.querySelector<HTMLElement>('.name') : null
            const out = {
                text: tip ? tip.innerText : '',
                price: priceEl ? parseGameNumber(priceEl.innerText) : NaN,
                name: nameEl ? nameEl.innerText.trim() : '',
                // what a buff is called. Not the first line of the text: another module can
                // have hidden the tooltip by now, and hidden text has no lines.
                heading: tip?.querySelector('h3')?.textContent.trim() || ''
            }
            hovers++
            return out
        } finally {
            try {
                if (lease.valid()) hoverOff(el)
            } finally {
                lease.release()
                hovering = false
            }
        }
    }

    //! Buildings

    //* perUnitCpsFromTooltip
    // the first "produces ... cookies per second" sentence in a building tooltip
    // is the per-single-unit figure ("each cursor produces 0.1 cookies per second")
    function perUnitCpsFromTooltip(text) {
        if (!text) return NaN
        // grab whatever sits between "produces" and "cookies per second" (a number
        // in any display form: "0.1", "134B", "1.234 million", "1.2e9") and let
        // parseGameNumber decode it, rather than hard-coding number shapes here
        const match = text.match(/produces\s+(.+?)\s+cookies?\s+per\s+second/i)
        return match ? parseGameNumber(match[1]) : NaN
    }

    async function refreshBuilding(product) {
        const tip = await readTooltip(product.element)
        if (!tip) return
        const cps = perUnitCpsFromTooltip(tip.text)
        // before you own one, the tooltip is flavour text with no production line.
        // keep whatever we had rather than overwriting it with NaN.
        if (Number.isFinite(cps) && cps > 0) {
            buildingCache.set(product.index, { cps, total: live.readGlobals().cps, at: Date.now() })
        }
    }

    //* buildingCps
    // the last measured per-unit production for a building, or NaN if we have not
    // managed to read it yet. callers fall back to published base production.
    function buildingCps(index) {
        const hit = buildingCache.get(index)
        return hit ? hit.cps : NaN
    }

    //* buildingShare
    // the same figure as a share of the total production showing when it was read.
    // The tooltip includes every running buff, so the raw number read during a
    // Frenzy is seven times what the building is worth once it ends.
    function buildingShare(index) {
        const hit = buildingCache.get(index)
        return hit && hit.total > 0 ? hit.cps / hit.total : NaN
    }

    //! Upgrades

    // stable ids from Cookie Clicker 2.058, independent of tooltip language.
    const RESEARCH_IDS = [69, 71, 73] // One mind, Communal brainsweep, Elder Pact
    // Every upgrade in the game's toggle pool: pledge and covenant, season biscuits,
    // Golden Switch, selectors, Sugar frenzy, Shimmering Veil and the jukebox. They
    // normally sit in a section that is never read; this is what keeps them unbought
    // if one ever turns up in another.
    const TOGGLE_IDS = [74, 84, 85, 182, 183, 184, 185, 209, 331, 332, 333, 361, 414, 452, 563, 564, 806]
    const NEVER_BUY_IDS = new Set([...RESEARCH_IDS, ...TOGGLE_IDS])
    // pays five percent of the bank once, on purchase, and does nothing after. The
    // ascension planner buys it when there is no better use left for the bank.
    const CHOCOLATE_EGG = 227

    function upgradeId(el) {
        const raw = el && el.getAttribute('data-id')
        return typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : NaN
    }

    function guardReason(id) {
        if (!Number.isSafeInteger(id) || id < 0) {
            return 'Upgrade purchasing suspended: canonical upgrade id is unavailable.'
        }
        if (id === CHOCOLATE_EGG) return 'Held until the run ends (upgrade ' + id + ').'
        return NEVER_BUY_IDS.has(id) ? 'Held by research/toggle policy (upgrade ' + id + ').' : ''
    }

    function classifyUpgrade(text, name, id) {
        return guardReason(id) ? 'skip' : 'buy'
    }

    function purchaseSafety() {
        const unknown = live.readUpgradeCrates().find(c => !Number.isSafeInteger(upgradeId(c.element)))
        return unknown ? guardReason(NaN) : ''
    }

    async function refreshCrate(crate) {
        const tip = await readTooltip(crate.element)
        if (!tip) return
        const price = !Number.isNaN(tip.price) ? tip.price : firstNumberIn(tip.text)
        if (Number.isNaN(price)) return
        const name = tip.name || (tip.text || '').split('\n')[0].trim()
        const id = upgradeId(crate.element)
        upgradeCache.set(crate.key, {
            id,
            blocked: guardReason(id),
            name,
            price,
            description: tip.text,
            kind: classifyUpgrade(tip.text, name, id),
            at: Date.now()
        })
    }

    //* upgradeFor
    // what we know about the upgrade behind a crate, or null if it has not come
    // round in the rotation yet. an unknown crate is simply not bought this tick.
    function upgradeFor(key) {
        return upgradeCache.get(key) || null
    }

    function isStale(entry) {
        return !entry || Date.now() - entry.at > UPGRADE_TTL_MS
    }

    //! A new run

    //* forgetLastRun
    // an ascension takes production back to nothing and can change every price. What was
    // measured before it would say a building is worth next to nothing, and the tooltip
    // only says otherwise once one is owned, so that building would never be bought.
    function forgetLastRun() {
        const { trusted, stats } = window.Alakazam.save
        if (!trusted()) return
        const { runId } = stats()
        if (run !== null && run !== runId) {
            buildingCache.clear()
            upgradeCache.clear()
        }
        run = runId
    }

    //! The tick

    async function tick() {
        forgetLastRun()
        // a buff lasts seconds, and the store is still there afterwards. Both modules tick
        // together, so without this the store would win every time.
        const { naming } = window.Alakazam.buffs
        if (userIsBusy() || hovering || naming()) return

        const products = live.readProducts()
        if (products.length > 0) {
            // one building per tick, round robin: the whole store comes round in a
            // few seconds and no single pass ever blocks anything
            nextBuilding = nextBuilding % products.length
            await refreshBuilding(products[nextBuilding])
            nextBuilding++
        }

        // unseen crates first, then whichever known ones have gone stale
        const crates = live.readUpgradeCrates()
        const unseen = crates.filter(c => !upgradeCache.has(c.key))
        const stale = crates.filter(c => upgradeCache.has(c.key) && isStale(upgradeCache.get(c.key)))
        const queue = unseen.concat(stale).slice(0, CRATES_PER_TICK)

        for (const crate of queue) {
            if (userIsBusy() || naming()) return
            await refreshCrate(crate)
        }
    }

    function stats() {
        return {
            buildings: buildingCache.size,
            upgrades: upgradeCache.size,
            hovers,
            waitingOnUser: userIsBusy(),
            blocked: purchaseSafety()
        }
    }

    // gated on the purchase flag: scoring what to buy is the only thing that
    // needs tooltip data, so there is no reason to hover when buying is off
    registry.register({ name: 'catalog', interval: TICK_MS, setting: 'purchase', tick })

    //* names
    // every upgrade name the catalog has seen on offer. A new one appearing is how a
    // dragon drop announces itself: the drops are ordinary store upgrades once the
    // dragon has coughed them up.
    function names() {
        const out = []
        for (const entry of upgradeCache.values()) {
            if (entry.name) out.push(entry.name)
        }
        return out
    }

    window.Alakazam = window.Alakazam || ({} as typeof window.Alakazam)
    return {
        buildingCps,
        buildingShare,
        CHOCOLATE_EGG,
        names,
        upgradeFor,
        classifyUpgrade,
        purchaseSafety,
        perUnitCpsFromTooltip,
        readTooltip,
        stats
    }
})()
window.Alakazam.catalog = api
