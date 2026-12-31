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
    // filling the warehouse costs less than that.
    function orderFor(room, unitCost, budget) {
        if (!(room > 0) || !(unitCost >= 0) || !(budget > 0)) return null
        if (room * unitCost <= budget) return { button: 'Max', count: room }
        const count = [100, 10, 1].find(n => n <= room && n * unitCost <= budget)
        return count ? { button: String(count), count } : null
    }

    return { signalFor, orderFor, overheadOf }
})()
window.Alakazam.strategy.market = api
