const { test } = require('node:test')
const assert = require('node:assert/strict')
const { boot } = require('./harness')

const { A } = boot({})
const F = A.strategy.fate

// a seed whose next casts are known, found by looking rather than assumed
function castOf(effect, state: Record<string, any> = {}, from = 0) {
    for (let cast = from; cast < from + 20000; cast++) {
        const s = { seed: 'abcde', cast, buildings: 50, ...state }
        if (F.predict(s).effect === effect) return s
    }
    throw new Error('no cast found for ' + effect)
}

// casts in a row whose outcomes have these grades
function run(...grades) {
    for (let cast = 0; cast < 20000; cast++) {
        const state = { seed: 'abcde', cast, buildings: 50 }
        if (F.forecast(state, grades.length).every((o, i) => F.grade(o.effect) === grades[i]))
            return state
    }
    throw new Error('no run found for ' + grades)
}

const full = { magic: 100, maxMagic: 100, fate: 70, skip: 20 }

test('the generator is the one the game bundles', () => {
    // the first two outputs of the Math.seedrandom in Cookie Clicker 2.058's main.js
    const expected = [
        [0.09656340100126484, 0.39837884390274353],
        [0.23466281071259407, 0.1467953965051997],
        [0.5589512963194095, 0.05719617925348598]
    ]
    const drawn = ['abcde/0', 'abcde/1', 'zyxwv/1234'].map(seed => {
        const roll = F.seeded(seed)
        return [roll(), roll()]
    })
    // strings, because the arrays come from two different realms
    assert.equal(JSON.stringify(drawn), JSON.stringify(expected))
})

test('more cookies on screen and Magic inept make backfires likelier', () => {
    assert.equal(F.failChance({ seed: '', cast: 0 }), 0.15)
    assert.ok(Math.abs(F.failChance({ seed: '', cast: 0, shimmers: 2 }) - 0.45) < 1e-12)
    assert.ok(Math.abs(F.failChance({ seed: '', cast: 0, inept: true }) - 0.75) < 1e-12)
    assert.ok(Math.abs(F.failChance({ seed: '', cast: 0, adept: true }) - 0.015) < 1e-12)
})

test('a combo outcome waits for a buff and is cast the moment one runs', () => {
    const state = castOf('click frenzy')
    assert.equal(F.plan({ state, ...full, combo: false }), 'hold')
    assert.equal(F.plan({ state, ...full, combo: true }), 'fate')
    assert.equal(F.plan({ state, ...full, magic: 60, combo: true }), 'hold')
})

test('a better outcome one spell away is reached with the cheap spell', () => {
    const state = run('useful', 'combo')
    assert.equal(F.plan({ state, ...full, combo: true }), 'skip')
    // but not when that would leave Fate unaffordable
    assert.equal(F.plan({ state, ...full, magic: 85, combo: true }), 'fate')
})

test('magic is kept rather than spent on a poor outcome during a combo', () => {
    const state = run('poor', 'poor')
    assert.equal(F.plan({ state, ...full, magic: 92, combo: true }), 'hold')
    // a full bar stops growing, so then the outcome may as well be cleared
    assert.equal(F.plan({ state, ...full, combo: true }), 'skip')
    const small = { magic: 50, maxMagic: 50, fate: 40, skip: 15 }
    assert.equal(F.plan({ state, ...small, combo: true }), 'skip')
})

test('a full bar moves past poor outcomes, and a small one takes useful ones', () => {
    assert.equal(F.plan({ state: run('poor'), ...full, combo: false }), 'skip')
    assert.equal(F.plan({ state: run('poor'), ...full, magic: 90, combo: false }), 'hold')
    const small = { magic: 50, maxMagic: 50, fate: 40, skip: 15, combo: false }
    assert.equal(F.plan({ state: run('useful'), ...small }), 'fate')
    assert.equal(F.plan({ state: run('poor'), ...small }), 'skip')
})

test('a free sugar lump is never left behind', () => {
    const state = castOf('free sugar lump', { inept: true })
    assert.equal(F.plan({ state, ...full, combo: false }), 'fate')
})
