const { test, expect } = require('./fixtures.ts')

test('a buff keeps its name when the tooltip is hidden before it is read', async ({
    game
}: Record<string, any>) => {
    const key = await game.evaluate(async () => {
        Alakazam.store.setSetting('enabled', true)
        Game.gainBuff('click frenzy', 26, 777)
        const reading = Alakazam.registry.get('buffs').tick()
        // what any other module that puts the pointer somewhere else does to it
        await new Promise(resolve => setTimeout(resolve, 40))
        Game.tooltip.hide()
        await reading
        return Alakazam.buffs.active()[0].effect?.key
    })
    expect(key).toBe('click frenzy')
})
