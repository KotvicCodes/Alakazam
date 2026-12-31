// wrapped in an IIFE so its top-level names stay private: all content scripts
// share one scope, so bare top-level declarations across files would collide
export const api = (function () {
    //! When To Trade
    // Pure functions over what the save says about a good. Every good has a hidden mode
    // and a momentum, and the momentum is most of what the price does next: it is added
    // to the price every minute and fades by about 3%.
    //
    // So a good is held while it is climbing and sold once it falls, whatever it costs.
    // Prices used to be compared with their resting value first, but the pull towards it
    // is only 1% a minute, and waiting for a cheap good that also climbs left most
    // warehouses empty most of the time.

    const FAST_RISE = 3
    const FAST_FALL = 4
    const SLOW_RISE = 1
    const SLOW_FALL = 2

    // The momentum a good needs before it is worth buying. A trade gives up the overhead,
    // so a market without brokers has to leave the small climbs alone: buying at 0.35
    // earns three times as much with twenty brokers and loses a third with none. The
    // optimum is flat, so round numbers do. tests/browser/market.spec.ts checks the rule
    // against the game's own prices.
    const BUY_BASE = 0.2
    const BUY_PER_OVERHEAD = 4

    // and the one at which it is let go. Small dips turn around often enough.
    const SELL_BELOW = -0.5

    // each broker takes 5% off the 20% overhead, multiplicatively
    function overheadOf(brokers) {
        return 0.2 * Math.pow(0.95, brokers || 0)
    }

    //* signalFor
    function signalFor({ mode, delta, stock }: Record<string, any>, overhead) {
        if (mode === FAST_RISE) return 'strong buy'
        if (mode === FAST_FALL) return 'strong sell'
        if (mode !== SLOW_FALL && delta > BUY_BASE + BUY_PER_OVERHEAD * overhead) return 'buy'
        if (mode !== SLOW_RISE && delta < SELL_BELOW && stock > 0) return 'sell'
        return 'hold'
    }

    //! How much

    //* orderFor
    // The largest order the store has a button for that fits the budget. The game's Max
    // spends the whole bank if the warehouse has room for it, so it is only used when
    // filling the warehouse costs less than that, and `exact` figures say so: with a price
    // or a room that has moved since, there is no telling what it would come to.
    function orderFor(room, unitCost, budget, exact = true) {
        if (!(room > 0) || !(unitCost >= 0) || !(budget > 0)) return null
        if (exact && room * unitCost <= budget) return { button: 'Max', count: room }
        const count = [100, 10, 1].find(n => n <= room && n * unitCost <= budget)
        return count ? { button: String(count), count } : null
    }

    //* capacityOf
    // how much of a good its warehouse holds: as many as there ever were of its building,
    // plus what the offices and the building's level add
    const OFFICE_ROOM = [0, 25, 75, 150, 250]
    const PALACE = 5

    function capacityOf({ highest, level }: Record<string, any>, office) {
        if (!(highest > 0)) return 0
        const room = OFFICE_ROOM[Math.min(office, OFFICE_ROOM.length - 1)]
        return Math.ceil(highest * (office >= PALACE ? 1.5 : 1) + room + level * 10)
    }

    //! Offices & Brokers

    // cursors given up for the next office, and the cursor level it asks for
    const OFFICES = [
        [100, 2],
        [200, 4],
        [350, 8],
        [500, 10],
        [700, 12]
    ]

    //* officeDue
    // whether the cursors are enough for the next office
    function officeDue({ amount, level }: Record<string, any>, office) {
        const next = OFFICES[office]
        return !!next && amount >= next[0] && level >= next[1]
    }

    //* brokersAllowed
    // how many brokers the grandmas of this run, and their level, make room for
    function brokersAllowed({ highest, level }: Record<string, any>) {
        return Math.ceil(highest / 10 + level)
    }

    return { signalFor, orderFor, overheadOf, capacityOf, officeDue, brokersAllowed }
})()
window.Alakazam.strategy.market = api
