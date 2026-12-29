const { test } = require('node:test')
const assert = require('node:assert/strict')
const { boot } = require('./harness')

const { A } = boot({})
const R = A.strategy.ruin
const MINE = 3
const TEMPLE = 6

const plan = (buildings, extra = {}) =>
    R.plan({ buildings, clickCps: 1e6, perSale: 0.01, bank: 1e12, ...extra })
const indexes = result => Array.from(result.sell, (b: any) => b.index)

test('only full lots are turned over, in the largest amount the store offers', () => {
    assert.deepEqual({ ...R.lotOf(437) }, { bulk: 100, times: 4 })
    assert.deepEqual({ ...R.lotOf(99) }, { bulk: 10, times: 9 })
    assert.equal(R.lotOf(9), null)
})

test('buildings that pay for themselves in clicks are sold, best first', () => {
    // a hundred sales double the clicks for ten seconds, which is 1e7 here
    const result = plan([
        { index: 8, owned: 100, price: 1e5 },
        { index: MINE, owned: 100, price: 1e3 },
        { index: 9, owned: 100, price: 1e7 }
    ])
    assert.deepEqual(indexes(result), [MINE, 8])
    assert.equal(result.sold, 200)
    assert.equal(result.gain, 2e7)
    assert.ok(result.net < result.gain && result.net > 0)
})

test('buildings that carry a minigame, grandmas and cursors are never sold', () => {
    const cheap = index => ({ index, owned: 400, price: 1 })
    assert.deepEqual(indexes(plan([0, 1, 2, 5, TEMPLE, 7].map(cheap))), [])
})

test('the bank has to cover all of it twenty times over', () => {
    const mines = [{ index: MINE, owned: 100, price: 1e3 }]
    const { cost } = plan(mines)
    const price = cost / (1 - R.REFUND)
    assert.equal(plan(mines, { bank: price * 21 }).sold, 100)
    assert.equal(plan(mines, { bank: price * 19 }).sold, 0)
})

test('a sale that adds to a running bonus is worth only what is left of it', () => {
    const mines = [{ index: MINE, owned: 100, price: 1e3 }]
    assert.equal(plan(mines, { seconds: 4 }).gain, plan(mines).gain * 0.4)
})

test('without clicks or without the spirit there is nothing to gain', () => {
    const mines = [{ index: MINE, owned: 100, price: 1 }]
    assert.equal(plan(mines, { clickCps: 0 }).sold, 0)
    assert.equal(plan(mines, { perSale: 0 }).sold, 0)
    const idle = R.earnings({ buildings: mines, clickCps: 0, perSale: 0.01, bank: 1e12 })
    assert.deepEqual({ ...idle }, { gross: 0, net: 0 })
})

test('what the sales add to clicking is kept apart from what they cost', () => {
    const buildings = [{ index: MINE, owned: 100, price: 1e3 }]
    const { gross, net } = R.earnings({ buildings, clickCps: 1e6, perSale: 0.01, bank: 1e12 })
    const { gain, cost } = plan(buildings)
    assert.ok(cost > 0)
    assert.ok(Math.abs(gross / net - gain / (gain - cost)) < 1e-9)
})

test('Earth Shatterer makes a sale cheaper', () => {
    const mines = [{ index: MINE, owned: 100, price: 1e3 }]
    assert.ok(plan(mines, { refund: 0.5 }).cost < plan(mines).cost)
})

test('the click bonus names itself by its icon and holds nothing up', () => {
    const h = boot()
    const bonus = h.game.gainBuff('Devastation')
    bonus.element.style.backgroundPosition = `${-23 * 48}px ${-18 * 48}px`
    // no tick has read a heading yet
    assert.equal(h.A.buffs.active()[0].effect.key, 'devastation')
    assert.equal(h.A.buffs.blocksAscension(), false)
    assert.equal(h.A.buffs.foreign(), false)
    h.game.gainBuff('Clot')
    assert.equal(h.A.buffs.foreign(), true)
})
