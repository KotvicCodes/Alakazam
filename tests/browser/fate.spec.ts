const { test, expect, minigame, publish } = require('./fixtures.ts')

test('predicted fates match what the game actually conjures', async ({ game }: Record<string, any>) => {
    test.slow()
    await minigame(game, 'Wizard tower')
    const report = await game.evaluate(() => {
        const grimoire = Game.Objects['Wizard tower'].minigame
        const spell = grimoire.spells['hand of fate']
        const { predict } = Alakazam.strategy.fate
        const seen = {}
        const wrong = []
        let casts = 0
        const seasons = ['', 'christmas', 'valentines', 'fools', 'easter', 'halloween']
        const situations = [
            {},
            { shimmers: 2 },
            { buff: 'dragonflight', dragonflight: true },
            { buff: 'magic adept', adept: true },
            { buff: 'magic inept', inept: true },
            { supremeIntellect: 1 },
            { buildings: 5 }
        ]
        for (const season of seasons) {
            for (const [index, situation] of situations.entries()) {
                Game.season = season
                Game.killBuffs()
                Game.updateBuffs()
                if (situation.buff) Game.gainBuff(situation.buff, 600, 10)
                Game.dragonAura = situation.supremeIntellect ? 20 : 0
                Game.BuildingsOwned = situation.buildings ?? 50
                for (let n = 0; n < 150; n++) {
                    Game.killShimmers()
                    for (let i = 0; i < (situation.shimmers || 0); i++) new Game.shimmer('golden')
                    Game.seed = 'abcdefghij'.slice(index, index + 5)
                    const cast = index * 1000 + n * 7
                    grimoire.spellsCastTotal = cast
                    grimoire.magic = 1e9
                    const expected = predict({
                        seed: Game.seed,
                        cast,
                        season,
                        buildings: Game.BuildingsOwned,
                        ...situation
                    })
                    if (!grimoire.castSpell(spell)) throw new Error('cast refused')
                    const conjured = Game.shimmers[Game.shimmers.length - 1]
                    casts++
                    seen[conjured.force] = (seen[conjured.force] || 0) + 1
                    if (conjured.force !== expected.effect || !!conjured.wrath !== expected.backfire)
                        wrong.push({ season, situation, cast, got: conjured.force, expected })
                }
            }
        }
        Game.killShimmers()
        return { casts, seen, wrong: wrong.slice(0, 5), misses: wrong.length }
    })
    expect(report.wrong).toEqual([])
    expect(report.misses).toBe(0)
    expect(report.casts).toBe(6300)
    // the sample has to have reached the interesting branches to mean anything
    for (const effect of [
        'click frenzy',
        'building special',
        'blood frenzy',
        'clot',
        'cookie storm drop'
    ])
        expect(report.seen[effect]).toBeGreaterThan(0)
})

async function tower(game, cast: number, towers = 100) {
    await minigame(game, 'Wizard tower')
    return game.evaluate(
        async ({ cast, towers }) => {
            const building = Game.Objects['Wizard tower']
            building.amount = towers
            Game.Objects.Cursor.amount = 50
            Game.BuildingsOwned = 150
            Game.killShimmers()
            Game.killBuffs()
            Game.seed = 'abcde'
            Game.season = ''
            building.minigame.spellsCastTotal = cast
            building.minigame.computeMagicM()
            building.minigame.magic = building.minigame.magicM
            Alakazam.store.setSetting('enabled', true)
            Game.WriteSave()
            await Alakazam.registry.get('saveWatch').tick()
        },
        { cast, towers }
    )
}

const nameBuffs = () => {
    window.settleBuffs = async () => {
        for (let i = 0; i < 20 && !Alakazam.buffs.active().every(b => b.effect); i++) {
            await Alakazam.registry.get('buffs').tick()
            await new Promise(resolve => setTimeout(resolve, 50))
        }
        // the ready marks and prices update every fifth logic frame
        await new Promise(resolve => setTimeout(resolve, 400))
    }
}

test('a Frenzy is turned into a Click frenzy one spell further on, with the panel closed', async ({
    game
}: Record<string, any>) => {
    const cast = await game.evaluate(() => {
        const { forecast } = Alakazam.strategy.fate
        for (let cast = 5; ; cast++) {
            const [now, next] = forecast({ seed: 'abcde', cast, buildings: 150 }, 2)
            if (now.effect === 'clot' && next.effect === 'click frenzy') return cast
        }
    })
    // enough towers to pay for the spell that moves on and Fate after it
    await tower(game, cast, 500)
    await game.evaluate(nameBuffs)
    const result = await game.evaluate(async cast => {
        const grimoire = Game.Objects['Wizard tower'].minigame
        Game.Objects['Wizard tower'].switchMinigame(0)
        Game.gainBuff('frenzy', 600, 7)
        await window.settleBuffs()
        const spells = []
        for (let i = 0; i < 6 && !Game.hasBuff('Click frenzy'); i++) {
            const before = grimoire.spellsCastTotal
            await Alakazam.registry.get('grimoire').tick()
            spells.push(grimoire.spellsCastTotal - before)
            await window.settleBuffs()
            await Alakazam.registry.get('shimmers').tick()
        }
        return { casts: grimoire.spellsCastTotal - cast, combo: !!Game.hasBuff('Click frenzy'), spells }
    }, cast)
    expect(result.combo).toBe(true)
    expect(result.casts).toBe(2)
})

test('an Elder frenzy backfire is cast into a Frenzy and its wrath cookie taken', async ({
    game
}: Record<string, any>) => {
    const cast = await game.evaluate(() => {
        for (let cast = 5; ; cast++) {
            const state = { seed: 'abcde', cast, buildings: 150 }
            if (Alakazam.strategy.fate.predict(state).effect === 'blood frenzy') return cast
        }
    })
    await tower(game, cast)
    await game.evaluate(nameBuffs)
    const buffs = await game.evaluate(async () => {
        Game.gainBuff('frenzy', 600, 7)
        await window.settleBuffs()
        await Alakazam.registry.get('grimoire').tick()
        await Alakazam.registry.get('shimmers').tick()
        return Object.keys(Game.buffs)
    })
    expect(buffs).toContain('Elder frenzy')
})

test('magic is tracked while the grimoire is closed', async ({ game }: Record<string, any>) => {
    await tower(game, 0)
    const { estimated, actual, shown } = await game.evaluate(async () => {
        const building = Game.Objects['Wizard tower']
        const grimoire = building.minigame
        grimoire.magic = 5
        await new Promise(resolve => setTimeout(resolve, 500))
        Alakazam.grimoire.state()
        building.switchMinigame(0)
        await new Promise(resolve => setTimeout(resolve, 6000))
        return {
            estimated: Alakazam.grimoire.state().magic,
            actual: grimoire.magic,
            shown: parseFloat(document.getElementById('grimoireBarText').innerText)
        }
    })
    // the frozen bar is what the module used to act on
    expect(actual - shown).toBeGreaterThan(0)
    expect(Math.abs(estimated - actual)).toBeLessThan(1)
})

test('whatever the save has not heard of yet stops the forecast', async ({
    game
}: Record<string, any>) => {
    await minigame(game, 'Wizard tower')
    await game.evaluate(() => {
        Game.Objects['Wizard tower'].amount = 100
        Game.Upgrades['Season switcher'].bought = 1
        Game.Upgrades['Eternal seasons'].bought = 1
        for (const season of Object.values<any>(Game.seasons)) Game.Unlock(season.trigger)
        Game.cookies = Game.cookiesEarned = 1e30
        Game.RebuildUpgrades()
    })
    const forecast = () => game.evaluate(() => Alakazam.grimoire.forecast(3).length)
    const settle = async () => {
        // a save is newer by the clock it is stamped with
        await game.waitForTimeout(50)
        await publish(game)
        expect(await forecast()).toBe(3)
    }
    await settle()

    // the panel is closed before anything could read the new count off it
    await game.evaluate(() => {
        const grimoire = Game.Objects['Wizard tower'].minigame
        grimoire.computeMagicM()
        grimoire.magic = grimoire.magicM
    })
    await game.waitForFunction(() =>
        document.getElementById('grimoireSpell1').classList.contains('ready')
    )
    await game.evaluate(() => {
        document.getElementById('grimoireSpell1').click()
        Game.Objects['Wizard tower'].switchMinigame(0)
    })
    expect(await game.evaluate(() => Game.Objects['Wizard tower'].minigame.spellsCastTotal)).toBe(1)
    expect(await forecast()).toBe(0)
    await game.evaluate(() => Game.killShimmers())
    await settle()

    await game.evaluate(() =>
        document.querySelector<HTMLElement>('#toggleUpgrades .crate[data-id="184"]').click()
    )
    expect(await game.evaluate(() => Game.season)).toBe('valentines')
    expect(await forecast()).toBe(0)
    await settle()

    await game.evaluate(() => {
        const save = Game.WriteSave(1)
        Game.ImportSave()
        document.querySelector<HTMLTextAreaElement>('#textareaPrompt').value = save
        document.getElementById('promptOption0').click()
    })
    expect(await forecast()).toBe(0)
})
