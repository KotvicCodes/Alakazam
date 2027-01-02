const { test } = require('node:test')
const assert = require('node:assert')
const { boot } = require('./harness')
const fx = require('./fixtures')

const {
    signalFor,
    promise,
    returnRate,
    openings,
    brokerGain,
    orderFor,
    overheadOf,
    capacityOf,
    officeDue,
    brokersAllowed
} = boot({}).A.strategy.market

const [STABLE, SLOW_RISE, SLOW_FALL, FAST_RISE, FAST_FALL, CHAOTIC] = [0, 1, 2, 3, 4, 5]

const good = (mode, delta, value = 50, extra = {}) => ({
    mode,
    delta,
    value,
    resting: 50,
    stock: 10,
    ...extra
})

test('a good is bought while it has a way to climb and sold once it falls', () => {
    const at = (mode, delta, value?, extra?) => signalFor(good(mode, delta, value, extra), 0.05)
    assert.equal(at(FAST_RISE, 0), 'strong buy')
    assert.equal(at(FAST_FALL, 0), 'strong sell')
    for (const mode of [STABLE, SLOW_RISE, CHAOTIC]) assert.equal(at(mode, 0.6), 'buy')
    for (const mode of [STABLE, SLOW_FALL, CHAOTIC]) assert.equal(at(mode, -0.6), 'sell')
    assert.equal(at(SLOW_RISE, -0.5), 'hold', 'a dip that is about to end')
    assert.equal(at(STABLE, -0.6, 50, { stock: 0 }), 'hold', 'nothing to sell')
    assert.equal(at(STABLE, -0.2), 'hold')
    assert.equal(at(STABLE, 2, NaN), 'hold', 'no price to go by')
})

test('the price decides as much as the momentum does', () => {
    const at = value => signalFor(good(SLOW_RISE, 0.4, value), overheadOf(0))
    assert.equal(at(8), 'strong buy', 'far below where it rests')
    assert.equal(at(50), 'hold', 'it would not earn the overhead back')
    assert.equal(at(120), 'sell', 'far above, and about to come down')
})

test('small climbs are left alone until brokers have lowered the overhead', () => {
    const climbing = good(STABLE, 0.8)
    assert.equal(overheadOf(0), 0.2)
    assert.equal(signalFor(climbing, overheadOf(0)), 'hold')
    assert.equal(signalFor(climbing, overheadOf(30)), 'buy')
})

test('a cheap good promises more per cookie than a dear one', () => {
    const cheap = promise(good(FAST_RISE, 1, 10, { resting: 10 }), 0.1)
    const dear = promise(good(FAST_RISE, 1, 100, { resting: 100 }), 0.1)
    assert.ok(cheap > 5 * dear && dear > 0)
})

test('an order fills the warehouse when it can and never exceeds the budget', () => {
    assert.equal(orderFor(250, 1, 1000).button, 'Max')
    assert.equal(orderFor(250, 1, 1000).count, 250)
    assert.deepEqual({ ...orderFor(250, 1, 249) }, { button: '100', count: 100, times: 2 })
    assert.equal(orderFor(5000, 1, 4000).times, 10, 'a pass does not press on forever')
    assert.equal(orderFor(250, 1, 99).button, '10')
    assert.equal(orderFor(5, 1, 4).button, '1')
    assert.equal(orderFor(250, 1, 0.5), null)
    assert.equal(orderFor(250, 1, 1000, false).button, '100', 'no Max on old figures')
    assert.equal(orderFor(0, 1, 1000), null, 'no room')
    assert.equal(orderFor(250, NaN, 1000), null, 'no price')
    assert.equal(orderFor(250, 1, NaN), null, 'no bank')
})

test('the market asks for what its warehouses can take, the best return first in line', () => {
    const rising = good(FAST_RISE, 1, 10, { id: 0, resting: 10, stock: 0, room: 100 })
    const falling = good(FAST_FALL, -1, 100, { id: 1, resting: 100, stock: 0, room: 100 })
    const at = goods =>
        openings(
            goods.map(g => ({ ...g, signal: signalFor(g, 0) })),
            0,
            2
        )
    const [now, later] = at([rising, falling])
    assert.equal(now.size, 100 * 10 * 2)
    assert.equal(now.rate, returnRate(rising, 0))
    // half of both warehouses at the price they rest at, less what is about to be bought
    assert.equal(later.size, (5500 - 1000) * 2)
    assert.ok(later.rate > 0 && later.rate < now.rate / 10)
    assert.equal(at([{ ...rising, stock: 100, room: 0 }]).length, 0, 'full')
    assert.equal(at([{ ...rising, room: NaN }]).length, 0, 'unknown')
    assert.equal(openings([rising], 0, NaN).length, 0, 'no price for a dollar')
})

test('a broker is worth more the more stock is turned over', () => {
    assert.equal(brokerGain(0, 0.2, 1000), 0)
    assert.equal(brokerGain(2e5, 0.2, 1000), 2 * brokerGain(1e5, 0.2, 1000))
    assert.ok(brokerGain(1e5, 0.1, 1000) < brokerGain(1e5, 0.2, 1000))
})

test('a warehouse of a building that was never owned holds nothing', () => {
    assert.equal(capacityOf({ highest: 0, level: 3 }, 4), 0)
    assert.equal(capacityOf({ highest: 101, level: 2 }, 1), 146)
    assert.equal(capacityOf({ highest: 101, level: 0 }, 5), 402)
})

test('offices & brokers are due as the game has it', () => {
    assert.equal(officeDue({ amount: 100, level: 2 }, 0), true)
    assert.equal(officeDue({ amount: 99, level: 2 }, 0), false)
    assert.equal(officeDue({ amount: 900, level: 3 }, 1), false)
    assert.equal(officeDue({ amount: 900, level: 20 }, 5), false)
    assert.equal(brokersAllowed({ highest: 0, level: 0 }), 0)
    assert.equal(brokersAllowed({ highest: 31, level: 2 }), 6)
})

const PLASTIC_MOUSE = 75

test('a building is weighed against stock with the combos it feeds', () => {
    const offer = (income, mouse = false) => {
        const owned = id => (mouse && id === PLASTIC_MOUSE ? '11' : '00')
        const upgradeBits = Array.from({ length: 200 }, (_, id) => owned(id)).join('')
        const h = boot({ save: fx.save({ upgradeBits }).raw })
        h.A.market.outlook = () => [{ rate: 1, size: 5 }]
        h.A.income.stats = () => ({ measured: true, baseCps: 10, goldenCps: 0, ...income })
        h.A.clicks.clickCps = () => 90
        const { stock, reserve } = h.A.purchase.buildView(1e6)
        assert.equal(stock[0].size, 5)
        // the planner multiplies a building's gain by this much on its own
        return stock[0].rate / (reserve?.incomeMult || 1)
    }
    assert.equal(offer({}), 1)
    assert.equal(offer({ goldenCps: 990 }), 0.01, 'golden cookies bring in a hundred times as much')
    assert.equal(offer({}, true), 0.1, 'and clicks ten times, once they grow with production')
    assert.equal(offer({ measured: false, goldenCps: 990 }), 1, 'nothing is known yet')
})
