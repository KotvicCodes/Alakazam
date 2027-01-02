const { test } = require('node:test')
const assert = require('node:assert')
const { boot } = require('./harness')

const { signalFor, promise, orderFor, overheadOf, capacityOf, officeDue, brokersAllowed } = boot({}).A
    .strategy.market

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
    assert.equal(orderFor(250, 1, 249).button, '100')
    assert.equal(orderFor(250, 1, 99).button, '10')
    assert.equal(orderFor(5, 1, 4).button, '1')
    assert.equal(orderFor(250, 1, 0.5), null)
    assert.equal(orderFor(250, 1, 1000, false).button, '100', 'no Max on old figures')
    assert.equal(orderFor(0, 1, 1000), null, 'no room')
    assert.equal(orderFor(250, NaN, 1000), null, 'no price')
    assert.equal(orderFor(250, 1, NaN), null, 'no bank')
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
