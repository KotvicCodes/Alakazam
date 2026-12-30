const { test } = require('node:test')
const assert = require('node:assert/strict')
const { boot } = require('./harness')
const { clock } = require('./clock')

test('a new buff is read before the store, but not for ever', async () => {
    const time = clock()
    const h = boot({ clock: { ...time, setTimeout, clearTimeout } })
    await h.A.store.ready('buff-naming')
    const hovered = () => h.A.catalog.stats().hovers
    const sweep = () => h.A.registry.get('catalog').tick()

    await sweep()
    const before = hovered()
    assert.ok(before > 0)

    h.game.gainBuff('Click frenzy')
    await sweep()
    assert.equal(hovered(), before, 'the store waits')
    await h.A.registry.get('buffs').tick()
    assert.equal(h.A.buffs.active()[0].effect.key, 'click frenzy')
    await sweep()
    assert.ok(hovered() > before + 1, 'and goes on once the buff has a name')

    // one that never gets a name
    h.game.gainBuff('Frenzy')
    const stuck = hovered()
    await sweep()
    assert.equal(hovered(), stuck)
    time.advance(3000)
    await sweep()
    assert.ok(hovered() > stuck)
})
