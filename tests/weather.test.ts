//! Measuring income through Sugar frenzy, which triples nearly everything for an hour
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { boot } = require('./harness')
const fx = require('./fixtures')

const START = 1750000000000

//* economy
// a run that earns 100 a second by itself, half of that again by clicking and as much in
// lump sums, saved once a minute. `weatherAt` is what multiplies all of it in a given
// second, and `namedAt` whether the buffs on the page can be told apart by then.
function economy(seconds, weatherAt = (_: number) => 1, namedAt = (_: number) => true) {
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
    }
    return { h, stats: h.A.income.stats(), weather }
}

// what the scorers compare with each other, as shares of production without a buff
const shares = ({ stats }) => ({
    clicks: stats.clickCps / stats.baseCps,
    goldens: stats.goldenCps / stats.baseCps,
    mean: stats.cps / stats.baseCps
})

function same(actual, expected) {
    for (const key of Object.keys(expected))
        assert.ok(
            Math.abs(actual[key] - expected[key]) < 0.02 * expected[key],
            `${key}: ${actual[key]} is not ${expected[key]}`
        )
}

test('clicks, lump sums and production stay in proportion through a Sugar frenzy', () => {
    const calm = shares(economy(900))
    // both in the middle of a minute, so that a save covers some of either weather
    const begins = second => (second > 625 ? 3 : 1)
    const ends = second => (second > 200 && second <= 625 ? 3 : 1)
    for (const weatherAt of [() => 3, begins, ends]) {
        for (const seconds of [660, 900]) {
            const run = economy(seconds, weatherAt)
            same(shares(run), seconds === 900 ? calm : shares(economy(seconds)))
            // and all of it is what the page shows at the moment
            assert.ok(Math.abs(run.stats.baseCps - 100 * run.weather) < 1)
        }
    }
})

test('nothing is averaged while a buff has no name, and the cookies are still counted', () => {
    // the page was opened during the hour, and the pointer was busy for a while
    const namedAt = second => second > 150
    const late = economy(400, () => 3, namedAt)
    assert.equal(late.stats.samples, 250)
    assert.ok(Math.abs(late.stats.baseCps - 300) < 1)
    same(shares(late), shares(economy(400, () => 1, namedAt)))
    // a Frenzy without a name is not what the run earns by itself either
    const frenzy = economy(
        400,
        second => (second > 390 ? 7 : 1),
        second => second <= 390
    )
    assert.ok(Math.abs(frenzy.stats.baseCps - 100) < 1e-6)
    assert.ok(Math.abs(frenzy.stats.cps - 100) < 1e-6)
})

test('a save from before a buff had a name does not count twice', () => {
    // the hour begins well before its buff can be read, with up to two saves in between
    for (const [begins, read] of [
        [625, 670],
        [625, 730],
        [655, 665]
    ]) {
        const namedAt = second => second <= begins || second > read
        // right after the name is known as well, not only once it has averaged out
        for (const seconds of [read + 5, 1200]) {
            const run = economy(seconds, second => (second > begins ? 3 : 1), namedAt)
            // the same saves are left out of a run without the hour
            same(shares(run), shares(economy(seconds, () => 1, namedAt)))
            assert.ok(Math.abs(run.stats.baseCps - 300) < 1)
        }
    }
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
