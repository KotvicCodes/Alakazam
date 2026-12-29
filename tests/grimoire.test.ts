const { test } = require('node:test')
const assert = require('node:assert/strict')
const { boot } = require('./harness')
const { clock } = require('./clock')
const { El } = require('./dom')
const fx = require('./fixtures')

async function grimoire({
    magic = 96,
    maximum = 100,
    savedAura = 0,
    confirmed = true
}: Record<string, any> = {}) {
    const time = clock()
    const h = boot({ clock: time, save: fx.save({ dragonAura: savedAura }).raw })
    await h.A.store.ready('grimoire-regression')
    // the bar is only live while the panel is showing
    h.game.doc.getElementById('row7')?.classList.add('onMinigame')
    let combo = false
    const casts = []
    const bar = new El('div', { id: 'grimoireBarText', text: `${magic}/${maximum}` })
    h.game.doc.body.append(bar)
    for (const [id, cost] of [
        [4, Math.floor(10 + maximum * 0.1)],
        [1, Math.floor(10 + maximum * 0.6)]
    ]) {
        const button = new El('div', { id: 'grimoireSpell' + id })
        button.addEventListener('click', () => {
            if (magic < cost) return
            casts.push(id)
            if (confirmed) {
                magic -= cost
                bar.innerText = `${magic}/${maximum}`
            }
        })
        h.game.doc.body.append(button)
    }
    h.A.buffs.guardStatus = () => ({ blocked: false })
    h.A.buffs.hasSpellComboBuff = () => combo
    return {
        h,
        time,
        casts,
        combo: () => (combo = true),
        tick: () => h.A.registry.get('grimoire').tick()
    }
}

test('a confirmed idle cast does not delay Fate when a production buff arrives', async () => {
    const g = await grimoire()
    await g.tick()
    assert.deepEqual(g.casts, [4])
    assert.equal(g.h.A.grimoire.state().magic, 76)
    g.time.advance(2000)
    g.combo()
    await g.tick()
    assert.deepEqual(g.casts, [4, 1])
    await g.tick()
    assert.deepEqual(g.casts, [4, 1], 'Fate retains the normal cooldown')
})

test('an idle click with no observed magic change retains the normal cooldown', async () => {
    const g = await grimoire({ confirmed: false })
    await g.tick()
    g.time.advance(2000)
    g.combo()
    await g.tick()
    assert.deepEqual(g.casts, [4])
})

test('a stale Supreme Intellect discount cannot spend the undiscounted Fate reserve', async () => {
    const g = await grimoire({ magic: 57, maximum: 60, savedAura: 20 })
    assert.equal(g.h.A.grimoire.state().discount, 0.1)
    await g.tick()
    assert.deepEqual(g.casts, [])
    assert.equal(g.h.A.grimoire.state().magic, 57)
    g.time.advance(2000)
    g.combo()
    await g.tick()
    assert.deepEqual(g.casts, [1])
    assert.equal(g.h.A.grimoire.state().magic, 11)
})

test('magic that can never pay for Fate is still spent, whatever Fate would say', async () => {
    for (let cast = 0; cast < 6; cast++) {
        const h = boot({
            save: fx.save({ levels: { 7: 1 }, minigames: { 7: fx.grimoire({ cast }) } }).raw
        })
        await h.A.store.ready('grimoire-regression')
        h.game.doc.getElementById('row7').classList.add('onMinigame')
        const clicks = []
        const conjure = new El('div', { id: 'grimoireSpell0' })
        conjure.addEventListener('click', () => clicks.push(0))
        h.game.doc.body.append(new El('div', { id: 'grimoireBarText', text: '20/20' }), conjure)
        h.A.registry.get('grimoire').tick()
        assert.deepEqual(clicks, [0], `cast ${cast}`)
    }
})

//! What the forecast stands on

const HOUR = 3600 * 1000

// a grimoire whose save is rewritten by hand, with the panel closed until opened
async function oracle(saved: Record<string, any> = {}) {
    const time = clock()
    const live = {
        season: '',
        levels: { 7: 1 },
        amounts: { 7: 100 },
        minigames: { 7: fx.grimoire({ magic: 20, cast: 7 }) },
        ...saved
    }
    const storage = fx.storage({ CookieClickerGame: fx.save({ now: time.now(), ...live }).raw })
    const owned = Array.from({ length: 20 }, (_, i) => live.amounts[i] || 0)
    const h = boot({ clock: time, localStorage: storage, game: { owned } })
    await h.A.store.ready('grimoire-regression')
    const { doc } = h.game
    doc.getElementById('row7').classList.remove('onMinigame')
    const info = new El('div', { id: 'grimoireInfo' })
    const button = new El('div', { id: 'grimoireSpell1', class: 'ready' })
    doc.body.append(info, button, new El('div', { id: 'grimoirePrice1', text: '10' }))
    // what the forecast has to be for a seed with this count and season in it
    const expected = (cast, season = '') =>
        h.A.strategy.fate.forecast(
            {
                seed: 'abcde',
                cast,
                season,
                shimmers: 0,
                buildings: 100,
                supremeIntellect: 0,
                dragonflight: false,
                adept: false,
                inept: false
            },
            10
        )
    return {
        h,
        time,
        info,
        button,
        expected,
        forecast: () => h.A.grimoire.forecast(10),
        open: () => doc.getElementById('row7').classList.add('onMinigame'),
        rewrite: async (changes: Record<string, any> = {}, now = time.now()) => {
            storage.setItem('CookieClickerGame', fx.save({ now, ...live, ...changes }).raw)
            await h.A.registry.get('saveWatch').tick()
        }
    }
}

const same = (a, b, message?) => assert.equal(JSON.stringify(a), JSON.stringify(b), message)

test('magic does not grow back over the time the game was closed', async () => {
    const start = clock().now()
    const g = await oracle({ lastDate: start - 24 * HOUR })
    assert.ok(Math.abs(g.h.A.grimoire.state().magic - 20) < 0.1)
    g.time.advance(60000)
    assert.ok(g.h.A.grimoire.state().magic > 20.5, 'it still grows while the game runs')
})

test('loading an older save takes the spell count back with it', async () => {
    const g = await oracle()
    g.open()
    g.info.innerText = 'Spells cast: 9 (total: 9)'
    same(g.forecast(), g.expected(9))
    // the older save is loaded, the panel redraws, and the count has gone down
    g.time.advance(5000)
    g.info.innerText = 'Spells cast: 3 (total: 3)'
    same(g.forecast(), g.expected(3), 'an open panel is believed')
    g.h.game.doc.getElementById('row7').classList.remove('onMinigame')
    g.time.advance(5000)
    await g.rewrite({ minigames: { 7: fx.grimoire({ cast: 2 }) } })
    same(g.forecast(), g.expected(2), 'a newer save is believed over a closed panel')
})

test('a cast counts at once, before the panel or a save says so', async () => {
    const g = await oracle({ minigames: { 7: fx.grimoire({ magic: 60, cast: 7 }) } })
    g.open()
    g.info.innerText = 'Spells cast: 7 (total: 7)'
    const clicks = []
    g.button.addEventListener('click', () => clicks.push(1))
    // hold a production buff so that whatever comes next is worth casting into
    g.h.A.buffs.guardStatus = () => ({ blocked: false })
    g.h.A.strategy.fate.plan = () => 'fate'
    await g.h.A.registry.get('grimoire').tick()
    assert.equal(clicks.length, 1)
    same(g.forecast(), g.expected(8), 'the panel has not been redrawn yet')
    g.time.advance(3000)
    same(g.forecast(), g.expected(7), 'a panel that never moves means the cast was refused')
})

test('a total too large to be printed in full is not guessed at', async () => {
    const g = await oracle()
    g.open()
    g.info.innerText = 'Spells cast: 3 (total: 1.234 million)'
    same(g.forecast(), [])
    g.time.advance(5000)
    g.info.innerText = 'Spells cast: 3 (total: 999,999)'
    same(g.forecast(), g.expected(999999))
})

test('nothing is forecast while a cookie storm is dropping cookies', async () => {
    const g = await oracle()
    const { active } = g.h.A.buffs
    g.h.A.buffs.active = () => [{ effect: g.h.A.data.effects.identify('Cookie storm') }]
    same(g.forecast(), [])
    // nobody has read what this one is called yet
    g.h.A.buffs.active = () => [{ effect: null }]
    same(g.forecast(), [])
    g.h.A.buffs.active = active
    same(g.forecast(), g.expected(7))
})

test('a season changed from its biscuit counts before a save has it', async () => {
    const g = await oracle()
    const { doc } = g.h.game
    const biscuit = new El('div', { class: 'crate upgrade' })
    biscuit.setAttribute('data-id', '184')
    doc.getElementById('toggleUpgrades').append(biscuit)
    assert.notEqual(JSON.stringify(g.expected(7)), JSON.stringify(g.expected(7, 'valentines')))
    same(g.forecast(), g.expected(7))
    biscuit.append(new El('div', { class: 'pieTimer' }))
    same(g.forecast(), g.expected(7, 'valentines'))
    await g.rewrite({ season: 'valentines' })
    same(g.forecast(), g.expected(7, 'valentines'))
    // it runs out: whether the calendar has a season of its own is not on screen
    biscuit.children = []
    same(g.forecast(), [])
    g.time.advance(60000)
    await g.rewrite()
    same(g.forecast(), g.expected(7))
})

// a click as the document hears of it, on something that sits inside `selector`
const press = (g, selector, attributes: Record<string, string> = {}) => {
    const hit = {
        id: '',
        getAttribute: name => attributes[name],
        classList: { contains: name => name === 'ready' && !attributes.unready }
    }
    g.h.game.doc.fire('click', {
        type: 'click',
        target: { id: '', closest: wanted => (wanted === selector ? hit : null) }
    })
}

test('a spell cast by hand is not forgotten when the panel closes on it', async () => {
    const g = await oracle()
    g.open()
    g.info.innerText = 'Spells cast: 7 (total: 7)'
    same(g.forecast(), g.expected(7))
    press(g, '[id^="grimoireSpell"]', { unready: 'yes' })
    same(g.forecast(), g.expected(7), 'too little magic to cast anything')
    press(g, '[id^="grimoireSpell"]')
    same(g.forecast(), [], 'the panel still shows the count from before')
    g.time.advance(30000)
    same(g.forecast(), [], 'and does for as long as the tab is hidden')
    g.h.game.doc.getElementById('row7').classList.remove('onMinigame')
    g.time.advance(5000)
    same(g.forecast(), [], 'and never got to show the new one')
    await g.rewrite({ minigames: { 7: fx.grimoire({ cast: 8 }) } })
    same(g.forecast(), g.expected(8))
    // an open panel settles it sooner
    g.open()
    g.info.innerText = 'Spells cast: 8 (total: 8)'
    press(g, '[id^="grimoireSpell"]')
    g.time.advance(2000)
    g.info.innerText = 'Spells cast: 9 (total: 9)'
    same(g.forecast(), g.expected(9))
})

test('nothing is forecast from the old save once another has been loaded', async () => {
    for (const load of [
        g => {
            g.h.game.doc.body.append(new El('textarea', { id: 'textareaPrompt' }))
            press(g, '#promptOption0')
        },
        g => g.h.game.doc.fire('change', { type: 'change', target: { id: 'FileLoadInput' } })
    ]) {
        const g = await oracle()
        same(g.forecast(), g.expected(7))
        g.time.advance(5000)
        load(g)
        same(g.forecast(), [])
        // an autosave while the file is still being read has the old run in it
        g.time.advance(1000)
        await g.rewrite()
        same(g.forecast(), [])
        g.time.advance(5000)
        await g.rewrite({ minigames: { 7: fx.grimoire({ cast: 2 }) } })
        same(g.forecast(), g.expected(2))
    }
})

test('a season switched without a timer waits for the save', async () => {
    const g = await oracle()
    g.time.advance(5000)
    press(g, '#toggleUpgrades .crate.upgrade', { 'data-id': '74' })
    same(g.forecast(), g.expected(7), 'some other switch')
    press(g, '#toggleUpgrades .crate.upgrade', { 'data-id': '184' })
    same(g.forecast(), [])
    g.time.advance(5000)
    await g.rewrite({ season: 'valentines' })
    same(g.forecast(), g.expected(7, 'valentines'))
})

test('the timer from before a season switch is not believed', async () => {
    const g = await oracle({ season: 'valentines' })
    const { doc } = g.h.game
    const biscuit = (id, running) => {
        const crate = new El('div', { class: 'crate upgrade' })
        crate.setAttribute('data-id', id)
        if (running) crate.append(new El('div', { class: 'pieTimer' }))
        return crate
    }
    const store = doc.getElementById('toggleUpgrades')
    store.append(biscuit('184', true), biscuit('182', false))
    same(g.forecast(), g.expected(7, 'valentines'))
    g.time.advance(5000)
    press(g, '#toggleUpgrades .crate.upgrade', { 'data-id': '182' })
    same(g.forecast(), [], 'the store has not been redrawn')
    store.children = []
    store.append(biscuit('184', false), biscuit('182', true))
    same(g.forecast(), g.expected(7, 'christmas'))
})
