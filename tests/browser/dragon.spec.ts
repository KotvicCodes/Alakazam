const { test, expect, minigame } = require('./fixtures.ts')

const BREATH_OF_MILK = 1
const REAPER = 4
const DRAGONFLIGHT = 10

// a golden cookie of each, popped for real over and over with nothing it does kept
async function rolls(game, auras) {
    return game.evaluate(auras => {
        Game.dragonLevel = 27
        Game.dragonAura = auras[0]
        Game.dragonAura2 = auras[1]
        Game.cookiesEarned = 1e12
        Game.Objects.Cursor.amount = Game.BuildingsOwned = 100
        const seen = {}
        let draws = 0
        const { gainBuff, Popup, Win } = Game
        const buffs = { 'dragon harvest': 'harvest', dragonflight: 'flight' }
        Game.gainBuff = type => {
            if (buffs[type]) seen[buffs[type]] = (seen[buffs[type]] || 0) + 1
            return { time: 0, maxTime: 0 }
        }
        Game.Popup = Game.Win = () => {}
        const type = Game.shimmerTypes.golden
        const me = { type: 'golden', wrath: 0, force: '', x: 0, y: 0, l: document.createElement('div') }
        const pop = { ...me, die() {}, spawnLead: 0, life: 1, dur: 1 }
        try {
            for (; draws < 60000; draws++) {
                type.popFunc(pop)
                // a chain would pay out for as long as it is clicked
                type.chain = 0
                pop.force = ''
            }
        } finally {
            Object.assign(Game, { gainBuff, Popup, Win })
        }
        return { harvest: (seen['harvest'] || 0) / draws, flight: (seen['flight'] || 0) / draws }
    }, auras)
}

test('a golden cookie turns into what the dragon offers as often as assumed', async ({
    game
}: Record<string, any>) => {
    const ours = await game.evaluate(() => {
        const S = Alakazam.strategy.dragon
        const gain = kind => ({ gain: 1, score: 1, mult: 1, aura: 0, kind })
        // a harvest that is worth one golden cookie more than a golden cookie
        const table = S.scoreAuras({ level: 27, cps: 1, goldenCps: 1, buffMult: 7.5 })
        const one = table.find(r => r.kind === 'harvestRoll').gain
        return { one, both: (one * S.pairGain(gain('harvestRoll'), gain('flightRoll'))) / 2 }
    })
    const reaper = await rolls(game, [REAPER, 0])
    const flight = await rolls(game, [DRAGONFLIGHT, 0])
    const both = await rolls(game, [REAPER, DRAGONFLIGHT])
    expect(reaper.flight).toBe(0)
    expect(flight.harvest).toBe(0)
    // 60000 draws leave a standard error of about a thousandth
    expect(Math.abs(reaper.harvest - ours.one)).toBeLessThan(0.005)
    expect(Math.abs(flight.flight - ours.one)).toBeLessThan(0.005)
    expect(Math.abs(both.harvest - ours.both)).toBeLessThan(0.005)
    expect(Math.abs(both.flight - ours.both)).toBeLessThan(0.005)
})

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
            auras: [Game.dragonAura, Game.dragonAura2],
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
            for (const lent of [0, 18])
                for (const worn of [false, true]) {
                    const wear = id => {
                        Game.dragonAura = id
                        Game.dragonAura2 = lent
                    }
                    wear(0)
                    spirit(-1)
                    const bare = produce()
                    wear(aura)
                    const breath = produce()
                    if (!worn) wear(0)
                    out.push([S.breathOfMilkGain(run(), 0.05), breath / bare - 1])
                    wear(0)
                    spirit(0)
                    const mother = produce()
                    if (!worn) spirit(-1)
                    out.push([S.motherSpiritGain(run(), 0.1), mother / bare - 1])
                }
        }
        return out
    }, BREATH_OF_MILK)
    for (const [ours, theirs] of rows) {
        expect(theirs).toBeGreaterThan(0)
        expect(Math.abs(ours / theirs - 1)).toBeLessThan(0.001)
    }
})
