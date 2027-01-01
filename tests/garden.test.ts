const { test } = require('node:test')
const assert = require('node:assert/strict')
const { boot } = require('./harness')
const { El } = require('./dom')
const fx = require('./fixtures')

// from minigameGarden.js: sprite rows diverge from plant ids after chocoroot.
// the simulator decides rewards from age, independently of Alakazam's reading.
const SPECIES = {
    0: { row: 0, mature: 35 },
    1: { row: 1, mature: 20 },
    2: { row: 2, mature: 55 },
    8: { row: 8, mature: 50 },
    13: { row: 29, mature: 50 },
    21: { row: 18, mature: 85 }
}

async function gardenBoot({
    id = 8,
    age = 1,
    unlocked = [],
    savedEmpty = false,
    cps = 1000
}: Record<string, any> = {}) {
    const h = boot({
        save: fx.save({
            levels: { 2: 9 },
            amounts: { 2: 300 },
            minigames: {
                2: fx.garden({ unlocked, plot: savedEmpty ? [] : [[[id + 1, age]]] })
            }
        }).raw,
        game: { bank: 1e9, cps }
    })
    await h.A.store.ready('t')

    let now = Date.now()
    h.ctx.Date = class extends Date {
        [key: string]: any
        static now() {
            return now
        }
    }
    const live = { id, age, unlocked: new Set(unlocked), harvests: 0, lumps: 0 }
    const tile = new El('div', {
        id: 'gardenTile-0-0',
        class: 'gardenTile',
        style: { display: 'block' }
    })
    const icon = new El('div', { id: 'gardenTileIcon-0-0', class: 'gardenTileIcon' })
    tile.append(icon)
    h.game.doc.body.append(tile)

    for (const [plantId, species] of Object.entries(SPECIES)) {
        const seed = new El('div', {
            id: `gardenSeed-${plantId}`,
            class: `gardenSeed${live.unlocked.has(Number(plantId)) ? '' : ' locked'}`
        })
        seed.append(
            new El('div', {
                class: 'gardenSeedIcon',
                style: { backgroundPosition: `0px ${-species.row * 48}px` }
            })
        )
        h.game.doc.body.append(seed)
    }

    function render() {
        icon.style.display = live.id === null ? 'none' : 'block'
        if (live.id === null) return // the game leaves the old position on empty tiles
        const species = SPECIES[live.id]
        const stage =
            live.age >= species.mature
                ? 4
                : live.age >= species.mature * 0.666
                  ? 3
                  : live.age >= species.mature * 0.333
                    ? 2
                    : 1
        icon.style.backgroundPosition = `${-stage * 48}px ${-species.row * 48}px`
    }
    function replace(plantId, plantAge) {
        live.id = plantId
        live.age = plantAge
        render()
    }
    render()

    // actual hover events populate the catalog's tooltip, including the prose
    // that caused the original bug. The new sprite reader need not hover at all.
    tile.addEventListener('mouseover', () => {
        const stage = -Number.parseInt(icon.style.backgroundPosition) / 48
        h.game.tooltip.innerText =
            `${h.A.data.plants.byId(live.id)?.name || 'Empty tile'}\n` +
            `Stage: ${['bud', 'sprout', 'bloom', 'mature'][stage - 1]}\n` +
            'Mature in about 30 minutes\nHarvest when mature for +30 minutes of CpS.'
    })
    tile.addEventListener('click', () => {
        if (live.id === null) return
        const species = SPECIES[live.id]
        if (live.age >= species.mature) {
            live.unlocked.add(live.id)
            live.harvests++
            if (live.id === 8) {
                h.game.state.bank += Math.min(h.game.state.bank * 0.03, h.game.state.cps * 1800)
            }
            if (live.id === 21) live.lumps++
        }
        replace(null, 0)
    })

    return {
        ...h,
        live,
        tile,
        icon,
        replace,
        tick: () => h.A.registry.get('garden').tick(),
        advance: () => (now += 31000)
    }
}

for (const [stage, age] of <[string, number][]>[
    ['bud', 1],
    ['sprout', 20],
    ['bloom', 40],
    ['bloom near maturity', 49.99]
]) {
    test(`a bakeberry ${stage} survives maturity-related tooltip prose`, async () => {
        const h = await gardenBoot({ age })
        const bank = h.game.state.bank
        await h.tick()
        assert.equal(h.live.id, 8)
        assert.equal(h.live.age, age)
        assert.equal(h.live.harvests, 0)
        assert.equal(h.live.unlocked.has(8), false)
        assert.equal(h.game.state.bank, bank)
        assert.equal(h.tile.events.includes('click'), false)
        assert.equal(h.A.store.get('gardenHarvests', 0), 0)
    })
}

test('a mature target unlocks its seed through a real tile click', async () => {
    const h = await gardenBoot({ id: 2, age: 55 })
    await h.tick()
    assert.equal(h.live.id, null)
    assert.equal(h.live.unlocked.has(2), true)
    assert.equal(h.live.harvests, 1)
    assert.equal(h.tile.events.filter(e => e === 'click').length, 1)
    assert.equal(h.A.store.get('gardenHarvests', 0), 1)
})

test('an already unlocked bakeberry at age 50 pays out on harvest', async () => {
    const h = await gardenBoot({ age: 50, unlocked: [8] })
    const bank = h.game.state.bank
    await h.tick()
    assert.equal(h.live.id, null)
    assert.equal(h.live.harvests, 1)
    assert.equal(h.game.state.bank - bank, 1800000)
})

test('a mature juicy queenbeet uses its actual sprite row and awards a lump', async () => {
    const h = await gardenBoot({ id: 21, age: 85, unlocked: [21] })
    await h.tick()
    assert.equal(h.live.id, null)
    assert.equal(h.live.lumps, 1)
})

test('growth is reread without waiting for a cached immature stage to expire', async () => {
    const h = await gardenBoot()
    for (const age of [1, 20, 40, 49.99]) {
        h.replace(8, age)
        await h.tick()
        assert.equal(h.live.id, 8)
    }
    h.replace(8, 50)
    await h.tick()
    assert.equal(h.live.harvests, 1)
    assert.equal(h.live.unlocked.has(8), true)
})

for (const [description, replacement, age] of [
    ['the same species replanted young', 8, 1],
    ['another mature species', 21, 85],
    ['an empty tile retaining its old sprite position', null, 0]
]) {
    test(`a stale save cannot reuse readiness for ${description}`, async () => {
        const h = await gardenBoot({ age: 50, unlocked: [8] })
        await h.tick()
        assert.equal(h.live.harvests, 1)
        h.replace(replacement, age)
        h.advance() // past the action cooldown, still inside the former stage TTL
        const clicks = h.tile.events.filter(e => e === 'click').length
        await h.tick()
        assert.equal(h.live.id, replacement)
        assert.equal(h.live.harvests, 1)
        assert.equal(h.tile.events.filter(e => e === 'click').length, clicks)
    })
}

for (const [description, change] of <[string, (h: any) => unknown][]>[
    ['missing stage', h => (h.icon.style.backgroundPosition = '')],
    ['unknown stage column', h => (h.icon.style.backgroundPosition = '-240px -384px')],
    ['percentage sprite coordinates', h => (h.icon.style.backgroundPosition = '80% 0%')],
    ['unrecognized species row', h => (h.icon.style.backgroundPosition = '-192px -385px')],
    ['missing seed reference', h => (h.game.doc.getElementById('gardenSeed-8').children = [])],
    ['hidden tile', h => (h.tile.style.display = 'none')],
    ['detached tile', h => (h.tile.isConnected = false)],
    ['icon outside the tile', h => (h.tile.children = [])]
]) {
    test(`${description} defers even when the tooltip says mature`, async () => {
        const h = await gardenBoot({ age: 50 })
        change(h)
        h.game.tooltip.innerText = 'Stage: mature\nClick to harvest.'
        await h.tick()
        assert.equal(h.live.id, 8)
        assert.equal(h.tile.events.includes('click'), false)
    })
}

test('a ripe plant is harvested while the garden is closed', async () => {
    const h = await gardenBoot({ age: 50 })
    h.tile.getBoundingClientRect = () => ({ left: 0, top: 0, width: 0, height: 0 })
    await h.tick()
    assert.equal(h.live.unlocked.has(8), true)
})

test('localized prose needs no interpretation when the live sprite is verified', async () => {
    const h = await gardenBoot({ age: 50 })
    h.game.tooltip.innerText = 'Stade : mûre\nCliquer pour récolter.'
    await h.tick()
    assert.equal(h.live.harvests, 1)
})

test('uninterpretable localized text without a verified sprite defers', async () => {
    const h = await gardenBoot({ age: 50 })
    h.game.tooltip.innerText = 'Stade : mûre\nCliquer pour récolter.'
    h.icon.style.backgroundPosition = ''
    await h.tick()
    assert.equal(h.live.id, 8)
    assert.equal(h.live.harvests, 0)
})

test('planting into a stale saved empty tile cannot unearth a new bud', async () => {
    const h = await gardenBoot({ savedEmpty: true, unlocked: [0, 1] })
    await h.tick()
    assert.equal(h.live.id, 8)
    assert.equal(h.tile.events.includes('click'), false)
})

test('PLOT_LIMITS and isTileUnlocked match farm levels 1 through 9', () => {
    const h = boot({})
    const P = h.A.data.plants
    assert.equal(P.PLOT_LIMITS.length, 9)
    assert.equal(P.isTileUnlocked(2, 2, 0), false)

    const expectedCounts = [4, 6, 9, 12, 16, 20, 25, 30, 36]
    for (let level = 1; level <= 9; level++) {
        let count = 0
        for (let y = 0; y < 6; y++) {
            for (let x = 0; x < 6; x++) {
                if (P.isTileUnlocked(x, y, level)) count++
            }
        }
        assert.equal(count, expectedCounts[level - 1], `farm level ${level}`)

        const levelBoot = boot({
            save: fx.save({
                levels: { 2: level },
                amounts: { 2: 50 },
                minigames: { 2: fx.garden({ unlocked: [0, 1] }) }
            }).raw
        })
        const s = levelBoot.A.garden.state()
        assert.equal(s.plotTiles, expectedCounts[level - 1])
        assert.equal(s.empty.length, expectedCounts[level - 1])
        for (const tile of s.empty) {
            assert.equal(P.isTileUnlocked(tile.x, tile.y, level), true)
        }
        if (level < 8) {
            assert.equal(
                s.empty.some(t => t.x === 0 && t.y === 0),
                false
            )
        }
    }
})

test('plantAt refuses to click a locked tile whose DOM element is hidden', async () => {
    const h = await gardenBoot({ savedEmpty: true, unlocked: [0, 1] })
    h.icon.style.display = 'none'
    h.tile.style.display = 'none'
    assert.equal(h.A.garden.plantAt('bakerWheat', { x: 0, y: 0 }), false)
    assert.equal(h.tile.events.includes('click'), false)
})

test('an immortal plant only blocks a Juicy Queenbeet while its own seed is missing', () => {
    const plants = boot({}).A.data.plants
    const unlocked = plants.PLANTS.flatMap((p, id) =>
        p.key !== 'goldenClover' && p.key !== 'queenbeetLump' ? [id] : []
    )
    const plot = Array.from({ length: 6 }, () => Array.from({ length: 6 }, () => [0, 0]))
    plot[3][3] = [plants.byKey('elderwort').id + 1, 100]
    const h = boot({
        save: fx.save({
            levels: { 2: 3 },
            amounts: { 2: 1 },
            minigames: { 2: fx.garden({ unlocked, plot }) }
        }).raw
    })
    const state = h.A.garden.state()
    assert.equal(state.plotTiles, 9)
    assert.equal(state.empty.length, 8)
    // an elderwort whose seed is logged can be uprooted, which leaves a real 3x3 nursery
    assert.equal(h.A.garden.nextGoal(state).plant.key, 'queenbeetLump')
    // and one that is still wanted stays, so the best that fits around it comes first
    const wanted = { ...state, unlocked: state.unlocked.filter(key => key !== 'elderwort') }
    assert.equal(h.A.garden.nextGoal(wanted).plant.key, 'goldenClover')
})

test('nextGoal targets queenbeetLump when queenbeet is unlocked and 9+ tiles exist', () => {
    const allExceptJuicy = Array.from({ length: 34 }, (_, i) => i).filter(i => i !== 21)

    const smallPlot = boot({
        save: fx.save({
            levels: { 2: 2 },
            amounts: { 2: 300 },
            minigames: { 2: fx.garden({ unlocked: allExceptJuicy }) }
        }).raw
    })
    assert.equal(smallPlot.A.garden.state().plotTiles, 6)
    assert.equal(smallPlot.A.garden.nextGoal(smallPlot.A.garden.state()), null)

    const ringPlot = boot({
        save: fx.save({
            levels: { 2: 3 },
            amounts: { 2: 300 },
            minigames: { 2: fx.garden({ unlocked: allExceptJuicy }) }
        }).raw
    })
    const goal = ringPlot.A.garden.nextGoal(ringPlot.A.garden.state())
    assert.ok(goal)
    assert.equal(goal.plant.key, 'queenbeetLump')
    assert.equal(goal.recipe.parents.length, 8)
})

test('worthHarvesting preserves unlocked mutation parents and harvests them otherwise', async () => {
    const h = await gardenBoot({ id: 8, age: 50, unlocked: [8, 9] })
    const P = h.A.data.plants
    const garden = h.A.garden

    const brownMoldTile = { x: 0, y: 0, plantId: 12, plant: P.byKey('brownMold') }
    const bakeberryTile = { x: 0, y: 0, plantId: 8, plant: P.byKey('bakeberry') }
    const chocorootTile = { x: 0, y: 0, plantId: 9, plant: P.byKey('chocoroot') }

    // chocoroot needs bakerWheat + brownMold: unlocked brownMold is preserved while needed
    const chocorootGoal = { plant: P.byKey('chocoroot'), recipe: P.recipesFor('chocoroot')[0] }
    assert.equal(
        garden.worthHarvesting(brownMoldTile, { unlocked: ['bakerWheat', 'brownMold'] }, chocorootGoal),
        null
    )
    // queenbeet needs bakeberry + chocoroot: both valuable parents stay in the ground
    const queenbeetGoal = { plant: P.byKey('queenbeet'), recipe: P.recipesFor('queenbeet')[0] }
    assert.equal(
        garden.worthHarvesting(bakeberryTile, { unlocked: ['bakeberry', 'chocoroot'] }, queenbeetGoal),
        null
    )
    assert.equal(
        garden.worthHarvesting(chocorootTile, { unlocked: ['bakeberry', 'chocoroot'] }, queenbeetGoal),
        null
    )
    // default goal resolution via nextGoal(s) also preserves active parents
    assert.equal(
        garden.worthHarvesting(bakeberryTile, {
            unlocked: ['bakerWheat', 'thumbcorn', 'bakeberry', 'chocoroot'],
            plotTiles: 36
        }),
        'pays out when harvested'
    )
    assert.equal(
        garden.worthHarvesting(brownMoldTile, {
            unlocked: ['bakerWheat', 'brownMold', 'whiteMildew'],
            plotTiles: 36
        }),
        null
    )

    // when not needed for the current goal, valuable plants and weeds are still harvested
    assert.equal(
        garden.worthHarvesting(bakeberryTile, { unlocked: ['bakeberry'] }, null),
        'pays out when harvested'
    )
    assert.equal(
        garden.worthHarvesting(chocorootTile, { unlocked: ['chocoroot'] }, null),
        'pays out when harvested'
    )
    assert.equal(garden.worthHarvesting(brownMoldTile, { unlocked: ['brownMold'] }, null), 'is a weed')

    // an locked species is always harvested to unlock its seed even if listed as a parent
    assert.equal(
        garden.worthHarvesting(bakeberryTile, { unlocked: ['chocoroot'] }, queenbeetGoal),
        'unlocks its seed'
    )

    // end-to-end tick: mature bakeberry at (0,0) is NOT harvested while queenbeet is the goal
    await h.tick()
    assert.equal(h.live.harvests, 0)
    assert.equal(h.live.id, 8)
})

function fullPlotBoot({
    level = 3,
    unlocked = [0, 1],
    plot = [],
    bank = 1e9
}: Record<string, any> = {}) {
    let currentPlot = Array.from({ length: 6 }, (_, y) =>
        Array.from({ length: 6 }, (_, x) => (plot[y] && plot[y][x] ? [...plot[y][x]] : [0, 0]))
    )
    const makeSave = () =>
        fx.save({
            levels: { 2: level },
            amounts: { 2: 300 },
            minigames: { 2: fx.garden({ unlocked, plot: currentPlot, soil: 4 }) }
        }).raw

    const localStorage = fx.storage({ CookieClickerGame: makeSave() })
    const h = boot({
        localStorage,
        game: { bank, cps: 1000 }
    })

    let now = Date.now()
    h.ctx.Date = class extends Date {
        [key: string]: any
        static now() {
            return now
        }
    }

    const P = h.A.data.plants
    const container = new El('div', { id: 'gardenSeeds' })
    h.game.doc.body.append(container)
    const seedNodes = []
    for (let id = 0; id < P.PLANTS.length; id++) {
        const seed = new El('div', {
            id: `gardenSeed-${id}`,
            class: `gardenSeed${unlocked.includes(id) ? '' : ' locked'}`
        })
        seed.append(
            new El('div', {
                class: 'gardenSeedIcon',
                style: { backgroundPosition: `0px ${-id * 48}px` }
            })
        )
        seed.addEventListener('click', () => {
            if (seed.classList.contains('locked')) return
            const was = seed.classList.contains('on')
            seedNodes.forEach(other => other.classList.remove('on'))
            if (!was) seed.classList.add('on')
        })
        seedNodes.push(seed)
        container.append(seed)
    }

    const planted = []
    for (let y = 0; y < 6; y++) {
        for (let x = 0; x < 6; x++) {
            const isUnlocked = P.isTileUnlocked(x, y, level)
            const [rawId, age] = currentPlot[y][x]
            const tile = new El('div', {
                id: `gardenTile-${x}-${y}`,
                class: 'gardenTile',
                style: { display: isUnlocked ? 'block' : 'none' }
            })
            const icon = new El('div', {
                id: `gardenTileIcon-${x}-${y}`,
                class: 'gardenTileIcon',
                style: {
                    display: rawId > 0 ? 'block' : 'none',
                    backgroundPosition: rawId > 0 ? `-48px ${-(rawId - 1) * 48}px` : '0px 0px'
                }
            })
            tile.append(icon)
            tile.addEventListener('click', () => {
                const active = h.game.doc.querySelector('#gardenSeeds .gardenSeed.on')
                if (!active || !isUnlocked || currentPlot[y][x][0] > 0) return
                const seedId = Number(active.id.replace('gardenSeed-', ''))
                currentPlot[y][x] = [seedId + 1, age || 1]
                icon.style.display = 'block'
                icon.style.backgroundPosition = `-48px ${-seedId * 48}px`
                active.classList.remove('on')
                planted.push({ x, y, key: P.byId(seedId).key })
                localStorage.setItem('CookieClickerGame', makeSave())
            })
            h.game.doc.body.append(tile)
        }
    }

    return {
        ...h,
        planted,
        put: (x, y, id) => {
            currentPlot[y][x] = [id + 1, 1]
            const { style } = h.game.doc.getElementById(`gardenTileIcon-${x}-${y}`)
            style.display = 'block'
            style.backgroundPosition = `-48px ${-id * 48}px`
        },
        grow: async by => {
            for (const tile of currentPlot.flat()) if (tile[0] > 0) tile[1] += by
            localStorage.setItem('CookieClickerGame', makeSave())
            await h.A.registry.get('saveWatch').tick()
        },
        tick: async () => {
            await h.A.registry.get('garden').tick()
            await h.A.registry.get('saveWatch').tick()
        },
        advance: () => (now += 31000)
    }
}

test('tick fills the layout around what is there, then leaves it alone, and keeps empty space', async () => {
    const plot = Array.from({ length: 6 }, () => Array.from({ length: 6 }, () => [0, 0]))
    // bakerWheat (id 0) already planted at (2, 2) on a level-1 (2x2) plot
    plot[2][2] = [1, 10]
    const h = fullPlotBoot({ level: 1, unlocked: [0, 1], plot })
    await h.A.store.ready('t')

    await h.tick()
    assert.equal(h.planted.length, 1)
    assert.equal(h.planted[0].key, 'thumbcorn')
    assert.ok(
        Math.abs(h.planted[0].x - 2) <= 1 && Math.abs(h.planted[0].y - 2) <= 1,
        'missing parent is planted adjacent to the existing parent'
    )

    // once both parents are in the plot, later ticks must not fill the remaining empty tiles
    h.advance()
    await h.tick()
    assert.equal(h.planted.length, 1)
    assert.equal(h.A.garden.state().empty.length, 2)

    // when only 1 empty tile remains on a plot, tick refuses to plant into the last empty tile
    const almostFull = Array.from({ length: 6 }, () => Array.from({ length: 6 }, () => [0, 0]))
    almostFull[2][2] = [9, 10]
    almostFull[3][2] = [9, 10]
    almostFull[2][3] = [9, 10]
    const lastEmpty = fullPlotBoot({ level: 1, unlocked: [0, 1, 8], plot: almostFull })
    await lastEmpty.A.store.ready('t')
    assert.equal(lastEmpty.A.garden.state().empty.length, 1)
    await lastEmpty.tick()
    assert.equal(lastEmpty.planted.length, 0)
    assert.equal(lastEmpty.A.garden.state().empty.length, 1)

    // on a full plot most of the ground ends up next to both parents
    const nonAdjacent = Array.from({ length: 6 }, () => Array.from({ length: 6 }, () => [0, 0]))
    nonAdjacent[0][0] = [1, 10]
    nonAdjacent[5][5] = [2, 10]
    const split = fullPlotBoot({ level: 9, unlocked: [0, 1], plot: nonAdjacent })
    await split.A.store.ready('t')
    await split.tick()
    // the wheat takes longer, and the rest of the thumbcorn goes in once it is under way
    await split.grow(10)
    split.advance()
    await split.tick()
    const grown = split.planted
        .map(p => ({ ...p, key: p.key }))
        .concat([
            { x: 0, y: 0, key: 'bakerWheat' },
            { x: 5, y: 5, key: 'thumbcorn' }
        ])
    const touches = (x, y, key) =>
        grown.some(p => p.key === key && Math.abs(p.x - x) <= 1 && Math.abs(p.y - y) <= 1)
    let mutating = 0
    for (let y = 0; y < 6; y++)
        for (let x = 0; x < 6; x++)
            if (
                !grown.some(p => p.x === x && p.y === y) &&
                touches(x, y, 'bakerWheat') &&
                touches(x, y, 'thumbcorn')
            )
                mutating++
    assert.ok(mutating >= 20, `only ${mutating} tiles can mutate`)

    // excess parent instances beyond what the chosen nursery uses are still harvested
    const distantMold = { x: 5, y: 5, plantId: 12, plant: split.A.data.plants.byKey('brownMold') }
    const nearWheat = { x: 0, y: 0, plantId: 0, plant: split.A.data.plants.byKey('bakerWheat') }
    const nearMold = { x: 1, y: 0, plantId: 12, plant: split.A.data.plants.byKey('brownMold') }
    const chocorootGoal = {
        plant: split.A.data.plants.byKey('chocoroot'),
        recipe: split.A.data.plants.recipesFor('chocoroot')[0]
    }
    const moldState = {
        unlocked: ['bakerWheat', 'brownMold'],
        occupied: [nearWheat, nearMold, distantMold],
        empty: [{ x: 0, y: 1 }]
    }
    assert.equal(split.A.garden.worthHarvesting(nearMold, moldState, chocorootGoal), null)
    assert.equal(split.A.garden.worthHarvesting(distantMold, moldState, chocorootGoal), 'is a weed')
})

test('tick never plants into the last empty tile and leaves the 3x3 center open for queenbeetLump', async () => {
    const allExceptJuicy = Array.from({ length: 34 }, (_, i) => i).filter(i => i !== 21)
    const h = fullPlotBoot({ level: 3, unlocked: allExceptJuicy })
    await h.A.store.ready('t')

    await h.tick()
    assert.equal(h.planted.length, 8)
    assert.equal(
        h.planted.every(p => p.key === 'queenbeet'),
        true
    )
    assert.equal(
        h.planted.some(p => p.x === 3 && p.y === 3),
        false,
        'center of the 3x3 ring stays empty for juicy queenbeet to spawn'
    )
    const s = h.A.garden.state()
    assert.equal(s.empty.length, 1)
    assert.equal(s.empty[0].x, 3)
    assert.equal(s.empty[0].y, 3)

    h.advance()
    await h.tick()
    assert.equal(h.planted.length, 8)
    const after = h.A.garden.state()
    assert.equal(after.empty.length, 1)
    assert.equal(after.empty[0].x, 3)
    assert.equal(after.empty[0].y, 3)
})

test('a ripe cookie crop waits for a bank that covers it, until its last tick', async () => {
    const h = await gardenBoot({ age: 50, unlocked: [8], cps: 1e6 })
    // 1e6 CpS makes the full payout 1.8e9, which needs sixty times this bank
    await h.tick()
    assert.equal(h.live.harvests, 0)
    h.icon.style.opacity = '0.5'
    await h.tick()
    assert.equal(h.live.harvests, 1)
})

test('a locked cookie crop is harvested for its seed whatever the bank holds', async () => {
    const h = await gardenBoot({ age: 50, cps: 1e6 })
    await h.tick()
    assert.equal(h.live.unlocked.has(8), true)
})

test('the goal follows a finished seed log', async () => {
    const all = Array.from({ length: 34 }, (_, i) => i)
    const goal = async (opts, won?) => {
        const { A, debug } = boot({
            save: fx.save({
                levels: { 2: opts.level || 9 },
                amounts: { 2: 300 },
                ...(won ? { achievements: won } : {}),
                minigames: { 2: fx.garden({ unlocked: all, ...opts }) }
            }).raw
        })
        await A.store.ready('t')
        await A.registry.get('garden').tick()
        return debug().garden.goal
    }
    // a small plot cannot be filled for the achievement, so it is not waited for
    assert.equal(await goal({ level: 5 }), 'sacrificing the garden')
    assert.equal(await goal({ level: 5, sacrificed: 1 }), 'growing wheat')
})

test('every seed can be reached from the first one', () => {
    const P = boot({}).A.data.plants
    const log = ['bakerWheat', 'meddleweed', ...P.SPORES.keys]
    for (let before = 0; before !== log.length;) {
        before = log.length
        for (const plant of P.PLANTS) {
            if (log.includes(plant.key)) continue
            if (P.recipesFor(plant.key).some(r => P.reachable(r, log, 36))) log.push(plant.key)
        }
    }
    const lost = P.PLANTS.filter(p => !log.includes(p.key)).map(p => p.key)
    assert.equal(lost.join(), '')
})

test('the hunt turns to meddleweed once only slow mutations are left', () => {
    const { A } = boot({})
    const P = A.data.plants
    const tiles = [0, 1, 2].flatMap(y => [0, 1, 2].map(x => ({ x, y })))
    const early = ['bakerWheat', 'thumbcorn', 'cronerice', 'gildmillet', 'clover']
    const goal = (unlocked, growing = []) =>
        A.garden.nextGoal({
            unlocked,
            plotTiles: 9,
            occupied: growing.map((key, i) => ({ ...tiles[i], plant: P.byKey(key) })),
            empty: tiles.slice(growing.length)
        })

    assert.equal(goal(early).plant.key, 'shimmerlily', 'a quick mutation goes first')
    const slow = [...early, 'shimmerlily', 'elderwort']
    assert.deepEqual({ ...goal(slow).spores }, { wild: true, growing: false })
    assert.deepEqual({ ...goal([...slow, 'meddleweed']).spores }, { wild: false, growing: false })
    assert.equal(goal([...slow, 'meddleweed'], ['brownMold']).spores.growing, false)
    assert.equal(goal([...slow, 'meddleweed'], ['brownMold', 'crumbspore']).spores.growing, true)
    // the last one missing is all there is to wait for
    assert.equal(goal([...slow, 'meddleweed', 'brownMold'], ['crumbspore']).spores?.growing, undefined)
    assert.equal(goal([...slow, ...P.SPORES.keys]).spores, undefined, 'and then the hunt goes on')
})

test('a full plot does not send the hunt after spores while a quick mutation is left', () => {
    const { A } = boot({})
    const P = A.data.plants
    const tiles = [0, 1, 2].flatMap(y => [0, 1, 2].map(x => ({ x, y })))
    const crops = tiles.map((tile, i) => ({
        ...tile,
        plant: P.byKey(i % 2 ? 'thumbcorn' : 'bakerWheat')
    }))
    const goal = (unlocked, occupied, empty) =>
        A.garden.nextGoal({ unlocked, plotTiles: 9, occupied, empty })
    const early = ['bakerWheat', 'thumbcorn']
    assert.equal(goal(early, crops, []).plant.key, 'cronerice', 'the crops make room for it')
    // what is still missing its seed is not cleared, so there the hunt waits
    const sprouts = tiles.map(tile => ({ ...tile, plant: P.byKey('ichorpuff') }))
    assert.equal(goal(early, sprouts, []), null)
    assert.equal(goal(early, crops.slice(1), tiles.slice(0, 1)).plant.key, 'cronerice')
    // with nothing quick left a full plot is no reason to stop
    const slow = [...early, 'cronerice', 'gildmillet', 'clover', 'shimmerlily', 'elderwort']
    assert.ok(goal(slow, crops, []).spores)
})

test('a meddleweed is left to grow old while its spores are missing', async () => {
    const h = await gardenBoot({ id: 13, age: 60, unlocked: [0, 13] })
    const goal = { plant: {}, recipe: { parents: [] }, spores: { wild: false, growing: false } }
    const s = h.A.garden.state()
    const weed = s.occupied[0]
    assert.equal(h.A.garden.worthHarvesting(weed, s, goal), null)
    h.icon.style.opacity = '0.5'
    assert.equal(h.A.garden.worthHarvesting(weed, s, goal), 'may leave a spore')
    h.icon.style.opacity = '1'
    const ripening = { ...goal, spores: { wild: false, growing: true } }
    assert.equal(h.A.garden.worthHarvesting(weed, s, ripening), 'is a weed')
    // a weed never seen before is wanted for its own seed
    const fresh = { ...s, unlocked: ['bakerWheat'] }
    assert.equal(h.A.garden.worthHarvesting(weed, fresh, goal), 'unlocks its seed')
})

test('a layout uses the ground well on every plot and is left as it is', () => {
    const { data, strategy } = boot({}).A
    const P = data.plants
    const plan = (level, parents, more = {}, stands = {}) => {
        const tiles = []
        for (let y = 0; y < 6; y++)
            for (let x = 0; x < 6; x++)
                if (P.isTileUnlocked(x, y, level))
                    tiles.push({ x, y, plant: stands[`${x},${y}`] || null })
        return strategy.garden.layout({ tiles, parents, prices: {}, budget: 1, ...more })
    }
    const pair = ['bakerWheat', 'gildmillet']
    const spots = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(level => plan(level, pair).spots)
    const atLeast = [2, 4, 6, 8, 10, 12, 16, 20, 24]
    assert.ok(
        spots.every((n, i) => n >= atLeast[i]),
        `tiles that can mutate by farm level: ${spots}`
    )
    assert.ok(plan(9, P.recipesFor('everdaisy')[0].parents).spots >= 8)
    assert.ok(plan(9, P.recipesFor('queenbeetLump')[0].parents).spots >= 3)
    assert.equal(plan(2, P.recipesFor('queenbeetLump')[0].parents), null, 'no room at all')

    // planning a planted plot again may still find a better tile or two, and then settles
    let now = plan(9, pair)
    for (let pass = 0; pass < 3; pass++) {
        const next = plan(9, pair, { budget: 0 }, now.roles)
        assert.ok(next.spots >= now.spots, 'never for a worse layout')
        now = next
    }
    const again = plan(9, pair, { budget: 0 }, now.roles)
    assert.equal(JSON.stringify(again.roles), JSON.stringify(now.roles))
})

test('a layout stays within the budget for its seeds', () => {
    const { layout } = boot({}).A.strategy.garden
    const tiles = Array.from({ length: 36 }, (_, i) => ({ x: i % 6, y: Math.floor(i / 6), plant: null }))
    const prices = { bakerWheat: 1, gildmillet: 15 }
    for (const budget of [16, 40, 200]) {
        const { roles, spots } = layout({ tiles, parents: ['bakerWheat', 'gildmillet'], prices, budget })
        const bill = Object.values<any>(roles).reduce((sum, key) => sum + (prices[key] || 0), 0)
        assert.ok(bill <= budget && spots > 0, `${bill} of ${budget} for ${spots} tiles`)
    }
})

test("a layout keeps crops that pay out where they are in nobody's way", () => {
    const { data, strategy } = boot({}).A
    const parents = data.plants.recipesFor('queenbeetLump')[0].parents
    const tiles = Array.from({ length: 36 }, (_, i) => ({
        x: i % 6,
        y: Math.floor(i / 6),
        plant: 'queenbeet',
        dear: true
    }))
    const { roles, spots } = strategy.garden.layout({ tiles, parents, prices: {}, budget: 0 })
    const left = Object.values(roles).filter(key => key === 'queenbeet').length
    assert.equal(spots, 1)
    assert.equal(left, 35, 'one makes room and the rest go on growing')
})

test('more than half of the bank only goes into the cheapest start there is', async () => {
    const plot = Array.from({ length: 6 }, () => Array.from({ length: 6 }, () => [0, 0]))
    const all = Array.from({ length: 34 }, (_, i) => i).filter(i => i !== 20 && i !== 21)
    // the queenbeet these two are for takes a cheap chocoroot next to the bakeberry, or a
    // very dear bakeberry next to the chocoroot
    plot[5][5] = [9, 45]
    plot[2][2] = [10, 10]
    const h = fullPlotBoot({ level: 9, unlocked: all, plot, bank: 1.7e6 })
    await h.A.store.ready('t')
    await h.tick()
    assert.deepEqual(
        h.planted.map(p => String(p.key)),
        ['chocoroot']
    )
})

test('a layout worked out for a fuller bank is not planted from an emptier one', async () => {
    const h = fullPlotBoot({ level: 9, unlocked: [0, 1, 2, 3, 4], bank: 2 * 3.408e6 })
    await h.A.store.ready('t')
    const s = h.A.garden.state()
    const goal = h.A.garden.nextGoal(s)
    assert.equal(goal.plant.key, 'shimmerlily')
    h.A.garden.worthHarvesting({ x: 0, y: 0, plant: h.A.data.plants.byKey('clover') }, s, goal)
    // still two clovers or three gildmillets, but no longer every mix of them
    h.game.state.bank = 2 * 3e6
    h.game.refresh()
    await h.tick()
    const spent = h.planted.reduce((sum, p) => sum + h.A.data.plants.seedPrice(p.key, 1000), 0)
    assert.ok(spent > 0 && spent <= 3e6, `${spent} for seeds`)
})

test('a target that has sprouted is left to ripen while the hunt goes on', () => {
    const { A } = boot({})
    const P = A.data.plants
    const tiles = [0, 1, 2].flatMap(y => [0, 1, 2].map(x => ({ x, y })))
    const goal = (unlocked, growing) =>
        A.garden.nextGoal({
            unlocked,
            plotTiles: 9,
            occupied: growing.map((key, i) => ({ ...tiles[i], plant: P.byKey(key) })),
            empty: tiles.slice(growing.length)
        })
    const all = P.PLANTS.map(p => p.key)
    const without = (...keys) => all.filter(key => !keys.includes(key))

    assert.equal(goal(without('chocoroot', 'thumbcorn'), []).plant.key, 'chocoroot')
    assert.equal(goal(without('chocoroot', 'thumbcorn'), ['chocoroot']).plant.key, 'thumbcorn')
    // no more seeds for the last one, which would be bought until it is ripe
    assert.equal(goal(without('duketater'), ['duketater']), null)
    assert.equal(
        goal(without('duketater'), []).plant.key,
        'duketater',
        'and it is tried again if it died'
    )
})

test('a quick parent waits until it would ripen together with the slow one', () => {
    const { due } = boot({}).A.strategy.garden
    const ticks = { cronerice: 73, thumbcorn: 3 }
    const parents = ['cronerice', 'thumbcorn']
    const roles = { '0,0': 'cronerice', '1,0': null, '2,0': 'thumbcorn' }
    const plant = (missing, growing, more: Record<string, any> = {}) => [
        ...due({
            roles,
            parents,
            open: Object.keys(more.roles || roles),
            missing,
            growing,
            ticks,
            ...more
        })
    ]
    assert.deepEqual(plant(['0,0', '2,0'], {}), ['0,0'], 'only the slow one goes in at first')
    assert.deepEqual(plant(['2,0'], { '0,0': 40 }), [])
    assert.deepEqual(plant(['2,0'], { '0,0': 3 }), ['2,0'])
    assert.deepEqual(plant(['2,0'], { '0,0': 0 }), ['2,0'], 'and again whenever it died')

    // a tile that needs two of the slow one waits for the second of them
    const two = {
        roles: { '0,0': 'cronerice', '0,1': 'cronerice', '1,0': null, '2,0': 'thumbcorn' },
        parents: ['cronerice', 'cronerice', 'thumbcorn']
    }
    assert.deepEqual(plant(['2,0'], { '0,0': 0, '0,1': 40 }, two), [])
    assert.deepEqual(plant(['2,0'], { '0,0': 0, '0,1': 1 }, two), ['2,0'])

    const same = { roles: { '0,0': 'thumbcorn', '1,0': null, '2,0': 'thumbcorn' } }
    assert.deepEqual(
        plant(['0,0', '2,0'], {}, { ...same, parents: ['thumbcorn', 'thumbcorn'] }),
        ['0,0', '2,0'],
        'two of a kind have nothing to wait for'
    )

    const ripe = { '0,0': 0 }
    assert.deepEqual(plant(['2,0'], ripe, { open: ['0,0', '2,0'] }), [], 'no tile left to mutate')
    assert.deepEqual(
        plant(['2,0'], { '0,0': 0 }, { ...two, open: ['0,0', '1,0', '2,0'] }),
        [],
        'the second slow one has no room to come'
    )
})

test('no seed is bought for a tile that something worth keeping grows on', async () => {
    const h = fullPlotBoot({ level: 9, unlocked: [0, 1, 2, 8] })
    await h.A.store.ready('t')
    await h.tick()
    assert.deepEqual([...new Set(h.planted.map(p => p.key))], ['cronerice'])
    // the only tiles the thumbcorn at 0,1 is there for
    for (const [x, y] of [
        [0, 0],
        [1, 0],
        [0, 2],
        [1, 2]
    ])
        h.put(x, y, 8)
    await h.grow(53)
    h.advance()
    await h.tick()
    const corn = h.planted.filter(p => p.key === 'thumbcorn').map(p => `${p.x},${p.y}`)
    assert.ok(corn.length > 0)
    assert.ok(!corn.includes('0,1'), 'a thumbcorn with nothing to do')
})

test('the ages in the save decide when the quick parent goes in', async () => {
    const kinds = async (cronerice?: number) => {
        const plot = Array.from({ length: 6 }, () => Array.from({ length: 6 }, () => [0, 0]))
        if (cronerice) plot[2][2] = [3, cronerice]
        // a level 1 farm has room for one of each
        const h = fullPlotBoot({ level: 1, unlocked: [0, 1, 2], plot })
        await h.A.store.ready('t')
        assert.equal(h.A.garden.nextGoal(h.A.garden.state()).plant.key, 'gildmillet')
        await h.tick()
        return [...new Set(h.planted.map(p => String(p.key)))]
    }
    assert.deepEqual(await kinds(), ['cronerice'])
    assert.deepEqual(await kinds(20), [])
    assert.deepEqual(await kinds(54), ['thumbcorn'])
})

test('a layout outlasts a weed but not the loss of much of its ground', () => {
    const { layout, stillFits } = boot({}).A.strategy.garden
    const parents = ['cronerice', 'thumbcorn']
    const grid = (width, height) =>
        Array.from({ length: width * height }, (_, i) => ({
            x: i % width,
            y: Math.floor(i / width),
            plant: null
        }))
    const keys = tiles => tiles.map(({ x, y }) => `${x},${y}`)
    const plan = layout({ tiles: grid(6, 5), parents, prices: {}, budget: 1 })
    const fits = open => stillFits({ ...plan, parents, open })
    const open = keys(grid(6, 5))

    assert.equal(fits(open), true)
    const spots = open.filter(at => plan.roles[at] === null)
    assert.ok(spots.every(weed => fits(open.filter(at => at !== weed))))
    assert.equal(fits(open.filter(at => !spots.slice(0, 12).includes(at))), false)
    assert.equal(fits(keys(grid(6, 6))), false, 'a farm level brings a new row')
})

test('a slow parent that no tile needs for now is left where it is', () => {
    const { layout } = boot({}).A.strategy.garden
    const tiles = (ticks: number) =>
        [
            [0, 'cronerice'],
            [1, null],
            [2, 'thumbcorn'],
            [5, 'cronerice']
        ].map(([x, plant]) => ({ x, y: 0, plant, ticks: plant === 'cronerice' ? ticks : 3 }))
    const far = ticks =>
        layout({ tiles: tiles(ticks), parents: ['cronerice', 'thumbcorn'], prices: {}, budget: 0 })
            .roles['5,0']
    assert.equal(far(73), 'cronerice')
    assert.equal(far(3), null)
})
