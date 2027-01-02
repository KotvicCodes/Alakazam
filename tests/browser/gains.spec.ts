const { test, expect, publish } = require('./fixtures.ts')

// What the planner thinks an upgrade adds, against what the game adds for it. Every
// upgrade a run of this size could buy is tried, so a wording the planner cannot read or
// reads wrongly shows up here.
for (const [stage, scale] of [
    ['early', 1e7],
    ['middle', 1e13],
    ['late', 1e22]
] as const) {
    test(`every upgrade of ${stage === 'early' ? 'an' : 'a'} ${stage} run is priced on what it adds`, async ({
        game
    }: Record<string, any>) => {
        await game.evaluate((scale: number) => {
            // nothing may change between two measurements
            Game.Loop = () => {}
            Game.cookiesEarned = scale * 3
            Game.cookies = scale / 10
            Game.prestige = 300
            Game.Upgrades['Heavenly chip secret'].bought = 1
            for (const o of Game.ObjectsById) {
                const affordable = Math.log(scale / 30 / o.basePrice) / Math.log(1.15)
                o.amount = o.bought = o.highest = Math.max(0, Math.floor(affordable))
                o.level = 1
            }
            const pools = ['', 'tech', 'cookie', 'kitten']
            Object.values<any>(Game.Upgrades)
                .filter(u => pools.includes(u.pool) && u.basePrice < scale / 20)
                .filter(
                    u =>
                        !u.season &&
                        !/^Heavenly/.test(u.name) &&
                        u.tier !== 'fortune' &&
                        ![69, 71, 73, 84, 85, 227].includes(u.id)
                )
                .sort((a, b) => a.basePrice - b.basePrice)
                // leave some of every kind to be bought
                .forEach((u, i) => (u.bought = u.unlocked = i % 4 ? 1 : 0))
            const wins = Object.values<any>(Game.Achievements).filter(a => a.pool !== 'shadow')
            for (const a of wins.slice(0, 12 * Math.log10(scale))) a.won = 1
            Game.AchievementsOwned = wins.filter(a => a.won).length
            Game.CalculateGains()
        }, scale)
        await publish(game)
        const { priced, wrong } = await game.evaluate((scale: number) => {
            const RATE = 13
            const saved = Alakazam.save.get()
            Game.CalculateGains()
            const cps = Game.unbuffedCps
            const click = Game.mouseCps()
            const view = {
                cps,
                clicksPerSecond: RATE,
                clickCps: RATE * click,
                won: saved.achievements,
                owned: saved.upgrades,
                prestige: saved.scalars.prestige,
                buildings: Game.ObjectsById.map((o: any) => ({
                    index: o.id,
                    name: o.dname,
                    price: o.price,
                    owned: o.amount,
                    perUnitCps: o.storedCps * Game.globalCpsMult
                }))
            }
            const text = document.createElement('div')
            document.body.append(text)
            const wrong = []
            let priced = 0
            // never bought, or not on sale before the one in front of it is owned
            const LATER = [69, 71, 73, 131, 132, 133]
            for (const u of Object.values<any>(Game.Upgrades)) {
                if (u.bought || u.basePrice > scale || LATER.includes(u.id)) continue
                if (!['', 'tech', 'cookie', 'kitten'].includes(u.pool)) continue
                u.bought = 1
                Game.CalculateGains()
                const made = Game.unbuffedCps - cps
                const clicked = (Game.mouseCps() - click) * RATE
                u.bought = 0
                text.innerHTML = Game.crateTooltip(u, 'store')
                const guess = Alakazam.strategy.upgradeDeltaCps(
                    { key: 'id:' + u.id, description: text.innerText },
                    view
                )
                // clicks follow production, and that part is the same for everything
                const own = clicked - (RATE * click * made) / cps
                const both = made + clicked
                // it changes something else, and the planner does not claim to know what
                if (made === 0 && clicked === 0 && !(guess > 0)) continue
                priced++
                const near = (a: number, b: number) => Math.abs(a - b) <= 0.1 * Math.abs(b) + cps * 1e-9
                // production alone will do, unless clicks are all there is to it
                const passive = made !== 0 && near(guess, made)
                if (!passive && !near(guess, both) && !near(guess, made + own))
                    wrong.push([u.id, u.name, made / cps, clicked / cps, guess / cps].join(' '))
            }
            text.remove()
            Game.CalculateGains()
            return { priced, wrong }
        }, scale)
        expect(priced).toBeGreaterThan(20)
        expect(wrong).toEqual([])
    })
}
