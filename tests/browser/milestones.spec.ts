const { test, expect, minigame } = require('./fixtures.ts')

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
        const { UNSHACKLED_BUILDINGS, UNSHACKLED_TIERS } = M
        const regular = Object.values<any>(Game.Tiers).filter(t => t.unshackleUpgrade)
        return {
            ours: {
                upgrades: M.TIER_UPGRADES.slice(1),
                prices: M.BASE_PRICES.map(p => Number(p.toPrecision(6))),
                unshackled: [UNSHACKLED_BUILDINGS, UNSHACKLED_TIERS],
                fingers: M.CURSOR_TIERS.map(t => [t.price, true, true]),
                tiers: others.map(() => M.TIERS.map(t => [t.at, t.price])),
                counts: others.map(() => M.ACHIEVEMENT_COUNTS),
                ids: M.ACHIEVEMENTS.slice(1),
                cursor: M.CURSOR_COUNTS.map((_, i) => [i, i + 1]),
                every: M.EVERY.map(g => g.name),
                shadow: M.SHADOW,
                kittens: Object.keys(M.KITTENS).length
            },
            theirs: {
                upgrades: others.map(o => tierOf(o)('tieredUpgrades').map(([, u]) => u.id)),
                prices: Game.ObjectsById.map(o => Number(o.basePrice.toPrecision(6))),
                unshackled: [
                    Game.ObjectsById.map(o => Game.Upgrades[o.unshackleUpgrade].id),
                    regular.map(t => Game.Upgrades[t.unshackleUpgrade].id)
                ],
                // what it costs, and that it unlocks at that many cursors and not at fewer
                fingers: M.CURSOR_TIERS.map(t => {
                    const u = Game.UpgradesById[t.id]
                    const unlocksAt = count => {
                        u.unlocked = 0
                        Game.Objects.Cursor.amount = count
                        Game.Objects.Cursor.buyFunction()
                        return !!u.unlocked
                    }
                    return [u.basePrice, !unlocksAt(t.at - 1), unlocksAt(t.at)]
                }),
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

test('each kitten multiplies by its own rate', async ({ game }: Record<string, any>) => {
    const rates = await game.evaluate(() => {
        for (let id = 40; id < 60; id++) Game.Win(Game.AchievementsById[id].name)
        const alone = id => {
            for (const other of Object.keys(Alakazam.data.milestones.KITTENS))
                Game.UpgradesById[other].bought = other === id ? 1 : 0
            Game.CalculateGains()
            return Game.cookiesMultByType.kittens
        }
        return Object.entries(Alakazam.data.milestones.KITTENS).map(([id, rate]) => [
            id,
            rate,
            Number(((alone(id) - 1) / Game.milkProgress).toFixed(6))
        ])
    })
    for (const [id, ours, theirs] of rates) expect([id, ours]).toEqual([id, theirs])
})

test('milk is as strong as the game makes it', async ({ game }: Record<string, any>) => {
    await minigame(game, 'Temple')
    const wrong = await game.evaluate(() => {
        const temple = Game.Objects.Temple.minigame
        Game.UpgradesById[31].bought = 1
        for (let id = 40; id < 60; id++) Game.Win(Game.AchievementsById[id].name)
        const out = []
        for (const santa of [0, 1])
            for (const aura of [0, 1, 18, 20])
                for (const slot of [-1, 0, 1, 2]) {
                    Game.UpgradesById[166].bought = santa
                    Game.dragonAura = aura
                    Game.dragonLevel = 24
                    temple.slot = [-1, -1, -1]
                    for (const god of Object.values<any>(temple.gods)) god.slot = -1
                    if (slot !== -1) temple.slotGod(temple.gods.mother, slot)
                    Game.CalculateGains()
                    const theirs = (Game.cookiesMultByType.kittens - 1) / (Game.milkProgress * 0.1)
                    const ours = Alakazam.strategy.milestones.milkStrength({
                        upgrades: { 166: { bought: santa } },
                        auras: [aura, 0],
                        dragonLevel: 24,
                        slots: temple.slot
                    })
                    if (Math.abs(ours - theirs) > 1e-6) out.push({ santa, aura, slot, ours, theirs })
                }
        return out
    })
    expect(wrong).toEqual([])
})

test('an upgrade adds to its building what the goal says', async ({ game }: Record<string, any>) => {
    const wrong = await game.evaluate(() => {
        const M = Alakazam.data.milestones
        const out = []
        const check = (index, owned, ids: number[], setup: number[] = []) => {
            for (const u of Object.values<any>(Game.Upgrades)) u.bought = 0
            for (const other of setup) Game.UpgradesById[other].bought = 1
            Game.ObjectsById.forEach(o => (o.amount = 0))
            Game.Objects.Grandma.amount = 40
            const building = Game.ObjectsById[index]
            building.amount = owned
            const click = () => Game.mouseCps()
            const [cps, perClick] = [building.cps(building), click()]
            const goals = rate =>
                Alakazam.strategy.milestones.goals({
                    buildings: [
                        { index: 1, owned: 40, price: 0 },
                        { index, owned, price: 1, perUnitCps: cps }
                    ],
                    cps: 1,
                    clicksPerSecond: rate,
                    upgrades: Game.UpgradesById,
                    achievements: Array(1000).fill(true)
                })[0]
            const goal = goals(0)
            const at = goal.needs[index]
            const clicks = goals(1).gain - goal.gain
            const ours = [(goal.gain - (at - owned) * cps) / at, clicks]
            for (const id of ids) Game.UpgradesById[id].bought = 1
            const theirs = [building.cps(building) - cps, click() - perClick]
            if (ours.some((x, i) => Math.abs(x - theirs[i]) > 1e-6 * Math.max(1, Math.abs(theirs[i]))))
                out.push({ index, ids, setup, ours, theirs })
        }
        const cursors = M.CURSOR_TIERS.map(t => t.id)
        // the first two come together
        check(0, 0, [0, 1])
        M.CURSOR_TIERS.forEach((t, i) => i > 0 && check(0, t.at - 1, [t.id], cursors.slice(0, i)))
        // and through everything that multiplies a click
        check(0, 99, [5], [0, 1, 2, 3, 4, 164, 225, 290, 649])
        check(0, 99, [5], [0, 1, 2, 3, 4, 768])
        for (const index of [2, 7, 19]) {
            const ids = M.TIER_UPGRADES[index]
            check(index, 24, [ids[2]])
            check(index, 24, [ids[2]], [M.UNSHACKLED_BUILDINGS[index]])
            check(index, 24, [ids[2]], [M.UNSHACKLED_BUILDINGS[index], M.UNSHACKLED_TIERS[2]])
        }
        return out
    })
    expect(wrong).toEqual([])
})

test('prices and clicks are changed by all the game changes them by', async ({
    game
}: Record<string, any>) => {
    await minigame(game, 'Temple')
    const wrong = await game.evaluate(() => {
        const M = Alakazam.data.milestones
        const S = Alakazam.strategy.milestones
        const temple = Game.Objects.Temple.minigame
        const cursors = Game.Objects.Cursor
        const out = []
        const check = (name, ids: number[] = [], run: Record<string, any> = {}) => {
            for (const u of Object.values<any>(Game.Upgrades)) u.bought = 0
            for (const id of ids) Game.UpgradesById[id].bought = 1
            Game.killBuffs()
            cursors.amount = 250
            cursors.level = run.cursorLevel || 0
            Game.ascensionMode = run.ascensionMode || 0
            Game.dragonAura = run.aura || 0
            Game.dragonLevel = run.dragonLevel ?? 27
            temple.slot = [-1, -1, -1]
            for (const god of Object.values<any>(temple.gods)) god.slot = -1
            if (run.slot !== undefined) temple.slotGod(temple.gods.labor, run.slot)
            const view = {
                upgrades: Game.UpgradesById,
                ascensionMode: Game.ascensionMode,
                auras: [Game.dragonAura, 0],
                dragonLevel: Game.dragonLevel,
                slots: temple.slot,
                cursors: 250,
                cursorLevel: cursors.level
            }
            const share = u => u.getPrice() / u.basePrice
            const [tier, biscuit] = [Game.UpgradesById[M.TIER_UPGRADES[19][5]], Game.UpgradesById[334]]
            const ours = [
                S.upgradePrice(view),
                S.upgradePrice(view, { cookie: true }),
                S.clickStrength(view)
            ]
            const theirs = [share(tier), share(biscuit), Game.mouseCps()]
            if (biscuit.pool !== 'cookie' || ours.some((x, i) => Math.abs(x / theirs[i] - 1) > 1e-6))
                out.push({ name, ours, theirs })
        }
        const discounts = [...Object.keys(M.DISCOUNTS).map(Number), 368, 287]
        const boosts = Object.keys(M.CLICK_BOOSTS).map(Number)
        check('nothing')
        for (const id of [...discounts, ...boosts]) check(id, [id])
        const all = [...discounts, ...boosts, 719]
        check('gloves', all, { cursorLevel: 14 })
        check('better gloves', [...all, 720], { cursorLevel: 14 })
        check('born again', [...all, 720], { cursorLevel: 14, ascensionMode: 1 })
        for (const aura of [2, 6, 18, 20]) check(`aura ${aura}`, all, { aura, slot: 1 })
        check('nothing to lend yet', all, { aura: 18, dragonLevel: 5 })
        for (const slot of [0, 1, 2]) check(`slot ${slot}`, [], { slot })
        return out
    })
    expect(wrong).toEqual([])
})
