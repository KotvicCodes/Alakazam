const { test } = require('node:test')
const assert = require('node:assert')
const { report } = require('../scripts/bench/report')

const run = (gained: number, cps = gained) => ({
    player: 'alakazam',
    gained,
    cps,
    prestige: 0,
    ascensions: 0,
    achievements: 0,
    reached: {},
    errors: []
})

function cell(results, name) {
    const [head, , row] = report(results)
        .split('\n')
        .map(line => line.split('|').map(text => text.trim()))
    return row[head.indexOf(name)]
}

test('the middle of several seeds is their geometric mean', () => {
    assert.strictEqual(cell([run(100), run(10000)], 'CpS'), '1000 (100 to 10000)')
})

test('a seed that baked nothing takes the geometric mean to nothing', () => {
    assert.strictEqual(cell([run(0), run(100)], 'Baked since the start'), '0 (0 to 100)')
    assert.strictEqual(cell([run(0), run(0)], 'Baked since the start'), '0 (0 to 0)')
})

test('a seed below one cookie a second still counts', () => {
    assert.strictEqual(cell([run(0.25), run(400)], 'CpS'), '10 (0 to 400)')
})
