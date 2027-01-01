const { test, expect, minigame, publish } = require('./fixtures.ts')

const EDEN = 'In the garden of Eden (baby)'

// a finished seed log on a full size plot
async function finish(
    game,
    { eden = true, sacrificed = 0, soil = 4, level = 9 }: Record<string, any> = {}
) {
    await minigame(game, 'Farm')
    await game.evaluate(
        ({ eden, sacrificed, soil, level, name }) => {
            const farm = Game.Objects.Farm
            farm.amount = 300
            farm.level = level
            Game.lumps = 0
            Game.lumpsTotal = 1
            Game.cookies = 1e12
            Game.cookiesEarned = 1e12
            const garden = farm.minigame
            garden.nextStep = Date.now() + 1e9
            // a tick on the way in may have grown a weed
            for (const tile of garden.plot.flat()) tile[0] = tile[1] = 0
            garden.soil = soil
            garden.nextSoil = 0
            garden.convertTimes = sacrificed
            for (const plant of Object.values<any>(garden.plants)) garden.unlockSeed(plant)
            Game.Achievements[name].won = eden ? 1 : 0
            garden.buildPanel()
            garden.buildPlot()
            Alakazam.store.setSetting('enabled', true)
        },
        { eden, sacrificed, soil, level, name: EDEN }
    )
    // a rebuilt panel shows every soil as locked until the game next draws it
    await game.waitForFunction(
        () => !document.getElementById('gardenSoil-2').classList.contains('disabled')
    )
    await publish(game)
}

const tick = game => game.evaluate(() => Alakazam.registry.get('garden').tick())
const state = game =>
    game.evaluate(name => {
        const garden = Game.Objects.Farm.minigame
        return {
            seeds: garden.plantsUnlockedN,
            times: garden.convertTimes,
            lumps: Game.lumps,
            soil: garden.soil,
            planted: garden.plot.flat().filter(tile => tile[0] === 1).length,
            eden: Game.Achievements[name].won,
            prompt: Game.promptOn
        }
    }, EDEN)

test('a finished garden is sacrificed once, through the game prompt', async ({
    game
}: Record<string, any>) => {
    await finish(game)
    await tick(game)
    expect(await state(game)).toMatchObject({ seeds: 1, times: 1, lumps: 10, prompt: 0 })
    expect(await game.evaluate(() => Game.Achievements['Seedless to nay'].won)).toBe(1)
    // the save still describes the finished garden, and must not be believed
    await game.evaluate(() => {
        const now = Date.now
        Date.now = () => now() + 60000
    })
    await tick(game)
    expect(await state(game)).toMatchObject({ times: 1, lumps: 10, prompt: 0 })
})

test('the full plot is planted for its achievement before the sacrifice', async ({
    game
}: Record<string, any>) => {
    await finish(game, { eden: false })
    await tick(game)
    // the game gives the achievement when it next draws the plot
    await expect.poll(() => state(game)).toMatchObject({ planted: 36, eden: 1, times: 0, seeds: 34 })
    await publish(game)
    await game.evaluate(() => {
        const now = Date.now
        Date.now = () => now() + 60000
    })
    await tick(game)
    expect(await state(game)).toMatchObject({ times: 1, seeds: 1, lumps: 10 })
})

test('a garden finished again is kept and grows wheat on clay', async ({
    game
}: Record<string, any>) => {
    await finish(game, { sacrificed: 1 })
    await tick(game)
    expect(await state(game)).toMatchObject({ planted: 36, soil: 2, seeds: 34, times: 1, prompt: 0 })
})

test('a prompt of the player is never answered', async ({ game }: Record<string, any>) => {
    await finish(game)
    const open = await game.evaluate(async () => {
        window.refusedClicks = 0
        Game.Prompt('<h3>Yours</h3>', [['Yes', 'window.refusedClicks++;'], 'No'])
        await Alakazam.registry.get('garden').tick()
        const { ownsPrompt } = Alakazam.safety
        return { on: Game.promptOn, clicks: window.refusedClicks, owned: ownsPrompt('garden') }
    })
    expect(open).toEqual({ on: 1, clicks: 0, owned: false })
    expect(await state(game)).toMatchObject({ seeds: 34, times: 0 })
})

test('a farm level the save has not caught up with still counts for the achievement', async ({
    game
}: Record<string, any>) => {
    await finish(game, { eden: false, level: 8 })
    await game.evaluate(() => {
        Game.Objects.Farm.level = 9
        Game.Objects.Farm.minigame.buildPlot()
    })
    await tick(game)
    expect(await state(game)).toMatchObject({ times: 0, seeds: 34, planted: 30 })
    await publish(game)
    await game.evaluate(() => {
        const now = Date.now
        Date.now = () => now() + 60000
    })
    await tick(game)
    await expect.poll(() => state(game)).toMatchObject({ planted: 36, eden: 1, times: 0 })
})

for (const [buff, planted] of <[string, number][]>[
    ['sugar blessing', 36],
    ['frenzy', 0]
]) {
    test(`a ${buff} ${planted ? 'does not hold' : 'holds'} planting back`, async ({
        game
    }: Record<string, any>) => {
        await finish(game, { sacrificed: 1 })
        const named = await game.evaluate(async buff => {
            Game.gainBuff(buff, 3600, 7)
            await Alakazam.registry.get('buffs').tick()
            return Alakazam.buffs.active().map(b => b.effect?.key)
        }, buff)
        expect(named).toEqual([buff])
        await tick(game)
        expect(await state(game)).toMatchObject({ planted })
    })
}

test('wheat about to die is all harvested in one pass', async ({ game }: Record<string, any>) => {
    await finish(game, { sacrificed: 1 })
    const before = await game.evaluate(() => {
        const garden = Game.Objects.Farm.minigame
        for (const tile of garden.plot.flat()) {
            tile[0] = 1
            tile[1] = 99
        }
        garden.buildPlot()
        return garden.harvests
    })
    await publish(game)
    await tick(game)
    expect(await state(game)).toMatchObject({ planted: 0 })
    expect(await game.evaluate(() => Game.Objects.Farm.minigame.harvests)).toBe(before + 36)
})

const NINE = [
    'bakerWheat',
    'thumbcorn',
    'cronerice',
    'gildmillet',
    'clover',
    'goldenClover',
    'shimmerlily',
    'elderwort',
    'bakeberry'
]

// a seed log with only these in it, on an empty full size plot
async function hunt(game, seeds) {
    await finish(game, { sacrificed: 1 })
    await game.evaluate(seeds => {
        const garden = Game.Objects.Farm.minigame
        for (const plant of Object.values<any>(garden.plants)) {
            plant.unlocked = seeds.includes(plant.key) ? 1 : 0
            plant.l.classList.toggle('locked', !plant.unlocked)
        }
        garden.getUnlockedN()
        garden.buildPlot()
    }, seeds)
    await publish(game)
}

test('the spores are grown out of meddleweed, starting without its seed', async ({
    game
}: Record<string, any>) => {
    await hunt(game, NINE)
    const result = await game.evaluate(async () => {
        const garden = Game.Objects.Farm.minigame
        const plants = garden.plants
        // the same garden every time
        let seed = 7
        Math.random = () => {
            seed = (seed + 0x6d2b79f5) | 0
            let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
            t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296
        }
        const real = Date.now
        let ahead = 0
        Date.now = () => real() + ahead
        const seen = new Set()
        const soils = new Set()
        let ticks = 0
        let saved = ''
        const done = () => plants.brownMold.unlocked && plants.crumbspore.unlocked
        for (; ticks < 400 && !done(); ticks++) {
            ahead += 60000
            garden.nextStep = 0
            garden.nextSoil = 0
            garden.logic()
            garden.draw()
            // ages are read off the page, so only what grows where is news to the save
            const grown = garden.plot.flat().map(tile => tile[0]) + '|' + garden.plantsUnlockedN
            if (grown !== saved) {
                Game.WriteSave()
                await Alakazam.registry.get('saveWatch').tick()
                saved = grown
            }
            await Alakazam.registry.get('garden').tick()
            seen.add(window.__alakazam.garden.goal)
            soils.add(garden.soilsById[garden.soil].key)
        }
        return {
            ticks,
            soils: [...soils],
            goals: [...seen],
            seeds: ['meddleweed', 'brownMold', 'crumbspore'].map(key => plants[key].unlocked)
        }
    })
    expect(result.seeds).toEqual([1, 1, 1])
    expect(result.goals).toContain('waiting for a wild meddleweed')
    expect(result.goals).toContain('Brown mold from meddleweed')
    expect(result.soils).toContain('fertilizer')
    expect(result.ticks).toBeLessThan(300)
})

test('no seed is bought for the hunt while a buff makes it dearer', async ({
    game
}: Record<string, any>) => {
    await hunt(game, ['bakerWheat', 'thumbcorn'])
    const planted = () =>
        game.evaluate(() => Game.Objects.Farm.minigame.plot.flat().filter(tile => tile[0] > 0).length)
    await game.evaluate(async () => {
        Game.gainBuff('frenzy', 3600, 7)
        await Alakazam.registry.get('buffs').tick()
    })
    await tick(game)
    expect(await planted()).toBe(0)
    await game.evaluate(async () => {
        Game.killBuffs()
        Game.updateBuffs()
        await Alakazam.registry.get('buffs').tick()
        const now = Date.now
        Date.now = () => now() + 60000
    })
    await tick(game)
    expect(await planted()).toBeGreaterThan(0)
})

test('the ground is planted for the most mutations and kept clear for them', async ({
    game
}: Record<string, any>) => {
    await hunt(game, ['bakerWheat', 'thumbcorn'])
    // the seeds are paid from the bank on the page, which climbs over a few frames
    await game.waitForFunction(() => Alakazam.live.readGlobals().cookies > 9e11)
    await tick(game)
    // the thumbcorn follows once the wheat is nearly grown
    await game.evaluate(() => {
        const garden = Game.Objects.Farm.minigame
        for (const tile of garden.plot.flat()) if (tile[0]) tile[1] = 30
        garden.buildPlot()
        const now = Date.now
        Date.now = () => now() + 60000
    })
    await publish(game)
    await tick(game)
    const plot = () =>
        game.evaluate(() => {
            const garden = Game.Objects.Farm.minigame
            const wanted = ['bakerWheat', 'thumbcorn']
            let mutating = 0
            garden.plot.forEach((row, y) =>
                row.forEach((tile, x) => {
                    if (tile[0]) return
                    const near = [-1, 0, 1].flatMap(dy =>
                        [-1, 0, 1].map(dx => garden.getTile(x + dx, y + dy)[0])
                    )
                    if (wanted.every(key => near.includes(garden.plants[key].id + 1))) mutating++
                })
            )
            return { mutating, stray: garden.plot[0][0][0] }
        })
    expect((await plot()).mutating).toBeGreaterThanOrEqual(20)

    // a stray seedling where a mutation could appear, and one whose seed is still missing
    const spots = await game.evaluate(() => {
        const garden = Game.Objects.Farm.minigame
        const free = garden.plot.flatMap((row, y) => row.flatMap((tile, x) => (tile[0] ? [] : [[x, y]])))
        const [a, b] = [free[0], free[free.length - 1]]
        garden.plot[a[1]][a[0]] = [garden.plants.bakerWheat.id + 1, 1]
        garden.plot[b[1]][b[0]] = [garden.plants.bakeberry.id + 1, 1]
        garden.buildPlot()
        const now = Date.now
        Date.now = () => now() + 60000
        return [a, b]
    })
    await publish(game)
    await tick(game)
    const left = await game.evaluate(
        spots => spots.map(([x, y]) => Game.Objects.Farm.minigame.plot[y][x][0]),
        spots
    )
    expect(left).toEqual([0, 9])
})

test('a plot full of crops is cleared for the next mutation', async ({ game }: Record<string, any>) => {
    await hunt(game, ['bakerWheat', 'thumbcorn'])
    await game.evaluate(() => {
        const garden = Game.Objects.Farm.minigame
        for (const tile of garden.plot.flat()) {
            tile[0] = garden.plants.bakerWheat.id + 1
            tile[1] = 1
        }
        garden.buildPlot()
    })
    await publish(game)
    await tick(game)
    const left = await game.evaluate(
        () => Game.Objects.Farm.minigame.plot.flat().filter(tile => tile[0] > 0).length
    )
    // the wheat that the layout can use stays
    expect(left).toBeGreaterThan(0)
    expect(left).toBeLessThan(18)
})

test('the soil follows what the garden is waiting for', async ({ game }: Record<string, any>) => {
    await hunt(game, ['bakerWheat', 'thumbcorn'])
    const soilAfter = async (setup: string) => {
        await game.evaluate(setup => {
            const garden = Game.Objects.Farm.minigame
            const { bakerWheat, thumbcorn } = garden.plants
            const put = (x, y, plant, age) => (garden.plot[y][x] = [plant.id + 1, age])
            for (const tile of garden.plot.flat()) tile[0] = tile[1] = 0
            const age = setup === 'seedlings' ? 1 : 60
            if (setup !== 'nothing') {
                put(1, 1, bakerWheat, age)
                put(3, 1, thumbcorn, age)
            }
            garden.nextSoil = 0
            garden.buildPlot()
            const now = Date.now
            Date.now = () => now() + 60000
        }, setup)
        // the soils on offer are only marked when the game next draws them
        await game.waitForFunction(
            () =>
                document.querySelectorAll('#gardenSoil-1:not(.disabled), #gardenSoil-4:not(.disabled)')
                    .length === 2
        )
        await publish(game)
        await tick(game)
        return game.evaluate(() => {
            const garden = Game.Objects.Farm.minigame
            return garden.soilsById[garden.soil].key
        })
    }
    expect(await soilAfter('nothing')).toBe('fertilizer')
    expect(await soilAfter('seedlings')).toBe('fertilizer')
    expect(await soilAfter('grown')).toBe('woodchips')
})

for (const open of [true, false]) {
    test(`the soil is changed with the garden ${open ? 'open' : 'closed'}`, async ({
        game
    }: Record<string, any>) => {
        await finish(game, { sacrificed: 1 })
        const soilOn = async farms => {
            await game.evaluate(
                ({ open, farms }) => {
                    const farm = Game.Objects.Farm
                    farm.amount = farms
                    farm.minigame.soil = 0
                    farm.minigame.nextSoil = 0
                    // the panel is built with every soil greyed out
                    farm.minigame.buildPanel()
                    farm.switchMinigame(open)
                    const now = Date.now
                    Date.now = () => now() + 60000
                },
                { open, farms }
            )
            await publish(game)
            await tick(game)
            return game.evaluate(() => Game.Objects.Farm.minigame.soil)
        }
        expect(await soilOn(99)).toBe(0)
        expect(await soilOn(100)).toBe(2)
    })
}

for (const open of [true, false]) {
    test(`a new seed is harvested with the garden ${open ? 'open' : 'closed'}`, async ({
        game
    }: Record<string, any>) => {
        await finish(game, { sacrificed: 1 })
        await game.evaluate(open => {
            const garden = Game.Objects.Farm.minigame
            const { bakeberry } = garden.plants
            bakeberry.unlocked = 0
            bakeberry.l.classList.add('locked')
            garden.getUnlockedN()
            garden.plot[2][2] = [bakeberry.id + 1, bakeberry.mature - 1]
            garden.buildPlot()
            Game.Objects.Farm.switchMinigame(open)
        }, open)
        await publish(game)
        await tick(game)
        const unlocked = () => game.evaluate(() => Game.Objects.Farm.minigame.plants.bakeberry.unlocked)
        expect(await unlocked()).toBe(0)
        // it ripens while nobody is looking, and the game redraws the plot by itself
        await game.evaluate(() => {
            const garden = Game.Objects.Farm.minigame
            garden.plot[2][2][1] = garden.plants.bakeberry.mature
            garden.toRebuild = true
            const now = Date.now
            Date.now = () => now() + 60000
        })
        await game.waitForFunction(() => !Game.Objects.Farm.minigame.toRebuild)
        await tick(game)
        expect(await unlocked()).toBe(1)
    })
}

test('a slow parent is left to grow and the quick one is not bought before it can be used', async ({
    game
}: Record<string, any>) => {
    await hunt(game, ['bakerWheat', 'thumbcorn', 'cronerice'])
    const seen = await game.evaluate(async () => {
        const garden = Game.Objects.Farm.minigame
        const { cronerice, thumbcorn, meddleweed } = garden.plants
        // nothing sprouts but the weeds below, so whatever goes missing was dug up
        garden.getMuts = () => []
        let seed = 7
        Math.random = () => {
            seed = (seed + 0x6d2b79f5) | 0
            let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
            t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296
        }
        const real = Date.now
        let ahead = 0
        Date.now = () => real() + ahead
        const count = plant => garden.plot.flat().filter(tile => tile[0] === plant.id + 1).length
        const seen = { dug: 0, early: 0, both: false }
        for (let i = 0; i < 160 && !seen.both; i++) {
            ahead += 60000
            // a bank that keeps growing allows for a slightly better layout every so often
            Game.cookies = Game.cookiesd = Game.cookiesPs * 3600 * (8 + i / 30)
            garden.nextStep = 0
            garden.logic()
            // one weed at a time, on one free tile after the other
            for (const tile of garden.plot.flat())
                if (tile[0] === meddleweed.id + 1) tile[0] = tile[1] = 0
            const free = garden.plot.flat().filter(tile => tile[0] === 0)
            if (i > 2) free[i % free.length][0] = meddleweed.id + 1
            garden.buildPlot()
            garden.draw()
            Game.Draw()
            Game.WriteSave()
            await Alakazam.registry.get('saveWatch').tick()
            const before = count(cronerice)
            await Alakazam.registry.get('garden').tick()
            seen.dug += Math.max(0, before - count(cronerice))
            const oldest = Math.max(
                0,
                ...garden.plot
                    .flat()
                    .filter(tile => tile[0] === cronerice.id + 1)
                    .map(tile => tile[1])
            )
            if (count(thumbcorn) > 0 && oldest < 45) seen.early++
            seen.both = count(thumbcorn) > 0 && oldest >= 45
        }
        return seen
    })
    expect(seen).toMatchObject({ dug: 0, early: 0, both: true })
})

test('the plant data is what the game has', async ({ game }: Record<string, any>) => {
    await minigame(game, 'Farm')
    const wrong = await game.evaluate(() => {
        const garden = Game.Objects.Farm.minigame
        const { PLANTS, GROWTH, MUTATIONS } = Alakazam.data.plants
        const wrong = []
        PLANTS.forEach((plant, id) => {
            const real = garden.plantsById[id]
            const grown = GROWTH[plant.key]
            if (
                real.key !== plant.key ||
                real.cost !== plant.minutes ||
                real.costM !== plant.least ||
                real.mature !== grown.mature ||
                Math.abs(real.ageTick + real.ageTickR / 2 - grown.ages) > 1e-9
            )
                wrong.push(plant.key)
        })
        for (const { target, parents, chance } of MUTATIONS) {
            // a weed that comes up by itself is no mutation to the game
            if (parents.length === 0) continue
            const near = Object.fromEntries(Object.keys(garden.plants).map(key => [key, 0]))
            for (const key of parents) near[key]++
            const real = garden.getMuts(near, near).find(([key]) => key === target)
            if (!real || Math.abs(real[1] * 100 - chance) > 1e-9) wrong.push(`${parents} > ${target}`)
        }
        return wrong
    })
    expect(wrong).toEqual([])
})
