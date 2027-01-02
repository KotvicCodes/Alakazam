const { test, expect, minigame, publish } = require('./fixtures.ts')

// the game's own prices with the same luck every time
const seeded = `(() => {
    let seed = 5
    Math.random = () => {
        seed = (seed + 0x6d2b79f5) | 0
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
})()`

test('weighing the price beats following the trend, with or without brokers', async ({
    game
}: Record<string, any>) => {
    await minigame(game, 'Bank')
    // the upgrade that makes clicks grow with production, which stock is weighed against
    expect(await game.evaluate(() => Game.Upgrades['Plastic mouse'].id)).toBe(75)
    await game.evaluate(seeded)
    const profits = await game.evaluate(() => {
        const market = Game.Objects.Bank.minigame
        const { signalFor, overheadOf } = Alakazam.strategy.market
        market.checkGraphScale = () => {}
        const ROOM = 100
        // what the rule was before: the momentum alone
        const before = (good, overhead) => {
            if (good.mode === 3) return 'buy'
            if (good.mode === 4) return 'sell'
            if (good.mode !== 2 && good.d > 0.2 + 4 * overhead) return 'buy'
            return good.mode !== 1 && good.d < -0.5 ? 'sell' : 'hold'
        }
        const now = ({ mode, d, val, id }, overhead, stock) =>
            signalFor(
                { mode, delta: d, value: val, resting: Alakazam.market.restingValue(id, 1), stock },
                overhead
            )
        const runs = [0, 30].flatMap(brokers =>
            [now, before].map(rule => ({
                rule,
                overhead: overheadOf(brokers),
                profit: 0,
                stock: Array(18).fill(0)
            }))
        )
        // ten days of prices, the same ones for every run
        for (let minute = 0; minute < 14400; minute++) {
            market.tick()
            for (const run of runs) {
                for (const good of market.goodsById) {
                    const held = run.stock[good.id]
                    const signal = run.rule(good, run.overhead, held)
                    if (/sell/.test(signal) && held > 0) {
                        run.profit += held * good.val
                        run.stock[good.id] = 0
                    } else if (/buy/.test(signal) && held < ROOM) {
                        run.profit -= (ROOM - held) * good.val * (1 + run.overhead)
                        run.stock[good.id] = ROOM
                    }
                }
            }
        }
        return runs.map(
            run => run.profit + market.goodsById.reduce((n, g) => n + g.val * run.stock[g.id], 0)
        )
    })
    const [bare, bareBefore, staffed, staffedBefore] = profits
    expect(bareBefore).toBeGreaterThan(0)
    expect(bare).toBeGreaterThan(1.6 * bareBefore)
    expect(staffed).toBeGreaterThan(1.2 * staffedBefore)
    expect(staffed).toBeGreaterThan(bare)
})

test('a pass buys and sells through the real buttons and stays in budget', async ({
    game
}: Record<string, any>) => {
    await minigame(game, 'Bank')
    await game.evaluate(() => {
        const market = Game.Objects.Bank.minigame
        Game.cookies = Game.cookiesEarned = 1e8
        for (const good of market.goodsById) {
            // nothing to gain from any of them where they rest
            const val = market.getRestingVal(good.id)
            Object.assign(good, { val, mode: 0, d: 0, stock: 0, last: 0 })
            // room for them without the production, which would make stock dearer
            good.building.highest = 200
        }
        // two that climb, one that falls
        Object.assign(market.goodsById[0], { mode: 3 })
        Object.assign(market.goodsById[1], { mode: 1, d: 3 })
        Object.assign(market.goodsById[2], { mode: 4, stock: 50 })
        market.tickT = 0
        market.toRedraw = 2
        market.draw()
        Alakazam.store.setSetting('enabled', true)
        Alakazam.store.setSetting('marketTrading', true)
    })
    await publish(game)
    // the counter on the page climbs to the new bank over a few frames
    await game.waitForFunction(() => Alakazam.live.readGlobals().cookies > 9.9e7)
    const result = await game.evaluate(async () => {
        const market = Game.Objects.Bank.minigame
        const cookies = Game.cookies
        await Alakazam.registry.get('market').tick()
        return {
            stock: market.goodsById.slice(0, 4).map(g => g.stock),
            room: market.getGoodMaxStock(market.goodsById[0]),
            spent: cookies - Game.cookies
        }
    })
    expect(result.stock).toEqual([result.room, result.room, 0, 0])
    expect(result.spent).toBeGreaterThan(0)
    expect(result.spent).toBeLessThan(5e7)
})

test('the room in a warehouse is worked out as the game does', async ({ game }: Record<string, any>) => {
    await minigame(game, 'Bank')
    const wrong = await game.evaluate(() => {
        const market = Game.Objects.Bank.minigame
        const { capacityOf } = Alakazam.strategy.market
        const good = market.goodsById[3]
        const out = []
        for (const office of [0, 1, 2, 3, 4, 5])
            for (const highest of [1, 77, 301])
                for (const level of [0, 1, 7]) {
                    market.officeLevel = office
                    Object.assign(good.building, { highest, level })
                    const [ours, theirs] = [
                        capacityOf(good.building, office),
                        market.getGoodMaxStock(good)
                    ]
                    if (ours !== theirs) out.push({ office, highest, level, ours, theirs })
                }
        return out
    })
    expect(wrong).toEqual([])
})

for (const [why, hide] of <[string, string][]>[
    ['the panel is closed', 'Game.Objects.Bank.switchMinigame(false)'],
    ['a menu is open', "Game.ShowMenu('stats')"]
]) {
    test(`trades on the save while ${why}`, async ({ game }: Record<string, any>) => {
        await minigame(game, 'Bank')
        await game.evaluate(hide => {
            const market = Game.Objects.Bank.minigame
            // no price moves in between
            market.tickT = 0
            market.tick = () => {}
            Game.cookies = Game.cookiesEarned = 1e8
            for (const good of market.goodsById) {
                Object.assign(good, { val: 10, mode: 0, d: 0, stock: 0, last: 0 })
                good.building.highest = 0
            }
            market.toRedraw = 2
            Game.drawT = 0
            market.draw()
            ;(0, eval)(hide)
            // all of this happens while the page is not being drawn
            for (const id of [0, 1]) market.goodsById[id].building.highest = 250
            market.goodsById[0].mode = 3
            Object.assign(market.goodsById[1], { mode: 4, stock: 60 })
            Alakazam.store.setSetting('enabled', true)
            Alakazam.store.setSetting('marketTrading', true)
        }, hide)
        await publish(game)
        await game.waitForFunction(() => Alakazam.live.readGlobals().cookies > 9.9e7)
        const pass = () =>
            game.evaluate(async () => {
                await Alakazam.registry.get('market').tick()
                const now = Date.now
                Date.now = () => now() + 61000
                return Game.Objects.Bank.minigame.goodsById.slice(0, 2).map(good => good.stock)
            })
        // as many hundreds as there is room for
        expect(await pass()).toEqual([200, 0])
        // the save still says there is nothing in stock
        expect(await pass()).toEqual([200, 0])
        await game.evaluate(() => (Game.time = Date.now()))
        await publish(game)
        expect(await pass()).toEqual([250, 0])
    })
}

for (const [why, hide] of <[string, string][]>[
    ['the panel is open', ''],
    ['the panel is closed', 'Game.Objects.Bank.switchMinigame(false)'],
    ['a menu is open', "Game.ShowMenu('stats')"]
]) {
    test(`offices, brokers and loans work while ${why}`, async ({ game }: Record<string, any>) => {
        await minigame(game, 'Bank')
        await game.evaluate(() => {
            Game.cookies = Game.cookiesEarned = 1e8
            Object.assign(Game.Objects.Cursor, { amount: 99, level: 2 })
            Object.assign(Game.Objects.Grandma, { amount: 0, highest: 0, level: 0 })
        })
        // the page is drawn once with nothing on offer
        await game.waitForFunction(() => {
            const marks = ['bankOfficeUpgrade', 'bankBrokersBuy'].map(id => document.getElementById(id))
            return marks.every(node => node.classList.contains('bankButtonOff'))
        })
        await game.evaluate(hide => (0, eval)(hide), hide)
        const pass = async () => {
            await publish(game)
            await game.waitForFunction(() => Alakazam.live.readGlobals().cookies > 7e7)
            // long enough for the marks to be drawn again if they are going to be
            await game.waitForTimeout(700)
            return game.evaluate(async () => {
                const market = Game.Objects.Bank.minigame
                const lease = Alakazam.transactions.acquire('marketTrading')
                Alakazam.market.upgradeOffice(lease)
                await Alakazam.market.hireBroker(lease)
                lease.release()
                return [market.officeLevel, market.brokers, Alakazam.act.loans.available()]
            })
        }
        await game.evaluate(() => {
            Alakazam.store.setSetting('enabled', true)
            Alakazam.store.setSetting('marketTrading', true)
        })
        expect(await pass()).toEqual([0, 0, []])
        await game.evaluate(() => {
            Game.Objects.Cursor.amount = 100
            Game.Objects.Grandma.highest = 5
        })
        expect(await pass()).toEqual([1, 1, []])
        // one broker is all that five grandmas allow, and the next office costs 200
        expect(await pass()).toEqual([1, 1, []])
        await game.evaluate(() => (Game.Objects.Bank.minigame.officeLevel = 4))
        expect(await pass()).toEqual([4, 1, [1, 2]])
        await game.evaluate(() => (Game.Objects.Bank.minigame.officeLevel = 5))
        expect(await pass()).toEqual([5, 1, [1, 2, 3]])
        await game.evaluate(() => Game.Objects.Bank.minigame.takeLoan(1))
        await game.waitForFunction(async () => {
            await Alakazam.registry.get('buffs').tick()
            return Alakazam.buffs.named(/^loan 1$/i).length === 1
        })
        expect(await pass()).toEqual([5, 1, [2, 3]])
    })
}
