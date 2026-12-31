const { test, expect, minigame } = require('./fixtures.ts')

const BREATH_OF_MILK = 1

test('stronger milk adds to production what the scores say', async ({ game }: Record<string, any>) => {
    await minigame(game, 'Temple')
    const rows = await game.evaluate(aura => {
        const temple = Game.Objects.Temple.minigame
        const { KITTENS } = Alakazam.data.milestones
        const S = Alakazam.strategy.milestones
        Game.Objects.Farm.amount = 100
        Game.dragonLevel = 27
        const produce = () => {
            Game.CalculateGains()
            return Game.cookiesPs
        }
        const spirit = slot => {
            temple.slot = [-1, -1, -1]
            for (const god of Object.values<any>(temple.gods)) god.slot = -1
            if (slot !== -1) temple.slotGod(temple.gods.mother, slot)
        }
        const run = () => ({
            upgrades: Array.from({ length: Game.UpgradesN }, (_, id) => ({
                bought: !!Game.UpgradesById[id]?.bought
            })),
            achievements: Array.from(
                { length: Game.AchievementsN },
                (_, id) => !!Game.AchievementsById[id]?.won
            ),
            auras: [Game.dragonAura, 0],
            dragonLevel: 27,
            slots: temple.slot
        })
        const out = []
        for (const [kittens, last] of [
            [2, 60],
            [12, 420]
        ]) {
            for (const id of Object.keys(KITTENS).slice(0, kittens)) Game.UpgradesById[id].bought = 1
            for (let id = 0; id < last; id++)
                if (Game.AchievementsById[id]) Game.Win(Game.AchievementsById[id].name)
            // this wins some more by itself, which count from the next time
            for (let n = -1; n !== Game.AchievementsOwned;) {
                n = Game.AchievementsOwned
                Game.CalculateGains()
            }
            for (const worn of [false, true]) {
                Game.dragonAura = 0
                spirit(-1)
                const bare = produce()
                Game.dragonAura = aura
                const breath = produce()
                const now = worn ? breath : ((Game.dragonAura = 0), bare)
                out.push([S.breathOfMilkGain(run(), 0.05), (breath - bare) / now])
                Game.dragonAura = 0
                spirit(0)
                const mother = produce()
                if (!worn) spirit(-1)
                out.push([S.motherSpiritGain(run(), 0.1), (mother - bare) / (worn ? mother : bare)])
            }
        }
        return out
    }, BREATH_OF_MILK)
    for (const [ours, theirs] of rows) {
        expect(theirs).toBeGreaterThan(0)
        expect(Math.abs(ours / theirs - 1)).toBeLessThan(0.001)
    }
})
