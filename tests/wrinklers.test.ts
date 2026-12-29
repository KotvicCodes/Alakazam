const test = require('node:test')
const assert = require('node:assert/strict')
const { boot } = require('./harness.ts')

test('a set takes in the square of its size', async () => {
    const { A } = await boot()
    const { wrinklerIncome } = A.income
    // ten wither half, so 500 on screen means 1000 made
    assert.ok(Math.abs(wrinklerIncome(500, 10) - 5500) < 1e-6)
    assert.equal(wrinklerIncome(500, 0), 0)
    assert.equal(wrinklerIncome(0, 10), 0)
})
