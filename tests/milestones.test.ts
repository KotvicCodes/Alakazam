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
    // one more farm, then an upgrade at five hundred times what the first farm costs
    // before discounts, whatever the store asks for the next one
    assert.ok(Math.abs(tier.cost - (farm.price + 500 * 1100)) < 1e-6)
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

const farms = (owned, bought, extra = {}) =>
    M.goals({
        buildings: [{ index: 2, name: 'Farm', owned, price: 1000, perUnitCps: 10, baseCps: 8 }],
        cps: 1e6,
        upgrades: upgrades(...bought),
        // every farm achievement is won
        achievements: none().map(() => true),
        ...extra
    })

test('an upgrade that outlived its buildings is not a reason to buy them back', () => {
    // 24 farms, and the tier at 25 is theirs already: the next one is at 50
    assert.deepEqual({ ...farms(24, [])[0].needs }, { 2: 25 })
    assert.deepEqual({ ...farms(24, [12])[0].needs }, { 2: 50 })
    assert.equal(farms(24, A.data.milestones.TIER_UPGRADES[2]).length, 0)
})

test('an unshackled tier is worth more, except while born again', () => {
    const gain = (bought, extra?) => farms(24, bought, extra)[0].gain - 10
    assert.equal(gain([]), 250)
    assert.equal(gain([770]), 250)
    assert.ok(Math.abs(gain([770, 789]) - 250 * 2.8) < 1e-9)
    assert.equal(gain([770, 789], { ascensionMode: 1 }), 250)
})

test('fingers are worth what the rest of the store makes of them', () => {
    const cursors = (owned, others, bought, extra = {}) =>
        M.goals({
            buildings: [
                { index: 0, owned, price: 1000, perUnitCps: 0.8, baseCps: 0.1 },
                { index: 2, owned: others, price: 1000, perUnitCps: 1, baseCps: 8 }
            ],
            cps: 1e6,
            upgrades: upgrades(...bought, ...A.data.milestones.TIER_UPGRADES[2]),
            achievements: none().map(() => true),
            ...extra
        })[0]
    // nothing but cursors: Million fingers would multiply nothing
    assert.equal(cursors(49, 0, [0, 1, 2, 3]), undefined)
    // 0.8 of its own and 0.2 from two farms, so five times the fingers adds 0.8 to 1
    assert.ok(Math.abs(cursors(49, 2, [0, 1, 2, 3]).gain - (0.8 + 50 * 0.8 * 0.8)) < 1e-9)
    // and as much to every click
    const clicked = cursors(49, 2, [0, 1, 2, 3], { clicksPerSecond: 10 })
    assert.ok(Math.abs(clicked.gain - cursors(49, 2, [0, 1, 2, 3]).gain - 10 * 0.8) < 1e-9)
    // the early ones double a cursor
    assert.deepEqual({ ...cursors(9, 0, [0, 1]).needs }, { 0: 10 })
    assert.ok(Math.abs(cursors(9, 0, [0, 1]).gain - (0.8 + 10 * 0.8)) < 1e-9)
})

test('what goes past the milestone is not paid for by it', () => {
    const goal = { name: 'Centennial', needs: { 5: 100 }, payback: 50 }
    const spent = []
    const { reserve } = S
    const { worthSpending } = reserve
    reserve.worthSpending = (_, __, price, gain) => {
        spent.push([price, gain])
        return false
    }
    try {
        const pick = { index: 5, name: 'Bank', owned: 90, price: 1000, perUnitCps: 1, affordable: true }
        const { goals } = M
        M.goals = () => [goal]
        try {
            S.decide({
                cps: 1e5,
                cookies: 1e12,
                upgrades: [],
                buildings: [pick],
                won: none(),
                owned: upgrades(),
                reserve: { baseCps: 1e5 }
            })
        } finally {
            M.goals = goals
        }
    } finally {
        reserve.worthSpending = worthSpending
    }
    const gains = new Map(spent.map(([price, gain]) => [Math.round(price), gain]))
    const towards = S.sumPrice(1000, 10) / 50
    assert.ok(Math.abs(gains.get(Math.round(S.sumPrice(1000, 100))) - (towards + 90)) < 1e-6)
    assert.ok(Math.abs(gains.get(Math.round(S.sumPrice(1000, 10))) - towards) < 1e-6)
})

test('the first cursor is a goal while clicks are all there is', () => {
    const first = extra =>
        M.goals({
            buildings: [{ index: 0, owned: 0, price: 15, perUnitCps: NaN, baseCps: 0.1 }],
            cps: 0,
            clicksPerSecond: 5,
            upgrades: upgrades(),
            achievements: none().map(() => true),
            ...extra
        })
    const [goal] = first({ effectiveCps: 5 })
    assert.deepEqual({ ...goal.needs }, { 0: 1 })
    assert.equal(goal.cost, 15 + 100 + 500)
    // two doublings, on the cursor and on every click
    assert.ok(Math.abs(goal.gain - (0.1 + 0.3 + 5 * 3)) < 1e-9)
    assert.equal(first({ effectiveCps: 0 }).length, 0)
})

test('Five-finger discount counts the cursors there will be', () => {
    const cost = (index, owned, bought) =>
        M.goals({
            buildings: [
                { index, owned, price: 1e-9, perUnitCps: 1, baseCps: 1 },
                // something for the fingers to count, and not on sale itself
                { index: 5, owned: 50, price: 0 }
            ],
            cps: 1e6,
            upgrades: upgrades(...bought),
            achievements: none().map(() => true)
        })[0].cost
    const near = (a, b) => assert.ok(Math.abs(a / b - 1) < 1e-6, `${a} is not ${b}`)
    near(cost(0, 199, [0, 1, 2, 3, 4, 5, 6, 368]), 1e10 * 0.99 ** 2)
    near(cost(2, 24, [368]), 500 * 1100)
    // a whole store of a hundred each has a hundred cursors in it
    const biscuit = bought =>
        M.goals({
            buildings: store(99).map(b => ({ ...b, price: 1e-9 })),
            cps: 1e6,
            upgrades: upgrades(...bought),
            achievements: none()
        }).find(g => g.name === 'Centennial').cost
    near(biscuit([368]), 1e29 * 0.99)
})

test('a kitten in the store is priced on the milk there is, in any language', () => {
    const { A } = boot({})
    const won = Array.from({ length: 100 }, (_, id) => id < 50)
    const view = { cps: 1000, buildings: [], owned: upgrades(), won }
    const price = (key, more = {}) =>
        A.strategy.upgradeDeltaCps({ key, description: 'Du bekommst mehr CpS' }, { ...view, ...more })
    // two glasses of milk at a tenth each
    assert.ok(Math.abs(price('id:31') - 200) < 1e-9, `got ${price('id:31')}`)
    assert.ok(price('id:187') > price('id:31'), 'later kittens make more of it')
    assert.ok(price('id:31', { auras: [1, 0], dragonLevel: 27 }) > price('id:31'))
    assert.ok(Number.isNaN(price('id:7')), 'and nothing else is a kitten')
    assert.ok(Number.isNaN(price('id:31', { won: null })), 'no save, no claim')
})
