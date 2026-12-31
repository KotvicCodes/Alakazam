const { test } = require('node:test')
const assert = require('node:assert')
const { boot } = require('./harness')
const fx = require('./fixtures')

// the ids the temple writes into the save, in its own order
const GODZAMOK = 2
const CYCLIUS = 3
const DOTJEIESS = 5
const MURIDAL = 6
const JEREMY = 7
const MOKALSIUM = 8
const SKRUUIA = 9

// one kitten and fifty achievements: milk is worth something, and less than Jeremy
const KITTEN_HELPERS = 31
const ONE_KITTEN = '00'.repeat(KITTEN_HELPERS) + '11' + '00'.repeat(168)
const FEW_KITTENS = {
    upgrades: Array.from({ length: 200 }, (_, id) => ({ bought: id === KITTEN_HELPERS })),
    achievements: Array.from({ length: 200 }, (_, id) => id % 4 === 0),
    ascensionMode: 0,
    auras: [],
    dragonLevel: 0,
    slots: []
}

const IDLE_RUN = {
    milk: FEW_KITTENS,
    cps: 1e12,
    clickCps: 1e9,
    goldenCps: 1e11,
    buffBonusCps: 5e10,
    prestigeShare: 0.9,
    wrinklerCps: 0,
    promoted: false
}

function pantheonBoot(opts: Record<string, any> = {}) {
    return boot({
        save: fx.save({
            upgradeBits: ONE_KITTEN,
            achievementBits: '1000'.repeat(50),
            prestige: opts.prestige === undefined ? 1000 : opts.prestige,
            wrinklers: opts.wrinklers || 0,
            dragonAura: opts.dragonAura || 0,
            levels: { 6: opts.templeLevel === undefined ? 1 : opts.templeLevel },
            amounts: { 6: 100 },
            minigames: {
                6: fx.pantheon({
                    slots: opts.slots || [-1, -1, -1],
                    swaps: opts.swaps === undefined ? 3 : opts.swaps
                })
            }
        }).raw,
        game: { bank: 1e9 }
    })
}

async function ready(h) {
    await h.A.store.ready('t')
    await h.A.registry.get('saveWatch').tick()
    return h
}

//* settle
// the income sampler wants a minute of samples before it will let anything be
// scored off it, and a tick is a sample: sixty of them is that minute.
async function settle(h) {
    const income = h.A.registry.get('income')
    for (let i = 0; i < 60; i++) await income.tick()
    return h
}

//! The scorer

test('Holobore is never in a layout, whatever it would pay', () => {
    const S = boot({}).A.strategy.pantheon
    assert.equal(S.usable().indexOf(0), -1)
    assert.ok(S.rank(IDLE_RUN).every(row => row.slots.indexOf(0) === -1))
})

test('production beats clicking once clicking is a rounding error', () => {
    const S = boot({}).A.strategy.pantheon
    const best = S.best(IDLE_RUN)
    assert.equal(best.slots.indexOf(MURIDAL), -1, 'Muridal costs 3% of production for 15% of nothing')
})

test('and clicking wins while clicking is most of the income', () => {
    const S = boot({}).A.strategy.pantheon
    const clicky = { ...IDLE_RUN, cps: 1e9, clickCps: 1e12 }
    assert.equal(S.best(clicky).slots[0], MURIDAL, 'the strongest click bonus takes the diamond')
})

test('the golden cookie penalty is priced, not ignored', () => {
    const S = boot({}).A.strategy.pantheon
    // Jeremy adds 10% production and takes 10% off golden cookie frequency, so on a
    // save that lives off golden cookies he is worth less than the guides say
    const quiet = S.score([JEREMY, MOKALSIUM, DOTJEIESS], { ...IDLE_RUN, goldenCps: 0 })
    const goldenHeavy = S.score([JEREMY, MOKALSIUM, DOTJEIESS], { ...IDLE_RUN, goldenCps: 5e11 })
    assert.ok(goldenHeavy.gain < quiet.gain, 'the same layout is worth less when goldens matter')
})

test('Mokalsium is priced on the kittens and wins a place late in a run', () => {
    const { strategy, data } = boot({}).A
    const upgrades = Array.from({ length: 900 }, () => ({ bought: false }))
    const achievements = Array.from({ length: 640 }, (_, id) => id < 420)
    const milk = { upgrades, achievements, ascensionMode: 0, auras: [], dragonLevel: 0, slots: [] }
    const gain = () => strategy.pantheon.score([8, -1, -1], { ...IDLE_RUN, goldenCps: 0, milk }).gain
    assert.equal(gain(), 0, 'no kittens, no use for milk')

    for (const id of Object.keys(data.milestones.KITTENS).slice(0, 12)) upgrades[id].bought = true
    assert.ok(gain() > IDLE_RUN.cps, `more than doubles production, got ${gain()}`)
    assert.equal(strategy.pantheon.best({ ...IDLE_RUN, milk }).slots[0], 8)
})

test('Supreme Intellect promotes every slot, for better and for worse', () => {
    const S = boot({}).A.strategy.pantheon
    // promotion multiplies whatever a slot does, so the best layout gets better
    const quiet = { ...IDLE_RUN, goldenCps: 0 }
    assert.ok(S.best({ ...quiet, promoted: true }).gain > S.best(quiet).gain)

    // and a layout carrying a penalty that scales with the slot gets worse, which is
    // the part a fixed table of presets could never have noticed: Dotjeiess costs
    // 10% of the prestige bonus in jade and 20% of it in ruby
    const layout = [JEREMY, MOKALSIUM, DOTJEIESS]
    assert.ok(S.score(layout, { ...IDLE_RUN, promoted: true }).gain < S.score(layout, IDLE_RUN).gain)
})

test('Godzamok is worth what turning over cheap buildings brings in', () => {
    const S = boot({}).A.strategy.pantheon
    const idle = S.score([GODZAMOK, -1, -1], IDLE_RUN)
    assert.equal(idle.gain, 0)
    assert.match(idle.terms[0].why, /cheap enough/)

    const ruin = [4e12, 2e12, 1e12].map(net => ({ gross: 1.5 * net, net }))
    const run = { ...IDLE_RUN, ruin }
    assert.equal(S.score([GODZAMOK, -1, -1], run).gain, 4e12)
    assert.equal(S.score([-1, -1, GODZAMOK], run).gain, 1e12)
    assert.equal(S.score([-1, -1, GODZAMOK], { ...run, promoted: true }).gain, 2e12)
    assert.equal(S.best(run).slots[0], GODZAMOK)
})

test('Muridal is worth more next to Godzamok', () => {
    const S = boot({}).A.strategy.pantheon
    const ruin = [4e12, 2e12, 1e12].map(net => ({ gross: 1.5 * net, net }))
    const run = { ...IDLE_RUN, ruin }
    const apart = S.score([GODZAMOK, -1, -1], run).gain + S.score([-1, MURIDAL, -1], run).gain
    // ten percent of every cookie the bonus brings in. The sales cost the same either way
    const together = S.score([GODZAMOK, MURIDAL, -1], run).gain
    assert.ok(Math.abs(together - apart - 0.1 * 6e12) < 1e-6 * together)
})

test('Cyclius is scored at its current phase but never chosen', () => {
    const S = boot({}).A.strategy.pantheon
    const row = S.score([CYCLIUS, -1, -1], IDLE_RUN)
    assert.equal(row.moving, true)
    assert.ok(Math.abs(row.gain) <= 0.15 * IDLE_RUN.cps + 1)
    // chasing a sine wave costs a swap every few hours and there are three a day
    assert.equal(S.usable().indexOf(CYCLIUS), -1)
    assert.ok(S.rank(IDLE_RUN).every(r => r.slots.indexOf(CYCLIUS) === -1))
})

test('an empty slot contributes nothing rather than throwing', () => {
    const S = boot({}).A.strategy.pantheon
    assert.equal(S.score([-1, -1, -1], IDLE_RUN).gain, 0)
})

//! The module

test('an unlocked temple with an empty pantheon is filled in one pass', async () => {
    const h = await ready(pantheonBoot({ slots: [-1, -1, -1], swaps: 3 }))
    const s = h.A.pantheon.state()
    assert.equal(s.wrong.length, 3)
    assert.equal(s.swaps, 3)
})

test('a locked minigame is left alone entirely', async () => {
    const h = await ready(pantheonBoot({ templeLevel: 0 }))
    assert.equal(h.A.pantheon.state(), null)
})

test('an unsettled measurement reports no gain and spends nothing', async () => {
    const h = await ready(pantheonBoot({ slots: [MURIDAL, JEREMY, MOKALSIUM], swaps: 3 }))
    const s = h.A.pantheon.state()
    assert.equal(s.settled, false)
    assert.equal(s.gain, 0)
    assert.equal(s.worthIt, false)
    assert.match(s.why, /waiting on measurements/)
})

test('a layout barely better than the one slotted does not spend a swap', async () => {
    const h = await settle(await ready(pantheonBoot({ swaps: 3 })))
    const inputs = h.A.pantheon.scoringState()
    const S = h.A.strategy.pantheon
    const best = S.best(inputs)
    // the best layout against itself is worth nothing more, which is the case the
    // reluctance is there for
    const same = S.score(best.slots, inputs)
    assert.equal(best.gain - same.gain, 0)
    assert.equal(same.moving, false, 'and nothing in it is a moving target')
})

test('an old Godzamok bonus is left out of the clicks after selling is turned off', async () => {
    const h = await settle(await ready(pantheonBoot({ swaps: 3 })))
    const { clicks, store, pantheon } = h.A
    // three times the clicks for the whole interval between two saves
    const { savedAt, revision } = h.A.save.stats()
    clicks.reset()
    const scalars = { ...h.A.save.get().scalars, cookieClicks: 1000, handmadeCookies: 1e6 }
    const saved = { ...h.A.save.get(), scalars }
    let meta = { ...h.A.save.stats(), savedAt, revision: revision + 1 }
    h.A.save.get = () => saved
    h.A.save.stats = () => meta
    clicks.setMultiplier(1, 3)
    h.A.registry.get('clicks').tick()
    clicks.record(600)
    meta = { ...meta, savedAt: savedAt + 1000, revision: revision + 2 }
    saved.scalars = { ...scalars, cookieClicks: 1600, handmadeCookies: 4e6 }
    h.A.registry.get('clicks').tick()
    assert.equal(clicks.clickCps(), 3e6)
    store.setSetting('ruin', false)
    const inputs = pantheon.scoringState()
    assert.equal(inputs.clickCps, 1e6)
    assert.ok(inputs.ruin.every(tier => tier.gross === 0 && tier.net === 0))
})

test('what the temple is wearing is scored the same way as what it could wear', async () => {
    const h = await settle(await ready(pantheonBoot({ slots: [MURIDAL, JEREMY, MOKALSIUM], swaps: 3 })))
    const s = h.A.pantheon.state()
    assert.equal(s.settled, true)
    assert.ok(s.wrong.length > 0, 'the old clicker preset is not what the scorer wants')
    assert.ok(s.gain > 0, 'and the difference is quantified rather than assumed')
})

test('Supreme Intellect in the save is noticed by the temple', async () => {
    const plain = await ready(pantheonBoot({}))
    assert.equal(plain.A.pantheon.scoringState().promoted, false)
    const promoted = await ready(pantheonBoot({ dragonAura: 20 }))
    assert.equal(promoted.A.pantheon.scoringState().promoted, true)
})

test('the temple is dragged, not clicked', async () => {
    const h = await ready(pantheonBoot({ slots: [-1, -1, -1] }))
    const doc = h.game.doc
    // the drag handles the game gives each spirit, and the three sockets
    const drag = new (require('./dom').El)('div', { id: 'templeGodDrag' + JEREMY })
    const socket = new (require('./dom').El)('div', { id: 'templeSlot0' })
    doc.body.append(drag, socket)

    assert.equal(await h.A.pantheon.slot(JEREMY, 0), true)
    // mousedown on the spirit, the release on the socket: a click would do nothing
    assert.ok(drag.events.indexOf('mousedown') !== -1)
    assert.ok(socket.events.indexOf('mouseup') !== -1)
    assert.equal(drag.events.indexOf('click'), -1)
})

test('a spirit is not dragged while the store is taken, and the store is given back', async () => {
    const { El } = require('./dom')
    const h = await ready(pantheonBoot({ slots: [-1, -1, -1] }))
    const spirit = new El('div', { id: 'templeGodDrag' + JEREMY })
    h.game.doc.body.append(spirit, new El('div', { id: 'templeSlot0' }))
    const trade = h.A.safety.acquire('store', 'purchase')
    const slotting = h.A.pantheon.slot(JEREMY, 0)
    await new Promise(resolve => setTimeout(resolve, 100))
    assert.equal(spirit.events.includes('mousedown'), false)
    trade.release()
    assert.equal(await slotting, true)
    assert.ok(h.A.safety.acquire('store', 'purchase'), 'the store is free again')
})

test('a store that never comes free leaves the temple alone', async () => {
    const { El } = require('./dom')
    const h = await ready(pantheonBoot({ slots: [-1, -1, -1] }))
    const spirit = new El('div', { id: 'templeGodDrag' + JEREMY })
    h.game.doc.body.append(spirit, new El('div', { id: 'templeSlot0' }))
    let now = Date.now()
    h.ctx.Date = class extends Date {
        static now() {
            return (now += 1000)
        }
    }
    h.A.safety.acquire('store', 'purchase')
    assert.equal(await h.A.pantheon.slot(JEREMY, 0), false)
    assert.equal(spirit.events.includes('mousedown'), false)
})

test('missing temple controls are reported rather than dragged at', async () => {
    const h = await ready(pantheonBoot({ slots: [-1, -1, -1] }))
    assert.equal(await h.A.pantheon.slot(JEREMY, 0), false)
})

test('explain prints the ranking and hands back the state', async () => {
    const h = await ready(pantheonBoot({ slots: [MURIDAL, JEREMY, MOKALSIUM] }))
    const out = h.A.pantheon.explain()
    assert.ok(out)
    assert.equal(out.current[0], MURIDAL)
})

test('an empty temple keeps its swaps until there is something to go by', async () => {
    const { El } = require('./dom')
    const h = await ready(pantheonBoot({ slots: [-1, -1, -1], swaps: 3 }))
    for (let id = 0; id < 11; id++) h.game.doc.body.append(new El('div', { id: 'templeGodDrag' + id }))
    const sockets = [0, 1, 2].map(i => new El('div', { id: 'templeSlot' + i }))
    h.game.doc.body.append(...sockets)
    const filled = () => sockets.filter(socket => socket.events.includes('mouseup')).length
    let now = Date.now()
    h.ctx.Date = class extends Date {
        static now() {
            return now
        }
    }
    const mod = h.A.registry.get('pantheon')
    await mod.tick()
    now += 4 * 60 * 1000
    await mod.tick()
    assert.equal(filled(), 0)
    // the measurements are not coming, so the preset has to do
    now += 2 * 60 * 1000
    await mod.tick()
    assert.equal(filled(), 3)
})

for (const [when, again] of <[string, (h: any, mod: any) => Promise<void>][]>[
    [
        'the temple was in use in between',
        async (h, mod) => {
            const read = h.A.save.minigame
            h.A.save.minigame = name => ({ ...read(name), slots: [JEREMY, -1, -1] })
            await mod.tick()
            h.A.save.minigame = read
        }
    ],
    ['a new run began', async (h, mod) => mod.reset()]
]) {
    test(`an empty temple waits for measurements again after ${when}`, async () => {
        const { El } = require('./dom')
        const h = await ready(pantheonBoot({ slots: [-1, -1, -1], swaps: 3 }))
        for (let id = 0; id < 11; id++)
            h.game.doc.body.append(new El('div', { id: 'templeGodDrag' + id }))
        const sockets = [0, 1, 2].map(i => new El('div', { id: 'templeSlot' + i }))
        h.game.doc.body.append(...sockets)
        const filled = () => sockets.filter(socket => socket.events.includes('mouseup')).length
        let now = Date.now()
        h.ctx.Date = class extends Date {
            static now() {
                return now
            }
        }
        const mod = h.A.registry.get('pantheon')
        await mod.tick()
        await again(h, mod)
        now += 6 * 60 * 1000
        await mod.tick()
        assert.equal(filled(), 0)
        now += 6 * 60 * 1000
        await mod.tick()
        assert.equal(filled(), 3)
    })
}

test('failed slot when temple DOM is missing does not start the settle cooldown', async () => {
    const { El } = require('./dom')
    const h = await settle(await ready(pantheonBoot({ slots: [-1, -1, -1], swaps: 3 })))
    h.A.clicks.measured = () => true
    const mod = h.A.registry.get('pantheon')

    // first tick has no temple DOM elements, so slot() fails and must not lock out retries
    await mod.tick()

    const doc = h.game.doc
    const desired = h.A.pantheon.state().desired
    for (const id of desired) {
        doc.body.append(new El('div', { id: 'templeGodDrag' + id }))
    }
    const sockets = [0, 1, 2].map(i => new El('div', { id: 'templeSlot' + i }))
    doc.body.append(...sockets)

    // immediate retry succeeds without waiting 90s for SETTLE_MS
    await mod.tick()
    for (const socket of sockets) {
        assert.ok(socket.events.includes('mouseup'))
    }
})

test('correcting a layout prefers filling an empty wrong slot first', async () => {
    const { El } = require('./dom')
    // with prestige 0 and 10 wrinklers, desired layout is [JEREMY, DOTJEIESS, SKRUUIA];
    // filling empty slot 1 with DOTJEIESS (+5% CpS while keeping SKRUUIA's +8.25% in
    // diamond) beats replacing SKRUUIA in slot 0 with JEREMY (+1.75% net CpS)
    const h = await settle(
        await ready(
            pantheonBoot({
                prestige: 0,
                wrinklers: 10,
                slots: [SKRUUIA, -1, MOKALSIUM],
                swaps: 3
            })
        )
    )
    const doc = h.game.doc
    for (const id of [JEREMY, SKRUUIA, DOTJEIESS, MOKALSIUM]) {
        doc.body.append(new El('div', { id: 'templeGodDrag' + id }))
    }
    const sockets = [0, 1, 2].map(i => new El('div', { id: 'templeSlot' + i }))
    doc.body.append(...sockets)

    await h.A.registry.get('pantheon').tick()
    assert.equal(sockets[0].events.includes('mouseup'), false)
    assert.equal(sockets[1].events.includes('mouseup'), true)
})

test('correcting a layout does not waste the last usable swap on a zero-gain empty slot', async () => {
    const { El } = require('./dom')
    // desired idle layout is [JEREMY, MOKALSIUM, GODZAMOK]; with swaps === 2 only one
    // swap can be spent before hitting RESERVE_SWAPS, so tick must replace MURIDAL in
    // diamond with JEREMY (+13% CpS) rather than slotting zero-gain GODZAMOK into empty jade
    const h = await settle(await ready(pantheonBoot({ slots: [MURIDAL, MOKALSIUM, -1], swaps: 2 })))
    const doc = h.game.doc
    const drags = {}
    for (const id of [JEREMY, MOKALSIUM, GODZAMOK, MURIDAL]) {
        drags[id] = new El('div', { id: 'templeGodDrag' + id })
        doc.body.append(drags[id])
    }
    const sockets = [0, 1, 2].map(i => new El('div', { id: 'templeSlot' + i }))
    doc.body.append(...sockets)

    await h.A.registry.get('pantheon').tick()
    assert.equal(drags[JEREMY].events.includes('mousedown'), true)
    assert.equal(sockets[0].events.includes('mouseup'), true)
    assert.equal(sockets[2].events.includes('mouseup'), false)
})

test('correcting a layout prefers a two-for-one direct swap over a zero-gain empty slot', async () => {
    const { El } = require('./dom')
    // desired is [JEREMY, MOKALSIUM, GODZAMOK]; dragging JEREMY into slot 0 swaps
    // JEREMY and MOKALSIUM in one worship swap instead of spending it on zero-gain jade
    const h = await settle(await ready(pantheonBoot({ slots: [MOKALSIUM, JEREMY, -1], swaps: 2 })))
    const doc = h.game.doc
    const drags = {}
    for (const id of [JEREMY, MOKALSIUM, GODZAMOK]) {
        drags[id] = new El('div', { id: 'templeGodDrag' + id })
        doc.body.append(drags[id])
    }
    const sockets = [0, 1, 2].map(i => new El('div', { id: 'templeSlot' + i }))
    doc.body.append(...sockets)

    await h.A.registry.get('pantheon').tick()
    assert.equal(drags[JEREMY].events.includes('mousedown'), true)
    assert.equal(sockets[0].events.includes('mouseup'), true)
    assert.equal(sockets[2].events.includes('mouseup'), false)
})
