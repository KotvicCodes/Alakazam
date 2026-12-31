const { test, expect, publish, transition } = require('./fixtures')

test('the permanent slots end up with one kitten and the upgrades that take longest', async ({
    game
}: Record<string, any>) => {
    const slots = ['I', 'II', 'III', 'IV', 'V'].map(n => 'Permanent upgrade slot ' + n)
    await game.evaluate(slots => {
        const buy = name => Game.Upgrades[name].earn()
        for (const name of ['Legacy', ...slots]) buy(name)
        for (const kitten of ['helpers', 'workers', 'engineers', 'overseers']) buy('Kitten ' + kitten)
        for (const name of ['Lucky day', 'Serendipity', 'Fractoids', 'Quintillion fingers']) buy(name)
        for (const name of ['Forwards from grandma', 'Plastic mouse']) buy(name)
        // the last slot is still empty
        Game.permanentUpgrades = ['helpers', 'workers', 'engineers', 'overseers']
            .map(kitten => Game.Upgrades['Kitten ' + kitten].id)
            .concat(-1)
        Game.cookies = Game.cookiesEarned = 1e24
        Game.heavenlyChips = 0
    }, slots)
    await publish(game)
    await game.evaluate(async () => {
        await Alakazam.save.connect()
        Alakazam.store.setSetting('enabled', true)
        for (let i = 0; i < 3; i++) await Alakazam.registry.get('ascend').tick()
    })
    await expect.poll(() => game.evaluate(() => Game.AscendTimer)).toBeGreaterThan(0)
    await transition(game, 'ascending')
    // nothing is left to buy, so that the slots are all there is to do
    await game.evaluate(() => (Game.heavenlyChips = 0))
    await expect
        .poll(
            () =>
                game.evaluate(async () => {
                    await Alakazam.registry.get('ascend').tick()
                    return Alakazam.store.get('ascendPhase')
                }),
            { timeout: 30000 }
        )
        .toBe('returning')
    const held = await game.evaluate(() => Game.permanentUpgrades.map(id => Game.UpgradesById[id]?.name))
    expect(held.sort()).toEqual([
        'Fractoids',
        'Kitten overseers',
        'Lucky day',
        'Quintillion fingers',
        'Serendipity'
    ])
})
