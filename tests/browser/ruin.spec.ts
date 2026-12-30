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

test('a debt waits until the player is done with the store', async ({ game }: Record<string, any>) => {
    await late(game)
    await game.evaluate(() => {
        const mine = Game.Objects.Mine
        const sell = mine.sell
        mine.sell = function (...args) {
            sell.apply(this, args)
            mine.sell = sell
            Alakazam.transactions.cancel()
        }
    })
    await tick(game)
    expect((await state(game)).mines).toBe(37)
    await game.hover('#product3')
    await tick(game)
    expect((await state(game)).mines).toBe(37)
    // well past the minute a debt is kept for otherwise
    const later = ms =>
        game.evaluate(ms => {
            const now = Date.now
            Date.now = () => now() + ms
        }, ms)
    await later(55000)
    await game.hover('#product4')
    await tick(game)
    await later(10000)
    await tick(game)
    expect((await state(game)).mines).toBe(137)
})

for (const [mode, bulk] of [
    [1, 1],
    [-1, 100]
]) {
    test(`a pointer that enters a store on ${mode === 1 ? 'buy' : 'sell'} ${bulk} during a sale ends it and holds the purchase back`, async ({
        game
    }: Record<string, any>) => {
        await late(game)
        await game.evaluate(async sells => {
            if (sells) {
                // the prices are read once while there is nothing to sell for, and then the
                // player leaves the store like this
                Alakazam.store.setSetting('autoclick', false)
                await Alakazam.registry.get('ruin').tick()
                Alakazam.store.setSetting('autoclick', true)
                Game.storeBulkButton(1)
                Game.storeBulkButton(4)
            }
            const mine = Game.Objects.Mine
            const sell = mine.sell
            window.saleReached = new Promise<void>(resolve => {
                mine.sell = function (...args) {
                    sell.apply(this, args)
                    mine.sell = sell
                    resolve()
                }
            })
            // the sale goes on for as long as it takes the pointer to get there
            const { store } = Alakazam.act
            const trade = store.trade
            store.trade = async (...args) => {
                await trade(...args)
                store.trade = trade
                await window.pointerMoved
            }
            window.pointerMoved = new Promise(resolve => {
                window.releaseSale = resolve
            })
            window.pendingSale = Alakazam.registry.get('ruin').tick()
        }, mode === -1)
        await game.evaluate(() => window.saleReached)
        await game.hover('#product3')
        const pressed = await game.evaluate(async () => {
            const pressed = []
            const press = Game.storeBulkButton
            Game.storeBulkButton = id => {
                pressed.push(id)
                press(id)
            }
            window.releaseSale()
            await window.pendingSale
            Game.storeBulkButton = press
            return pressed
        })
        // with the pointer in there, a store set to sell would sell on a click
        expect(pressed).toEqual([])
        // the factories were next, and are not sold any more
        expect(await state(game)).toMatchObject({ mines: 37, factories: 85, bonus: 1 })
        await game.evaluate(async () => {
            const now = Date.now
            Date.now = () => now() + 6000
            await Alakazam.registry.get('ruin').tick()
        })
        expect(await state(game)).toMatchObject({ mines: 137, factories: 85, mode, bulk })
    })
}

test('a pointer that enters the store during the purchase stops it there', async ({
    game
}: Record<string, any>) => {
    await late(game)
    await game.evaluate(() => {
        window.pointerMoved = new Promise(resolve => {
            window.releaseSale = resolve
        })
        // the mines are back, and the factories wait for the store to redraw in tens
        const { transactions } = Alakazam
        const until = transactions.until
        window.saleReached = new Promise<void>(resolve => {
            transactions.until = async (...args) => {
                const result = await until(...args)
                if (Game.buyMode === 1 && Game.buyBulk === 10) {
                    transactions.until = until
                    resolve()
                    await window.pointerMoved
                }
                return result
            }
        })
        window.pendingSale = Alakazam.registry.get('ruin').tick()
    })
    await game.evaluate(() => window.saleReached)
    await game.hover('#product3')
    await game.evaluate(async () => {
        window.releaseSale()
        await window.pendingSale
    })
    expect(await state(game)).toMatchObject({ mines: 137, factories: 5 })
    await game.evaluate(async () => {
        const now = Date.now
        Date.now = () => now() + 6000
        await Alakazam.registry.get('ruin').tick()
    })
    expect(await state(game)).toMatchObject({ mines: 137, factories: 85, mode: 1, bulk: 1 })
})

test('a sale is decided on the prices of the moment', async ({ game }: Record<string, any>) => {
    await late(game)
    const sold = await game.evaluate(async () => {
        const ruin = Alakazam.registry.get('ruin')
        // prices are read while there is nothing to sell for
        Alakazam.store.setSetting('autoclick', false)
        await ruin.tick()
        // then the player buys a lot more, and leaves the store on a hundred at a time
        for (const name of ['Mine', 'Factory']) Game.Objects[name].amount = 900
        Game.storeBulkButton(4)
        Game.storeToRefresh = 1
        Alakazam.store.setSetting('autoclick', true)
        await new Promise(resolve => setTimeout(resolve, 500))
        let sold = 0
        for (const name of ['Mine', 'Factory']) {
            const building = Game.Objects[name]
            const sell = building.sell
            building.sell = function (...args) {
                sold++
                return sell.apply(this, args)
            }
        }
        await ruin.tick()
        return { sold, bulk: Game.buyBulk, mode: Game.buyMode }
    })
    expect(sold).toEqual({ sold: 0, bulk: 100, mode: 1 })
})

test('a bonus that is running is still measured after selling is turned off', async ({
    game
}: Record<string, any>) => {
    await late(game)
    await tick(game)
    const bonus = await game.evaluate(async () => {
        const seen = []
        const { clicks, registry, store } = Alakazam
        const set = clicks.setMultiplier
        clicks.setMultiplier = (others, ruin) => {
            seen.push(others * ruin)
            set(others, ruin)
        }
        store.setSetting('ruin', false)
        const watch = registry.get('clickBonus')
        await watch.tick()
        const during = window.__alakazam.ruin.bonus
        Game.buffs.Devastation.time = 0
        await new Promise(resolve => setTimeout(resolve, 500))
        await watch.tick()
        return { always: watch.always, seen, during, after: window.__alakazam.ruin.bonus }
    })
    expect(bonus.always).toBe(true)
    expect(bonus.during).toBeCloseTo(1.8, 6)
    expect(bonus.seen[0]).toBeCloseTo(2.8, 6)
    expect(bonus.seen[1]).toBe(1)
    expect(bonus.after).toBe(0)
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
