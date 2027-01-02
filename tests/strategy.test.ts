const { test } = require('node:test')
const assert = require('node:assert')
const { boot } = require('./harness')

const { A } = boot({})
const S = A.strategy

function view(extra?: any) {
    return {
        cps: 1000,
        cookies: 1e6,
        buildings: [
            { name: 'Cursor', owned: 100, price: 1000, perUnitCps: 0.5, baseCps: 0.1, affordable: true },
            { name: 'Grandma', owned: 50, price: 5000, perUnitCps: 4, baseCps: 1, affordable: true },
            { name: 'Farm', owned: 24, price: 20000, perUnitCps: 20, baseCps: 8, affordable: true }
        ],
        upgrades: [],
        ...extra
    }
}

test('payback is price over added production', () => {
    assert.equal(S.paybackSeconds(100, 10), 10)
    assert.equal(S.paybackSeconds(100, 0), Infinity)
    assert.equal(S.paybackSeconds(100, -1), Infinity)
    assert.equal(S.paybackSeconds(NaN, 10), Infinity)
})

test('sumPrice follows the 15% geometric series', () => {
    assert.equal(S.sumPrice(100, 1), 100)
    // 100 + 115 = 215
    assert.ok(Math.abs(S.sumPrice(100, 2) - 215) < 0.001)
    // closed form matches summing unit by unit
    let manual = 0
    for (let i = 0; i < 25; i++) manual += 100 * Math.pow(1.15, i)
    assert.ok(Math.abs(S.sumPrice(100, 25) - manual) < 0.001)
    assert.equal(S.sumPrice(100, 0), Infinity)
})

test('reads a doubling upgrade as the line it doubles', () => {
    const delta = S.upgradeDeltaCps({ description: 'Cursors are twice as efficient.' }, view())
    // 100 cursors at 0.5 each, doubled, adds another 50
    assert.equal(delta, 50)
})

test('reads a multiplier upgrade', () => {
    const delta = S.upgradeDeltaCps({ description: 'Grandmas are 4 times as efficient.' }, view())
    assert.equal(delta, 600)
})

test('reads a percentage upgrade against the right building', () => {
    const delta = S.upgradeDeltaCps({ description: 'Farms are 5% more efficient' }, view())
    assert.equal(delta, 24)
})

test('reads a global production percentage', () => {
    const delta = S.upgradeDeltaCps({ description: 'Cookie production multiplier +10%' }, view())
    assert.equal(delta, 100)
})

test('returns NaN for an effect it cannot read', () => {
    assert.ok(Number.isNaN(S.upgradeDeltaCps({ description: 'Unlocks something inscrutable' }, view())))
    assert.ok(Number.isNaN(S.upgradeDeltaCps({ description: '' }, view())))
})

test('an unreadable upgrade is marked unmeasured rather than guessed at', () => {
    const scored = S.scoreUpgrades(
        view({
            upgrades: [
                {
                    name: 'Mystery',
                    price: 900000,
                    kind: 'buy',
                    affordable: true,
                    description: 'who knows'
                }
            ]
        })
    )
    assert.equal(scored[0].measured, false)
    assert.equal(scored[0].payback, Infinity)
    assert.ok(Number.isNaN(scored[0].deltaCps))
})

test('a measured upgrade reports its real payback', () => {
    const scored = S.scoreUpgrades(
        view({
            upgrades: [
                {
                    name: 'Twice',
                    price: 5000,
                    kind: 'buy',
                    affordable: true,
                    description: 'Cursors are twice as efficient.'
                }
            ]
        })
    )
    assert.equal(scored[0].measured, true)
    assert.equal(scored[0].payback, 100)
})

test('upgrades are ordered cheapest first, so the drain loop works through them', () => {
    const scored = S.scoreUpgrades(
        view({
            upgrades: [
                { name: 'Dear', price: 9000, kind: 'buy', affordable: true, description: 'x' },
                { name: 'Cheap', price: 50, kind: 'buy', affordable: true, description: 'x' },
                { name: 'Middling', price: 500, kind: 'buy', affordable: true, description: 'x' }
            ]
        })
    )
    assert.deepEqual(
        scored.map(u => u.name),
        ['Cheap', 'Middling', 'Dear']
    )
})

test('skips upgrades classified as toggles', () => {
    const scored = S.scoreUpgrades(
        view({ upgrades: [{ name: 'Elder Pledge', price: 1, kind: 'skip', affordable: true }] })
    )
    assert.equal(scored.length, 0)
})

test('an affordable upgrade is always taken ahead of a building', () => {
    const decision = S.decide(
        view({
            upgrades: [
                { name: 'Unreadable', price: 500, kind: 'buy', affordable: true, description: 'unclear' }
            ]
        })
    )
    assert.equal(decision.action, 'buyUpgrade')
    assert.match(decision.reason, /Unreadable/)
    // the reason names what is being bought; how good a deal it is rides on its
    // own field, so the panel can give each of them a row
    assert.equal(decision.measured, false)
    assert.equal(decision.payback, Infinity)
})

test('a decision carries its payback as a number, not inside the sentence', () => {
    const decision = S.decide(view({}))
    assert.equal(decision.action, 'buyBuilding')
    assert.ok(Number.isFinite(decision.payback), 'payback should be a number')
    assert.equal(
        /\d/.test(decision.reason.replace(/x\d+/, '')),
        false,
        `the reason should hold no figures: "${decision.reason}"`
    )
})

test('an upgrade Alakazam cannot afford does not block a building', () => {
    const decision = S.decide(
        view({
            upgrades: [
                { name: 'Dear', price: 5e9, kind: 'buy', affordable: false, description: 'unclear' }
            ]
        })
    )
    assert.equal(decision.action, 'buyBuilding')
})

test('the same upgrade is judged the same way at every production level', () => {
    // regression: the old scorer assumed an unreadable upgrade gave a few percent
    // of current CpS, so this exact upgrade was refused at 1 CpS and snapped up at
    // 1000. Production growing is not a reason to change your mind about a price.
    const upgrade = {
        name: 'Thousand fingers',
        price: 100,
        kind: 'buy',
        affordable: true,
        description: 'the mouse gains more'
    }
    for (const cps of [0.1, 1, 10, 1000, 1e6]) {
        const decision = S.decide(view({ cps, upgrades: [upgrade] }))
        assert.equal(decision.action, 'buyUpgrade', `should still buy at ${cps} cps`)
    }
})

test('detects crossing a tier boundary', () => {
    assert.equal(S.crossesThreshold(24, 1), true)
    assert.equal(S.crossesThreshold(26, 1), false)
    assert.equal(S.crossesThreshold(24, 10), true)
    assert.equal(S.crossesThreshold(99, 1), true)
    assert.equal(S.crossesThreshold(NaN, 1), false)
})

test('a tier-crossing building is preferred over its raw payback', () => {
    const ranked = S.rankBuildings(view().buildings)
    const farm = ranked.find(b => b.name === 'Farm')
    // raw payback is 20000/20 = 1000s; the discount for reaching 25 puts it first
    assert.equal(farm.crossesThreshold, true)
    assert.ok(farm.payback < 1000)
    assert.equal(ranked[0].name, 'Farm')
})

test('chooseAmount buys one when the runner-up is close behind', () => {
    // owned is past every tier boundary and the bank is small, so neither the
    // threshold rule nor the surplus rule applies and only efficiency is left
    const best = { price: 1000, scoredCps: 1, owned: 600 }
    assert.equal(S.chooseAmount(best, 1001, 200000), 1)
})

test('the tier rule outranks the efficiency rule', () => {
    // efficiency alone would say one, but ten reaches the boundary at 10
    const best = { price: 1000, scoredCps: 1, owned: 5 }
    assert.equal(S.chooseAmount(best, 1001, 200000), 10)
})

test('chooseAmount takes a batch when the bank dwarfs it', () => {
    const best = { price: 100, scoredCps: 1, owned: 5 }
    // ten costs about 2030, a rounding error against this bank
    assert.equal(S.chooseAmount(best, 101, 1e7), 10)
})

test('chooseAmount never exceeds what is affordable', () => {
    const best = { price: 100, scoredCps: 1, owned: 5 }
    assert.equal(S.chooseAmount(best, Infinity, 150), 1)
})

test('chooseAmount reaches for a tier boundary', () => {
    const best = { price: 100, scoredCps: 1, owned: 20 }
    assert.equal(S.chooseAmount(best, 101, 1e6), 10)
})

test('chooseAmount refuses to guess without a production figure', () => {
    assert.equal(S.chooseAmount({ price: 100, scoredCps: NaN, owned: 0 }, 500, 1e9), 1)
})

test('waits rather than buying a worse building', () => {
    const v = view()
    v.buildings = v.buildings.map(b => ({ ...b, affordable: false }))
    const decision = S.decide(v)
    assert.equal(decision.action, 'wait')
    assert.equal(decision.amount, 0)
})

test('a target that is out of reach does not keep the store waiting', () => {
    // The cursor line has the best payback and has climbed out of reach, which is what
    // happens to it in every long run: its price grows 15% per cursor. The engine once
    // sat here for hours announcing "saving for Cursor" while the shelf was full of
    // buildings it could buy outright.
    const v = view({ cps: 1000, cookies: 1e6 })
    v.buildings = [
        // the best payback on the board, and thoroughly out of reach
        { name: 'Cursor', owned: 700, price: 1e12, perUnitCps: 1e10, baseCps: 0.1, affordable: false },
        { name: 'Grandma', owned: 50, price: 5000, perUnitCps: 4, baseCps: 1, affordable: true }
    ]
    const decision = S.decide(v)
    assert.equal(decision.action, 'buyBuilding')
    assert.equal(decision.target.name, 'Grandma')
})

const twice = (name, price, more = {}) => ({
    name: `${name} twice`,
    price,
    kind: 'buy',
    affordable: false,
    description: `${name}s are twice as efficient.`,
    ...more
})

test('saves for an upgrade that pays sooner than anything the bank covers', () => {
    // Buildings are always on sale. Bought whenever the bank covered one, they kept an
    // upgrade that earns itself back in minutes out of reach for good.
    const v = view({ cps: 1000, cookies: 30000, upgrades: [twice('Farm', 40000)] })
    v.buildings = [
        { name: 'Grandma', owned: 50, price: 20000, perUnitCps: 4, baseCps: 1, affordable: true },
        { name: 'Farm', owned: 26, price: 29000, perUnitCps: 20, baseCps: 8, affordable: true }
    ]
    // the upgrade is 10 s away and pays in 77 s; the farm is here and pays in 1450 s
    const decision = S.decide(v)
    assert.equal(decision.action, 'wait')
    assert.match(decision.reason, /saving for Farm twice/)
    assert.ok(Math.abs(decision.payback - 40000 / 520) < 1e-9)
})

test('while saving, buys what pays for itself before the target could be reached', () => {
    const v = view({ cps: 1000, cookies: 30000, upgrades: [twice('Farm', 1e6)] })
    v.buildings = [
        { name: 'Farm', owned: 500, price: 1e9, perUnitCps: 20, baseCps: 8, affordable: false },
        // 970 seconds to go, and this one is paid back in 800 and then helps
        { name: 'Grandma', owned: 26, price: 8000, perUnitCps: 10, baseCps: 1, affordable: true }
    ]
    const decision = S.decide(v)
    assert.equal(decision.action, 'buyBuilding')
    assert.equal(decision.target.name, 'Grandma')
    // and one that would only push it back is left alone
    v.buildings[1].price = 11000
    assert.equal(S.decide(v).action, 'wait')
})

test('a batch stops where saving for something else becomes the better plan', () => {
    // The upgrade is 500 s away and pays in 790 s. A grandma pays in 800 s and is bought on
    // the way, but the fourth would already pay back later than the upgrade would.
    const v = view({ cps: 1000, cookies: 200000, upgrades: [twice('Farm', 700000)] })
    v.buildings = [
        { name: 'Grandma', owned: 26, price: 8000, perUnitCps: 10, baseCps: 1, affordable: true },
        { name: 'Farm', owned: 89, price: 1e9, perUnitCps: 10, baseCps: 8, affordable: false }
    ]
    const decision = S.decide(v)
    assert.equal(decision.target.name, 'Grandma')
    assert.equal(decision.amount, 1)
    // without it the bank goes to grandmas ten at a time
    assert.equal(S.decide({ ...v, upgrades: [] }).amount, 10)
})

test('a batch does not run past the point where it makes an upgrade worth more', () => {
    // With eleven farms the upgrade pays back in 648 s, and ten farms in a row would each
    // be quicker than that. But with eighteen it does in 396 s, and then it goes first.
    const upgrade = name => twice(name, 57000, { affordable: true })
    const v = view({ cps: 1000, cookies: 70000, upgrades: [upgrade('Farm')] })
    v.buildings = [{ name: 'Farm', owned: 11, price: 1265, perUnitCps: 8, baseCps: 8, affordable: true }]
    assert.equal(S.decide(v).target.name, 'Farm')
    assert.equal(S.decide(v).amount, 1)
    // an upgrade for something else stays what it is, and so does the batch
    v.buildings.push({
        name: 'Mine',
        owned: 11,
        price: 1e9,
        perUnitCps: 8,
        baseCps: 8,
        affordable: false
    })
    v.upgrades = [upgrade('Mine')]
    assert.equal(S.decide(v).amount, 10)
})

test('nor does a tier within reach make it, without a save to price the tier on', () => {
    // ten more cross the first tier, but after four of them the upgrade goes first
    const v = view({ cps: 1000, cookies: 30000, upgrades: [twice('Farm', 11000, { affordable: true })] })
    v.buildings = [{ name: 'Farm', owned: 1, price: 1265, perUnitCps: 8, baseCps: 8, affordable: true }]
    assert.equal(S.decide(v).target.name, 'Farm')
    assert.equal(S.decide(v).amount, 1)
    assert.equal(S.decide({ ...v, upgrades: [] }).amount, 10)
})

test('only clicks that are a share of production gain from more golden cookies', () => {
    const owned = (...ids) => Array.from({ length: 900 }, (_, id) => ({ id, bought: ids.includes(id) }))
    const lucky = { key: 'id:52', description: 'Golden cookies appear twice as often.' }
    const gain = (clickCps, ...ids) => {
        const upgrades = owned(...ids)
        const reserve = A.strategy.reserve.model({ upgrades, baseCps: 1000 })
        const v = { cookies: 0, clicksPerSecond: 10, clickCps, owned: upgrades, reserve }
        return S.upgradeDeltaCps(lucky, view(v))
    }
    const plain = gain(0)
    assert.ok(plain > 0)
    assert.equal(gain(5000), plain, 'the base click and the fingers stay as they are in a Frenzy')
    // two mouse upgrades and ten clicks a second make a fifth of production
    assert.ok(Math.abs(gain(5000, 75, 76) / plain - 1.2) < 1e-9)
    assert.ok(Math.abs(gain(100, 75, 76) / plain - 1.1) < 1e-9, 'never more than was measured')
})

test('never saves for an upgrade that adds nothing', () => {
    const mouse = { name: 'Plastic mouse', key: 'mouse', kind: 'buy', affordable: false, price: 50000 }
    const v = view({
        cps: 1000,
        cookies: 30000,
        clicksPerSecond: 0,
        clickCps: 0,
        upgrades: [{ ...mouse, description: 'Clicking gains +1% of your CpS.' }]
    })
    v.buildings = [
        { name: 'Farm', owned: 26, price: 29000, perUnitCps: 20, baseCps: 8, affordable: true }
    ]
    assert.equal(S.decide(v).target.name, 'Farm')
    // with nothing else on offer there is nothing to wait for
    assert.equal(S.decide({ ...v, buildings: [] }).action, 'none')
    // it does count once somebody clicks, and for next to nothing it is bought anyway
    assert.equal(S.decide({ ...v, clicksPerSecond: 10 }).target.name, 'Plastic mouse')
    const lucky = { ...v.upgrades[0], name: 'Lucky day', key: 'id:52', description: 'More of them.' }
    // no reserve: nobody clicks golden cookies
    assert.equal(S.decide({ ...v, owned: [], reserve: null, upgrades: [lucky] }).target.name, 'Farm')
    const cheap = { ...v.upgrades[0], price: 2500, affordable: true }
    assert.equal(S.decide({ ...v, upgrades: [cheap] }).target.name, 'Plastic mouse')
})

test('a slow upgrade does not jump the queue for being affordable', () => {
    const slow = { ...twice('Cursor', 900000), affordable: true }
    const v = view({ upgrades: [slow] })
    // 50 cookies a second for 900,000, against a farm that pays in 1000 s
    assert.equal(S.decide(v).target.name, 'Farm')
})

test('clicks count towards how soon something can be paid for', () => {
    const v = view({ cps: 10, effectiveCps: 1000, cookies: 30000, upgrades: [twice('Farm', 40000)] })
    v.buildings = [
        { name: 'Farm', owned: 26, price: 20000, perUnitCps: 20, baseCps: 8, affordable: true }
    ]
    assert.equal(S.decide(v).action, 'wait')
    // with nobody clicking the same upgrade is a quarter of an hour away
    assert.equal(S.decide({ ...v, effectiveCps: 10 }).action, 'buyBuilding')
})

test('but it still waits when the target is nearly here', () => {
    // a thousand cookies short at a thousand a second is one second away, and
    // buying something worse first would only push it back
    const v = view({ cps: 1000, cookies: 1e6 })
    v.buildings = [
        { name: 'Farm', owned: 24, price: 1e6 + 1000, perUnitCps: 2000, baseCps: 8, affordable: false },
        { name: 'Grandma', owned: 50, price: 5000, perUnitCps: 4, baseCps: 1, affordable: true }
    ]
    const decision = S.decide(v)
    assert.equal(decision.action, 'wait')
    assert.equal(decision.target.name, 'Farm')
})

test('with nothing coming in, waiting is never the answer', () => {
    // no production means the bank never grows, so a wait would last forever
    const v = view({ cps: 0, effectiveCps: 0, cookies: 1e6 })
    v.buildings = [
        { name: 'Cursor', owned: 700, price: 1e12, perUnitCps: 1e10, baseCps: 0.1, affordable: false },
        { name: 'Grandma', owned: 50, price: 5000, perUnitCps: 4, baseCps: 1, affordable: true }
    ]
    assert.equal(S.decide(v).action, 'buyBuilding')
})

test('nothing affordable at all is still a wait', () => {
    const v = view({ cps: 1000, cookies: 10 })
    v.buildings = v.buildings.map(b => ({ ...b, affordable: false }))
    assert.equal(S.decide(v).action, 'wait')
})

test('reports nothing scorable when there is nothing to score', () => {
    const decision = S.decide({ cps: 0, cookies: 0, buildings: [], upgrades: [] })
    assert.equal(decision.action, 'none')
})

test('clicking upgrades are valued from the measured click rate', () => {
    const clicky = view({ cps: 1000, clicksPerSecond: 3.3, clickCps: 660 })
    // 1% of 1000 CpS per click, 3.3 clicks a second
    assert.ok(
        Math.abs(S.upgradeDeltaCps({ description: 'Clicking gains +1% of your CpS.' }, clicky) - 33) <
            0.001
    )
    // 174 non-cursor buildings owned in the fixture (50 grandmas + 24 farms)
    assert.ok(
        Math.abs(
            S.upgradeDeltaCps(
                {
                    description:
                        'The mouse and cursors gain +0.1 cookies for each non-cursor object owned.'
                },
                clicky
            ) -
                3.3 * 0.1 * 74
        ) < 0.001
    )
})

test('clicking upgrades have zero click value when nothing is clicking', () => {
    const idle = view({ clicksPerSecond: 0, clickCps: 0 })
    assert.equal(S.upgradeDeltaCps({ description: 'Clicking gains +1% of your CpS.' }, idle), 0)
})

test('normalises irregular plural Factories and Clone building names', () => {
    const v = view({
        buildings: [
            {
                name: 'Factory',
                owned: 10,
                price: 130000,
                perUnitCps: 260,
                baseCps: 260,
                affordable: true
            },
            { name: 'You', owned: 5, price: 5e26, perUnitCps: 1000, baseCps: 1000, affordable: true }
        ]
    })
    assert.equal(S.upgradeDeltaCps({ description: 'Factories are twice as efficient.' }, v), 2600)
    assert.equal(S.upgradeDeltaCps({ description: 'Clones are twice as efficient.' }, v), 5000)
})

test('mouse/cursor doubling does not infer additive bonuses from production size', () => {
    const description = 'The mouse and cursors are twice as efficient.'
    // Ambidextrous with two prior doublings and Thousand fingers: current
    // production is 12.5 CpS, but the upgrade adds only 10 CpS.
    const additive = view({
        clickCps: 0,
        buildings: [
            { name: 'Cursor', owned: 25, perUnitCps: 0.5, baseCps: 0.1 },
            { name: 'Grandma', owned: 1, perUnitCps: 1, baseCps: 1 }
        ],
        upgrades: [{ description, price: 10000, kind: 'buy', affordable: true }]
    })
    assert.ok(Number.isNaN(S.upgradeDeltaCps({ description }, additive)))
    assert.equal(S.scoreUpgrades(additive)[0].measured, false)
    assert.equal(S.scoreUpgrades(additive)[0].payback, Infinity)

    // A global 20x multiplier can exceed the old cutoff without any finger
    // bonus. Neither this total nor measured click CpS identifies base terms.
    const multiplied = view({
        clickCps: 5,
        buildings: [{ name: 'Cursor', owned: 1, perUnitCps: 2, baseCps: 0.1 }]
    })
    assert.ok(Number.isNaN(S.upgradeDeltaCps({ description }, multiplied)))
})

test('scores the actual catalog tooltip with its heading and upgrade tags', () => {
    const description =
        'Farmer grandmas\nUpgrade\n55,000\nGrandmas are twice as efficient. Farms gain +1% CpS per grandma.\nA nice farmer to grow more cookies.'
    assert.equal(S.upgradeDeltaCps({ description }, view()), 440)
    const factory = 'Sturdier conveyor belts\nUpgrade\n1.3 million\nFactories are twice as efficient.'
    assert.equal(
        S.upgradeDeltaCps(
            { description: factory },
            view({ buildings: [{ name: 'Factory', owned: 10, perUnitCps: 260 }] })
        ),
        2600
    )
})

test('grandma synergy upgrades include both grandma doubling and target building bonus', () => {
    // 50 grandmas at 4 CpS = 200; 24 farms at 20 CpS = 480, +1% per grandma (+50%) = 240
    const delta = S.upgradeDeltaCps(
        { description: 'Grandmas are twice as efficient. Farms gain +1% CpS per grandma.' },
        view()
    )
    assert.equal(delta, 440)
})
