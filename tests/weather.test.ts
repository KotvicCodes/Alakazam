//! Measuring income through Sugar frenzy, which triples nearly everything for an hour
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { boot } = require('./harness')
const fx = require('./fixtures')

const START = 1750000000000

//* economy
// a run that earns 100 a second by itself, half of that again by clicking and as much in
// lump sums, saved once a minute. `weatherAt` is what multiplies all of it in a given
// second, and `namedAt` whether the buffs on the page can be told apart by then. `check`
// is called after every second.
function economy(
    seconds,
    weatherAt = (_: number) => 1,
    namedAt = (_: number) => true,
    check = (_second: number, _stats: Record<string, number>) => {}
) {
    const h = boot()
    let now = START
    h.ctx.Date = class extends Date {
        static now() {
            return now
        }
    }
    const current = h.A.savefile.parse(fx.save().text)
    let meta = { revision: 1, savedAt: now, changedAt: now, runId: 'run', trusted: true }
    const totals = { cookiesEarned: 0, handmadeCookies: 0, cookieClicks: 0 }
    const save = () => {
        current.run.lastDate = now
        current.scalars = { ...current.scalars, ...totals }
        meta = { ...meta, revision: meta.revision + 1, savedAt: now, changedAt: now }
    }
    let weather = weatherAt(0)
    let named = namedAt(0)
    h.A.save.get = () => current
    h.A.save.stats = () => meta
    h.A.save.trusted = () => true
    h.A.live.readGlobals = () => ({ cps: 100 * weather, cookies: 1e9 })
    h.A.live.readShimmers = () => []
    h.A.live.readBuffs = () => []
    h.A.buffs.hasProductionBuff = () => false
    h.A.buffs.unnamed = () => !named
    h.A.buffs.background = () => (named ? weather : 1)
    save()
    const { clicks } = h.A
    const tick = () => {
        h.A.registry.get('clicks').tick()
        h.A.registry.get('income').tick()
    }
    tick()
    for (let second = 1; second <= seconds; second++) {
        now += 1000
        weather = weatherAt(second)
        named = namedAt(second)
        totals.cookiesEarned += 200 * weather
        totals.handmadeCookies += 50 * weather
        totals.cookieClicks += 10
        clicks.record(10)
        if (second % 60 === 0) save()
        tick()
        check(second, h.A.income.stats())
    }
    return { h, stats: h.A.income.stats() }
}

// what the scorers compare with each other, as shares of production without a buff
const shares = stats => ({
    clicks: stats.clickCps / stats.baseCps,
    goldens: stats.goldenCps / stats.baseCps,
    mean: stats.cps / stats.baseCps
})

function same(actual, expected) {
    for (const key of Object.keys(expected))
        assert.ok(
            Math.abs(actual[key] - expected[key]) < 0.01 * expected[key],
            `${key}: ${actual[key]} is not ${expected[key]}`
        )
}

// the hour, and when a buff without a name was on the page. The game saves on every full
// minute, and an hour is long enough for the averages to settle.
const HOURS: [string, number, number, number, number][] = [
    ['begins in the middle of a save', 3625, Infinity, 0, 0],
    ['ends in the middle of a save', 600, 3625, 0, 0],
    ['was running when the page was opened', 0, Infinity, 0, 0],
    ['was running, and could not be read at first', 0, Infinity, 0, 150],
    ['begins, and is read before the next save', 3625, Infinity, 3625, 3640],
    ['begins, and is read a save later', 3625, Infinity, 3625, 3670],
    ['begins, and is read two saves later', 3625, Infinity, 3625, 3730],
    ['begins right before a save, which comes in along with it', 3600, Infinity, 3600, 3625],
    ['ends while another buff could not be read', 600, 3625, 3610, 3670],
    ['ends while another buff could not be read, without a save', 600, 3625, 3610, 3640]
]

const calm = shares(economy(3900).stats)

for (const [when, begins, ends, from, to] of HOURS) {
    test(`income stays in proportion when Sugar frenzy ${when}`, () => {
        const weatherAt = second => (second >= begins && second < ends ? 3 : 1)
        const namedAt = second => second < from || second >= to
        let checked = 0
        economy(3900, weatherAt, namedAt, (second, stats) => {
            // from the moment everything is known
            if (second < Math.max(to, 3601)) return
            same(shares(stats), calm)
            // and all of it is what the page shows at the moment
            assert.ok(Math.abs(stats.baseCps - 100 * weatherAt(second)) < 1)
            checked++
        })
        assert.ok(checked > 100)
    })
}

test('nothing is averaged while a buff has no name', () => {
    // a Frenzy without one is not what the run earns by itself
    const { stats } = economy(
        400,
        second => (second > 390 ? 7 : 1),
        second => second <= 390
    )
    assert.equal(stats.samples, 391)
    assert.ok(Math.abs(stats.baseCps - 100) < 1e-6)
    assert.ok(Math.abs(stats.cps - 100) < 1e-6)
})

test('the grandma share does not depend on when their tooltip was read', () => {
    const { h } = economy(120)
    h.A.live.readProducts = () => [
        { index: 0, owned: 10 },
        { index: 1, owned: 20 }
    ]
    // read during the hour: 3 each out of 300, and still cached now that it is over
    h.A.catalog.buildingCps = () => 3
    h.A.catalog.buildingShare = () => 0.01
    assert.ok(Math.abs(h.A.income.shares().grandmaShare - 0.2) < 1e-9)
})
