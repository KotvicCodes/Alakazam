const { test } = require('node:test')
const assert = require('node:assert')
const { boot } = require('./harness')

const { A } = boot({})
const S = A.strategy
const M = S.milestones

const none = (length = 1000) => Array.from({ length }, () => false)
const upgrades = (...ids) => Array.from({ length: 900 }, (_, id) => ({ bought: ids.includes(id) }))

function store(owned) {
    return Object.keys(A.data.buildings.BASE_PRODUCTION).map((name, index) => ({
        index,
        name,
        owned: Array.isArray(owned) ? owned[index] : owned,
        price: 1000,
        perUnitCps: 1,
        baseCps: 1,
        affordable: true
    }))
}

test('an achievement is worth nothing without kittens and more with each one', () => {
    assert.equal(M.milkGain(upgrades(), none()), 0)
    // the first glass: 4% of Kitten helpers' tenth
    assert.ok(Math.abs(M.milkGain(upgrades(31), none()) - 0.004) < 1e-12)
    assert.ok(M.milkGain(upgrades(31, 32), none()) > M.milkGain(upgrades(31), none()))
})

test('shadow achievements add no milk', () => {
    const won = none()
    won[78] = true
    assert.equal(M.milkGain(upgrades(31), won), M.milkGain(upgrades(31), none()))
    won[40] = true
    assert.ok(M.milkGain(upgrades(31), won) < M.milkGain(upgrades(31), none()))
})

test('a tier is priced with the buildings and the upgrade it takes to get there', () => {
    const farm = { index: 2, name: 'Farm', owned: 24, price: 1.15 ** 24, perUnitCps: 10, baseCps: 8 }
    const goals = M.goals({
        buildings: [farm],
        cps: 1e6,
        upgrades: upgrades(),
        achievements: none()
    })
    const [tier] = goals
    assert.deepEqual({ ...tier.needs }, { 2: 25 })
    // one more farm, then an upgrade at five hundred times the first farm's price
    assert.ok(Math.abs(tier.cost - (farm.price + 500)) < 1e-6)
    // the new farm itself, and all twenty five doubled
    assert.equal(tier.gain, 10 + 250)
})

test('a set across the store counts only what is missing', () => {
    const buildings = store(100)
    buildings[7].owned = 98
    const goals = M.goals({ buildings, cps: 1e12, upgrades: upgrades(31), achievements: none() })
    const goal = goals.find(g => g.name === 'Centennial')
    assert.deepEqual({ ...goal.needs }, { 7: 100 })
    assert.ok(Math.abs(goal.cost - (1e29 + S.sumPrice(1000, 2))) / goal.cost < 1e-9)
    assert.ok(goal.gain > 1e11)
    // and nothing that is already won
    const won = none()
    won[91] = true
    assert.equal(
        M.goals({ buildings, cps: 1e12, upgrades: upgrades(31), achievements: won }).some(
            g => g.name === 'Centennial'
        ),
        false
    )
})

test('a store that is still partly hidden has no sets', () => {
    const goals = M.goals({
        buildings: store(100).slice(0, 12),
        cps: 1e12,
        upgrades: upgrades(31),
        achievements: none()
    })
    assert.equal(
        goals.some(g => /entennial|everything|Base 10|Mathem/.test(g.name)),
        false
    )
})

test('a building on the way to something good goes ahead of a slightly better plain one', () => {
    const view = {
        cps: 1e5,
        cookies: 1e9,
        upgrades: [],
        buildings: [
            {
                index: 2,
                name: 'Farm',
                owned: 30,
                price: 1000,
                perUnitCps: 10,
                baseCps: 8,
                affordable: true
            },
            {
                index: 3,
                name: 'Mine',
                owned: 49,
                price: 1200,
                perUnitCps: 10,
                baseCps: 47,
                affordable: true
            }
        ],
        won: none(),
        owned: upgrades(31)
    }
    const decision = S.decide(view)
    assert.equal(decision.target.name, 'Mine')
    assert.match(decision.reason, /towards number 50/)
    // the same store with nothing left to win at fifty picks the cheaper farm
    const plain = S.rankBuildings(view.buildings, [])
    assert.equal(plain[0].name, 'Farm')
    assert.equal(plain[0].goal, null)
})

test('a batch covers what the milestone still needs and no more', () => {
    const goal = { name: 'Centennial', needs: { 5: 100 }, payback: 50 }
    const best = { index: 5, owned: 90, price: 1000, scoredCps: 1, payback: 50, goal }
    assert.equal(S.chooseAmount(best, 60, 25000), 10)
    assert.equal(S.chooseAmount({ ...best, owned: 95 }, 60, 25000), 1)
})

test('without a readable save the flat tier discount still applies', () => {
    const [farm] = S.rankBuildings([{ index: 2, name: 'Farm', owned: 24, price: 1000, perUnitCps: 1 }])
    assert.equal(farm.payback, 670)
    assert.equal(farm.goal, undefined)
})
