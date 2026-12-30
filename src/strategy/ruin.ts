// wrapped in an IIFE so its top-level names stay private: all content scripts
// share one scope, so bare top-level declarations across files would collide
export const api = (function () {
    //! Godzamok
    // The Spirit of Ruin turns every building sold into click power: one percent
    // each from the diamond slot, for ten seconds, counted from the first sale. It
    // does not ask for the buildings to stay sold. So the cheap ones are sold and
    // bought straight back, and what it costs is the part of their price a sale
    // does not return.
    //
    // A hundred mines that cost less than a second of production are one more time
    // the click income. That is the whole trick, and all that is left to decide is
    // which buildings are cheap enough. Prices grow by 15% per building, so there is
    // little in between: a kind is worth all of its full hundreds, or nothing.
    //
    // Pure functions over the store and the measured click income.

    const { PRICE_GROWTH } = window.Alakazam.data.buildings

    const DURATION_S = 10
    // Buildings that hold nothing else. The farm, the bank, the temple and the wizard
    // tower run minigames off their count, grandmas feed the grandmapocalypse, and
    // cursors are never cheap.
    const FODDER = [3, 4, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19]

    // a sale returns a quarter of the price, and twice that under Earth Shatterer
    const REFUND = 0.25

    // the sale has to pay for itself this many times over, since click income is a
    // measurement and clicks are lost while the store is busy
    const MARGIN = 2
    // and the buildings have to be affordable again without a second thought
    const BANK_SHARE = 0.05
    // selling everything and buying it back takes about this long
    const GAP_S = 1

    // the store sells and buys in these, and switching between them is what takes time
    const BULKS = [100, 10]

    //* rebuyCost
    // what the last `count` units cost together, worked back from the price of the next
    function rebuyCost(price, count) {
        return (price * (1 - PRICE_GROWTH ** -count)) / (PRICE_GROWTH - 1)
    }

    //* lotOf
    // the most that can be turned over with one bulk amount, and that amount
    function lotOf(owned) {
        const bulk = BULKS.find(n => owned >= n)
        return bulk ? { bulk, times: Math.floor(owned / bulk) } : null
    }

    //* plan
    // which buildings to sell out of, best first, and what that is worth. `perSale`
    // is the click bonus of one sale in the slot the spirit is in, and `clickCps`
    // the click income without any bonus of this kind. `seconds` is how long the bonus
    // still has to run, for a sale that adds to one that is already there.
    function plan({
        buildings,
        clickCps,
        perSale,
        bank,
        refund = REFUND,
        seconds = DURATION_S
    }: Record<string, any>) {
        const none = { sell: [], sold: 0, cost: 0, gain: 0, net: 0 }
        if (!(clickCps > 0) || !(perSale > 0)) return none
        const sell = []
        let budget = bank * BANK_SHARE
        const candidates = buildings
            .filter(b => FODDER.includes(b.index) && b.price > 0 && lotOf(b.owned))
            .map(b => {
                const lot = lotOf(b.owned)
                const count = lot.bulk * lot.times
                const price = rebuyCost(b.price, count)
                return {
                    index: b.index,
                    owned: b.owned,
                    count,
                    ...lot,
                    price,
                    cost: price * (1 - refund) + (b.perUnitCps || 0) * count * GAP_S,
                    gain: clickCps * perSale * count * seconds
                }
            })
            .filter(b => b.gain > b.cost * MARGIN)
            .sort((a, b) => b.gain / b.cost - a.gain / a.cost)
        for (const b of candidates) {
            if (b.price > budget) continue
            budget -= b.price
            sell.push(b)
        }
        const total = key => sell.reduce((n, b) => n + b[key], 0)
        return {
            sell,
            sold: total('count'),
            cost: total('cost'),
            gain: total('gain'),
            net: total('gain') - total('cost')
        }
    }

    //* earnings
    // the same, as cookies per second, for comparing the spirit with the others. `gross`
    // is what it adds to the click income, and `net` is that without what the sales cost
    function earnings(state) {
        const { gain, net } = plan(state)
        return { gross: gain / (DURATION_S + GAP_S), net: net / (DURATION_S + GAP_S) }
    }

    return { plan, earnings, rebuyCost, lotOf, BULKS, FODDER, REFUND, DURATION_S }
})()
window.Alakazam.strategy.ruin = api
