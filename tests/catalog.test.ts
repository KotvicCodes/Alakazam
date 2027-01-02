const { test } = require('node:test')
const assert = require('node:assert/strict')
const { boot } = require('./harness')
const fx = require('./fixtures')

const LATE = { resets: 1, seed: 'abcde', startDate: 1750000001000, upgradeBits: '00'.repeat(700) }
const FRESH = { resets: 2, seed: 'fghij', startDate: 1750000900000 }

//* lateRun
// a run that bakes a billion times what a fresh one does, with every building measured.
// `next` carries on from there with other production, counts and save fields.
async function lateRun() {
    const saves = fx.autosaves(LATE)
    const h = boot({
        localStorage: saves.localStorage,
        game: { owned: [1, 1, 1, 1, 1, 1, 1, 1], cps: 1e9, bank: 0 }
    })
    await h.A.store.ready('catalog')
    const tick = (name, times = 1) =>
        Array.from({ length: times }).reduce(
            (before: Promise<any>) => before.then(() => h.A.registry.get(name).tick()),
            Promise.resolve()
        )
    await tick('saveWatch')
    await tick('catalog', 8)
    async function next({ owned, cps, bank = 0 }, save = {}) {
        Object.assign(h.game.state, { owned, cps, bank })
        h.game.refresh()
        saves.change(save)
        saves.publish()
        await tick('saveWatch')
        await tick('catalog', 8)
        await tick('income')
    }
    return { h, next }
}

test('an ascension forgets what buildings were worth in the last run', async () => {
    const { h, next } = await lateRun()
    assert.ok(h.A.catalog.buildingShare(1) > 0, 'measured while it was owned')
    await next({ owned: [5, 0, 0, 0, 0, 0, 0, 0], cps: 1 }, FRESH)
    assert.ok(Number.isNaN(h.A.catalog.buildingShare(1)), 'nothing is known of it in this run')
    assert.ok(h.A.catalog.buildingShare(0) > 0.01, 'and what is owned was measured again')
})

test('a later save of the same run keeps what was measured', async () => {
    const { h, next } = await lateRun()
    await next({ owned: [5, 0, 1, 1, 1, 1, 1, 1], cps: 1e9 }, { cookies: 5 })
    assert.ok(h.A.catalog.buildingShare(1) > 0)
})

test('the first grandma is bought again after an ascension', async () => {
    const { h, next } = await lateRun()
    await next({ owned: [20, 0, 0, 0, 0, 0, 0, 0], cps: 5, bank: 260 }, FRESH)
    await h.A.registry.get('purchase').tick({ budget: h.A.scheduler.budget(60) })
    assert.ok(h.game.state.owned[1] > 0, h.game.state.log.join(', '))
})
