const { test } = require('node:test')
const assert = require('node:assert/strict')
const { boot } = require('./harness')
const { El } = require('./dom')
const fx = require('./fixtures')

const LUCKY_DAY = 52
const SERENDIPITY = 53
const GET_LUCKY = 86
const SWITCH_OFF = 331

const upgrades = (...ids) =>
    Array.from({ length: 700 }, (_, id) => ({ id, bought: ids.includes(id), unlocked: true }))

const { A } = boot({})
const R = A.strategy.reserve
const model = (ids = [], extra = {}) => R.model({ upgrades: upgrades(...ids), baseCps: 1000, ...extra })

test('golden cookie upgrades shorten the interval the reserve is priced on', () => {
    // five to fifteen minutes apart, weighted heavily toward the early end
    assert.ok(model().interval > 400 && model().interval < 480, String(model().interval))
    const lucky = model([LUCKY_DAY, SERENDIPITY])
    assert.ok(lucky.interval > 110 && lucky.interval < 130, String(lucky.interval))
    assert.ok(lucky.rate > model().rate)
})

test('there is no reserve without golden cookies, upgrades or production', () => {
    assert.equal(model([SWITCH_OFF]), null)
    assert.equal(R.model({ upgrades: undefined, baseCps: 1000 }), null)
    assert.equal(model([], { baseCps: 0 }), null)
    assert.equal(R.worthSpending(null, 1e6, 1e6, 0), true)
})

test('the bank stops earning at the Lucky cap unless a Frenzy can cover it', () => {
    const plain = model()
    assert.equal(plain.cap, 6000 * 1000)
    // a 77 second Frenzy is over before the next cookie can appear
    assert.equal(plain.frenzied, 0)
    assert.equal(R.holdCost(plain, 1e8, 1e7), 0)
    const long = model([LUCKY_DAY, SERENDIPITY, GET_LUCKY])
    assert.ok(long.frenzied > 0.4)
    assert.ok(R.holdCost(long, 4.2e7, 1e6) > 0)
    assert.equal(R.holdCost(long, 6e7, 1e6), 0)
})

test('wrath cookies make the bank worth less', () => {
    const rates = [0, 1, 2, 3].map(elderWrath => model([], { elderWrath }).rate)
    assert.deepEqual(
        rates.slice().sort((a, b) => b - a),
        rates
    )
    assert.ok(rates[3] > 0)
})

function view(extra: Record<string, any> = {}) {
    return {
        cps: 1000,
        cookies: 3e6,
        buildings: [
            { name: 'Farm', owned: 30, price: 2e6, perUnitCps: 20, baseCps: 8, affordable: true }
        ],
        upgrades: [],
        reserve: model([LUCKY_DAY, SERENDIPITY]),
        ...extra
    }
}

test('a slow purchase waits for the reserve and a fast one does not', () => {
    const slow = A.strategy.decide(view())
    assert.equal(slow.action, 'wait')
    assert.match(slow.reason, /banking for Lucky/)
    const fast = view()
    fast.buildings[0].perUnitCps = 20000
    assert.equal(A.strategy.decide(fast).action, 'buyBuilding')
    // the same purchase goes ahead once it only spends what Lucky cannot use
    assert.equal(A.strategy.decide(view({ cookies: 9e6 })).action, 'buyBuilding')
    assert.equal(A.strategy.decide(view({ reserve: null })).action, 'buyBuilding')
})

test('a cheaper building within the surplus is bought when the best one is not worth it', () => {
    const v = view({ cookies: 6.1e6 })
    v.buildings.push({
        name: 'Cursor',
        owned: 60,
        price: 5e4,
        perUnitCps: 0.4,
        baseCps: 0.1,
        affordable: true
    })
    const decision = A.strategy.decide(v)
    assert.equal(decision.action, 'buyBuilding')
    assert.equal(decision.target.name, 'Cursor')
    assert.equal(decision.amount, 1)
})

test('buildings do not eat the surplus an upgrade is waiting for', () => {
    const upgrade = {
        key: 'id:1',
        name: 'Serendipity',
        price: 1e6,
        kind: 'buy',
        description: '',
        affordable: true
    }
    const waiting = A.strategy.decide(view({ cookies: 6.5e6, upgrades: [upgrade] }))
    assert.equal(waiting.action, 'wait')
    assert.match(waiting.reason, /Serendipity/)
    // it is bounded: a full reserve plus the price is always enough
    assert.equal(A.strategy.decide(view({ cookies: 7.1e6, upgrades: [upgrade] })).action, 'buyUpgrade')
})

test('more golden cookies are worth what they pay', () => {
    const gain = (id, m = model()) => R.goldenGain(id, m, 1000, 6e6)
    // one every ten minutes or so: 0.45 * 6 * 77 s of production, and a tenth of a Lucky
    const perClick = 0.45 * 6 * 77 * 1000 + 0.45 * 0.15 * 6e6
    const twiceAsOften = perClick / model().interval
    assert.ok(Math.abs(gain(LUCKY_DAY) / twiceAsOften - 1) < 0.1, String(gain(LUCKY_DAY)))
    // once they come twice as often, doubling that again is worth twice as much
    assert.ok(gain(SERENDIPITY, model([LUCKY_DAY])) > 1.9 * gain(LUCKY_DAY))
    assert.ok(Math.abs(gain(GET_LUCKY) - (0.45 * 6 * 77 * 1000) / model().interval) < 1e-6)
    // nothing when nobody clicks them, or for another upgrade
    assert.ok(Number.isNaN(R.goldenGain(LUCKY_DAY, null, 1000, 6e6)))
    assert.ok(Number.isNaN(gain(0)))
})

test('the reserve follows the shimmer switch and the save', async () => {
    const h = boot({
        save: fx.save({ upgradeBits: '00'.repeat(700) }).raw,
        game: { bank: 1e6, cps: 1000 }
    })
    await h.A.store.ready(h.A.identity.current())
    assert.equal(h.A.purchase.buildView().reserve.baseCps, 1000)
    h.A.store.setSetting('shimmers', false)
    assert.equal(h.A.purchase.buildView().reserve, null)
    const drifted = boot({ save: fx.save({ driftedScalars: true }).raw })
    assert.equal(drifted.A.purchase.buildView().reserve, null)
})

function shimmerBoot(h, image) {
    const box = h.game.doc.getElementById('shimmers') || new El('div', { id: 'shimmers' })
    if (!box.parent) h.game.doc.body.append(box)
    const shimmer = new El('div', {
        class: 'shimmer goldenCookie',
        style: { backgroundImage: `url(img/${image})` }
    })
    box.append(shimmer)
    return shimmer
}

test('buying pauses while a cookie chain could be running', async () => {
    const h = boot({ save: fx.save().raw, game: { bank: 1e9, cps: 10 } })
    await h.A.store.ready(h.A.identity.current())
    let now = Date.now()
    h.ctx.Date = class extends Date {
        static now() {
            return now
        }
    }
    shimmerBoot(h, 'goldCookie.png')
    await h.A.registry.get('shimmers').tick()
    const budget = { take: () => true }
    await h.A.registry.get('purchase').tick({ budget })
    assert.equal(h.A.purchase.totalBought(), 0)
    now += 5001
    await h.A.registry.get('purchase').tick({ budget })
    assert.ok(h.A.purchase.totalBought() > 0)
})

test('a golden cookie clicked while a purchase is under way ends it', async () => {
    const h = boot({ save: fx.save().raw, game: { bank: 1e9, cps: 10 } })
    await h.A.store.ready(h.A.identity.current())
    const buy = h.A.act.store.buy
    let calls = 0
    let golden = 0
    h.A.shimmers.lastGoldenAt = () => golden
    h.A.act.store.buy = async (...args) => {
        const result = await buy(...args)
        if (++calls === 1) golden = Date.now()
        return result
    }
    await h.A.registry.get('purchase').tick({ budget: { take: () => true } })
    assert.equal(calls, 1)
    assert.ok(h.A.purchase.totalBought() > 0)
})

test('an upgrade is worth no more to the reserve while a buff is running', () => {
    const fivePercent = {
        name: 'Plain cookies',
        kind: 'buy',
        price: 5e5,
        description: 'Cookie production multiplier +5%.',
        affordable: true
    }
    const calm = A.strategy.decide(view({ upgrades: [fivePercent], buildings: [] }))
    const frenzy = A.strategy.decide(view({ upgrades: [fivePercent], buildings: [], cps: 7000 }))
    assert.notEqual(calm.action, 'buyUpgrade')
    assert.notEqual(frenzy.action, 'buyUpgrade')
})

test('toggles are never bought and Chocolate egg is held for the ascension', () => {
    const { classifyUpgrade } = A.catalog
    for (const id of [182, 185, 209, 331, 332, 333, 361, 414, 563, 564, 806, 227]) {
        assert.equal(classifyUpgrade('', '', id), 'skip', String(id))
    }
    assert.equal(classifyUpgrade('', '', LUCKY_DAY), 'buy')
})

test('stock that returns more than golden cookies has the first call on the bank', () => {
    const m = model()
    const better = [{ rate: 2 * m.rate, size: 1e6 }]
    assert.equal(R.holdCost(m, 1e6, 1e6, better), 2 * R.holdCost(m, 1e6, 1e6))
    // with money for both, only what golden cookies make of the rest is given up
    const rest = R.holdCost(m, m.cap + 1e6, 1e6, better)
    assert.ok(Math.abs(rest / (1e6 * m.rate) - 1) < 1e-9, String(rest))
    // and past both of them it is free
    assert.equal(R.holdCost(m, m.cap + 3e6, 1e6, better), 0)
    assert.equal(R.kept(m, m.rate / 2), m.cap)
    assert.equal(R.kept(m, m.rate * 2), 0)
    assert.equal(R.kept(null, 1), 0)
})

test('a slow building waits while stock returns more, and a quick one does not', () => {
    const decide = (price, extra = {}) =>
        A.strategy.decide(
            view({
                cookies: 1e9,
                buildings: [
                    {
                        name: 'Farm',
                        index: 2,
                        owned: 30,
                        price,
                        perUnitCps: 20,
                        baseCps: 8,
                        affordable: true
                    }
                ],
                ...extra
            })
        )
    // the farm pays back in a little over two days, the stock in an hour and a half
    const stock = [{ rate: 1 / 5400, size: 2e9 }]
    assert.equal(decide(4e6).action, 'buyBuilding')
    const waiting = decide(4e6, { stock })
    assert.equal(waiting.action, 'wait')
    assert.match(waiting.reason, /stock market/)
    assert.equal(decide(2e4, { stock }).action, 'buyBuilding')
    // once the warehouses are as good as full, the rest of the bank is free to go
    assert.equal(decide(4e6, { stock: [{ rate: 1 / 5400, size: 1e8 }] }).action, 'buyBuilding')
})
