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

// starts a visit to Santa and stops it in the middle of a wait
async function pauseVisit(game, level) {
    await late(game, `Game.season = 'christmas'; Game.Upgrades['A festive hat'].earn()`)
    await game.evaluate(level => {
        const { safety, registry, act } = Alakazam
        const wait = safety.wait
        const paused = new Promise<void>(resolve => {
            window.resumeVisit = () => {
                safety.wait = wait
                resolve()
            }
        })
        safety.wait = async (owner, ms) => {
            await wait(owner, ms)
            if (act.santa.level() !== level) return
            window.visitPaused = true
            await paused
            // a wait ends with this check
            await wait(owner, 0)
        }
        const visit = registry.get('seasons').tick() as Promise<void>
        window.visit = visit.catch(err => {
            if (!safety.isCancellation(err)) throw err
        })
    }, level)
    await game.waitForFunction(() => window.visitPaused)
}

const endVisit = game =>
    game.evaluate(async () => {
        window.resumeVisit()
        await window.visit
        return { level: Game.santaLevel, open: Alakazam.act.santa.level() }
    })

test('Santa is left to a player who takes over his panel', async ({ game }: Record<string, any>) => {
    await pauseVisit(game, 3)
    await game.locator('#specialPopup .close').click()
    await game.evaluate(() => {
        Game.specialTab = 'santa'
        Game.ToggleSpecialMenu(1)
    })
    expect(await endVisit(game)).toEqual({ level: 3, open: 3 })
})

test('a visit called off while Santa opens closes him again', async ({ game }: Record<string, any>) => {
    await pauseVisit(game, 0)
    await game.evaluate(() => Alakazam.store.setSetting('seasons', false))
    expect(await endVisit(game)).toEqual({ level: 0, open: null })
    await game.evaluate(() => Alakazam.store.setSetting('seasons', true))
    await tick(game)
    expect(await game.evaluate(() => Game.santaLevel)).toBe(14)
})

test('a panel left behind under a prompt is picked up again', async ({ game }: Record<string, any>) => {
    await pauseVisit(game, 3)
    await game.evaluate(() => Game.Prompt('<h3>Yours</h3>', ['Yes']))
    expect(await endVisit(game)).toEqual({ level: 3, open: 3 })
    const after = await game.evaluate(async () => {
        Game.ClosePrompt()
        await Alakazam.registry.get('seasons').tick()
        return { level: Game.santaLevel, open: Alakazam.act.santa.level() }
    })
    expect(after).toEqual({ level: 14, open: null })
})
