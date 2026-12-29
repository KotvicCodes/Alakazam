const { test, expect, publish } = require('./fixtures.ts')

// the four minigames unlocked, a lump to spare and the switch in the store
async function sweet(game, { minutes = 60, lumps = 5, ask = 1, craving = 1 } = {}) {
    await game.evaluate(
        ({ minutes, lumps, ask, craving }) => {
            Game.season = Game.baseSeason = ''
            Game.startDate = Date.now() - minutes * 60000
            Game.Objects.Cursor.amount = 100
            for (const name of ['Farm', 'Bank', 'Temple', 'Wizard tower']) {
                Game.Objects[name].amount = 10
                Game.Objects[name].level = 1
                document.getElementById('productLevel' + Game.Objects[name].id).textContent = 'lvl 1'
            }
            Game.lumps = lumps
            Game.lumpsTotal = 10
            Game.lumpT = Date.now()
            Game.prefs.askLumps = ask
            Game.Upgrades['Sugar craving'].bought = craving
            if (craving) Game.Unlock('Sugar frenzy')
            Game.cookies = Game.cookiesEarned = 1e12
            Game.CalculateGains()
            Game.RebuildUpgrades()
            Alakazam.store.setSetting('enabled', true)
        },
        { minutes, lumps, ask, craving }
    )
    await publish(game)
    // the balance is read off the page, which the game has yet to redraw
    await game.waitForFunction(
        lumps => document.getElementById('lumpsAmount').innerText.trim() === String(lumps),
        lumps
    )
    if (craving)
        await game.waitForFunction(() =>
            document.querySelector('#toggleUpgrades .crate.upgrade.enabled[data-id="452"]')
        )
}

const tick = game => game.evaluate(() => Alakazam.registry.get('lumps').tick())
const state = game =>
    game.evaluate(() => ({
        frenzy: !!Game.hasBuff('Sugar frenzy'),
        lumps: Game.lumps,
        prompt: !!Game.promptOn
    }))

for (const ask of [1, 0]) {
    test(`triples production once for one lump (confirmation ${ask ? 'on' : 'off'})`, async ({
        game
    }: Record<string, any>) => {
        await sweet(game, { ask })
        await tick(game)
        expect(await state(game)).toEqual({ frenzy: true, lumps: 4, prompt: false })
        // the switch is gone for this ascension, and lumps go to levels again
        await game.evaluate(() => Game.killBuff('Sugar frenzy'))
        await publish(game)
        await tick(game)
        expect((await state(game)).frenzy).toBe(false)
    })
}

test('leaves the first half hour of a run alone', async ({ game }: Record<string, any>) => {
    await sweet(game, { minutes: 20 })
    await tick(game)
    expect((await state(game)).frenzy).toBe(false)
})

test('Sugar frenzy is not mistaken for a combo or for golden cookie income', async ({
    game
}: Record<string, any>) => {
    await sweet(game)
    await tick(game)
    const seen = await game.evaluate(async () => {
        const { buffs, registry, income, live } = Alakazam
        for (let i = 0; i < 20 && !buffs.active()[0]?.effect; i++) await registry.get('buffs').tick()
        Game.CalculateGains()
        await new Promise(resolve => setTimeout(resolve, 200))
        registry.get('income').reset({})
        await registry.get('income').tick()
        return {
            effect: buffs.active()[0].effect.key,
            combo: buffs.comboRunning(),
            spell: buffs.hasSpellComboBuff(),
            ascension: buffs.blocksAscension(),
            ratio: live.readGlobals().cps / income.stats().baseCps
        }
    })
    expect(seen).toMatchObject({
        effect: 'sugar frenzy',
        combo: false,
        spell: false,
        ascension: true
    })
    expect(seen.ratio).toBeCloseTo(3, 3)
})
