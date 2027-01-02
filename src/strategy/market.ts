// wrapped in an IIFE so its top-level names stay private: all content scripts
// share one scope, so bare top-level declarations across files would collide
export const api = (function () {
    //! When To Trade
    // Pure functions over what the save says about a good: its price, its hidden mode and
    // its momentum, which is added to the price every minute and fades by about 3%.
    //
    // What a good still has to climb depends on all three, and on how far it is from the
    // price it rests at, since it is drawn back there by 1% a minute. Dear goods hardly
    // climb any further, whatever their momentum says, and the overhead on them is the
    // largest. Cheap ones have little way to fall.

    // Dollars a good gains on average from here until it is time to sell. Fitted to
    // 300,000 minutes of the game's own price rules, rounded, and checked on a million
    // others: 2.3 times what the momentum alone brings in without brokers, 1.3 times with
    // sixty. A policy worked out for every state there is earns about a tenth more. tests/browser/market.spec.ts checks the
    // rule against the game.
    const FAST_FALL = 4
    const BY_MODE = [1, 2.5, -2, 30, -34, 1]
    const PER_MOMENTUM = 12.5
    const PER_DOLLAR = 0.24

    // a turn has to promise this much before it is acted on, as most small ones turn back
    const MARGIN = 4.5

    // what has to come of an order, as a share of its cost, for it to go first
    const STRONG = 0.5

    //* climb
    function climb({ mode, delta, value, resting }: Record<string, any>) {
        return (BY_MODE[mode] ?? 0) + PER_MOMENTUM * delta + PER_DOLLAR * (resting - value)
    }

    //* promise
    // what an order is expected to gain, as a share of what it costs
    function promise(good: Record<string, any>, overhead) {
        const share = (climb(good) - overhead * good.value) / (good.value * (1 + overhead))
        return Number.isFinite(share) ? share : 0
    }

    // each broker takes 5% off the 20% overhead, multiplicatively
    function overheadOf(brokers) {
        return 0.2 * Math.pow(0.95, brokers || 0)
    }

    //* signalFor
    function signalFor(good: Record<string, any>, overhead) {
        const ahead = climb(good)
        if (!(good.value > 0) || !Number.isFinite(ahead)) return 'hold'
        if (ahead > overhead * good.value + MARGIN) {
            return promise(good, overhead) >= STRONG ? 'strong buy' : 'buy'
        }
        if (ahead >= -MARGIN || !(good.stock > 0)) return 'hold'
        return ahead < BY_MODE[FAST_FALL] / 2 ? 'strong sell' : 'sell'
    }

    //! How much

    // What an order returns a minute for every cookie in it and for all of its cost that it
    // promises: a good is held for 35 minutes on average, and most climbs go further than
    // their first signal says.
    const PER_PROMISE = 0.065
    const HELD_S = 35 * 60

    //* returnRate
    // the same per second, to be compared with what the bank and the buildings return
    function returnRate(good: Record<string, any>, overhead) {
        return (Math.max(0, promise(good, overhead)) * PER_PROMISE) / 60
    }

    // Warehouses are full half of the time. Money that will go into the next good that turns
    // is on its way to earning that, so it is worth keeping, at less than what the dear
    // goods return since those are what most of it is for.
    const FILLED = 0.5
    const WAITING_RATE = 0.0025 / 60

    //* openings
    // Where the market could put money: what every good worth buying has room for, and what
    // the goods that turn next will need. `cookies` is what a dollar of stock costs.
    function openings(goods, overhead, cookies) {
        if (!(cookies > 0)) return []
        const open = []
        let full = 0
        let taken = 0
        for (const good of goods) {
            const { stock, room, value, resting, signal } = good
            if (!(room >= 0) || !(stock >= 0) || !(value > 0)) continue
            full += (stock + room) * resting
            taken += stock * value
            if (!/buy/.test(signal) || !(room > 0)) continue
            const size = room * value * (1 + overhead) * cookies
            taken += room * value
            open.push({ rate: returnRate(good, overhead), size })
        }
        const size = (full * FILLED - taken) * (1 + overhead) * cookies
        if (size > 0) open.push({ rate: WAITING_RATE, size })
        return open
    }

    //* brokerGain
    // cookies per second one more broker saves, with this many dollars in stock
    function brokerGain(invested, overhead, cookies) {
        return (0.05 * overhead * invested * cookies) / HELD_S
    }

    //* orderFor
    // The order that comes closest to filling the warehouse within the budget. The game's
    // Max spends the whole bank if the warehouse has room for it, so it is only used when
    // filling the warehouse costs less than that, and `exact` figures say so: with a price
    // or a room that has moved since, there is no telling what it would come to. Otherwise
    // the largest button that fits is pressed up to ten times.
    const MOST_PRESSES = 10

    function orderFor(room, unitCost, budget, exact = true) {
        if (!(room > 0) || !(unitCost >= 0) || !(budget > 0)) return null
        if (exact && room * unitCost <= budget) return { button: 'Max', count: room, times: 1 }
        const count = [100, 10, 1].find(n => n <= room && n * unitCost <= budget)
        if (!count) return null
        const most = Math.min(room, unitCost > 0 ? budget / unitCost : room)
        return {
            button: String(count),
            count,
            times: Math.min(MOST_PRESSES, Math.floor(most / count))
        }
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

    return {
        climb,
        promise,
        signalFor,
        returnRate,
        openings,
        brokerGain,
        HELD_S,
        orderFor,
        overheadOf,
        capacityOf,
        officeDue,
        brokersAllowed
    }
})()
window.Alakazam.strategy.market = api
