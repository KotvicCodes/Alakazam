const { test, expect, minigame, publish } = require('./fixtures.ts')

// plenty of cheap mines and factories, an income that dwarfs them, and the spirit
// in the diamond slot
async function late(game, { slot = 0 } = {}) {
    await minigame(game, 'Temple')
    await game.evaluate(slot => {
        Game.season = Game.baseSeason = ''
        for (const [name, amount] of Object.entries({ Mine: 137, Factory: 85, Shipment: 5, You: 20 })) {
            Game.Objects[name].amount = Game.Objects[name].highest = amount
        }
        Game.cookies = Game.cookiesEarned = 1e40
        const temple = Game.Objects.Temple.minigame
        if (slot !== -1) temple.slotGod(temple.gods.ruin, slot)
        Game.recalculateGains = 1
        Game.storeToRefresh = 1
        // what clicks earn is measured over minutes; here it is simply given
        Alakazam.clicks.plainClickCps = () => 1e25
        Alakazam.store.setSetting('enabled', true)
    }, slot)
    await publish(game)
    await game.waitForFunction(() => Alakazam.act.store.unitProducts().length > 5)
}

const tick = game => game.evaluate(() => Alakazam.registry.get('ruin').tick())
const state = game =>
    game.evaluate(() => ({
        mines: Game.Objects.Mine.amount,
        factories: Game.Objects.Factory.amount,
        shipments: Game.Objects.Shipment.amount,
        mult: Game.hasBuff('Devastation')?.multClick,
        bonus: window.__alakazam.ruin.bonus,
        mode: Game.buyMode,
        bulk: Game.buyBulk
    }))

test('the modelled price of a turnover matches the game', async ({ game }: Record<string, any>) => {
    const [ours, theirs, refund] = await game.evaluate(() => {
        const mine = Game.Objects.Mine
        mine.amount = 137
        const price = mine.getPrice()
        const back = mine.getReverseSumPrice(100)
        mine.amount = 37
        return [
            Alakazam.strategy.ruin.rebuyCost(price, 100),
            mine.getSumPrice(100),
            back / mine.getSumPrice(100)
        ]
    })
    expect(Math.abs(ours / theirs - 1)).toBeLessThan(1e-6)
    expect(refund).toBeCloseTo(await game.evaluate(() => Alakazam.strategy.ruin.REFUND), 6)
})

test('sells the cheap buildings for the bonus and buys all of them back', async ({
    game
}: Record<string, any>) => {
    await late(game)
    await tick(game)
    const after = await state(game)
    expect(after).toMatchObject({ mines: 137, factories: 85, shipments: 5, mode: 1, bulk: 1 })
    // a hundred mines and eighty factories, at one percent each. The You are not cheap
    expect(after.mult).toBeCloseTo(1 + after.bonus, 6)
    expect(after.bonus).toBeCloseTo(1.8, 6)
    // the bonus is running, so there is nothing to do
    await tick(game)
    expect((await state(game)).mult).toBeCloseTo(after.mult, 6)
    expect(await game.evaluate(() => window.__alakazam.ruin.casts)).toBe(1)
})

test('comes back for buildings a click by the player left unbought', async ({
    game
}: Record<string, any>) => {
    await late(game)
    await game.evaluate(() => {
        const mine = Game.Objects.Mine
        const sell = mine.sell
        // the player steps in right after the first sale
        mine.sell = function (...args) {
            sell.apply(this, args)
            mine.sell = sell
            Alakazam.transactions.cancel()
        }
    })
    await tick(game)
    expect((await state(game)).mines).toBe(37)
    await tick(game)
    expect(await state(game)).toMatchObject({ mines: 137, factories: 85, mode: 1, bulk: 1 })
})

test('stops selling when the spirit turns out to be gone', async ({ game }: Record<string, any>) => {
    await late(game)
    await game.evaluate(() => {
        const temple = Game.Objects.Temple.minigame
        temple.slotGod(temple.gods.ruin, -1)
    })
    await tick(game)
    expect(await state(game)).toMatchObject({ mines: 137, factories: 85, bonus: 0 })
    const sold = await game.evaluate(async () => {
        let sold = 0
        const mine = Game.Objects.Mine
        const sell = mine.sell
        mine.sell = function (...args) {
            sold++
            return sell.apply(this, args)
        }
        for (let i = 0; i < 3; i++) await Alakazam.registry.get('ruin').tick()
        return sold
    })
    expect(sold).toBe(0)
})

test('sells again within the same bonus while a click is worth hundreds', async ({
    game
}: Record<string, any>) => {
    await late(game)
    await game.evaluate(() => Game.gainBuff('click frenzy', 60, 777))
    await expect
        .poll(() =>
            game.evaluate(async () => {
                await Alakazam.registry.get('buffs').tick()
                return Alakazam.buffs.active().map(buff => buff.effect?.key)
            })
        )
        .toEqual(['click frenzy'])
    await tick(game)
    await tick(game)
    const after = await state(game)
    expect(after).toMatchObject({ mines: 137, factories: 85 })
    expect(after.bonus).toBeCloseTo(3.6, 6)
    expect(after.mult).toBeCloseTo(4.6, 6)
})

test('keeps its hands off the store while the player is in it', async ({
    game
}: Record<string, any>) => {
    await late(game)
    await game.hover('#product3')
    await tick(game)
    expect((await state(game)).mult).toBeUndefined()
    expect(await game.evaluate(() => window.__alakazam.ruin.casts)).toBe(0)
})
