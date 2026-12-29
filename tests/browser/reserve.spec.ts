const { test, expect, publish, minigame, loadAlakazam, openGame, localOnly } = require('./fixtures.ts')

test('the modelled golden cookie interval matches the timers the game rolls', async ({
    game
}: Record<string, any>) => {
    const result = await game.evaluate(async () => {
        const out = []
        for (const owned of [
            [],
            ['Lucky day'],
            ['Lucky day', 'Serendipity', 'Get lucky', 'Heavenly luck']
        ]) {
            for (const name of ['Lucky day', 'Serendipity', 'Get lucky', 'Heavenly luck'])
                Game.Upgrades[name].bought = owned.includes(name) ? 1 : 0
            Game.WriteSave()
            await Alakazam.registry.get('saveWatch').tick()
            const type = Game.shimmerTypes.golden
            const min = type.getMinTime(type)
            const max = type.getMaxTime(type)
            // the exact expectation of the game's own per-frame spawn roll
            let alive = 1
            let mean = 0
            for (let t = 0; t <= max; t++) {
                mean += alive
                alive *= 1 - Math.pow(Math.max(0, (t - min) / (max - min)), 5)
            }
            const model = Alakazam.strategy.reserve.model({
                upgrades: Alakazam.save.get().upgrades,
                baseCps: 1000
            })
            out.push({ game: mean / Game.fps, model: model.interval })
        }
        return out
    })
    for (const { game: actual, model } of result) {
        expect(Math.abs(model - actual) / actual).toBeLessThan(0.02)
    }
})

test('Lucky pays its cap from the modelled reserve and less from a smaller bank', async ({
    game
}: Record<string, any>) => {
    const paid = await game.evaluate(() => {
        Game.Objects.Cursor.amount = 200
        Game.recalculateGains = 1
        Game.CalculateGains()
        const cap = Alakazam.strategy.reserve.LUCKY_CAP_S * Game.cookiesPs
        return [cap, cap * 2, cap / 2].map(bank => {
            Game.cookies = bank
            const shimmer = new Game.shimmer('golden', { noWrath: true })
            shimmer.force = 'multiply cookies'
            Alakazam.input.simulateClick(shimmer.l)
            return Game.cookies - bank
        })
    })
    expect(paid[1]).toBeCloseTo(paid[0], 0)
    expect(paid[2]).toBeCloseTo((paid[0] - 13) / 2 + 13, 0)
})

test('wrath cookies are taken under Sugar blessing and left alone under Frenzy', async ({
    page,
    context
}: Record<string, any>) => {
    await localOnly(context)
    await openGame(page)
    await loadAlakazam(page)
    const clicked = await page.evaluate(async () => {
        Alakazam.store.setSetting('enabled', true)
        const attempt = async buff => {
            Game.killBuffs()
            Game.killShimmers()
            Game.updateBuffs()
            if (buff === 'sugar blessing') Game.gainBuff(buff, 24 * 60 * 60, 1)
            else Game.gainBuff(buff, 77, 7)
            // the buff's name comes from its tooltip, one hover per tick
            for (let i = 0; i < 20 && !Alakazam.buffs.active().every(b => b.effect); i++) {
                await Alakazam.registry.get('buffs').tick()
                await new Promise(resolve => setTimeout(resolve, 50))
            }
            const shimmer = new Game.shimmer('golden', { wrath: true })
            shimmer.force = 'blab'
            await Alakazam.registry.get('shimmers').tick()
            return !Game.shimmers.includes(shimmer)
        }
        return [await attempt('sugar blessing'), await attempt('frenzy')]
    })
    expect(clicked).toEqual([true, false])
})

test('Chocolate egg stays in the store while ordinary upgrades are bought', async ({
    game
}: Record<string, any>) => {
    await game.evaluate(() => {
        Game.cookies = 1e30
        Game.Upgrades['Chocolate egg'].unlocked = 1
        Game.Upgrades['Reinforced index finger'].unlocked = 1
        Game.RebuildUpgrades()
    })
    await publish(game)
    const state = await game.evaluate(async () => {
        Alakazam.store.setSetting('enabled', true)
        const ctx = { budget: { take: () => true, left: 1 } }
        for (let i = 0; i < 12 && !Game.Has('Reinforced index finger'); i++) {
            await Alakazam.registry.get('catalog').tick()
            await Alakazam.registry.get('purchase').tick(ctx)
        }
        return [Game.Has('Reinforced index finger'), Game.Has('Chocolate egg')].map(Boolean)
    })
    expect(state).toEqual([true, false])
})

test('production is read whole while wrinklers are eating from it', async ({
    game
}: Record<string, any>) => {
    await game.evaluate(() => {
        Game.season = Game.baseSeason = ''
        Game.Objects.Cursor.amount = 200
        for (const wrinkler of Game.wrinklers.slice(0, 9)) {
            wrinkler.phase = 2
            wrinkler.close = 1
            wrinkler.hp = 3
            wrinkler.sucked = 10
        }
        Game.CalculateGains()
    })
    await publish(game)
    await game.waitForFunction(() =>
        document.getElementById('cookiesPerSecond').classList.contains('wrinkled')
    )
    const [shown, gross, actual] = await game.evaluate(() => {
        const shown = Alakazam.live.readGlobals().cps
        return [shown, Alakazam.income.grossCps(shown), Game.cookiesPs]
    })
    expect(shown / actual).toBeCloseTo(0.55, 1)
    expect(Math.abs(gross / actual - 1)).toBeLessThan(0.02)
})

test('wrinklers the save has not heard of are counted', async ({ game }: Record<string, any>) => {
    await game.evaluate(() => {
        Game.season = Game.baseSeason = ''
        Game.Objects.Cursor.amount = 200
        Game.CalculateGains()
    })
    await publish(game)
    const settled = () =>
        game.waitForFunction(() => {
            const shown = Alakazam.live.readGlobals().cps
            return Math.abs(shown / (Game.cookiesPs * (1 - Game.cpsSucked)) - 1) < 0.01
        })
    const error = () =>
        game.evaluate(() => {
            const shown = Alakazam.live.readGlobals().cps
            return Math.abs(Alakazam.income.grossCps(shown) / Game.cookiesPs - 1)
        })
    const latch = count =>
        game.evaluate(count => {
            for (const wrinkler of Game.wrinklers.slice(0, count)) {
                wrinkler.phase = 2
                wrinkler.close = 1
                wrinkler.hp = 3
            }
            Game.CalculateGains()
        }, count)
    await settled()
    expect(await error()).toBeLessThan(0.02)
    for (const count of [1, 3, 9]) {
        await latch(count)
        await settled()
        expect(await error()).toBeLessThan(0.02)
    }
    // buildings that were sold and bought back are not mistaken for one
    const cursors = amount =>
        game.evaluate(amount => {
            const { Cursor } = Game.Objects
            if (amount < 0) Cursor.sell(-amount)
            else Cursor.getFree(amount)
            Game.CalculateGains()
        }, amount)
    await cursors(-90)
    await game.waitForFunction(() => Alakazam.live.readProducts()[0]?.owned === 110)
    await settled()
    expect(await error()).toBeLessThan(0.02)
    await cursors(90)
    await game.waitForFunction(() => Alakazam.live.readProducts()[0]?.owned === 200)
    await settled()
    expect(await error()).toBeLessThan(0.02)
    // what a buff changes is not mistaken for a wrinkler either
    for (const change of [
        () => void Game.gainBuff('frenzy', 77, 7),
        () => Game.killBuff('Frenzy'),
        () => void Game.gainBuff('clot', 66, 0.5)
    ]) {
        await game.evaluate(change)
        await game.evaluate(() => Game.CalculateGains())
        await settled()
        expect(await error()).toBeLessThan(0.02)
    }
    // nor is one that has ended while the counter has yet to be redrawn
    await game.evaluate(() => {
        Game.killBuff('Clot')
        Game.gainBuff('frenzy', 77, 7)
        Game.CalculateGains()
    })
    await settled()
    await error()
    await game.evaluate(() => {
        const { live } = Alakazam
        const { readBuffs } = live
        live.readBuffs = () => []
        Alakazam.income.grossCps(live.readGlobals().cps)
        live.readBuffs = readBuffs
        Game.killBuff('Frenzy')
        Game.CalculateGains()
    })
    await settled()
    expect(await error()).toBeLessThan(0.02)
    await publish(game)
    expect(await error()).toBeLessThan(0.02)
})

test('every crop on its last tick is taken in one pass', async ({ game }: Record<string, any>) => {
    await minigame(game, 'Farm')
    await game.evaluate(() => {
        const farm = Game.Objects.Farm
        farm.amount = 300
        farm.level = 9
        // nowhere near enough to cover the payout
        Game.cookies = 1
        const garden = farm.minigame
        const berry = garden.plants.bakeberry
        garden.unlockSeed(berry)
        garden.nextStep = Date.now() + 1e9
        for (const tile of garden.plot.flat()) tile[0] = tile[1] = 0
        for (const tile of garden.plot[2].slice(1, 5)) {
            tile[0] = berry.id + 1
            tile[1] = 99
        }
        garden.buildPlot()
        Alakazam.store.setSetting('enabled', true)
    })
    await publish(game)
    const left = await game.evaluate(async () => {
        await Alakazam.registry.get('garden').tick()
        const { plot, plants } = Game.Objects.Farm.minigame
        return plot.flat().filter(tile => tile[0] === plants.bakeberry.id + 1).length
    })
    expect(left).toBe(0)
})
