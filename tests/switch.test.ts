const { test } = require('node:test')
const assert = require('node:assert/strict')
const { boot } = require('./harness')
const { storageFixture } = require('./storage')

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

test('a production buff that ends first cuts the time short', () => {
    const frenzy = (progress, key = 'frenzy') => ({ key, production: true, progress })
    assert.equal(S.secondsLeft([clicks(), frenzy(0)], []), 13)
    assert.ok(Math.abs(S.secondsLeft([clicks(), frenzy(0.9)], []) - 7.7) < 1e-9)
    assert.ok(Math.abs(S.secondsLeft([clicks(), frenzy(0.9)], owning(86)) - 15.4) < 1e-9)
    // the effect of a building, which goes by twenty names
    assert.ok(Math.abs(S.secondsLeft([clicks(), frenzy(0.9, 'ore vein')], []) - 3) < 1e-9)
    // Godzamok's does not get any longer
    assert.equal(S.secondsLeft([clicks(), { key: 'devastation', progress: 0.5 }], owning(86)), 5)
    // the end of a Clot only makes things better
    assert.equal(S.secondsLeft([clicks(), { key: 'clot', production: false, progress: 0.9 }], []), 13)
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

//* combo
// the module over six seconds of a combo, on a page that has the switch in the store.
// `at` gives the buffs and the income of every tick. Returns how often it was pressed.
async function combo(at, { opts = {}, prepare = (_h, _button) => {} }: Record<string, any> = {}) {
    const { El } = require('./dom')
    const h = boot(opts)
    let now = 1750000000000
    h.ctx.Date = class extends Date {
        static now() {
            return now
        }
    }
    const button = new El('div', { class: 'crate upgrade enabled' })
    button.setAttribute('data-id', '331')
    h.game.doc.getElementById('toggleUpgrades').append(button)
    let cookies = 1e9
    let present = []
    // the store of this page never redraws
    h.A.transactions.until = async (_lease, read) => read()
    h.A.save.trusted = () => true
    h.A.save.get = () => ({ upgrades: [], scalars: {} })
    h.A.income.stats = () => ({ baseCps: 1 })
    h.A.live.readGlobals = () => ({ cookies, cps: 7 })
    h.A.buffs.active = () => present.map(b => ({ ...b, effect: b.key ? b : null }))
    prepare(h, button)
    for (let tick = 0; tick < 12; tick++) {
        const { buffs, rate } = at(tick)
        present = buffs
        await h.A.registry.get('goldenSwitch').tick()
        now += 500
        // a function when it depends on what the module just did
        cookies += (typeof rate === 'function' ? rate() : rate) / 2
    }
    return button.events.filter(type => type === 'click').length
}
const frenzy = progress => ({ key: 'frenzy', production: true, progress })

test('a combo whose Frenzy is about to end does not pay for the switch', async () => {
    const rate = 20000
    assert.ok((await combo(() => ({ buffs: [clicks(), frenzy(0.1)], rate }))) > 0)
    // it ends after two seconds, and the clicks go on at a seventh. The income from
    // before must not count for after it either.
    const ending = tick =>
        tick < 5 ? { buffs: [clicks(), frenzy(0.97)], rate } : { buffs: [clicks()], rate: rate / 7 }
    assert.equal(await combo(ending), 0)
})

test('a purchase that lands while a combo is measured does not talk it down', async () => {
    let h = null
    const presses = await combo(
        tick => {
            // the last purchase hides most of the first sample, and buying goes on as soon
            // as the bank is not spoken for
            const spending = () => tick === 0 || !h.A.goldenSwitch.claiming()
            return { buffs: [clicks()], rate: () => (spending() ? 2000 : 20000) }
        },
        { prepare: booted => (h = booted) }
    )
    assert.ok(presses > 0)
})

test('a combo that is worth too little gives the bank back', async () => {
    let h = null
    const held = []
    await combo(
        () => {
            held.push(h.A.goldenSwitch.claiming())
            return { buffs: [clicks()], rate: 2000 }
        },
        { prepare: booted => (h = booted) }
    )
    // six ticks make the five samples it takes to be sure
    assert.deepEqual(held, [false, ...Array(5).fill(true), ...Array(6).fill(false)])
})

test('nothing is paid while a buff could be anything', async () => {
    assert.equal(await combo(() => ({ buffs: [clicks(), { key: '' }], rate: 20000 })), 0)
})

test('what the switch needs is kept from every purchase, not only from the first', () => {
    const h = boot()
    h.A.live.readGlobals = () => ({ cookies: 100, cps: 1 })
    h.A.goldenSwitch.holding = () => 40
    assert.equal(h.A.purchase.buildView().cookies, 60)
    // 50 were spent, and the counter has yet to show it
    assert.equal(h.A.purchase.buildView(50).cookies, 10)
})

const paying = () => ({ buffs: [clicks()], rate: 20000 })
const noted = storage =>
    Object.entries<any>(storage.disk).some(
        ([key, record]) => key.endsWith(':goldenSwitchOn') && record.value === true
    )

test('the switch is written down as borrowed before it is pressed', async () => {
    const storage = storageFixture({})
    const seen = []
    const prepare = (_h, button) => button.addEventListener('click', () => seen.push(noted(storage)))
    assert.ok((await combo(paying, { opts: { storage }, prepare })) > 0)
    assert.equal(seen[0], true)
})

test('nothing is pressed when that cannot be written down', async () => {
    const storage = storageFixture({})
    const set = storage.chrome
    storage.chrome = () => {
        const chrome = set()
        const write = chrome.storage.local.set
        chrome.storage.local.set = (values, done) => {
            storage.failNext('set')
            write(values, done)
        }
        return chrome
    }
    assert.equal(await combo(paying, { opts: { storage } }), 0)
})

test('nor when the player comes in while it is being written', async () => {
    const storage = storageFixture({})
    let mine
    const prepare = h => {
        const { flush } = h.A.store
        h.A.store.flush = async () => {
            const ok = await flush()
            h.A.transactions.cancel()
            return ok
        }
        mine = () => h.A.store.get('goldenSwitchOn', false)
    }
    assert.equal(await combo(paying, { opts: { storage }, prepare }), 0)
    assert.equal(mine(), false)
})

const DURING: [string, any[], any?][] = [
    ['the click buff ends', [frenzy(0.1)]],
    ['a Frenzy ends', [clicks()]],
    ['a buff without a name comes in', [clicks(), frenzy(0.1), { key: '' }]],
    ['most of the combo goes by', [clicks(0.9), frenzy(0.1)]],
    ['an ascension begins', [clicks(), frenzy(0.1)], { phase: 'ascending' }]
]
for (const [what, after, ascend] of DURING) {
    test(`nor when ${what} while it is being written`, async () => {
        let written = 0
        const prepare = h => {
            const { flush } = h.A.store
            h.A.store.flush = async () => {
                written++
                const ok = await flush()
                h.A.buffs.active = () => after.map(b => ({ ...b, effect: b.key ? b : null }))
                if (ascend) h.debug().ascend = ascend
                return ok
            }
        }
        // no income after the first try, so only what was measured before it could pay
        const at = () => ({ buffs: [clicks(), frenzy(0.1)], rate: written ? 0 : 20000 })
        assert.equal(await combo(at, { opts: { storage: storageFixture({}) }, prepare }), 0)
        assert.ok(written > 0)
    })
}
