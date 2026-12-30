const { test, expect, publish } = require('./fixtures.ts')

// a run rich enough for the switch, clicking hard
async function combo(game, { mouse = true, buff = true, owned = false, sure = false } = {}) {
    await game.evaluate(
        ({ mouse, owned, sure }) => {
            Game.season = Game.baseSeason = ''
            Object.assign(Game.Objects.Cursor, { amount: 100 })
            Object.assign(Game.Objects.Mine, { amount: 200 })
            // clicks worth a share of production each, or next to nothing
            const mice = Object.keys(Game.Upgrades).filter(name => / mouse$/.test(name))
            if (mouse) for (const name of mice) Game.Upgrades[name].bought = 1
            Game.Upgrades['Get lucky'].bought = 1
            // worth it by a margin, so that a slow machine does not decide the test
            if (sure)
                for (const name of ['Residual luck', 'Lucky day', 'Serendipity'])
                    Game.Upgrades[name].bought = 1
            Game.Upgrades['Golden switch'].bought = 1
            Game.Unlock(owned ? 'Golden switch [on]' : 'Golden switch [off]')
            if (owned) Game.Upgrades['Golden switch [off]'].bought = 1
            // the switch only goes on once the extension has written down that it did
            window.chrome = {
                storage: { local: { set: (_values, done) => done() } }
            } as unknown as typeof window.chrome
            Game.CalculateGains()
            // about what the reserve keeps. A bank far larger is shown too coarsely to
            // see it grow
            Game.cookies = Game.cookiesEarned = Game.cookiesPs * 20000
            Game.RebuildUpgrades()
            Alakazam.store.setSetting('enabled', true)
        },
        { mouse, owned, sure }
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
async function play(game, seconds: number, untilOn = false) {
    return game.evaluate(
        async ({ seconds, untilOn }) => {
            const cookie = document.getElementById('bigCookie')
            // without a detail the game takes only three clicks a second
            const click = () =>
                cookie.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
            const clicking = setInterval(click, 1000 / 15)
            const until = Date.now() + seconds * 1000
            while (Date.now() < until) {
                await Alakazam.registry.get('buffs').tick()
                await Alakazam.registry.get('goldenSwitch').tick()
                await new Promise(resolve => setTimeout(resolve, 300))
                if (untilOn && Alakazam.goldenSwitch.isOn()) break
            }
            clearInterval(clicking)
            return {
                on: !!Game.Has('Golden switch [off]'),
                shown: Alakazam.goldenSwitch.isOn(),
                uses: Alakazam.goldenSwitch.state().uses,
                holding: Alakazam.goldenSwitch.holding(),
                cps: Game.cookiesPs
            }
        },
        { seconds, untilOn }
    )
}

test('goes on for a Click frenzy and off again after it', async ({ game }: Record<string, any>) => {
    test.slow()
    await combo(game, { sure: true })
    const during = await play(game, 15, true)
    expect(during).toMatchObject({ on: true, shown: true, uses: 1 })
    // the way back is set aside while it is on
    expect(during.holding / (3600 * during.cps)).toBeCloseTo(1, 1)
    await game.evaluate(() => Game.killBuff('Click frenzy'))
    expect(await play(game, 3)).toMatchObject({ on: false, shown: false, uses: 1, holding: 0 })
})

test('goes off again even if the player clicked right after it went on', async ({
    game
}: Record<string, any>) => {
    test.slow()
    await combo(game, { sure: true })
    await game.evaluate(() => {
        // what any click of the player does to a transaction that is waiting
        const { until } = Alakazam.transactions
        Alakazam.transactions.until = (...args) => {
            Alakazam.transactions.cancel()
            return until(...args)
        }
    })
    const during = await play(game, 15, true)
    expect(during).toMatchObject({ on: true, shown: true })
    expect(during.holding).toBeGreaterThan(0)
    await game.evaluate(() => Game.killBuff('Click frenzy'))
    expect(await play(game, 4)).toMatchObject({ on: false, shown: false, holding: 0 })
})

test('stays off for a combo in which the player turned it off', async ({
    game
}: Record<string, any>) => {
    test.slow()
    await combo(game, { sure: true })
    expect(await play(game, 15, true)).toMatchObject({ on: true, shown: true })
    await game.evaluate(() => {
        document.querySelector<HTMLElement>('#toggleUpgrades .crate.upgrade[data-id="332"]').click()
        // as much of the combo and of the bank as there was to begin with
        Game.killBuff('Click frenzy')
        Game.gainBuff('click frenzy', 26, 777)
        Game.cookies = Game.cookiesPs * 20000
    })
    expect(await play(game, 6)).toMatchObject({ on: false, shown: false, uses: 1 })
})

test('sets aside the whole price while wrinklers are eating', async ({ game }: Record<string, any>) => {
    await combo(game, { buff: false, owned: true })
    await game.evaluate(() => {
        Alakazam.store.set('goldenSwitchOn', true)
        for (const wrinkler of Game.wrinklers.slice(0, 9)) {
            wrinkler.phase = 2
            wrinkler.close = 1
            wrinkler.hp = 3
            // the game saves none that has not swallowed anything yet
            wrinkler.sucked = 10
        }
        Game.CalculateGains()
    })
    await publish(game)
    await game.waitForFunction(() =>
        document.getElementById('cookiesPerSecond').classList.contains('wrinkled')
    )
    const share = await game.evaluate(
        () => Alakazam.goldenSwitch.holding() / Game.Upgrades['Golden switch [on]'].getPrice()
    )
    expect(share).toBeCloseTo(1, 1)
})

test('a switch clicked by hand belongs to the player, whatever is turned off', async ({
    game
}: Record<string, any>) => {
    test.slow()
    await combo(game, { buff: false, owned: true })
    await game.evaluate(() => {
        Alakazam.store.set('goldenSwitchOn', true)
        Alakazam.store.setSetting('goldenSwitch', false)
    })
    // the module is not looking while it goes off and on again
    for (const id of [332, 331]) {
        await game.locator(`#toggleUpgrades .crate.upgrade.enabled[data-id="${id}"]`).click()
        await game.waitForFunction(
            id => !document.querySelector(`#toggleUpgrades .crate.upgrade[data-id="${id}"]`),
            id
        )
    }
    await game.evaluate(() => Alakazam.store.setSetting('goldenSwitch', true))
    expect(await play(game, 2)).toMatchObject({ on: true, shown: true, holding: 0 })
    expect(await game.evaluate(() => Alakazam.goldenSwitch.state())).toEqual({
        on: true,
        mine: false,
        uses: 0
    })
})

test("is the player's while the module is turned off", async ({ game }: Record<string, any>) => {
    await combo(game, { buff: false, owned: true })
    const read = await game.evaluate(() => {
        const { goldenSwitch, store } = Alakazam
        store.set('goldenSwitchOn', true)
        const now = () => ({
            holds: goldenSwitch.holding() > 0,
            goldensOff: goldenSwitch.goldensOff(),
            mine: goldenSwitch.state().mine
        })
        const managed = now()
        store.setSetting('goldenSwitch', false)
        return { managed, off: now() }
    })
    expect(read).toEqual({
        managed: { holds: true, goldensOff: false, mine: true },
        // nothing will turn it back, so nothing is set aside for that
        off: { holds: false, goldensOff: true, mine: false }
    })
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
