// wrapped in an IIFE so its top-level names stay private: all content scripts
// share one scope, so bare top-level declarations across files would collide
export const api = (function () {
    //! Godzamok
    // With the Spirit of Ruin in the temple, sells the cheap buildings for click
    // power and buys them straight back, every time the last bonus runs out. What
    // is cheap enough is worked out in strategy/ruin.js; the pantheon asks the same
    // question to decide whether the spirit deserves a slot at all.

    const { save, live, store, registry, act, buffs, clicks, catalog, transactions } = window.Alakazam
    const { plan, earnings, BULKS, REFUND, DURATION_S } = window.Alakazam.strategy.ruin
    const { EFFECTS, TIERS } = window.Alakazam.data.gods

    const INTERVAL_MS = 500
    const GODZAMOK = 2
    const PER_SALE = EFFECTS[GODZAMOK][0].values
    const EARTH_SHATTERER = 5
    const SUPREME_INTELLECT = 20

    // what these do to a click while they run
    const CLICK_BUFFS = { 'click frenzy': 777, dragonflight: 1111 }

    // the pantheon has few swaps to spend, so what it is told moves slowly
    const ESTIMATE_MS = 5 * 60 * 1000
    const BONUS_WAIT_MS = 1500
    // a second sale within the same ten seconds adds to the bonus without extending it
    const WORTH_ADDING_S = 2
    // the store sells for a moment, and a click by the player would sell as well
    const HANDS_OFF_MS = 5000
    // a debt the bank cannot cover any more is left to the purchase module
    const OWED_MS = 60 * 1000

    let bonus = 0
    let casts = 0
    let sold = 0
    // counts to get back to, kept until they are reached: a click by the player ends
    // the transaction, and it may do so between the sale and the purchase
    const owed = new Map<number, number>()
    let owedUntil = 0
    let buildings = []
    let estimate = nothing()
    let estimatedAt = 0
    let fruitlessRevision = null
    let playerInStoreAt = 0
    let trading = false

    function nothing() {
        return PER_SALE.map(() => ({ gross: 0, net: 0 }))
    }

    for (const type of ['pointermove', 'pointerdown']) {
        document.addEventListener(
            type,
            event => {
                if (event.isTrusted && (event.target as HTMLElement)?.closest?.('#store'))
                    playerInStoreAt = Date.now()
            },
            true
        )
    }

    function playerInStore() {
        return Date.now() - playerInStoreAt <= HANDS_OFF_MS
    }

    function active() {
        return buffs.active().find(b => b.effect?.key === 'devastation')
    }

    //* secondsFor
    // how many seconds a sale made now would count for, or zero to leave it. Adding to
    // a running bonus always pays a little, but it would keep the store busy without a
    // pause, so that is kept for when a click is worth hundreds.
    function secondsFor(running, buff) {
        if (!running) return DURATION_S
        const left = DURATION_S * (1 - running.progress)
        return buff > 1 && left >= WORTH_ADDING_S ? left : 0
    }

    function hasAura(id) {
        const { dragonAura, dragonAura2 } = save.get().scalars || {}
        return dragonAura === id || dragonAura2 === id
    }

    function clickBuff() {
        return buffs.active().reduce((mult, b) => mult * (CLICK_BUFFS[b.effect?.key] || 1), 1)
    }

    //* view
    // the store as the planner wants it. Prices can only be read while the store is
    // showing them one at a time, so in between the last reading stands. That is good
    // enough for an estimate, but not for a sale.
    function view(perSale, clickCps) {
        const products = act.store.unitProducts()
        if (products.length > 0) {
            buildings = products.map(p => ({
                index: p.index,
                owned: p.owned,
                price: p.price,
                perUnitCps: catalog.buildingCps(p.index)
            }))
        }
        return {
            buildings,
            clickCps,
            perSale,
            bank: live.readGlobals().cookies,
            refund: hasAura(EARTH_SHATTERER) ? 2 * REFUND : REFUND
        }
    }

    //* tier
    // how strong the spirit is where it sits, or -1 while it is not in the temple
    function tier() {
        const slot = save.trusted() ? save.minigame('pantheon')?.slots.indexOf(GODZAMOK) : -1
        if (!(slot >= 0)) return -1
        return (hasAura(SUPREME_INTELLECT) ? TIERS.promoted : TIERS.plain)[slot]
    }

    //* refreshEstimate
    // what the spirit would bring in per second from each tier, for the pantheon
    function refreshEstimate(now) {
        const each = store.moduleEnabled('autoclick') ? clicks.plainClickCps() : 0
        const fresh = PER_SALE.map(value => earnings(view(value, each)))
        const weight = estimatedAt ? Math.min(1, (now - estimatedAt) / ESTIMATE_MS) : 1
        const toward = (old, next) => old + (next - old) * weight
        estimate = estimate.map((old, i) => ({
            gross: toward(old.gross, fresh[i].gross),
            net: toward(old.net, fresh[i].net)
        }))
        // nothing is known before clicks are measured, and zero is not a first reading
        if (clicks.measured()) estimatedAt = now
    }

    function earningsByTier() {
        return store.moduleEnabled('ruin') ? estimate.slice() : nothing()
    }

    // the part of the measured click income that is already coming from here. The sales
    // are paid for from the bank, so what they cost was never in that measurement.
    function earning() {
        return casts > 0 && tier() !== -1 ? earningsByTier()[tier()].gross : 0
    }

    function countOf(index) {
        return live.readProducts().find(p => p.index === index)?.owned
    }

    //* repay
    // buys back whatever is still missing
    async function repay(lease) {
        for (const bulk of BULKS.concat(1)) {
            const orders = []
            for (const [index, target] of owed) {
                const times = Math.floor((target - countOf(index)) / bulk)
                if (times > 0) orders.push({ index, times })
            }
            if (orders.length > 0) await act.store.trade('buy', bulk, orders, lease)
        }
        for (const [index, target] of owed) {
            if (!(countOf(index) < target) || Date.now() > owedUntil) owed.delete(index)
        }
    }

    async function cast(lease) {
        // by now the prices may be from before the player bought a hundred more
        const chosen = await act.store.withBulk('buy', 1, choose, lease)
        if (!chosen || !lease.valid()) return
        const before = new Map<number, number>(chosen.sell.map(b => [b.index, countOf(b.index)]))
        for (const [index, count] of before) owed.set(index, count)
        owedUntil = Date.now() + OWED_MS
        for (const bulk of BULKS) {
            const orders = chosen.sell.filter(b => b.bulk === bulk)
            if (orders.length > 0) await act.store.trade('sell', bulk, orders, lease)
        }
        sold = 0
        for (const [index, count] of before) sold += Math.max(0, count - countOf(index)) || 0
        if (sold === 0) return
        casts++
        bonus += sold * chosen.each
        // they may have come into the store since. Then the next tick buys them back
        if (!playerInStore()) await repay(lease)
        // the save can be a minute behind the temple, and without the spirit this is
        // nothing but a bad trade
        if (!(await transactions.until(lease, active, BONUS_WAIT_MS)) && lease.valid()) {
            bonus = 0
            fruitlessRevision = save.stats().revision
        }
    }

    //* observe
    // what clicks are multiplied by, for the click measurement and the HUD. A bonus
    // outlives the setting that made it, so this goes on while selling is turned off.
    function observe() {
        // a sale knows its own bonus before the page shows it
        if (trading) return
        if (!active()) bonus = 0
        clicks.setMultiplier((1 + bonus) * clickBuff())
        window.__alakazam.ruin = { slotted: tier() !== -1, bonus, sold, casts }
    }

    //* choose
    // what to sell right now, or null
    function choose() {
        const each = PER_SALE[tier()] || 0
        const buff = clickBuff()
        const seconds = secondsFor(active(), buff)
        if (
            !(each > 0) ||
            !(seconds > 0) ||
            playerInStore() ||
            !store.moduleEnabled('autoclick') ||
            save.stats().revision === fruitlessRevision
        )
            return null
        const chosen = plan({ ...view(each, clicks.plainClickCps() * buff), seconds })
        return chosen.sell.length > 0 ? { ...chosen, each } : null
    }

    async function tick() {
        const now = Date.now()
        observe()
        refreshEstimate(now)

        const phase = window.__alakazam.ascend?.phase
        if (document.hidden || (phase && phase !== 'watching')) return
        if (playerInStore()) {
            // a debt waits for them to be done, and is as good as new after that
            owedUntil = now + OWED_MS
            return
        }
        if (owed.size === 0 && !choose()) return

        const lease = transactions.acquire('ruin')
        if (!lease) return
        trading = true
        try {
            if (!(await act.store.ready(lease))) return
            if (owed.size > 0) await repay(lease)
            else await cast(lease)
        } finally {
            trading = false
            lease.release()
        }
        observe()
    }

    function reset() {
        bonus = sold = 0
        owed.clear()
        buildings = []
        estimate = nothing()
        estimatedAt = 0
        fruitlessRevision = null
        clicks.setMultiplier(1)
    }

    registry.register({ name: 'ruin', interval: INTERVAL_MS, reset, tick })
    registry.register({ name: 'clickBonus', interval: INTERVAL_MS, always: true, tick: observe })

    return { earningsByTier, earning }
})()
window.Alakazam.ruin = api
