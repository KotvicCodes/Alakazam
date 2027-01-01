const { test } = require('node:test')
const assert = require('node:assert')
const { boot } = require('./harness')

const { signalFor, orderFor, overheadOf, capacityOf, officeDue, brokersAllowed } = boot({}).A.strategy
    .market

const [STABLE, SLOW_RISE, SLOW_FALL, FAST_RISE, FAST_FALL, CHAOTIC] = [0, 1, 2, 3, 4, 5]

test('a good is bought while it climbs and sold once it falls', () => {
    const at = (mode, delta, stock = 10) => signalFor({ mode, delta, stock }, 0.05)
    assert.equal(at(FAST_RISE, 0), 'strong buy')
    assert.equal(at(FAST_FALL, 5), 'strong sell')
    for (const mode of [STABLE, SLOW_RISE, CHAOTIC]) assert.equal(at(mode, 0.5), 'buy')
    assert.equal(at(SLOW_FALL, 0.5), 'hold', 'a climb that is about to end')
    for (const mode of [STABLE, SLOW_FALL, CHAOTIC]) assert.equal(at(mode, -0.6), 'sell')
    assert.equal(at(SLOW_RISE, -0.6), 'hold', 'a dip that is about to end')
    assert.equal(at(STABLE, -0.6, 0), 'hold', 'nothing to sell')
    assert.equal(at(STABLE, -0.2), 'hold')
})

test('small climbs are left alone until brokers have lowered the overhead', () => {
    const good = { mode: STABLE, delta: 0.5, stock: 0 }
    assert.equal(overheadOf(0), 0.2)
    assert.equal(signalFor(good, overheadOf(0)), 'hold')
    assert.equal(signalFor(good, overheadOf(30)), 'buy')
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
