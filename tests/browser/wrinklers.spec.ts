const { test, expect, publish } = require('./fixtures.ts')

// a full set in place, as if it had been feeding for a while
async function attach(game, { shiny = [], sucked = 1e6, skip = [] }: Record<string, any> = {}) {
    await game.evaluate(
        ({ shiny, sucked, skip }) => {
            Game.elderWrath = 3
            // nothing may latch on during a test and be mistaken for a survivor
            Game.wrinklerLimit = Game.getWrinklersMax()
            Game.ResetWrinklers()
            for (let i = 0; i < Game.getWrinklersMax(); i++) {
                if (skip.includes(i)) continue
                const w = Game.wrinklers[i]
                w.phase = 2
                w.close = 1
                w.type = shiny.includes(i) ? 1 : 0
                w.hp = w.type ? 6.3 : 2.1
                w.sucked = sucked
            }
        },
        { shiny, sucked, skip }
    )
    await game.waitForTimeout(300)
    await publish(game)
}

const left = game =>
    game.evaluate(() => Game.wrinklers.filter(w => w.phase === 2 && w.sucked >= 1e5).map(w => w.id))

test('reads ordinary, shiny and empty slots off the canvas', async ({ game }: Record<string, any>) => {
    await attach(game, { shiny: [3, 7], skip: [5] })
    const looks = await game.evaluate(async () => {
        Alakazam.store.setSetting('enabled', true)
        const seen = await Alakazam.act.wrinklers.survey(ms => new Promise(r => setTimeout(r, ms)))
        return seen.map(slot => slot.look)
    })
    expect(looks).toEqual([
        'normal',
        'normal',
        'normal',
        'shiny',
        'normal',
        'empty',
        'normal',
        'shiny',
        'normal',
        'normal'
    ])
})

test('pops ordinary wrinklers and keeps shiny ones while the autoclicker runs', async ({
    game
}: Record<string, any>) => {
    await attach(game, { shiny: [4] })
    const result = await game.evaluate(async () => {
        Alakazam.store.setSetting('enabled', true)
        const before = Game.cookies
        const clicker = Alakazam.registry.get('autoclick')
        const clicking = setInterval(() => clicker.tick(), 20)
        const pass = await Alakazam.wrinklers.collect()
        clearInterval(clicking)
        return { pass, gained: Game.cookies - before, clicks: Game.cookieClicks }
    })
    // the shiny one and the two beside it stay
    expect(await left(game)).toEqual([3, 4, 5])
    expect(result.pass).toEqual({ count: 7, complete: true })
    expect(result.gained).toBeGreaterThan(7 * 1.1e6 * 0.99)
    expect(result.clicks).toBeGreaterThan(0)
})

test('leaves the set alone when the save counts a shiny one it cannot place', async ({
    game
}: Record<string, any>) => {
    await attach(game, { shiny: [4] })
    // painted like the rest, but still a shiny one in the save
    const pass = await game.evaluate(async () => {
        Alakazam.store.setSetting('enabled', true)
        Game.wrinklers[4].type = 0
        await new Promise(r => setTimeout(r, 100))
        return Alakazam.wrinklers.collect()
    })
    expect(pass).toBe(null)
    expect((await left(game)).length).toBe(10)
})

test('pops a set once it is worth it and not before', async ({ game }: Record<string, any>) => {
    const due = async sucked => {
        await attach(game, { sucked })
        return game.evaluate(() => Alakazam.wrinklers.due())
    }
    const day = await game.evaluate(() => {
        Game.Objects.Cursor.amount = 200
        Game.recalculateGains = 1
        return 24 * 3600 * 20
    })
    expect(await due(1000)).toBe(false)
    expect(await due(day * 1e3)).toBe(true)
    await game.evaluate(async () => {
        Alakazam.store.setSetting('enabled', true)
        await Alakazam.registry.get('wrinklers').tick()
    })
    expect(await left(game)).toEqual([])
})

test('earns Wrinkler poker without popping the wrinkler', async ({ game }: Record<string, any>) => {
    await attach(game, { sucked: 1 })
    // the first pokes settle its health, so the rest of fifty would show nothing new
    await game.evaluate(() => Game.wrinklers.forEach(w => (w.clicks = 35)))
    const result = await game.evaluate(async () => {
        Alakazam.store.setSetting('enabled', true)
        const mod = Alakazam.registry.get('wrinklers')
        for (let i = 0; i < 25 && !Game.Achievements['Wrinkler poker'].won; i++) {
            const at = Date.now()
            await mod.tick()
            await new Promise(r => setTimeout(r, Math.max(0, 1000 - (Date.now() - at))))
        }
        return { won: Game.Achievements['Wrinkler poker'].won, popped: Game.wrinklersPopped }
    })
    expect(result).toEqual({ won: 1, popped: 0 })
})

test('collects everything, shiny included, before an ascension', async ({
    game
}: Record<string, any>) => {
    await game.evaluate(() => {
        Game.cookiesEarned = 5e19
        Game.cookiesReset = 0
        Game.resets = 0
        Alakazam.store.setSetting('enabled', true)
    })
    await attach(game, { shiny: [2], sucked: 5e15 })
    const result = await game.evaluate(async () => {
        const planner = Alakazam.registry.get('ascend')
        await planner.setup()
        await planner.tick()
        const blocked = __alakazam.ascend.blocked
        const wrinklers = Alakazam.registry.get('wrinklers')
        for (let i = 0; i < 3 && !Alakazam.wrinklers.collectedAt(); i++) await wrinklers.tick()
        await planner.tick()
        return { blocked, stillBlocked: !!__alakazam.ascend.hoardBlocked, popped: Game.wrinklersPopped }
    })
    expect(result.blocked).toMatch(/Popping/)
    expect(result.popped).toBe(10)
    expect(result.stillBlocked).toBe(false)
})
