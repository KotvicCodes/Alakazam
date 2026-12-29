const { test } = require('node:test')
const assert = require('node:assert')
const { boot } = require('./harness')

const { A } = boot({})
const S = A.strategy.seasons
const { SEASONS } = A.data.seasons

// a late run that owns nothing seasonal and could go anywhere
function state(extra: Record<string, any> = {}, owned: number[] = []) {
    return {
        season: '',
        seasonUses: 0,
        santaLevel: 14,
        earned: 1e40,
        bank: 1e38,
        cps: 1e30,
        golden: true,
        wrinklers: true,
        available: { christmas: true, valentines: true, easter: true, halloween: true },
        upgrades: Array.from({ length: 900 }, (_, id) => ({
            unlocked: owned.includes(id),
            bought: owned.includes(id)
        })),
        ...extra
    }
}
const all = (...names) => names.flatMap(name => [...SEASONS[name].drops])
const next = (...args) => S.choose(state(...args))?.season ?? null

test('seasons are visited quickest first, ending at home', () => {
    assert.equal(next(), 'valentines')
    assert.equal(next({ season: 'valentines' }, all('valentines')), 'christmas')
    assert.equal(next({ season: 'christmas' }, all('valentines', 'christmas')), 'easter')
    assert.equal(next({ season: 'easter' }, all('valentines', 'christmas', 'easter')), 'halloween')
    const everything = all('valentines', 'christmas', 'easter', 'halloween')
    assert.equal(next({ season: 'halloween' }, everything), 'christmas')
    assert.equal(next({ season: 'christmas' }, everything), null)
})

test('a season is not left while it still has something', () => {
    for (const season of Object.keys(SEASONS)) assert.equal(next({ season }), null)
})

test('a season that cannot give anything is not visited', () => {
    const without = { golden: false, wrinklers: false }
    // golden cookies are off, so neither eggs nor reindeer would be taken
    assert.equal(next(without, all('valentines')), null)
    // the first heart needs fifty thousand cookies baked and ten million banked
    assert.equal(
        next({ earned: 1e9, bank: 5e9, cps: 1 }, all('christmas', 'easter', 'halloween')),
        'valentines'
    )
    assert.equal(S.missing('valentines', state({ earned: 1e4, bank: 1e4 })), 0)
})

test('Santa alone is a reason to stay in Christmas', () => {
    const s = state({ season: 'christmas', santaLevel: 3 }, all('christmas'))
    assert.equal(S.missing('christmas', s), 1)
    assert.equal(S.santaCost(0), 1)
    assert.equal(S.santaCost(13), 14 ** 14)
    assert.equal(S.santaCost(14), Infinity)
    assert.equal(S.santaAffordable(13, 1e17), false)
    assert.equal(S.santaAffordable(13, 1e18), true)
})

test('switching stops once it is dear', () => {
    assert.equal(S.switchCost(0, 100).cookies, 1e9 + 6000)
    assert.equal(next({ seasonUses: 10 }), 'valentines')
    assert.equal(next({ seasonUses: 11 }), null)
    // or when it would take most of the bank
    assert.equal(next({ bank: 1.5e9, cps: 1 }), null)
})

test('only biscuits on sale are considered', () => {
    const available = { christmas: true, valentines: false, easter: false, halloween: false }
    assert.equal(next({ available }), 'christmas')
    assert.equal(next({ available: {} }), null)
})
