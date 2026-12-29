const { test, expect } = require('./fixtures.ts')

test('the milestone tables match the game', async ({ game }: Record<string, any>) => {
    const { ours, theirs } = await game.evaluate(() => {
        const M = Alakazam.data.milestones
        const others = Game.ObjectsById.slice(1)
        const tierOf = building => key =>
            Object.entries<any>(building[key])
                .filter(([tier]) => tier !== 'fortune')
                .map(([tier, it]) => [Game.Tiers[tier], it])
        // what the game wins and unlocks when a building count is set
        const wonAt = (index, count) => {
            for (const id of M.ACHIEVEMENTS[index]) Game.AchievementsById[id].won = 0
            Game.ObjectsById[index].amount = count
            Game.ObjectsById[index].buyFunction()
            return M.ACHIEVEMENTS[index].filter(id => Game.AchievementsById[id].won).length
        }
        return {
            ours: {
                tiers: others.map(() => M.TIERS.map(t => [t.at, t.price])),
                counts: others.map(() => M.ACHIEVEMENT_COUNTS),
                ids: M.ACHIEVEMENTS.slice(1),
                cursor: M.CURSOR_COUNTS.map((_, i) => [i, i + 1]),
                every: M.EVERY.map(g => g.name),
                shadow: M.SHADOW,
                kittens: Object.keys(M.KITTENS).length
            },
            theirs: {
                tiers: others.map(o =>
                    tierOf(o)('tieredUpgrades').map(([tier, u]) => [
                        tier.unlock,
                        Number((u.basePrice / o.basePrice).toPrecision(6))
                    ])
                ),
                counts: others.map(o => tierOf(o)('tieredAchievs').map(([tier]) => tier.achievUnlock)),
                ids: others.map(o => tierOf(o)('tieredAchievs').map(([, a]) => a.id)),
                cursor: M.CURSOR_COUNTS.map(at => [wonAt(0, at - 1), wonAt(0, at)]),
                every: M.EVERY.map(g => Game.AchievementsById[g.id].name),
                shadow:
                    Game.AchievementsById.constructor === Object
                        ? Object.values<any>(Game.AchievementsById)
                              .filter(a => !Game.CountsAsAchievementOwned(a.pool))
                              .map(a => a.id)
                        : [],
                kittens: Object.values<any>(Game.Upgrades).filter(
                    u =>
                        (/^Kitten /.test(u.name) && u.name !== 'Kitten wages') ||
                        u.name === 'Fortune #103'
                ).length
            }
        }
    })
    expect(ours).toEqual(theirs)
})

test('the value of an achievement matches what the game pays for one', async ({
    game
}: Record<string, any>) => {
    const { modelled, actual } = await game.evaluate(() => {
        const kittens = Object.keys(Alakazam.data.milestones.KITTENS).map(Number)
        for (const id of kittens) Game.UpgradesById[id].bought = 1
        Game.ObjectsById[2].amount = 100
        for (let id = 40; id < 60; id++) Game.Win(Game.AchievementsById[id].name)
        // this wins production achievements of its own, which count from the next time
        for (let n = -1; n !== Game.AchievementsOwned;) {
            n = Game.AchievementsOwned
            Game.CalculateGains()
        }
        const before = Game.cookiesPs
        const modelled = Alakazam.strategy.milestones.milkGain(
            Array.from({ length: Game.UpgradesN }, (_, id) => ({
                bought: !!Game.UpgradesById[id]?.bought
            })),
            Array.from({ length: Game.AchievementsN }, (_, id) => !!Game.AchievementsById[id]?.won)
        )
        Game.Win(Game.AchievementsById[91].name)
        Game.CalculateGains()
        return { modelled, actual: Game.cookiesPs / before - 1 }
    })
    expect(Math.abs(modelled - actual) / actual).toBeLessThan(0.001)
})

test('the biscuits cost and unlock where the table says', async ({ game }: Record<string, any>) => {
    const wrong = await game.evaluate(() => {
        const biscuits = [334, 335, 336, 337, 400, 477, 478, 479, 497, 659, 699, 767, 862]
        return Alakazam.data.milestones.EVERY.filter(g => g.biscuit).filter((goal, i) => {
            const u = Game.UpgradesById[biscuits[i]]
            const text = new RegExp(`owning ${goal.count(0, 20)} of everything`)
            return !(
                Math.abs(u.basePrice / goal.biscuit - 1) < 1e-9 &&
                u.power === 100 * Alakazam.data.milestones.BISCUIT_GAIN &&
                text.test(u.baseDesc || u.desc)
            )
        })
    })
    expect(wrong).toEqual([])
})
