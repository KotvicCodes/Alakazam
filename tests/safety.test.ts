const { test } = require('node:test')
const assert = require('node:assert/strict')
const { boot, waitFor } = require('./harness')
const { El } = require('./dom')
const fx = require('./fixtures')
const { slowStore } = require('./store-fixture')
const { clock } = require('./clock')

// Hold a real await at its boundary so races do not depend on wall-clock timing.
function hold(h, ms) {
    const original = h.ctx.setTimeout
    const pending = []
    h.ctx.setTimeout = (fn, delay) => {
        if (delay === ms) {
            pending.push(fn)
            return 0
        }
        return original(fn, delay)
    }
    return {
        pending,
        release() {
            h.ctx.setTimeout = original
            pending.splice(0).forEach(fn => fn())
        }
    }
}

async function ready(opts: Record<string, any> = {}) {
    const h = boot({ save: fx.save().raw, ...opts })
    await h.A.store.ready(h.A.identity.current())
    return h
}

function register(h, name, tick) {
    h.A.registry.register({ name, tick })
    return h.A.registry.get(name)
}

// The game save and extension storage advance independently. Save only when the
// test requests it, including while a temporary cosmetic value is live.
function autosave(h) {
    const { savefile } = h.A
    const sections = savefile.decode(h.ctx.localStorage.getItem(savefile.SAVE_KEY)).split('|')
    const run = sections[2].split(';')
    run[2] = String(Date.now())
    if (h.game.state.bakeryName !== undefined) run[3] = h.game.state.bakeryName
    run[5] = h.game.state.genes.join(',')
    sections[2] = run.join(';')
    const raw = fx.encode(sections.join('|'))
    h.ctx.localStorage = { getItem: key => (key === savefile.SAVE_KEY ? raw : null) }
    return raw
}

for (const cancel of ['pause', 'stop', 'master', 'module']) {
    test(`${cancel} during a bulk redraw cancels spending and restores controls`, async () => {
        const h = await ready({ game: { bank: 1e9 } })
        slowStore(h)
        const barrier = hold(h, 25)
        const product = h.A.live.readProducts()[0]
        const mod = register(h, 'purchase', ctx => h.A.act.store.buy(product, 10, Infinity, ctx.task))
        const work = mod.tick()
        assert.ok(await waitFor(() => barrier.pending.length === 1, 1000, 5))
        if (cancel === 'pause') {
            h.A.scheduler.pause()
            h.A.scheduler.resume()
        }
        if (cancel === 'stop') h.A.scheduler.stop()
        if (cancel === 'master' || cancel === 'module') {
            const key = cancel === 'master' ? 'enabled' : 'purchase'
            h.A.store.setSetting(key, false)
            h.A.store.setSetting(key, true)
        }
        barrier.release()
        await work
        assert.equal(h.game.state.owned[0], 0)
        assert.equal(h.game.state.amount, 1)
        assert.equal(h.game.state.mode, 'buy')
    })
}

test('bulk ownership serializes competing actions and preserves a newer player selection', async () => {
    const h = await ready({ game: { bank: 1e9 } })
    slowStore(h)
    const barrier = hold(h, 25)
    const product = h.A.live.readProducts()[0]
    const first = h.A.act.store.buy(product, 10, Infinity)
    assert.ok(await waitFor(() => barrier.pending.length === 1, 1000, 5))
    assert.equal((await h.A.act.store.buy(product, 100, Infinity)).bought, false)
    const button = h.game.doc.getElementById('storeBulk100')
    h.game.doc.fire('pointerdown', { isTrusted: true, target: button })
    h.A.input.simulateClick(button)
    barrier.release()
    assert.equal((await first).bought, false)
    assert.equal(h.game.state.amount, 100)
    assert.equal(h.game.state.owned[0], 0)
})

test('mouse movement alone does not strand the store in Sell after cancellation', async () => {
    const h = await ready()
    slowStore(h)
    const barrier = hold(h, 25)
    const mod = register(h, 'purchase', ctx =>
        h.A.act.store.sell(h.A.live.readProducts()[0], 10, ctx.task)
    )
    const work = mod.tick()
    assert.ok(await waitFor(() => barrier.pending.length === 1, 1000, 5))
    h.game.doc.fire('mousemove', { isTrusted: true, target: h.game.doc.body })
    h.A.scheduler.pause()
    barrier.release()
    await work
    assert.equal(h.game.state.mode, 'buy')
    assert.equal(h.game.state.amount, 1)
})

test('gift work stops at an await and releases its prompt lease', async () => {
    const h = await ready({
        save: fx.save({ heavenlyChipsSpent: 999999 }).raw,
        game: { bank: 1e12, wrappingPaper: true }
    })
    const barrier = hold(h, 350)
    const work = h.A.registry.get('gifts').tick()
    assert.equal(barrier.pending.length, 1)
    h.A.scheduler.pause()
    barrier.release()
    await work
    assert.equal(h.game.state.log.includes('wrapped a gift'), false)
    h.A.scheduler.resume()
    await h.A.registry.get('clones').tick() // another prompt owner can run again
    assert.equal(h.A.safety.acquire('prompt', 'probe') !== null, true)
})

for (const replacement of ['WipeSave', 'SpendLump']) {
    test(`a replacement ${replacement} prompt is never confirmed or dismissed`, async () => {
        const h = await ready({
            save: fx.save({ lumps: 1, lumpsTotal: 1, amounts: { 7: 1 } }).raw,
            game: { askLumps: true }
        })
        const barrier = hold(h, 120)
        const work = h.A.registry.get('lumps').tick()
        assert.equal(h.A.safety.ownsPrompt('lumps', 'SpendLump'), true)
        let answered = 0
        h.game.prompt(replacement, [
            ['Yes', () => answered++],
            ['No', () => answered++]
        ])
        barrier.release()
        await work
        assert.equal(answered, 0)
        assert.equal(h.A.safety.prompt().id, 'promptContent' + replacement)
        assert.equal(
            h.game.state.log.some(line => line.startsWith('levelled')),
            false
        )
    })
}

test('cancelling a lump await closes only its own confirmation without spending', async () => {
    const h = await ready({
        save: fx.save({ lumps: 1, lumpsTotal: 1, amounts: { 7: 1 } }).raw,
        game: { askLumps: true }
    })
    const barrier = hold(h, 120)
    const work = h.A.registry.get('lumps').tick()
    h.A.scheduler.pause()
    barrier.release()
    await work
    assert.equal(h.A.safety.prompt(), null)
    assert.equal(
        h.game.state.log.some(line => line.startsWith('levelled')),
        false
    )
})

test('a foreign customizer is not adopted even though its type is expected', async () => {
    const h = await ready({ save: fx.save({ amounts: { 19: 1 } }).raw })
    h.game.openCustomizer()
    const before = h.game.state.genes.slice()
    await h.A.registry.get('clones').tick()
    assert.deepEqual(h.game.state.genes, before)
    assert.equal(h.A.safety.prompt().id, 'promptContentCustomizeYou')
})

test('closed prompt markup is ignored, including when the next prompt has the same type', async () => {
    const h = await ready({ game: { keepClosedPrompts: true } })
    h.A.act.ascend.openLegacy()
    assert.equal(h.A.act.ascend.cancelPrompt('ascend'), true)
    assert.ok(h.game.doc.getElementById('promptContentAscend'))
    assert.equal(h.A.safety.prompt(), null)
    h.game.prompt('Ascend', [['Yes'], ['No']])
    assert.equal(h.A.act.ascend.confirmPrompt('ascend'), false)
})

test('tooltip cancellation releases its lease and hovers off in cleanup', async () => {
    const h = await ready()
    const target = h.A.live.readProducts()[0].element
    const barrier = hold(h, 90)
    const mod = register(h, 'catalog', ctx => h.A.catalog.readTooltip(target, ctx.task))
    const work = mod.tick()
    h.A.scheduler.pause()
    barrier.release()
    await work
    assert.ok(target.events.includes('mouseout'))
    const lease = h.A.safety.acquire('tooltip', 'probe')
    assert.ok(lease)
    lease.release()
})

test('tooltip cleanup leaves a newer user hover alone', async () => {
    const h = await ready()
    const target = h.A.live.readProducts()[0].element
    const barrier = hold(h, 90)
    const work = h.A.catalog.readTooltip(target)
    assert.ok(await waitFor(() => barrier.pending.length === 1, 1000, 5))
    h.game.doc.fire('mousemove', { isTrusted: true, target: h.game.doc.body })
    barrier.release()
    assert.equal(await work, null)
    assert.equal(target.events.includes('mouseout'), false)
})

test('a drag waits for a tooltip that is being read', async () => {
    const h = await ready()
    const source = new El('div')
    const target = new El('div')
    h.game.doc.body.append(source, target)
    const reading = h.A.safety.acquire('tooltip', 'catalog')
    setTimeout(() => reading.release(), 100)
    const mod = register(h, 'pantheon', ctx => h.A.act.drag.dragTo(source, target, ctx.task))
    assert.equal(await mod.tick(), true)
    assert.ok(target.events.includes('mouseup'))
})

test('a cancelled drag releases the mouse away from the target without completing the drop', async () => {
    const h = await ready()
    const source = new El('div')
    const target = new El('div')
    h.game.doc.body.append(source, target)
    let dropped = 0
    target.addEventListener('mouseup', () => dropped++)
    const barrier = hold(h, 60)
    const mod = register(h, 'pantheon', ctx => h.A.act.drag.dragTo(source, target, ctx.task))
    const work = mod.tick()
    h.A.scheduler.pause()
    barrier.release()
    await work
    assert.equal(dropped, 0)
    assert.ok(h.game.doc.body.events.includes('mouseup'))
})

test('pausing during a dragon panel await prevents training and remains paused after cleanup', async () => {
    const h = await ready({
        save: fx.save({ dragonLevel: 5 }).raw,
        game: { bank: 1e9, owned: [300, 0, 0, 0, 0, 0, 0, 0], dragon: { level: 5, trainable: true } }
    })
    const barrier = hold(h, 150)
    const work = h.A.registry.get('dragon').tick()
    assert.ok(await waitFor(() => barrier.pending.length > 0, 2000, 5))
    h.A.scheduler.pause()
    barrier.release()
    await work
    assert.equal(h.game.dragon.level, 5)
    assert.equal(h.A.scheduler.isPaused(), true)
    assert.equal(h.A.act.dragon.panelOpen(), false)
})

async function interruptedDragon(paused = false) {
    const h = await ready({
        save: fx.save({ dragonLevel: 5 }).raw,
        game: {
            bank: 1e9,
            owned: [300, 0, 0, 0, 0, 0, 0, 0],
            dragon: { level: 5, trainable: true }
        }
    })
    const barrier = hold(h, 150)
    const work = h.A.registry.get('dragon').tick()
    assert.ok(await waitFor(() => barrier.pending.length > 0, 2000, 5))
    const task = h.A.safety.scope('dragon')
    h.game.doc.fire('keydown', { isTrusted: true, target: h.game.doc.body, key: 'o', ctrlKey: true })
    let answered = 0
    h.game.prompt('ImportSave', [
        ['Load', () => answered++],
        ['Cancel', () => answered++]
    ])
    const foreign = h.A.safety.prompt()
    if (paused) h.A.scheduler.pause()
    barrier.release()
    await work
    assert.equal(h.A.safety.prompt(), foreign, 'cleanup never answers the foreign prompt')
    assert.equal(answered, 0)
    assert.equal(h.A.act.dragon.panelOpen(), true)
    assert.equal(h.game.dragon.level, 5)
    assert.equal(task.active, false)
    const start = Date.now()
    let offset = 6000
    h.ctx.Date = class extends Date {
        [key: string]: any
        static now() {
            return start + offset
        }
    }
    h.retryDragon = async () => {
        offset += 6000
        await h.A.registry.get('dragon').tick()
    }
    return { h, task, foreign }
}

for (const paused of [false, true]) {
    test(`a foreign prompt defers dragon cleanup${paused ? ' after pause' : ''}`, async () => {
        const { h, task, foreign } = await interruptedDragon(paused)
        if (paused) h.A.scheduler.resume()
        await h.retryDragon()
        assert.equal(h.A.safety.prompt(), foreign)
        assert.equal(h.game.dragon.level, 5)
        h.A.input.simulateClick(h.game.doc.getElementById('promptOption1'))
        h.game.drawDragon()
        await h.retryDragon()
        assert.equal(h.A.act.dragon.panelOpen(), false, 'a fresh task closes only the owned panel')
        assert.equal(h.game.dragon.level, 5, 'recovery does not resume abandoned work')
        assert.equal(task.active, false)
        assert.equal(h.A.act.dragon.train(task), false)
        assert.throws(() => task.check(), { name: 'CancellationError' })
        await h.retryDragon()
        assert.equal(h.game.dragon.level, 15, 'a later visit can train again')
        assert.equal(h.A.act.dragon.panelOpen(), false, 'the later visit closes its panel')
    })
}

for (const change of [
    'player panel',
    'popup',
    'legacy',
    'run',
    'ascension',
    'missing save',
    'import click',
    'import enter'
]) {
    test(`deferred dragon cleanup rejects a changed ${change}`, async () => {
        const { h } = await interruptedDragon()
        const doc = h.game.doc
        if (change === 'player panel') {
            const close = doc.querySelector('#specialPopup .close')
            doc.fire('pointerdown', { isTrusted: true, target: close })
            h.A.input.simulateClick(close)
            doc.fire('pointerdown', { isTrusted: true, target: h.game.leftCanvas })
            h.A.input.simulateClickAt(h.game.leftCanvas, 24, h.game.leftCanvas.height - 72)
        } else if (change === 'popup') {
            const popup = h.game.specialPopup
            const replacement = new El('div', { id: 'specialPopup' })
            replacement.append(...popup.children)
            doc.body.children = doc.body.children.map(node => (node === popup ? replacement : node))
        } else if (change.startsWith('import')) {
            // Even an import of the same run must revoke recovery. Cancellation
            // of the import dialog, in contrast, leaves panel ownership intact.
            doc.fire(change === 'import click' ? 'pointerdown' : 'keydown', {
                isTrusted: true,
                target: change === 'import click' ? doc.getElementById('promptOption0') : doc.body,
                key: 'Enter'
            })
        } else {
            const raw =
                change === 'missing save'
                    ? null
                    : fx.save({
                          dragonLevel: 5,
                          ...(change === 'legacy' ? { fullDate: 1740000000000 } : {}),
                          ...(change === 'run' ? { seed: 'new-run' } : {}),
                          ...(change === 'ascension' ? { resets: 1 } : {})
                      }).raw
            h.ctx.localStorage = { getItem: () => raw }
        }
        h.A.input.simulateClick(doc.getElementById('promptOption1'))
        const pic = doc.getElementById('specialPic')
        await h.retryDragon()
        await h.retryDragon()
        assert.equal(doc.getElementById('specialPic'), pic)
        assert.equal(h.A.act.dragon.panelOpen(), true)
        assert.equal(h.game.dragon.level, 5)
    })
}

for (const paused of [false, true]) {
    test(`a player replacement dragon panel survives the old visit${
        paused ? ' after pause' : ''
    }`, async () => {
        const h = await ready({
            save: fx.save({ dragonLevel: 5 }).raw,
            game: {
                bank: 1e9,
                owned: [300, 0, 0, 0, 0, 0, 0, 0],
                dragon: { level: 5, trainable: true }
            }
        })
        const barrier = hold(h, 150)
        const work = h.A.registry.get('dragon').tick()
        assert.ok(await waitFor(() => barrier.pending.length > 0, 2000, 5))
        const doc = h.game.doc
        const oldPic = doc.getElementById('specialPic')
        const close = doc.querySelector('#specialPopup .close')
        doc.fire('pointerdown', { isTrusted: true, target: close })
        h.A.input.simulateClick(close)
        const canvas = doc.getElementById('backgroundLeftCanvas')
        doc.fire('pointerdown', { isTrusted: true, target: canvas })
        h.A.input.simulateClickAt(canvas, 24, canvas.height - 72)
        const replacement = doc.getElementById('specialPic')
        assert.notEqual(replacement, oldPic)
        if (paused) h.A.scheduler.pause()
        barrier.release()
        await work
        assert.equal(h.A.act.dragon.panelOpen(), true, 'cleanup preserves the player panel')
        assert.equal(doc.getElementById('specialPic'), replacement)
        assert.equal(h.game.dragon.level, 5, 'the old visit never trains the replacement')
        assert.equal(h.game.dragon.pets, 0)
        assert.equal(h.A.scheduler.isPaused(), paused)
    })
}

for (const paused of [false, true]) {
    test(`an automatic dragon redraw preserves the visit${paused ? ' cleanup after pause' : ''}`, async () => {
        const h = await ready({
            save: fx.save({ dragonLevel: 5 }).raw,
            game: {
                bank: 1e9,
                owned: [300, 0, 0, 0, 0, 0, 0, 0],
                dragon: { level: 5, trainable: true }
            }
        })
        const barrier = hold(h, 150)
        const work = h.A.registry.get('dragon').tick()
        assert.ok(await waitFor(() => barrier.pending.length > 0, 2000, 5))
        const pic = h.game.doc.getElementById('specialPic')
        // Game.ToggleSpecialMenu rebuilds the contents every three seconds, with no
        // player interaction and without replacing the shared popup container.
        h.game.drawDragon()
        assert.notEqual(h.game.doc.getElementById('specialPic'), pic)
        if (paused) h.A.scheduler.pause()
        barrier.release()
        await work
        assert.equal(h.game.dragon.level, paused ? 5 : 15)
        assert.equal(h.A.act.dragon.panelOpen(), false, 'the owned panel was closed')
        assert.equal(h.A.scheduler.isPaused(), paused)
        // a later operation can open the panel, rather than being stranded by an
        // already-open panel that nobody can claim.
        if (paused) h.A.scheduler.resume()
        assert.equal(await h.A.act.dragon.open(), true)
        assert.equal(h.A.act.dragon.train(), true)
        assert.equal(h.game.dragon.level, paused ? 6 : 16)
        assert.equal(await h.A.act.dragon.close(), true)
    })
}

test('dragon actors retain ownership across an automatic redraw after opening', async () => {
    const h = await ready({ game: { dragon: { level: 5, trainable: true } } })
    assert.equal(await h.A.act.dragon.open(), true)
    h.game.drawDragon()
    assert.equal(h.A.act.dragon.ownsPanel(), true)
    assert.equal(h.A.act.dragon.pet(), true)
    assert.equal(h.A.act.dragon.train(), true)
    assert.equal(h.game.dragon.level, 6)
    assert.equal(h.game.dragon.pets, 1)
    assert.equal(await h.A.act.dragon.close(), true)
})

for (const takeover of ['trusted input', 'replacement popup']) {
    test(`dragon actors refuse ${takeover} after opening`, async () => {
        const h = await ready({ game: { dragon: { level: 5, trainable: true } } })
        assert.equal(await h.A.act.dragon.open(), true)
        if (takeover === 'trusted input') {
            h.game.doc.fire('pointerdown', {
                isTrusted: true,
                target: h.game.doc.getElementById('specialPic')
            })
            h.game.drawDragon()
        } else {
            const popup = h.game.specialPopup
            const replacement = new El('div', { id: 'specialPopup' })
            replacement.append(...popup.children)
            h.game.doc.body.children = h.game.doc.body.children.map(node =>
                node === popup ? replacement : node
            )
        }
        const pic = h.game.doc.getElementById('specialPic')
        assert.equal(h.A.act.dragon.train(), false)
        assert.equal(h.A.act.dragon.pet(), false)
        assert.equal(await h.A.act.dragon.setAura(1, 0), false)
        assert.equal(await h.A.act.dragon.close(), false)
        assert.equal(await h.A.act.dragon.open(), false, 'open cannot adopt the player panel')
        assert.equal(h.game.doc.getElementById('specialPic'), pic)
        assert.equal(h.game.dragon.level, 5)
        assert.equal(h.game.dragon.pets, 0)
        assert.equal(h.A.safety.prompt(), null)
    })
}

for (const waitNumber of [1, 2]) {
    test(`dragon aura selection survives an automatic redraw at wait ${waitNumber}`, async () => {
        const h = await ready({
            game: { owned: [10, 0, 0, 0, 0, 0, 0, 0], dragon: { level: 27 } }
        })
        await h.A.act.dragon.open()
        const barrier = hold(h, 150)
        const work = h.A.act.dragon.setAura(15, 0)
        assert.equal(barrier.pending.length, 1)
        if (waitNumber === 2) {
            barrier.pending.shift()()
            assert.ok(await waitFor(() => barrier.pending.length === 1, 1000, 5))
        }
        h.game.drawDragon()
        barrier.release()
        assert.equal(await work, true)
        assert.equal(h.game.dragon.aura, 15)
        assert.equal(h.game.state.owned[0], 9)
        assert.equal(await h.A.act.dragon.close(), true)
    })

    test(`dragon aura work & cancellation preserve a takeover at wait ${waitNumber}`, async () => {
        const h = await ready({
            game: { owned: [10, 0, 0, 0, 0, 0, 0, 0], dragon: { level: 27 } }
        })
        await h.A.act.dragon.open()
        const barrier = hold(h, 150)
        const work = h.A.act.dragon.setAura(15, 0)
        assert.equal(barrier.pending.length, 1)
        if (waitNumber === 2) {
            barrier.pending.shift()()
            assert.ok(await waitFor(() => barrier.pending.length === 1, 1000, 5))
        }
        const prompt = h.A.safety.prompt()
        h.game.doc.fire('pointerdown', {
            isTrusted: true,
            target: h.game.doc.getElementById('specialPic')
        })
        barrier.release()
        assert.equal(await work, false)
        assert.equal(await h.A.act.dragon.cancel(), false)
        assert.equal(await h.A.act.dragon.close(), false)
        assert.equal(h.A.safety.prompt(), prompt)
        assert.equal(h.game.dragon.aura, 0)
        assert.equal(h.game.state.owned[0], 10)
        assert.equal(h.A.act.dragon.panelOpen(), true)
    })
}

test('a dragon visit never adopts a panel the player already opened', async () => {
    const h = await ready({
        save: fx.save({ dragonLevel: 5 }).raw,
        game: { owned: [300, 0, 0, 0, 0, 0, 0, 0], dragon: { level: 5, trainable: true } }
    })
    const canvas = h.game.leftCanvas
    h.A.input.simulateClickAt(canvas, 24, canvas.height - 72)
    const pic = h.game.doc.getElementById('specialPic')
    await h.A.registry.get('dragon').tick()
    assert.equal(h.game.doc.getElementById('specialPic'), pic)
    assert.equal(h.game.dragon.level, 5)
    assert.equal(h.game.dragon.pets, 0)
})

function seeds(h) {
    const soil = new El('div', { id: 'gardenSoil-0', class: 'gardenSeed gardenSoil on' })
    const container = new El('div', { id: 'gardenSeeds' })
    h.game.doc.body.append(soil, container)
    const nodes = [0, 1].map(id => new El('div', { id: 'gardenSeed-' + id, class: 'gardenSeed' }))
    for (const node of nodes) {
        node.addEventListener('click', () => {
            const was = node.classList.contains('on')
            nodes.forEach(other => other.classList.remove('on'))
            if (!was) node.classList.add('on')
        })
        container.append(node)
    }
    h.A.input.simulateClick(nodes[1])
    return nodes
}

test('garden harvesting runs with active soil and no seed selected', async () => {
    const h = await ready()
    const nodes = seeds(h)
    h.A.input.simulateClick(nodes[1])
    const soil = h.game.doc.getElementById('gardenSoil-0')
    const tile = new El('div', { id: 'gardenTile-0-0' })
    h.game.doc.body.append(tile)
    let harvested = 0
    tile.addEventListener('click', () => harvested++)

    assert.equal(
        h.A.garden.withSeed(null, () => h.A.input.simulateClick(tile)),
        true
    )
    assert.equal(harvested, 1)
    assert.equal(h.game.doc.querySelector('#gardenSeeds .gardenSeed.on'), null)
    assert.equal(soil.classList.contains('on'), true)
    assert.equal(soil.events.includes('click'), false)
})

test('garden harvesting deselects the active seed and restores it even on failure', async () => {
    const h = await ready()
    const nodes = seeds(h)
    assert.throws(
        () =>
            h.A.garden.withSeed(null, () => {
                assert.equal(h.game.doc.querySelector('#gardenSeeds .gardenSeed.on'), null)
                throw new Error('tile failed')
            }),
        /tile failed/
    )
    assert.equal(h.game.doc.querySelector('#gardenSeeds .gardenSeed.on'), nodes[1])
})

test('garden cleanup respects a player selection and planting preserves an already selected seed', async () => {
    const h = await ready()
    const nodes = seeds(h)
    h.A.garden.withSeed(nodes[1], () => {
        assert.equal(h.game.doc.querySelector('#gardenSeeds .gardenSeed.on'), nodes[1])
        h.A.input.simulateClick(nodes[1]) // planting consumes the selection
        return true
    })
    assert.equal(h.game.doc.querySelector('#gardenSeeds .gardenSeed.on'), nodes[1])
    h.A.garden.withSeed(null, () => {
        h.game.doc.fire('pointerdown', { isTrusted: true, target: nodes[0] })
        h.A.input.simulateClick(nodes[0])
    })
    assert.equal(h.game.doc.querySelector('#gardenSeeds .gardenSeed.on'), nodes[0])
})

function nameRoutine(h) {
    return register(h, 'achievements', () => h.A.achievements.godComplex()).tick()
}

test('God complex restores the live name rather than the old autosave or branding', async () => {
    const h = await ready({
        save: fx.save({ bakeryName: 'Old saved name' }).raw,
        game: { bakeryName: 'My live bakery' }
    })
    await nameRoutine(h)
    assert.equal(h.game.state.bakeryName, 'My live bakery')
    assert.ok(h.A.store.get('bakeryNameRecovery', null), 'the save still has the old name')
    autosave(h)
    h.A.achievements.recoverName()
    assert.equal(h.A.store.get('bakeryNameRecovery', null), null)
    assert.equal(h.A.safety.prompt(), null)
})

for (const delay of [350, 600]) {
    test(`God complex cancellation during its ${delay}ms await restores the original`, async () => {
        const h = await ready({ game: { bakeryName: 'My bakery' } })
        const barrier = hold(h, delay)
        const work = nameRoutine(h)
        assert.ok(await waitFor(() => barrier.pending.length > 0, 2000, 5))
        h.A.scheduler.pause()
        barrier.release()
        await work
        assert.equal(h.game.state.bakeryName, 'My bakery')
        assert.equal(h.A.safety.prompt(), null)
    })
}

test('a deliberate newer bakery name survives completion and recovery', async () => {
    const h = await ready({ game: { bakeryName: 'Original' } })
    const barrier = hold(h, 600)
    const work = nameRoutine(h)
    assert.ok(await waitFor(() => barrier.pending.length > 0, 2000, 5))
    h.game.state.bakeryName = 'New deliberate name'
    barrier.release()
    await work
    assert.equal(h.game.state.bakeryName, 'New deliberate name')
    assert.equal(h.A.store.get('bakeryNameRecovery', null), null)
})

test('name recovery defers around a foreign prompt then restores after reload with a new seed', async () => {
    const disk = {}
    const h = await ready({ disk, game: { bakeryName: 'Original' } })
    const id = h.A.identity.current().legacyId
    h.A.store.set('bakeryNameRecovery', { legacyId: id, original: 'Original', expected: 'Orteil' })
    await h.A.store.flush()
    const reloaded = await ready({
        disk,
        save: fx.save({ seed: 'newseed' }).raw,
        game: { bakeryName: 'Orteil' }
    })
    assert.equal(reloaded.A.identity.current().legacyId, id)
    reloaded.game.prompt('WipeSave', [['Yes'], ['No']])
    assert.equal(reloaded.A.achievements.recoverName(), false)
    assert.ok(reloaded.A.store.get('bakeryNameRecovery', null))
    reloaded.A.input.simulateClick(reloaded.game.doc.getElementById('promptOption1'))
    reloaded.A.store.setSetting('achievements', false)
    reloaded.A.registry.get('achievements').setup()
    assert.equal(reloaded.game.state.bakeryName, 'Original')
})

test('a foreign prompt during the rename await is not answered', async () => {
    const h = await ready({ game: { bakeryName: 'Original' } })
    const barrier = hold(h, 350)
    const work = nameRoutine(h)
    h.game.prompt('WipeSave', [['Yes', () => assert.fail('confirmed foreign prompt')], ['No']])
    barrier.release()
    await work
    assert.equal(h.game.state.bakeryName, 'Original')
    assert.equal(h.A.safety.prompt().id, 'promptContentWipeSave')
})

test('clone styling restores the exact live snapshot, even when the save records a different look', async () => {
    const live = [4, 5, 6, 1, 2, 3, 4]
    const h = await ready({
        save: fx.save({ amounts: { 19: 1 }, appearance: '0,1,0,0,0,0,0' }).raw,
        game: { genes: live }
    })
    await h.A.registry.get('clones').tick()
    assert.deepEqual(h.game.state.genes, live)
    assert.equal(h.game.state.likenessWon, true)
    assert.equal(h.A.store.get('clonesStyled', false), true)
    assert.ok(h.A.store.get('cloneRecovery', null), 'the restored look is not saved yet')
    autosave(h)
    await h.A.clones.recover()
    assert.equal(h.A.store.get('cloneRecovery', null), null)
})

test('cancellation during a clone journal await restores a partial walk', async () => {
    const live = [4, 5, 6, 1, 2, 3, 4]
    const h = await ready({
        save: fx.save({ amounts: { 19: 1 }, appearance: live.join(',') }).raw,
        game: { genes: live }
    })
    const flush = h.A.store.flush
    let writes = 0
    h.A.store.flush = async () => {
        const persisted = await flush()
        if (++writes === 5) h.A.scheduler.pause()
        return persisted
    }
    await h.A.registry.get('clones').tick()
    assert.deepEqual(h.game.state.genes, live)
    assert.equal(h.A.store.get('clonesStyled', false), false)
    assert.equal(h.A.store.get('cloneRecovery', null), null)
    assert.equal(h.A.safety.prompt(), null)
})

for (const changed of [false, true]) {
    test(`clone reload recovery ${changed ? 'respects a newer user look' : 'restores the live original despite a changed seed'}`, async () => {
        const original = [4, 5, 6, 1, 2, 3, 4]
        const temporary = [9, 1, 1, 3, 7, 3, 0]
        const newer = [2, 4, 1, 0, 3, 5, 7]
        const disk = {}
        const first = await ready({ disk })
        const id = first.A.identity.current().legacyId
        first.A.store.set('cloneRecovery', {
            legacyId: id,
            original,
            expected: temporary,
            previous: temporary,
            earned: true
        })
        await first.A.store.flush()
        const h = await ready({
            disk,
            save: fx.save({ seed: 'fresh', amounts: { 19: 1 }, appearance: original.join(',') }).raw,
            game: { genes: changed ? newer : temporary }
        })
        h.A.store.setSetting('clones', false)
        await h.A.registry.get('clones').setup()
        assert.deepEqual(h.game.state.genes, changed ? newer : original)
        assert.equal(h.A.store.get('cloneRecovery', null), null)
    })
}

async function ascent(opts: Record<string, any> = {}) {
    const base = boot({}).A.strategy.ascend.cookiesFor(365)
    const h = await ready({
        save: fx.save({ cookiesEarned: base, ...opts.save }).raw,
        game: { officeLevel: 5, ...opts.game },
        disk: opts.disk,
        clock: opts.clock
    })
    await h.A.registry.get('ascend').setup()
    return h
}

async function advance(h, n = 1) {
    for (let i = 0; i < n; i++) await h.A.registry.get('ascend').tick()
}

test('valuable live hoard visibly blocks loans and ascent even when autosave says zero', async () => {
    const h = await ascent()
    h.game.state.wrinklers = 8
    h.game.state.wrinklerHoard = 5e15
    await advance(h, 4)
    assert.equal(h.game.state.loansTaken.length, 0)
    assert.equal(h.A.act.ascend.onAscendScreen(), false)
    assert.equal(h.debug().ascend.hoardBlocked, true)
    assert.match(h.debug().ascend.blocked, /Collect/)
    assert.equal(h.debug().ascend.wrinklerHoard, 5e15)
    assert.equal(h.A.safety.prompt(), null)
})

test('a fresh export proving the hoard was collected releases the gate despite stale saved hoard', async () => {
    const time = clock(Date.now())
    const h = await ascent({ save: { wrinklers: 8, wrinklerHoard: 5e15 }, clock: time })
    await advance(h)
    assert.equal(h.debug().ascend.hoardBlocked, true)
    h.game.state.wrinklers = 0
    h.game.state.wrinklerHoard = 0
    await advance(h)
    assert.equal(h.game.state.loansTaken.length, 0)
    assert.equal(h.debug().ascend.hoardBlocked, true)
    time.advance(30000)
    await advance(h, 2)
    assert.equal(h.game.state.loansTaken.length, 1)
    assert.equal(h.A.save.get().scalars.wrinklersAmount, 5e15)
})

test('a hoard appearing after the decision is checked again before the first loan', async () => {
    const h = await ascent()
    await advance(h)
    h.game.state.wrinklers = 1
    h.game.state.wrinklerHoard = 1e12
    await advance(h)
    assert.equal(h.game.state.loansTaken.length, 0)
    assert.equal(h.debug().ascend.hoardBlocked, true)
})

test('a hoard appearing before confirmation cancels the owned ascent prompt', async () => {
    const h = await ascent({ game: { officeLevel: 0 } })
    await advance(h, 2)
    assert.equal(h.A.safety.prompt().id, 'promptContentAscend')
    h.game.state.wrinklers = 1
    h.game.state.wrinklerHoard = 1e12
    await advance(h)
    assert.equal(h.debug().ascend.hoardBlocked, true)
    assert.equal(h.A.act.ascend.onAscendScreen(), false)
    assert.equal(h.A.safety.prompt(), null)
})

test('discard is explicit, scoped to the displayed decision, and never survives reload', async () => {
    const disk = {}
    const h = await ascent({
        disk,
        save: { wrinklers: 2, wrinklerHoard: 9e12 },
        game: { officeLevel: 0 }
    })
    await advance(h)
    const decision = h.debug().ascend.decisionId
    assert.equal(h.A.ascend.discardHoard('obsolete'), false)
    assert.equal(h.A.ascend.discardHoard(decision), true)
    await advance(h, 3)
    assert.equal(h.A.act.ascend.onAscendScreen(), true)
    await h.A.store.flush()
    const reloaded = await ascent({
        disk,
        save: { wrinklers: 2, wrinklerHoard: 9e12 },
        game: { officeLevel: 0 }
    })
    await advance(reloaded, 3)
    assert.equal(reloaded.A.act.ascend.onAscendScreen(), false)
    assert.equal(reloaded.debug().ascend.hoardBlocked, true)
})

test('unknown, old, or foreign export data cannot authorize loans or ascent', async () => {
    for (const value of ['bad data', fx.save({ fullDate: 123 }).raw, fx.save({ lastDate: 1000 }).raw]) {
        const h = await ascent()
        h.game.state.exportSave = () => value
        await advance(h, 3)
        assert.equal(h.game.state.loansTaken.length, 0)
        assert.equal(h.debug().ascend.hoardBlocked, true)
        assert.equal(h.A.safety.prompt(), null)
    }
})

test('stable namespace migration retains previous automation state', async () => {
    const fixture = fx.save().raw
    const id = boot({ save: fixture }).A.identity.current()
    const disk: Record<string, any> = {
        ['legacy:' + id.previousLegacyId]: { tickerClicks: 23, clonesStyled: true }
    }
    const h = boot({ save: fixture, disk })
    await h.A.store.ready(id)
    assert.equal(h.A.store.get('tickerClicks'), 23)
    assert.equal(h.A.store.get('clonesStyled'), true)
    await h.A.store.flush()
    assert.equal(disk[h.A.store.fieldKey('legacy:' + id.legacyId, '@base:tickerClicks')].value, 23)
})

test('cosmetic routines refuse to mutate without a durable undo record', async () => {
    const h = await ready({ game: { bakeryName: 'Original' } })
    h.ctx.chrome.storage.local.set = () => {
        throw new Error('storage unavailable')
    }
    await nameRoutine(h)
    assert.equal(h.game.state.bakeryName, 'Original')
    const live = [4, 5, 6, 1, 2, 3, 4]
    const clones = await ready({ save: fx.save({ amounts: { 19: 1 } }).raw, game: { genes: live } })
    clones.ctx.chrome.storage.local.set = () => {
        throw new Error('storage unavailable')
    }
    await clones.A.registry.get('clones').tick()
    assert.deepEqual(clones.game.state.genes, live)
    assert.equal(clones.A.store.get('clonesStyled', false), false)
})

test('an incomplete clone restoration retains its journal and retries before marking success', async () => {
    const original = [4, 5, 6, 1, 2, 3, 4]
    const h = await ready({
        save: fx.save({ amounts: { 19: 1 }, appearance: original.join(',') }).raw,
        game: { genes: original }
    })
    const flush = h.A.store.flush
    let blocked = false
    let calls = 0
    h.A.store.flush = async () => {
        const mark = h.A.store.get('cloneRecovery', null)
        if (mark?.earned && !blocked) {
            blocked = true
            return false
        }
        calls++
        return flush()
    }
    await h.A.registry.get('clones').tick()
    assert.ok(calls > 1)
    assert.ok(h.A.store.get('cloneRecovery', null))
    assert.equal(h.A.store.get('clonesStyled', false), false)
    h.A.store.flush = flush
    await h.A.registry.get('clones').tick()
    assert.deepEqual(h.game.state.genes, original)
    assert.equal(h.A.store.get('clonesStyled', false), true)
    assert.equal(h.A.store.get('cloneRecovery', null), null)
})

test('a deliberate name input matching the temporary name supersedes recovery', async () => {
    const h = await ready({ game: { bakeryName: 'Orteil' } })
    const id = h.A.identity.current().legacyId
    h.A.store.set('bakeryNameRecovery', { legacyId: id, original: 'Original', expected: 'Orteil' })
    h.A.input.simulateClick(h.game.doc.getElementById('bakeryName'))
    const input = h.game.doc.getElementById('bakeryNameInput')
    h.game.doc.fire('input', { isTrusted: true, target: input })
    h.A.input.simulateClick(h.game.doc.getElementById('promptOption0'))
    h.A.achievements.recoverName()
    assert.equal(h.game.state.bakeryName, 'Orteil')
    assert.equal(h.A.store.get('bakeryNameRecovery', null), null)
})

test('pausing before a permanent upgrade confirmation leaves the slot unassigned', async () => {
    const h = await ascent({
        game: {
            officeLevel: 0,
            chips: 1000,
            heavenly: [{ id: 5, name: 'Permanent upgrade slot I', cost: 100, slot: true }],
            permanentChoices: [{ id: 90, name: 'Kitten helpers', price: 1000 }]
        }
    })
    await advance(h, 4) // enter the tree without starting its async shopping pass
    const barrier = hold(h, 250)
    let waits = 0
    const originalTimer = h.ctx.setTimeout
    h.ctx.setTimeout = (fn, ms) => {
        if (ms === 250 && ++waits === 2) h.A.scheduler.pause()
        return originalTimer(fn, ms)
    }
    const work = h.A.registry.get('ascend').tick()
    assert.ok(await waitFor(() => barrier.pending.length > 0, 2000, 5))
    // let the purchase redraw finish, then stop before its picker confirmation
    const first = barrier.pending.shift()
    first()
    assert.ok(await waitFor(() => barrier.pending.length > 0, 2000, 5))
    barrier.release()
    await work
    assert.equal(h.game.state.permanent, null)
    assert.equal(h.A.safety.prompt(), null)
})

test('a throwing cleanup handler still releases the store lease', async () => {
    const h = await ready()
    const back = h.game.doc.getElementById('storeBulk1')
    back.addEventListener('click', () => {
        throw new Error('cleanup handler failed')
    })
    await assert.rejects(
        h.A.act.store.withBulk('sell', 10, () => true),
        /cleanup handler failed/
    )
    const lease = h.A.safety.acquire('store', 'probe')
    assert.ok(lease)
    lease.release()
})

test('withdrawing auto-ascension invalidates discard consent for the old decision', async () => {
    const h = await ascent({ save: { wrinklers: 1, wrinklerHoard: 9e12 } })
    await advance(h)
    const oldDecision = h.debug().ascend.decisionId
    assert.equal(h.A.ascend.discardHoard(oldDecision), true)
    h.A.store.setSetting('ascend', false)
    h.A.store.setSetting('ascend', true)
    await advance(h)
    assert.equal(h.debug().ascend.hoardBlocked, true)
    assert.notEqual(h.debug().ascend.decisionId, oldDecision)
    assert.equal(h.A.ascend.discardHoard(oldDecision), false)
    assert.equal(h.game.state.loansTaken.length, 0)
})

for (const fromSlot of [false, true]) {
    for (const waitNumber of [1, 2]) {
        test(`drag cancellation at wait ${waitNumber} preserves swaps and a spirit from ${fromSlot ? 'a slot' : 'the roster'}`, async () => {
            const h = await ready()
            const source = new El('div', { id: 'templeGodDrag0' })
            const original = new El('div', { id: 'templeSlot1' })
            const target = new El('div', { id: 'templeSlot0' })
            h.game.doc.body.append(original, target)
            ;(fromSlot ? original : h.game.doc.body).append(source)
            let dragging = false
            let slotHovered = -1
            let equipped = fromSlot ? 1 : -1
            let swaps = 3
            source.addEventListener('mousedown', () => (dragging = true))
            const drop = () => {
                if (!dragging) return
                if (slotHovered !== -1 && slotHovered !== equipped) swaps--
                equipped = slotHovered
                dragging = false
            }
            // Pantheon remembers mouseover/mouseout independently of coordinates
            // and drops from its document mouseup handler. The fake DOM does not
            // bubble, so attach that handler at each possible release target.
            for (const [node, slot] of [
                [original, 1],
                [target, 0]
            ]) {
                node.addEventListener('mouseover', () => (slotHovered = slot))
                node.addEventListener('mouseout', () => (slotHovered = -1))
                node.addEventListener('mouseup', drop)
            }
            h.game.doc.body.addEventListener('mouseup', drop)
            const barrier = hold(h, 60)
            const mod = register(h, 'pantheon', ctx => h.A.act.drag.dragTo(source, target, ctx.task))
            const work = mod.tick()
            if (waitNumber === 2) {
                barrier.pending.shift()()
                assert.ok(await waitFor(() => barrier.pending.length === 1, 1000, 5))
                assert.equal(slotHovered, 0)
            }
            h.A.scheduler.pause()
            barrier.release()
            await work
            assert.equal(swaps, 3)
            assert.equal(equipped, fromSlot ? 1 : -1)
            assert.equal(dragging, false)
        })
    }
}

for (const cancel of ['pause', 'stop', 'module']) {
    test(`${cancel} dismisses the owned GiftRedeem prompt without redeeming`, async () => {
        const h = await ready({
            save: fx.save({ heavenlyChipsSpent: 999999 }).raw,
            game: { bank: 1e12, wrappingPaper: true }
        })
        h.A.store.set('giftCode', { code: 'TESTCODE123456', at: Date.now() - 2 * 3600e3 })
        const barrier = hold(h, 350)
        const work = h.A.registry.get('gifts').tick()
        barrier.pending.shift()() // Options is open; now open Redeem.
        assert.ok(await waitFor(() => barrier.pending.length === 1, 1000, 5))
        assert.equal(h.A.safety.prompt()?.id, 'promptContentGiftRedeem')
        assert.equal(h.game.doc.getElementById('promptOption1'), null)
        if (cancel === 'module') h.A.store.setSetting('gifts', false)
        else h.A.scheduler[cancel]()
        barrier.release()
        await work
        assert.equal(h.A.safety.prompt(), null)
        assert.equal(h.game.state.log.includes('redeemed a gift'), false)
        assert.ok(h.A.gifts.heldCode())
        const lease = h.A.safety.acquire('prompt', 'probe')
        assert.ok(lease)
        lease.release()
    })
}

test('a temporary name autosave remains recoverable after live restoration and reload', async () => {
    const disk = {}
    const h = await ready({
        disk,
        save: fx.save({ bakeryName: 'Original' }).raw,
        game: { bakeryName: 'Original' }
    })
    const barrier = hold(h, 600)
    const work = nameRoutine(h)
    assert.ok(await waitFor(() => barrier.pending.length === 1, 2000, 5))
    assert.equal(h.game.state.bakeryName, 'Orteil')
    const saved = autosave(h)
    barrier.release()
    await work
    assert.equal(h.game.state.bakeryName, 'Original')
    assert.ok(h.A.store.get('bakeryNameRecovery', null))
    await h.A.store.flush()
    const promptCount = h.game.state.log.filter(line => line === 'prompt NameBakery').length
    h.A.achievements.recoverName()
    assert.equal(h.game.state.log.filter(line => line === 'prompt NameBakery').length, promptCount)
    assert.equal(h.A.store.stats().pending, 0, 'unchanged recovery does not rewrite the journal')
    await h.A.store.flush()

    const reloaded = await ready({ disk, save: saved, game: { bakeryName: 'Orteil' } })
    reloaded.A.store.setSetting('achievements', false)
    reloaded.A.registry.get('achievements').setup()
    assert.equal(reloaded.game.state.bakeryName, 'Original')
    assert.ok(reloaded.A.store.get('bakeryNameRecovery', null))
    autosave(reloaded)
    reloaded.A.achievements.recoverName()
    await reloaded.A.store.flush()
    assert.equal(reloaded.A.store.get('bakeryNameRecovery', null), null)
    assert.equal(
        disk[
            reloaded.A.store.fieldKey(
                'legacy:' + reloaded.A.identity.current().legacyId,
                'bakeryNameRecovery'
            )
        ].deleted,
        true
    )
})

test('a temporary clone autosave remains recoverable after the routine completes', async () => {
    const original = [4, 5, 6, 1, 2, 3, 4]
    const disk = {}
    const h = await ready({
        disk,
        save: fx.save({ amounts: { 19: 1 }, appearance: original.join(',') }).raw,
        game: { genes: original }
    })
    const flush = h.A.store.flush
    let writes = 0
    let saved
    let temporary
    h.A.store.flush = async () => {
        const ok = await flush()
        if (++writes === 4) {
            temporary = h.game.state.genes.slice()
            saved = autosave(h)
        }
        return ok
    }
    await h.A.registry.get('clones').tick()
    assert.notDeepEqual(temporary, original)
    assert.deepEqual(h.game.state.genes, original)
    assert.ok(h.A.store.get('cloneRecovery', null))
    const promptCount = h.game.state.log.filter(line => line === 'prompt CustomizeYou').length
    await h.A.registry.get('clones').tick()
    assert.equal(h.game.state.log.filter(line => line === 'prompt CustomizeYou').length, promptCount)
    await flush()

    const reloaded = await ready({ disk, save: saved, game: { genes: temporary } })
    reloaded.A.store.setSetting('clones', false)
    await reloaded.A.registry.get('clones').setup()
    assert.deepEqual(reloaded.game.state.genes, original)
    assert.equal(reloaded.A.store.get('clonesStyled', false), true)
    assert.ok(reloaded.A.store.get('cloneRecovery', null))
    autosave(reloaded)
    await reloaded.A.clones.recover()
    await reloaded.A.store.flush()
    assert.equal(reloaded.A.store.get('cloneRecovery', null), null)
    assert.equal(
        disk[
            reloaded.A.store.fieldKey(
                'legacy:' + reloaded.A.identity.current().legacyId,
                'cloneRecovery'
            )
        ].deleted,
        true
    )
})

test('interrupted clone recovery recognizes an autosave several journal steps behind', async () => {
    const original = [4, 5, 6, 1, 2, 3, 4]
    const h = await ready({
        save: fx.save({ amounts: { 19: 1 }, appearance: original.join(',') }).raw,
        game: { genes: original }
    })
    const flush = h.A.store.flush
    let writes = 0
    let saved
    let temporary
    let disk
    let resume
    h.A.store.flush = async () => {
        const ok = await flush()
        if (++writes === 3) {
            temporary = h.game.state.genes.slice()
            saved = autosave(h)
        }
        if (writes === 9) {
            disk = structuredClone(h.disk)
            await new Promise(resolve => (resume = resolve))
        }
        return ok
    }
    const work = h.A.registry.get('clones').tick()
    assert.ok(await waitFor(() => !!resume, 1000, 5))
    try {
        const mark =
            disk[h.A.store.fieldKey('legacy:' + h.A.identity.current().legacyId, 'cloneRecovery')].value
        assert.notDeepEqual(temporary, mark.expected)
        assert.notDeepEqual(temporary, mark.previous)
        const reloaded = await ready({ disk, save: saved, game: { genes: temporary } })
        await reloaded.A.registry.get('clones').setup()
        assert.deepEqual(reloaded.game.state.genes, original)
        assert.equal(reloaded.A.store.get('clonesStyled', false), false)
    } finally {
        h.A.scheduler.pause()
        resume()
        await work
    }
})

test('a player edit matching an earlier clone step supersedes the retained journal', async () => {
    const original = [4, 5, 6, 1, 2, 3, 4]
    const disk = {}
    const h = await ready({
        disk,
        save: fx.save({ amounts: { 19: 1 } }).raw,
        game: { genes: original }
    })
    await h.A.registry.get('clones').tick()
    const mark = h.A.store.get('cloneRecovery', null)
    const chosen = Array.from(mark.history[1])
    assert.notDeepEqual(chosen, original)
    h.game.openCustomizer()
    const prompt = h.game.doc.getElementById('promptContentCustomizeYou')
    h.game.doc.fire('pointerdown', { isTrusted: true, target: prompt })
    h.game.state.genes = chosen
    const saved = autosave(h)
    await h.A.store.flush()
    const reloaded = await ready({ disk, save: saved, game: { genes: chosen } })
    await reloaded.A.registry.get('clones').setup()
    assert.deepEqual(reloaded.game.state.genes, chosen)
    assert.equal(reloaded.A.store.get('cloneRecovery', null), null)
})

for (const kind of ['name', 'clone']) {
    test(`prior stable namespace migrates ${kind} recovery through reload and a changed seed`, async () => {
        const original = [4, 5, 6, 1, 2, 3, 4]
        const temporary = [9, 1, 1, 3, 7, 3, 0]
        const fixture = fx.save({
            seed: 'after-ascend',
            bakeryName: 'Orteil',
            amounts: { 19: 1 },
            appearance: temporary.join(',')
        }).raw
        const probe = boot({ save: fixture })
        const who = probe.A.identity.current()
        const oldId = probe.A.identity.hash('legacy|1750000000000')
        const key = kind === 'name' ? 'bakeryNameRecovery' : 'cloneRecovery'
        const mark =
            kind === 'name'
                ? { legacyId: oldId, original: 'Original', expected: 'Orteil' }
                : { legacyId: oldId, original, expected: temporary, previous: temporary, earned: true }
        const disk = { ['legacy:' + oldId]: { [key]: mark, tickerClicks: 23, spellsCast: 9 } }
        const h = await ready({ disk, save: fixture, game: { bakeryName: 'Orteil', genes: temporary } })
        assert.equal(h.A.store.get(key).legacyId, who.familyId)
        assert.equal(h.A.store.get('tickerClicks'), 23)
        assert.equal(h.A.store.get('spellsCast', 0), 0)
        await h.A.store.flush()
        const reloaded = await ready({
            disk,
            save: fixture,
            game: { bakeryName: 'Orteil', genes: temporary }
        })
        await reloaded.A.registry.get(kind === 'name' ? 'achievements' : 'clones').setup()
        if (kind === 'name') assert.equal(reloaded.game.state.bakeryName, 'Original')
        else assert.deepEqual(reloaded.game.state.genes, original)
        assert.deepEqual(disk['legacy:' + oldId][key], mark, 'old namespace remains intact')
        autosave(reloaded)
        if (kind === 'name') reloaded.A.achievements.recoverName()
        else await reloaded.A.clones.recover()
        await reloaded.A.store.flush()
        const final = await ready({ disk, save: autosave(reloaded) })
        assert.equal(final.A.store.get(key, null), null, 'tombstone prevents remigration')
    })
}

test('recovery migration rejects another family, variant, or embedded identity', async () => {
    const oldId = boot().A.identity.hash('legacy|1750000000000')
    const source = {
        bakeryNameRecovery: { legacyId: oldId, original: 'Original', expected: 'Orteil' },
        tickerClicks: 23
    }
    const disk = { ['legacy:' + oldId]: source }
    const other = await ready({ disk, save: fx.save({ fullDate: 1750000000001 }).raw })
    assert.equal(other.A.store.get('bakeryNameRecovery', null), null)
    assert.equal(other.A.store.get('tickerClicks', 0), 0)
    const raw = fx.save().raw
    const beta = await ready({
        disk,
        location: { pathname: '/cookieclicker/beta/' },
        localStorage: { getItem: key => (key === 'CookieClickerGameBeta' ? raw : null) }
    })
    assert.equal(beta.A.store.get('bakeryNameRecovery', null), null)
    assert.equal(beta.A.store.get('tickerClicks', 0), 0)
    const foreign = await ready({
        disk: {
            ['legacy:' + oldId]: {
                ...source,
                bakeryNameRecovery: { ...source.bakeryNameRecovery, legacyId: 'foreign-family' }
            }
        }
    })
    assert.equal(foreign.A.store.get('bakeryNameRecovery', null), null)
    assert.equal(foreign.A.store.get('tickerClicks'), 23)
})

test('cancelled clone cleanup cannot restore the previous family over an imported look', async () => {
    const original = [4, 5, 6, 1, 2, 3, 4]
    const h = await ready({
        save: fx.save({ amounts: { 19: 1 }, appearance: original.join(',') }).raw,
        game: { genes: original }
    })
    const flush = h.A.store.flush
    let writes = 0
    let imported
    h.A.store.flush = async () => {
        const ok = await flush()
        if (++writes === 5) {
            imported = h.game.state.genes.slice()
            const raw = fx.save({
                fullDate: 1750000000001,
                amounts: { 19: 1 },
                appearance: imported.join(',')
            }).raw
            h.ctx.localStorage = { getItem: key => (key === 'CookieClickerGame' ? raw : null) }
            h.A.scheduler.pause()
        }
        return ok
    }
    await h.A.registry.get('clones').tick()
    assert.notDeepEqual(imported, original)
    assert.deepEqual(h.game.state.genes, imported)
    assert.ok(h.A.store.get('cloneRecovery', null), 'the old family retains its undo journal')
    assert.equal(h.A.store.get('clonesStyled', false), false)
    assert.equal(h.A.safety.prompt(), null)
})

for (const cosmetic of ['clones', 'achievements']) {
    test(`cancelled ${cosmetic} cleanup preserves a same-family replacement run and its journal`, async () => {
        const original = [4, 5, 6, 1, 2, 3, 4]
        const h = await ready({
            save: fx.save({ amounts: { 19: 1 }, appearance: original.join(','), bakeryName: 'Original' })
                .raw,
            game: { genes: original, bakeryName: 'Original' }
        })
        await h.A.save.connect()
        const before = h.A.identity.current()
        for (const key of Object.keys(h.A.store.DEFAULTS))
            h.A.store.setSetting(key, key === 'enabled' || key === cosmetic)
        const journalKey = cosmetic === 'clones' ? 'cloneRecovery' : 'bakeryNameRecovery'
        let release
        let task
        let work
        let writes = 0
        const flush = h.A.store.flush
        const barrier = cosmetic === 'achievements' ? hold(h, 600) : null
        if (cosmetic === 'clones')
            h.A.store.flush = async () => {
                const ok = await flush()
                if (++writes === 5)
                    await new Promise(resolve => {
                        release = resolve
                    })
                return ok
            }
        h.A.registry.register({
            name: cosmetic,
            interval: 1,
            tick(ctx) {
                task = ctx.task
                work = cosmetic === 'clones' ? h.A.clones.tick() : h.A.achievements.godComplex()
                return work
            }
        })
        await h.A.scheduler.start()
        try {
            assert.ok(
                await waitFor(
                    () => (cosmetic === 'clones' ? !!release : barrier.pending.length === 1),
                    2000,
                    5
                )
            )
            const importedGenes = h.game.state.genes.slice()
            const mark = JSON.parse(JSON.stringify(h.A.store.get(journalKey)))
            if (cosmetic === 'clones') assert.notDeepEqual(importedGenes, original)
            else assert.equal(h.game.state.bakeryName, 'Orteil')
            const raw = fx.save({
                seed: 'replacement-run',
                amounts: { 19: 1 },
                appearance: importedGenes.join(','),
                bakeryName: 'Orteil'
            }).raw
            h.ctx.localStorage = { getItem: key => (key === 'CookieClickerGame' ? raw : null) }
            const next = h.A.identity.current()
            assert.equal(next.familyId, before.familyId)
            assert.notEqual(next.runId, before.runId)
            const switching = h.A.scheduler.reconcile(next)
            assert.equal(task.active, false)
            if (release) release()
            if (barrier) barrier.release()
            await switching
            h.A.scheduler.stop()
            await work.catch(err => {
                if (!h.A.safety.isCancellation(err)) throw err
            })
            assert.deepEqual(h.game.state.genes, importedGenes)
            if (cosmetic === 'achievements') assert.equal(h.game.state.bakeryName, 'Orteil')
            assert.deepEqual(JSON.parse(JSON.stringify(h.A.store.get(journalKey))), mark)
            assert.equal(h.A.store.get('clonesStyled', false), false)
            await flush()
            assert.deepEqual(
                h.disk[h.A.store.fieldKey('legacy:' + before.familyId, journalKey)].value,
                mark
            )
            assert.equal(task.active, false, 'draining never revives the old task')

            // a fresh, explicit recovery decision can still use the family journal
            if (cosmetic === 'clones') await h.A.clones.recover()
            else h.A.achievements.recoverName()
            if (cosmetic === 'clones') assert.deepEqual(h.game.state.genes, original)
            else assert.equal(h.game.state.bakeryName, 'Original')
            assert.equal(task.active, false)
            assert.ok(h.A.store.get(journalKey, null), 'retain undo until the restored value is saved')
            autosave(h)
            if (cosmetic === 'clones') await h.A.clones.recover()
            else h.A.achievements.recoverName()
            assert.equal(h.A.store.get(journalKey, null), null)
        } finally {
            h.A.scheduler.stop()
            h.A.store.flush = flush
            if (release) release()
            if (barrier) barrier.release()
        }
    })
}

test('clone restoration stops if its journal await crosses a run replacement', async () => {
    const original = [4, 5, 6, 1, 2, 3, 4]
    const h = await ready({
        save: fx.save({ amounts: { 19: 1 }, appearance: original.join(',') }).raw,
        game: { genes: original }
    })
    await h.A.save.connect()
    const before = h.A.identity.current()
    for (const key of Object.keys(h.A.store.DEFAULTS))
        h.A.store.setSetting(key, key === 'enabled' || key === 'clones')
    const flush = h.A.store.flush
    let writes = 0
    let release
    let task
    h.A.store.flush = async () => {
        const ok = await flush()
        if (++writes === 5) h.A.scheduler.pause()
        if (writes === 6)
            await new Promise(resolve => {
                release = resolve
            })
        return ok
    }
    h.A.registry.register({
        name: 'clones',
        interval: 1,
        tick(ctx) {
            task = ctx.task
            return h.A.clones.tick()
        }
    })
    await h.A.scheduler.start()
    try {
        assert.ok(await waitFor(() => !!release, 2000, 5))
        const importedGenes = h.game.state.genes.slice()
        assert.notDeepEqual(importedGenes, original)
        const mark = JSON.parse(JSON.stringify(h.A.store.get('cloneRecovery')))
        const raw = fx.save({
            seed: 'replacement-during-restore',
            amounts: { 19: 1 },
            appearance: importedGenes.join(',')
        }).raw
        h.ctx.localStorage = { getItem: key => (key === 'CookieClickerGame' ? raw : null) }
        const next = h.A.identity.current()
        assert.equal(next.familyId, before.familyId)
        assert.notEqual(next.runId, before.runId)
        const switching = h.A.scheduler.reconcile(next)
        assert.equal(task.active, false)
        release()
        await switching
        assert.deepEqual(h.game.state.genes, importedGenes)
        assert.deepEqual(JSON.parse(JSON.stringify(h.A.store.get('cloneRecovery'))), mark)
        assert.equal(h.A.store.get('clonesStyled', false), false)
        assert.equal(task.active, false)
        await flush()
        assert.deepEqual(
            h.disk[h.A.store.fieldKey('legacy:' + before.familyId, 'cloneRecovery')].value,
            mark
        )
    } finally {
        h.A.scheduler.stop()
        h.A.store.flush = flush
        if (release) release()
    }
})

for (const phase of ['clone styling', 'name wait', 'clone restoration']) {
    test(`stale save quarantine during ${phase} preserves cosmetics and durable recovery`, async () => {
        const original = [4, 5, 6, 1, 2, 3, 4]
        const name = phase === 'name wait'
        const cosmetic = name ? 'achievements' : 'clones'
        const journalKey = name ? 'bakeryNameRecovery' : 'cloneRecovery'
        const h = await ready({
            save: fx.save({ amounts: { 19: 1 }, appearance: original.join(','), bakeryName: 'Original' })
                .raw,
            game: { genes: original, bakeryName: 'Original' }
        })
        await h.A.save.connect()
        const before = h.A.identity.current()
        for (const key of Object.keys(h.A.store.DEFAULTS))
            h.A.store.setSetting(key, key === 'enabled' || key === cosmetic)
        const flush = h.A.store.flush
        const barrier = name ? hold(h, 600) : null
        let writes = 0
        let release
        let task
        if (!name)
            h.A.store.flush = async () => {
                const ok = await flush()
                writes++
                // Enter cleanup first, then suspend its own durable undo step.
                if (phase === 'clone restoration' && writes === 5) h.A.scheduler.pause()
                if (writes === (phase === 'clone restoration' ? 6 : 5))
                    await new Promise(resolve => {
                        release = resolve
                    })
                return ok
            }
        h.A.registry.register({
            name: cosmetic,
            interval: 100000,
            tick(ctx) {
                task = ctx.task
                return name ? h.A.achievements.godComplex() : h.A.clones.tick()
            }
        })
        await h.A.scheduler.start()
        try {
            assert.ok(await waitFor(() => (name ? barrier.pending.length === 1 : !!release), 2000, 5))
            const partial = h.game.state.genes.slice()
            if (name) assert.equal(h.game.state.bakeryName, 'Orteil')
            else assert.notDeepEqual(partial, original)
            const mark = JSON.parse(JSON.stringify(h.A.store.get(journalKey)))
            const save = driftedScalars =>
                fx.save({
                    driftedScalars,
                    amounts: { 19: 1 },
                    appearance: partial.join(','),
                    bakeryName: name ? 'Orteil' : 'Original'
                }).raw
            const setSave = raw => {
                h.ctx.localStorage = { getItem: key => (key === 'CookieClickerGame' ? raw : null) }
            }
            setSave(save(true))
            const parsed = h.A.savefile.read()
            assert.equal(parsed.ok, true)
            assert.equal(parsed.stale, true)
            // Plausible metadata must not authorize UI work from this stale save.
            assert.equal(h.A.identity.fromSave(parsed).runId, before.runId)
            const switching = h.A.registry.get('saveWatch').tick()
            assert.equal(task.active, false)
            assert.equal(h.debug().identity.known, false)
            if (release) release()
            if (barrier) barrier.release()
            await switching
            h.A.scheduler.pause()
            assert.deepEqual(h.game.state.genes, partial)
            if (name) assert.equal(h.game.state.bakeryName, 'Orteil')
            assert.equal(h.A.identity.current().known, false)
            assert.equal(h.A.store.get(journalKey, null), null, 'quarantine cannot expose family undo')
            const durableKey = h.A.store.fieldKey('legacy:' + before.familyId, journalKey)
            assert.deepEqual(h.disk[durableKey].value, mark, 'the old family retains its durable undo')
            if (name) h.A.achievements.recoverName()
            else await h.A.clones.recover()
            assert.deepEqual(h.game.state.genes, partial)
            if (name) assert.equal(h.game.state.bakeryName, 'Orteil')

            setSave(save(false))
            await h.A.registry.get('saveWatch').tick()
            assert.equal(h.A.identity.current().runId, before.runId)
            if (name) h.A.achievements.recoverName()
            else await h.A.clones.recover()
            if (name) assert.equal(h.game.state.bakeryName, 'Original')
            else assert.deepEqual(h.game.state.genes, original)
            assert.equal(task.active, false, 'fresh recovery must not revive the cancelled task')
            assert.ok(
                h.A.store.get(journalKey, null),
                'undo stays durable until the restoration is saved'
            )
            autosave(h)
            if (name) h.A.achievements.recoverName()
            else await h.A.clones.recover()
            assert.equal(h.A.store.get(journalKey, null), null)
        } finally {
            h.A.scheduler.stop()
            h.A.store.flush = flush
            if (release) release()
            if (barrier) barrier.release()
        }
    })
}
