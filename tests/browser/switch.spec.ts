const { test, expect, publish } = require('./fixtures.ts')

// a run rich enough for the switch, clicking hard
async function combo(game, { mouse = true, buff = true, owned = false } = {}) {
    await game.evaluate(
        ({ mouse, owned }) => {
            Game.season = Game.baseSeason = ''
            Object.assign(Game.Objects.Cursor, { amount: 100 })
            Object.assign(Game.Objects.Mine, { amount: 200 })
            // clicks worth a share of production each, or next to nothing
            const mice = Object.keys(Game.Upgrades).filter(name => / mouse$/.test(name))
            if (mouse) for (const name of mice) Game.Upgrades[name].bought = 1
            Game.Upgrades['Get lucky'].bought = 1
            Game.Upgrades['Golden switch'].bought = 1
            Game.Unlock(owned ? 'Golden switch [on]' : 'Golden switch [off]')
            if (owned) Game.Upgrades['Golden switch [off]'].bought = 1
            Game.CalculateGains()
            // about what the reserve keeps. A bank far larger is shown too coarsely to
            // see it grow
            Game.cookies = Game.cookiesEarned = Game.cookiesPs * 20000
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
    // the counter runs up to a new balance over about a second
    await game.waitForFunction(() => Math.abs(Game.cookiesd / Game.cookies - 1) < 1e-3)
    if (buff) await game.evaluate(() => void Game.gainBuff('click frenzy', 26, 777))
}

// the module on its own clock, with the big cookie clicked fifteen times a second
async function play(game, seconds: number) {
    return game.evaluate(async seconds => {
        const cookie = document.getElementById('bigCookie')
        // without a detail the game takes only three clicks a second
        const click = () => cookie.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
        const clicking = setInterval(click, 1000 / 15)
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

test('gets the bank and the store while everything else is spending', async ({
    game
}: Record<string, any>) => {
    test.slow()
    await combo(game, { buff: false })
    // worth it by a margin, so that the wait for the bank does not decide the test
    await game.evaluate(() => {
        for (const name of ['Residual luck', 'Lucky day', 'Serendipity']) Game.Upgrades[name].bought = 1
    })
    await publish(game)
    await game.evaluate(async () => {
        const busy = ['autoclick', 'purchase', 'goldenSwitch', 'enabled']
        for (const key of Object.keys(Alakazam.store.DEFAULTS))
            Alakazam.store.setSetting(key, busy.includes(key))
        // more to buy than there will ever be cookies for
        Game.Objects.Grandma.amount = Game.Objects.Farm.amount = 50
        Alakazam.scheduler.start()
        await new Promise(resolve => setTimeout(resolve, 12000))
        // half of what the switch costs
        Game.cookies = Game.cookiesPs * 1800
        Game.gainBuff('click frenzy', 26, 777)
    })
    await game.waitForFunction(() => Alakazam.goldenSwitch.isOn(), null, { timeout: 15000 })
    // and once it is paid for, buying goes on
    const bought = await game.evaluate(() => Alakazam.purchase.totalBought())
    await game.waitForFunction(n => Alakazam.purchase.totalBought() > n, bought, { timeout: 15000 })
})
