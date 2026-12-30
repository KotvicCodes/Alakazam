const { test, expect, minigame, publish } = require('./fixtures.ts')

const JEREMY = 7

for (const open of [true, false]) {
    test(`slots a spirit while the autoclicker runs (temple ${open ? 'open' : 'closed'})`, async ({
        game
    }: Record<string, any>) => {
        await minigame(game, 'Temple')
        const result = await game.evaluate(
            async ({ open, god }) => {
                const building = Game.Objects.Temple
                building.switchMinigame(open)
                building.minigame.swaps = 3
                Alakazam.store.setSetting('enabled', true)
                // as fast as the setting goes, so that a click falls into every drag
                Alakazam.store.setSetting('clicksPerSecond', 60)
                const autoclick = Alakazam.registry.get('autoclick')
                const timer = setInterval(() => autoclick.tick(), 5)
                const before = Game.cookieClicks
                await new Promise(resolve => setTimeout(resolve, 200))
                const clicking = Game.cookieClicks > before
                const slotted = await Alakazam.pantheon.slot(god, 0)
                const after = Game.cookieClicks
                await new Promise(resolve => setTimeout(resolve, 200))
                clearInterval(timer)
                return {
                    clicking,
                    slotted,
                    resumed: Game.cookieClicks > after,
                    slot: building.minigame.slot[0],
                    swaps: building.minigame.swaps
                }
            },
            { open, god: JEREMY }
        )
        expect(result).toEqual({
            clicking: true,
            slotted: true,
            resumed: true,
            slot: JEREMY,
            swaps: 2
        })
    })
}

test('slots a spirit while a trade is putting the store back', async ({ game }: Record<string, any>) => {
    await minigame(game, 'Temple')
    const result = await game.evaluate(async god => {
        Game.Objects.Temple.minigame.swaps = 3
        Alakazam.store.setSetting('enabled', true)
        document.getElementById('storeBulk100').click()
        // the store takes a while to redraw, so that the trade is still waiting for it
        // when the drag begins, and gives up in the middle of it
        const redraw = Game.RefreshStore
        Game.RefreshStore = () => setTimeout(() => redraw.call(Game), 200)
        const trade = Alakazam.act.store.withBulk('buy', 1, () => null, null)
        while (Game.buyBulk !== 1) await new Promise(resolve => setTimeout(resolve, 5))
        const slotted = await Alakazam.pantheon.slot(god, 0)
        await trade
        return {
            slotted,
            slot: Game.Objects.Temple.minigame.slot[0],
            swaps: Game.Objects.Temple.minigame.swaps,
            amount: Game.buyBulk
        }
    }, JEREMY)
    expect(result).toEqual({ slotted: true, slot: JEREMY, swaps: 2, amount: 100 })
})

test('sets up an empty temple by itself', async ({ game }: Record<string, any>) => {
    await minigame(game, 'Temple')
    await game.evaluate(() => {
        Game.Objects.Temple.minigame.swaps = 3
        Alakazam.store.setSetting('enabled', true)
    })
    await publish(game)
    await game.evaluate(async () => {
        for (let i = 0; i < 60; i++) await Alakazam.registry.get('income').tick()
        Alakazam.clicks.measured = () => true
        await Alakazam.registry.get('pantheon').tick()
    })
    const { slot, wanted } = await game.evaluate(() => ({
        slot: Game.Objects.Temple.minigame.slot.slice(),
        wanted: window.__alakazam.pantheon.desired
    }))
    expect(slot).toEqual(Array.from(wanted))
})
