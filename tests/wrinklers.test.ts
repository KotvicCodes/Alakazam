const test = require('node:test')
const assert = require('node:assert/strict')
const { boot } = require('./harness.ts')
const { clock } = require('./clock.ts')
const fx = require('./fixtures.ts')

test('the look of a slot follows its green to red ratio', async () => {
    const { A } = await boot()
    const { lookOf } = A.act.wrinklers
    // the extremes measured in Cookie Clicker 2.058
    assert.deepEqual([0.486, 0.597].map(lookOf), ['normal', 'normal'])
    assert.deepEqual([0.76, 0.874].map(lookOf), ['shiny', 'shiny'])
    assert.deepEqual([1, NaN].map(lookOf), ['empty', 'empty'])
})

test('a wrinkler beside a shiny one is not pressed, around the seam as well', async () => {
    const { A } = await boot()
    const looks = ['normal', 'normal', 'normal', 'empty', 'normal', 'shiny']
    const seen = looks.map((look, id) => ({ id, max: looks.length, look }))
    assert.deepEqual(
        seen.filter(slot => A.act.wrinklers.safeToPress(seen, slot)).map(slot => slot.id),
        [1, 2]
    )
})

test('slots start below the cookie and stand at a fixed distance', async () => {
    const { A } = await boot()
    const cv = { width: 400, height: 1000 }
    const { pointAt } = A.act.wrinklers
    assert.deepEqual({ ...pointAt(cv, 0, 10, 151) }, { x: 200, y: 551 })
    const opposite = pointAt(cv, 5, 10, 151)
    assert.ok(Math.abs(opposite.x - 200) < 1e-9 && Math.abs(opposite.y - 249) < 1e-9)
})

test('faster respawns make for shorter intervals', async () => {
    const { A } = await boot()
    const { respawnSeconds, popInterval } = A.wrinklers
    const bought = (...ids) => Object.fromEntries(ids.map(id => [id, { bought: true }]))
    const plain = respawnSeconds(3, bought())
    assert.ok(Math.abs(plain - (1 / (3e-5 * 30) + 10)) < 1e-6)
    const bait = respawnSeconds(3, bought(292))
    const doormat = respawnSeconds(3, bought(142))
    assert.ok(plain > bait && bait > doormat)
    assert.ok(popInterval(plain) > popInterval(bait) && popInterval(bait) > popInterval(doormat))
})

test('a set takes in the square of its size', async () => {
    const { A } = await boot()
    const { wrinklerIncome } = A.income
    // ten wither half, so 500 on screen means 1000 made
    assert.ok(Math.abs(wrinklerIncome(500, 10) - 5500) < 1e-6)
    assert.equal(wrinklerIncome(500, 0), 0)
    assert.equal(wrinklerIncome(0, 10), 0)
})

test('a collection is only promised when the canvas can be read', async () => {
    const { A } = await boot()
    assert.equal(A.wrinklers.requestCollect(), false)
})

//! The module, with the canvas played by hand

async function hunt({ wrinklers = 10, hoard = 1e15, achievements = '' }: Record<string, any> = {}) {
    const time = clock()
    const storage = fx.storage()
    const write = (saved: Record<string, any> = {}) =>
        storage.setItem(
            'CookieClickerGame',
            fx.save({
                now: time.now(),
                wrinklers,
                wrinklerHoard: hoard,
                achievementBits: achievements,
                ...saved
            }).raw
        )
    write()
    const { A, debug, game } = await boot({
        clock: { ...time, setTimeout, clearTimeout },
        localStorage: storage
    })
    await A.store.ready('wrinklers')
    const canvas = {
        slots: 10,
        looks: Array(10).fill('normal'),
        result: { clicked: 3, popped: true },
        presses: 0
    }
    Object.assign(A.act.wrinklers, {
        readable: () => true,
        slots: () => canvas.slots,
        survey: async () =>
            canvas.looks && canvas.looks.map((look, id) => ({ id, max: canvas.slots, look })),
        press: async () => {
            canvas.presses++
            return canvas.result
        }
    })
    return {
        A,
        time,
        canvas,
        doc: game.doc,
        debug: () => debug().wrinklers,
        tick: () => A.registry.get('wrinklers').tick(),
        rewrite: async saved => {
            time.advance(61000)
            write(saved)
            await A.registry.get('saveWatch').tick()
        }
    }
}

test('a wrinkler that could not be clicked is not an attempt at poker', async () => {
    // too little in them to be worth popping, and Wrinkler poker still to earn
    const g = await hunt({ hoard: 0, achievements: '0'.repeat(1400) })
    g.canvas.result = { clicked: 0, popped: false }
    for (let i = 0; i < 4; i++) {
        await g.tick()
        assert.equal(g.canvas.presses, i + 1)
        // whatever was in the way gets time to leave
        await g.tick()
        assert.equal(g.canvas.presses, i + 1)
        g.time.advance(31000)
    }
    g.canvas.result = { clicked: 1, popped: false }
    await g.tick()
    await g.tick()
    assert.equal(g.debug().poker, 1)
    // an eleventh slot moves the other ten
    g.canvas.slots = 12
    g.canvas.looks = Array(12).fill('normal')
    await g.tick()
    await g.tick()
    assert.equal(g.debug().poker, 1)
})

test('the advice to pop by hand goes away with the reason for it', async () => {
    const g = await hunt()
    const { looks } = g.canvas
    g.canvas.looks = null
    await g.tick()
    await g.tick()
    assert.equal(g.debug().unreadable, true)
    // read after all
    g.canvas.looks = looks
    await g.rewrite({})
    await g.tick()
    await g.tick()
    assert.equal(g.debug().unreadable, false)
    // and popped by the player
    g.canvas.looks = null
    await g.rewrite({})
    await g.tick()
    await g.tick()
    assert.equal(g.debug().unreadable, true)
    await g.rewrite({ wrinklers: 3 })
    await g.tick()
    assert.equal(g.debug().unreadable, false)
})

test('an ascension gets its collection before the save has heard of the wrinklers', async () => {
    const g = await hunt({ wrinklers: 0, hoard: 0 })
    assert.equal(g.A.wrinklers.requestCollect(), true)
    await g.tick()
    assert.equal(g.canvas.presses, 10)
    assert.ok(g.A.wrinklers.collectedAt() > 0)
})

test('a collection that left one standing is not complete', async () => {
    const g = await hunt()
    for (const result of [
        { clicked: 0, popped: false },
        { clicked: 16, popped: false }
    ]) {
        g.canvas.result = result
        g.A.wrinklers.requestCollect()
        await g.tick()
        assert.equal(g.A.wrinklers.collectedAt(), 0)
    }
})

test('a collection for an ascension takes back the advice to pop by hand', async () => {
    const g = await hunt()
    const { looks } = g.canvas
    g.canvas.looks = null
    await g.tick()
    await g.tick()
    assert.equal(g.debug().unreadable, true)
    g.canvas.looks = looks
    g.A.wrinklers.requestCollect()
    await g.tick()
    // the save still has a full set in it
    await g.tick()
    assert.equal(g.debug().unreadable, false)
})

test('a collection the tab was hidden for is not counted as a try', async () => {
    const g = await hunt()
    let tries = 0
    assert.equal(
        g.A.wrinklers.requestCollect(() => tries++),
        true
    )
    g.doc.hidden = true
    await g.tick()
    g.doc.hidden = false
    await g.tick()
    assert.deepEqual([tries, g.A.wrinklers.collectedAt()], [0, 0])
    g.A.wrinklers.requestCollect(() => tries++)
    await g.tick()
    assert.equal(tries, 1)
    assert.ok(g.A.wrinklers.collectedAt() > 0)
})
