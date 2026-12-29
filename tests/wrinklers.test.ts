const test = require('node:test')
const assert = require('node:assert/strict')
const { boot } = require('./harness.ts')

test('the look of a slot follows its green to red ratio', async () => {
    const { A } = await boot()
    const { lookOf } = A.act.wrinklers
    // the extremes measured in Cookie Clicker 2.058
    assert.deepEqual([0.486, 0.597].map(lookOf), ['normal', 'normal'])
    assert.deepEqual([0.76, 0.874].map(lookOf), ['shiny', 'shiny'])
    assert.deepEqual([1, NaN].map(lookOf), ['empty', 'empty'])
})

test('a wrinkler beside a shiny one is not pressed, around the seam as well', async () => {
    const { A } = await boot()
    const looks = ['normal', 'normal', 'normal', 'empty', 'normal', 'shiny']
    const seen = looks.map((look, id) => ({ id, max: looks.length, look }))
    assert.deepEqual(
        seen.filter(slot => A.act.wrinklers.safeToPress(seen, slot)).map(slot => slot.id),
        [1, 2]
    )
})

test('slots start below the cookie and stand at a fixed distance', async () => {
    const { A } = await boot()
    const cv = { width: 400, height: 1000 }
    const { pointAt } = A.act.wrinklers
    assert.deepEqual({ ...pointAt(cv, 0, 10, 151) }, { x: 200, y: 551 })
    const opposite = pointAt(cv, 5, 10, 151)
    assert.ok(Math.abs(opposite.x - 200) < 1e-9 && Math.abs(opposite.y - 249) < 1e-9)
})

test('faster respawns make for shorter intervals', async () => {
    const { A } = await boot()
    const { respawnSeconds, popInterval } = A.wrinklers
    const bought = (...ids) => Object.fromEntries(ids.map(id => [id, { bought: true }]))
    const plain = respawnSeconds(3, bought())
    assert.ok(Math.abs(plain - (1 / (3e-5 * 30) + 10)) < 1e-6)
    const bait = respawnSeconds(3, bought(292))
    const doormat = respawnSeconds(3, bought(142))
    assert.ok(plain > bait && bait > doormat)
    assert.ok(popInterval(plain) > popInterval(bait) && popInterval(bait) > popInterval(doormat))
})

test('a set takes in the square of its size', async () => {
    const { A } = await boot()
    const { wrinklerIncome } = A.income
    // ten wither half, so 500 on screen means 1000 made
    assert.ok(Math.abs(wrinklerIncome(500, 10) - 5500) < 1e-6)
    assert.equal(wrinklerIncome(500, 0), 0)
    assert.equal(wrinklerIncome(0, 10), 0)
})

test('a collection is only promised when the canvas can be read', async () => {
    const { A } = await boot()
    assert.equal(A.wrinklers.requestCollect(), false)
})
