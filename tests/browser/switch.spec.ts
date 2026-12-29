const { test, expect, publish } = require('./fixtures.ts')

// a run rich enough for the switch, clicking hard
async function combo(game, { mouse = true, buff = true, owned = false } = {}) {
    await game.evaluate(
        ({ mouse, owned }) => {
            Game.season = Game.baseSeason = ''
            Object.assign(Game.Objects.Cursor, { amount: 100 })
            Object.assign(Game.Objects.Mine, { amount: 200 })
            // clicks worth a share of production each, or next to nothing
            const mice = ['Plastic', 'Iron', 'Titanium', 'Adamantium', 'Unobtainium', 'Eludium']
            if (mouse) for (const name of mice) Game.Upgrades[name + ' mouse'].bought = 1
            Game.Upgrades['Get lucky'].bought = 1
            Game.Upgrades['Golden switch'].bought = 1
            Game.Unlock(owned ? 'Golden switch [on]' : 'Golden switch [off]')
            if (owned) Game.Upgrades['Golden switch [off]'].bought = 1
            Game.cookies = Game.cookiesEarned = 1e13
            Game.CalculateGains()
            Game.RebuildUpgrades()
            Alakazam.store.setSetting('enabled', true)
        },
        { mouse, owned }
    )
    await publish(game)
    await game.waitForFunction(
        id => {
            const crate = document.querySelector(`#toggleUpgrades .crate.upgrade[data-id="${id}"]`)
            return crate && crate.classList.contains('enabled')
        },
        owned ? 332 : 331
    )
    if (buff) await game.evaluate(() => void Game.gainBuff('click frenzy', 26, 777))
}

// the module on its own clock, with the big cookie clicked fifteen times a second
async function play(game, seconds: number) {
    return game.evaluate(async seconds => {
        const cookie = document.getElementById('bigCookie')
        const clicking = setInterval(() => cookie.click(), 1000 / 15)
        const until = Date.now() + seconds * 1000
        while (Date.now() < until) {
            await Alakazam.registry.get('buffs').tick()
            await Alakazam.registry.get('goldenSwitch').tick()
            await new Promise(resolve => setTimeout(resolve, 300))
        }
        clearInterval(clicking)
        return {
            on: !!Game.Has('Golden switch [off]'),
            shown: Alakazam.goldenSwitch.isOn(),
            uses: window.__alakazam.goldenSwitch.uses,
            holding: Alakazam.goldenSwitch.holding(),
            cps: Game.cookiesPs
        }
    }, seconds)
}

test('goes on for a Click frenzy and off again after it', async ({ game }: Record<string, any>) => {
    test.slow()
    await combo(game)
    const during = await play(game, 6)
    expect(during).toMatchObject({ on: true, shown: true, uses: 1 })
    // the way back is set aside while it is on
    expect(during.holding / (3600 * during.cps)).toBeCloseTo(1, 1)
    await game.evaluate(() => Game.killBuff('Click frenzy'))
    expect(await play(game, 3)).toMatchObject({ on: false, shown: false, uses: 1, holding: 0 })
})

test('clicks worth too little do not pay for it', async ({ game }: Record<string, any>) => {
    await combo(game, { mouse: false })
    expect(await play(game, 5)).toMatchObject({ on: false, uses: 0 })
})

test('a switch the player turned on stays on', async ({ game }: Record<string, any>) => {
    await combo(game, { buff: false, owned: true })
    expect(await play(game, 2)).toMatchObject({ on: true, shown: true, uses: 0, holding: 0 })
})

test('one left on by a page that closed mid-combo is turned off', async ({
    game
}: Record<string, any>) => {
    await combo(game, { buff: false, owned: true })
    await game.evaluate(() => Alakazam.store.set('goldenSwitchOn', true))
    expect(await play(game, 3)).toMatchObject({ on: false, shown: false })
})
