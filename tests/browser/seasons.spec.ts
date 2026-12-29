const { test, expect, publish } = require('./fixtures.ts')

// a run rich enough to switch, with the heavenly upgrade that allows it
async function late(game, setup = '') {
    await game.evaluate(setup => {
        // the game starts seasons of its own by the calendar
        Game.season = Game.baseSeason = ''
        Game.Upgrades['Season switcher'].bought = 1
        for (const { trigger } of Object.values<any>(Game.seasons)) Game.Unlock(trigger)
        Game.cookies = 1e30
        Game.cookiesEarned = 1e30
        // eslint-disable-next-line no-new-func
        new Function(setup)()
        Game.RebuildUpgrades()
        Alakazam.store.setSetting('enabled', true)
    }, setup)
    await publish(game)
    // a rebuilt switch shows as out of reach until the game next draws the store
    await game.waitForFunction(() =>
        document.querySelector('#toggleUpgrades .crate.upgrade.enabled, #toggleUpgrades .pieTimer')
    )
    // and the bank is only believed once the counter has climbed to it
    await game.waitForFunction(() => Alakazam.live.readGlobals().cookies > Game.cookies * 0.99)
}

const tick = game => game.evaluate(() => Alakazam.registry.get('seasons').tick())

test('the season tables match the game', async ({ game }: Record<string, any>) => {
    const { ours, theirs } = await game.evaluate(() => {
        const D = Alakazam.data.seasons
        const ids = names => names.map(name => Game.Upgrades[name].id)
        const drops = {
            christmas: Game.reindeerDrops,
            valentines: Game.heartDrops,
            easter: Game.easterEggs,
            halloween: Game.halloweenDrops
        }
        const names = Object.keys(D.SEASONS)
        return {
            ours: {
                drops: names.map(name => D.SEASONS[name].drops),
                triggers: names.map(name => D.SEASONS[name].trigger),
                hearts: D.HEART_PRICES.map(price => [
                    price.toPrecision(6),
                    (price * D.HEART_UNLOCK_SHARE).toPrecision(6)
                ]),
                hat: D.FESTIVE_HAT,
                santa: D.SANTA_DROPS,
                max: D.SANTA_MAX + 1,
                egg: D.CRUMBLY_EGG,
                eternal: D.ETERNAL_SEASONS
            },
            theirs: {
                drops: names.map(name => ids(drops[name])),
                triggers: names.map(name => Game.Upgrades[Game.seasons[name].trigger].id),
                hearts: Game.heartDrops.map(name => [
                    Game.Upgrades[name].basePrice.toPrecision(6),
                    Game.Upgrades[name].unlockAt.cookies.toPrecision(6)
                ]),
                hat: Game.Upgrades['A festive hat'].id,
                santa: ids(Game.santaDrops),
                max: Game.santaLevels.length,
                egg: Game.Upgrades['A crumbly egg'].id,
                eternal: Game.Upgrades['Eternal seasons'].id
            }
        }
    })
    expect(ours).toEqual(theirs)
})

test('the modelled price of a switch matches the biscuit', async ({ game }: Record<string, any>) => {
    const prices = await game.evaluate(() => {
        Game.Objects.Cursor.amount = 200
        Game.CalculateGains()
        return [0, 3, 8].map(uses => {
            Game.seasonUses = uses
            Game.computeSeasonPrices()
            return [
                Alakazam.strategy.seasons.switchCost(uses, Game.unbuffedCps).cookies,
                Game.Upgrades['Festive biscuit'].getPrice()
            ]
        })
    })
    for (const [ours, theirs] of prices) expect(Math.abs(ours - theirs) / theirs).toBeLessThan(1e-6)
})

test('starts a season and never clicks it off again', async ({ game }: Record<string, any>) => {
    await late(game)
    await tick(game)
    expect(await game.evaluate(() => [Game.season, Game.seasonUses])).toEqual(['valentines', 1])
    // on the old save it would look as if nothing had happened
    await tick(game)
    expect(await game.evaluate(() => Game.seasonUses)).toBe(1)
    await publish(game)
    await game.waitForTimeout(200)
    expect(await game.evaluate(() => Alakazam.seasons.biscuit('valentines') === null)).toBe(true)
    await tick(game)
    expect(await game.evaluate(() => [Game.season, Game.seasonUses])).toEqual(['valentines', 1])
})

test('moves on once the hearts are bought', async ({ game }: Record<string, any>) => {
    await late(game, `for (const name of Game.heartDrops) Game.Upgrades[name].earn()`)
    expect(await game.evaluate(() => Alakazam.seasons.state().season)).toBe('')
    await tick(game)
    expect(await game.evaluate(() => Game.season)).toBe('christmas')
})

for (const dragon of [false, true]) {
    test(`trains Santa to the top ${dragon ? 'next to the dragon' : 'on his own'}`, async ({
        game
    }: Record<string, any>) => {
        test.slow()
        await late(
            game,
            `Game.season = 'christmas'; Game.Upgrades['A festive hat'].earn();
            ${dragon ? `Game.Upgrades['A crumbly egg'].earn();` : ''}`
        )
        const result = await game.evaluate(async () => {
            // the page has to hold still for this, so the autoclicker keeps trying
            const clicker = Alakazam.registry.get('autoclick')
            const clicking = setInterval(() => clicker.tick(), 20)
            await Alakazam.registry.get('seasons').tick()
            clearInterval(clicking)
            return {
                level: Game.santaLevel,
                won: Game.Achievements['All hail Santa'].won,
                presents: Game.santaDrops.filter(name => Game.HasUnlocked(name)).length,
                dragon: Game.dragonLevel,
                open: Alakazam.act.santa.level()
            }
        })
        expect(result).toEqual({ level: 14, won: 1, presents: 14, dragon: 0, open: null })
    })
}

test('a panel the player has open is left alone', async ({ game }: Record<string, any>) => {
    await late(game, `Game.season = 'christmas'; Game.Upgrades['A festive hat'].earn()`)
    const result = await game.evaluate(async () => {
        Game.specialTab = 'santa'
        Game.ToggleSpecialMenu(1)
        await Alakazam.registry.get('seasons').tick()
        return { level: Game.santaLevel, open: Alakazam.act.santa.level() }
    })
    expect(result).toEqual({ level: 0, open: 0 })
})
