const { test } = require('node:test')
const assert = require('node:assert/strict')
const { boot } = require('./harness')

const { A } = boot({})
const S = A.strategy.goldenSwitch

const owning = (...ids) => {
    const upgrades = []
    for (const id of ids) upgrades[id] = { bought: true }
    return upgrades
}
const clicks = (progress = 0) => ({ key: 'click frenzy', progress })

test('Residual luck adds ten percent per luck upgrade, and only with it', () => {
    assert.equal(S.bonusOf(owning(52, 53, 86)), 0.5)
    assert.equal(S.bonusOf(owning(365)), 0.5)
    assert.ok(Math.abs(S.bonusOf(owning(365, 52, 53, 86)) - 0.8) < 1e-9)
})

test('time left comes from the click buff that ends first', () => {
    assert.equal(S.secondsLeft([clicks()], []), 13)
    assert.equal(S.secondsLeft([clicks(0.5)], owning(86)), 13)
    assert.equal(S.secondsLeft([clicks(), { key: 'dragonflight', progress: 0.5 }], []), 5)
    // production alone never pays for the switch, however large
    assert.equal(S.secondsLeft([{ key: 'elder frenzy', progress: 0 }], []), 0)
})

test('a lump sum does not pass for income, not even spread over two samples', () => {
    assert.equal(S.rateOf([5000, 5000]), 0)
    assert.equal(S.rateOf([900000, 700000, 5000]), 5000)
    assert.equal(S.rateOf([5000, 900000, 700000, 4000, 5000]), 5000)
    // nor does buying something hide it, once there is more to go on
    assert.equal(S.rateOf([5000, 5000, -900000, 5000]), 5000)
    assert.equal(S.rateOf([900000, 900000, 900000, 10, 10, 10, 10, 10]), 10)
    assert.equal(S.rateOf([-100, -50, -70]), 0)
})

test('the switch waits for a combo that pays for both ways', () => {
    const base = { cps: 7, baseCps: 1, seconds: 26, bonus: 0.5 }
    // both ways: seven hours at the Frenzy rate and one and a half after it
    assert.equal(S.weigh({ ...base, rate: 0 }).cost, 3600 * 8.5)
    assert.equal(S.weigh({ ...base, rate: 3000 }).worth, false)
    assert.equal(S.weigh({ ...base, rate: 4000 }).worth, true)
    assert.equal(S.weigh({ ...base, cps: 0, baseCps: 0, rate: 4000 }).worth, false)
})

test('the reserve holds while a combo borrows the switch, and not while golden cookies are off', () => {
    const { model } = A.strategy.reserve
    const run = { upgrades: owning(331), baseCps: 1000 }
    assert.equal(model(run), null)
    assert.notEqual(model({ ...run, goldensOff: false }), null)
    assert.equal(model({ upgrades: [], baseCps: 1000, goldensOff: true }), null)
})

test('what the switch needs is kept from every purchase, not only from the first', () => {
    const h = boot()
    h.A.live.readGlobals = () => ({ cookies: 100, cps: 1 })
    h.A.goldenSwitch.holding = () => 40
    assert.equal(h.A.purchase.buildView().cookies, 60)
    // 50 were spent, and the counter has yet to show it
    assert.equal(h.A.purchase.buildView(50).cookies, 10)
})
