const { test } = require('node:test')
const assert = require('node:assert')
const { boot, sleep, waitFor } = require('./harness')
const fx = require('./fixtures')
const { El } = require('./dom')

const HOUR = 3600e3

//! Store controls

test('sumPrice matches the game to within rounding', () => {
    const h = boot({ game: { bank: 1e9 } })
    const g = h.game
    for (const [i, n] of [
        [0, 1],
        [0, 10],
        [0, 100],
        [2, 10],
        [5, 100]
    ]) {
        const est = h.A.act.store.sumPrice(g.unitPrice(i), n)
        const real = g.sumPrice(i, n)
        assert.ok(
            Math.abs(est - real) / real < 0.02,
            `${g.BUILDINGS[i][0]} x${n}: estimated ${est}, real ${real}`
        )
    }
})

test('withBulk restores the store even when the body throws', async () => {
    const h = boot({ game: { bank: 1e6 } })
    const store = h.A.act.store
    assert.equal(store.currentMode(), 'buy')
    assert.equal(store.currentAmount(), 1)

    await assert.rejects(
        store.withBulk('sell', 100, () => {
            assert.equal(store.currentMode(), 'sell')
            assert.equal(store.currentAmount(), 100)
            throw new Error('boom')
        })
    )

    assert.equal(store.currentMode(), 'buy')
    assert.equal(store.currentAmount(), 1)
    assert.equal(h.game.state.mode, 'buy')
    assert.equal(h.game.state.amount, 1)
})

test('a bulk buy over budget is refused rather than made', async () => {
    const h = boot({ game: { bank: 1e6 } })
    const products = h.A.live.readProducts()
    const result = await h.A.act.store.buy(products[1], 100, 500)
    assert.equal(result.bought, false)
    assert.match(result.reason, /budget/)
    assert.equal(h.A.act.store.currentAmount(), 1)
})

test('without bulk controls, buying one still works and bulk is refused', async () => {
    const h = boot({ game: { bank: 1e6 } })
    for (const id of [
        'storeBulkBuy',
        'storeBulkSell',
        'storeBulk1',
        'storeBulk10',
        'storeBulk100',
        'storeBulkMax'
    ]) {
        const el = h.game.doc.getElementById(id)
        el.parent.children = el.parent.children.filter(x => x !== el)
    }
    assert.equal(h.A.act.store.available(), false)
    const products = h.A.live.readProducts()
    assert.equal((await h.A.act.store.buy(products[0], 1, Infinity)).bought, true)
    assert.equal((await h.A.act.store.buy(products[0], 10, Infinity)).bought, false)
})

test('selling works and leaves the store back in buy mode', async () => {
    const h = boot({ game: { bank: 1e6, owned: [50, 0, 0, 0, 0, 0, 0, 0] } })
    const products = h.A.live.readProducts()
    await h.A.act.store.sell(products[0], 10)
    assert.equal(h.game.state.owned[0], 40)
    assert.equal(h.A.act.store.currentMode(), 'buy')
})

//! Screening upgrades

test('the game own vault hint does not make an upgrade unbuyable', () => {
    // Once "Inspired checklist" is owned the game appends this to the bottom of
    // every upgrade tooltip in the store. The screen used to search the whole
    // tooltip for the word "vault", so from that ascension onward every upgrade
    // was classified skip and not one was ever bought again.
    const C = boot({}).A.catalog
    const hint = 'Click to purchase. Shift-click to vault.'
    assert.equal(
        C.classifyUpgrade(`Cookie production multiplier +5%. ${hint}`, 'Plain cookies', 33),
        'buy'
    )
    assert.equal(C.classifyUpgrade(`You gain more golden cookies. ${hint}`, 'Lucky day', 52), 'buy')
    assert.equal(C.classifyUpgrade(`Upgrade is vaulted. ${hint}`, 'Elderwort biscuits', 429), 'buy')
})

test('the three doors into the grandmapocalypse stay shut', () => {
    const C = boot({}).A.catalog
    for (const name of ['One mind', 'Communal brainsweep', 'Elder pact']) {
        assert.equal(C.classifyUpgrade('Each grandma gains +0.02 base CpS per grandma.', name), 'skip')
    }
    // and the pledges, which are state changes wearing a price tag
    assert.equal(C.classifyUpgrade('Ends the grandmapocalypse.', 'Elder Pledge'), 'skip')
})

test('a crate whose name could not be read is left alone', () => {
    const C = boot({}).A.catalog
    assert.equal(C.classifyUpgrade('some description', ''), 'skip')
})

//! Buy all, early in a run

const SWEEP_CRATES = [
    { name: 'Reinforced index finger', price: 100, body: 'clicking gains +1% of your CpS' },
    { name: 'Forwards from grandma', price: 1000, body: 'grandmas are twice as efficient' },
    { name: 'One mind', price: 500, body: 'research', section: 'techUpgrades' }
]

function sweeper({ startedMinutesAgo = 0, buyAll = true, bank = 1e6 }: Record<string, any> = {}) {
    return boot({
        save: fx.save({ startDate: Date.now() - startedMinutesAgo * 60000 }).raw,
        game: { buyAll, bank, crates: SWEEP_CRATES }
    })
}

test('a new run has its store swept with the game own buy all button', async () => {
    const h = sweeper()
    await h.A.store.ready('t')
    assert.equal(h.A.purchase.inBuyAllWindow(), true)
    assert.equal(h.A.purchase.buyAll(), true)
    assert.ok(h.game.state.log.includes('buy all'))
    assert.ok(h.game.state.log.includes('buy upgrade Reinforced index finger'))
})

test('the sweep cannot reach the research that starts the grandmapocalypse', async () => {
    // Game.storeBuyAll skips the tech pool outright, so this holds for the whole
    // window rather than only while the research is still slow to arrive
    const h = sweeper()
    await h.A.store.ready('t')
    h.A.purchase.buyAll()
    assert.ok(!h.game.state.log.includes('buy upgrade One mind'))
})

test('the sweep stops once the run is no longer new', async () => {
    const h = sweeper({ startedMinutesAgo: 20 })
    await h.A.store.ready('t')
    assert.equal(h.A.purchase.inBuyAllWindow(), false)
    assert.equal(h.A.purchase.buyAll(), false)
    assert.ok(!h.game.state.log.includes('buy all'))
})

test('the sweep is rate limited rather than pressed every tick', async () => {
    const h = sweeper()
    await h.A.store.ready('t')
    assert.equal(h.A.purchase.buyAll(), true)
    assert.equal(h.A.purchase.buyAll(), false)
    assert.equal(h.game.state.log.filter(l => l === 'buy all').length, 1)
})

test('a save without Inspired checklist has no button and is left alone', async () => {
    const h = sweeper({ buyAll: false })
    await h.A.store.ready('t')
    assert.equal(h.A.purchase.inBuyAllWindow(), true)
    assert.equal(h.A.purchase.buyAll(), false)
})

test('a save that cannot be read is not treated as a new run', async () => {
    // no start date means no way to tell a fresh run from an established one, and
    // sweeping an established store is the case the window exists to stay out of
    const h = boot({ save: 'not a save at all', game: { buyAll: true, crates: SWEEP_CRATES } })
    await h.A.store.ready('t')
    assert.equal(h.A.purchase.inBuyAllWindow(), false)
    assert.equal(h.A.purchase.buyAll(), false)
})

test('a run the save has not caught up with yet still counts as new', async () => {
    // the save is rewritten on autosave, so for up to a minute after an ascension
    // it still carries the old run's start date. That minute is the busiest part
    // of the new run, and the sweep used to sit it out.
    const h = boot({
        save: fx.save({ startDate: Date.now() - 3 * 3600e3 }).raw,
        game: { buyAll: true, crates: SWEEP_CRATES },
        disk: { 'legacy:t': { runStartedAt: Date.now() - 5000 } }
    })
    await h.A.store.ready('t')
    assert.equal(h.A.purchase.inBuyAllWindow(), true)
    assert.equal(h.A.purchase.buyAll(), true)
})

test('a note left by an older ascension does not reopen the window', async () => {
    const h = boot({
        save: fx.save({ startDate: Date.now() - 3 * 3600e3 }).raw,
        game: { buyAll: true, crates: SWEEP_CRATES },
        disk: { 'legacy:t': { runStartedAt: Date.now() - 2 * 3600e3 } }
    })
    await h.A.store.ready('t')
    assert.equal(h.A.purchase.inBuyAllWindow(), false)
})

test('the drain loop presses it on its own tick', async () => {
    const h = sweeper()
    await h.A.store.ready('t')
    await h.A.registry.get('purchase').tick({ budget: h.A.scheduler.budget(60) })
    assert.ok(h.game.state.log.includes('buy all'))
    assert.equal(h.debug().buyAll.sweeping, true)
    assert.ok(h.debug().buyAll.minutesLeft > 4)
})

//! Live measurement

test('the live pass reads prices without touching the tooltip', () => {
    const h = boot({ game: { bank: 5000, cps: 42, owned: [10, 5, 1, 0, 0, 0, 0, 0] } })
    const snap = h.A.live.snapshot()
    assert.equal(snap.cookies, 5000)
    assert.equal(snap.cps, 42)
    assert.equal(snap.products[0].name, 'Cursor')
    assert.equal(snap.products[0].index, 0)
    assert.equal(h.game.tooltip.innerText, '', 'live measurement must not populate the tooltip')
})

test('shimmer types are read from the class the game actually uses', () => {
    const h = boot({})
    const shimmers = h.game.doc.getElementById('shimmers')
    shimmers.append(
        new El('div', {
            class: 'shimmer goldenCookie',
            style: { backgroundImage: 'url(img/goldCookie.png)' }
        }),
        new El('div', {
            class: 'shimmer goldenCookie',
            style: { backgroundImage: 'url(img/wrathCookie.png)' }
        }),
        new El('div', { class: 'shimmer reindeer', style: { backgroundImage: 'url(img/reindeer.png)' } })
    )
    const read = h.A.live.readShimmers()
    assert.equal(read[0].type, 'goldenCookie')
    assert.equal(read[0].wrath, false)
    assert.equal(read[1].wrath, true, 'a wrath cookie is only distinguishable by its sprite')
    assert.equal(read[2].type, 'reindeer')
})

test('seasonal wrath cookies are detected from row 1 sprite offsets & alt text and skipped while buffed', async () => {
    const h = boot({})
    await h.A.store.ready('t')
    const shimmers = h.game.doc.getElementById('shimmers')

    const makeShimmer = (sheet, pos, alt?: any) => {
        const el = new El('div', {
            class: 'shimmer goldenCookie',
            style: {
                backgroundImage: `url(img/${sheet})`,
                backgroundPosition: pos
            }
        })
        if (alt) el.setAttribute('alt', alt)
        return el
    }

    const wrathHearts = makeShimmer('hearts.png', '-192px -96px')
    const wrathBunnies = makeShimmer('bunnies.png', '0px -96px')
    const wrathFamiliars = makeShimmer('familiars.png', '-96px -96px')
    const wrathSpam = makeShimmer('spamCookies.gif', '-256px -128px')
    const wrathAlt = makeShimmer('goldCookie.png', '0px 0px', 'Wrath cookie')
    const goldenHearts = makeShimmer('hearts.png', '-192px 0px')
    const goldenBunnies = makeShimmer('bunnies.png', '0px 0px')
    const goldenFamiliars = makeShimmer('familiars.png', '-96px 0px', 'Golden cookie')
    const goldenSpam = makeShimmer('spamCookies.gif', '0px 0px')

    shimmers.append(
        wrathHearts,
        wrathBunnies,
        wrathFamiliars,
        wrathSpam,
        wrathAlt,
        goldenHearts,
        goldenBunnies,
        goldenFamiliars,
        goldenSpam
    )

    const read = h.A.live.readShimmers()
    assert.deepEqual(
        read.map(s => s.wrath),
        [true, true, true, true, true, false, false, false, false]
    )

    // while a buff is running, seasonal wrath cookies must be skipped and
    // seasonal golden cookies must still be clicked
    shimmers.children = []
    const activeWrath = makeShimmer('familiars.png', '-96px -96px')
    const activeGolden = makeShimmer('familiars.png', '0px 0px')
    shimmers.append(activeWrath, activeGolden)
    h.game.gainBuff('Frenzy', 0.2)

    h.A.registry.get('shimmers').tick()
    assert.equal(activeWrath.events.includes('click'), false, 'seasonal wrath cookie skipped under buff')
    assert.equal(
        activeGolden.events.includes('click'),
        true,
        'seasonal golden cookie clicked under buff'
    )
    assert.deepEqual(h.A.shimmers.counts(), { golden: 1, wrath: 0, reindeer: 0, skipped: 1 })
})

test('shimmers clicks the first golden cookie immediately and holds the next one until fading luck', async () => {
    const h = boot({})
    await h.A.store.ready('t')
    const shimmers = h.game.doc.getElementById('shimmers')
    const mod = h.A.registry.get('shimmers')

    const spawnGolden = opacity => {
        const el = new El('div', {
            class: 'shimmer goldenCookie',
            style: { backgroundImage: 'url(img/goldCookie.png)', opacity: String(opacity) }
        })
        el.addEventListener('click', () => {
            shimmers.children = shimmers.children.filter(c => c !== el)
        })
        shimmers.append(el)
        return el
    }

    // first golden cookie is clicked right away so Early bird is earned first
    const first = spawnGolden(0.1)
    mod.tick()
    assert.equal(first.events.includes('click'), true)
    assert.equal(h.A.shimmers.counts().golden, 1)
    assert.equal(h.A.store.get('fadingLuckDone', false), false)

    // second solo golden cookie is held until its opacity peaks and fades <= 0.10
    const second = spawnGolden(0.08)
    for (const op of [0.08, 0.5, 0.92, 0.35, 0.11]) {
        second.style.opacity = String(op)
        mod.tick()
        assert.equal(second.events.includes('click'), false, `held at opacity ${op}`)
    }
    second.style.opacity = '0.09'
    mod.tick()
    assert.equal(second.events.includes('click'), true, 'clicked once faded into Fading luck window')
    assert.equal(h.A.shimmers.counts().golden, 2)
    assert.equal(h.A.store.get('fadingLuckDone', false), true)

    // subsequent golden cookies are clicked immediately again
    const third = spawnGolden(0.2)
    mod.tick()
    assert.equal(third.events.includes('click'), true)
    assert.equal(h.A.shimmers.counts().golden, 3)

    // live reindeer (class="shimmer" with frostedReindeer.png) are never held,
    // spell-conjured cookies are clicked immediately without marking fadingLuckDone,
    // and cookies observed mid-fade (without seeing >= 0.85 peak) still release
    const h2 = boot({})
    await h2.A.store.ready('t2')
    const s2 = h2.game.doc.getElementById('shimmers')
    const mod2 = h2.A.registry.get('shimmers')
    const spawnIn = (target, props) => {
        const el = new El('div', props)
        el.addEventListener('click', () => {
            target.children = target.children.filter(c => c !== el)
        })
        target.append(el)
        return el
    }

    // 1st golden cookie (Early bird)
    spawnIn(s2, {
        class: 'shimmer',
        style: { backgroundImage: 'url(img/goldCookie.png)', opacity: '0.4' }
    })
    mod2.tick()
    assert.equal(h2.A.shimmers.counts().golden, 1)

    // live reindeer with only .shimmer class is classified as reindeer and clicked immediately
    const deer = spawnIn(s2, {
        class: 'shimmer',
        style: { backgroundImage: 'url(img/frostedReindeer.png)', opacity: '0.2' }
    })
    mod2.tick()
    assert.equal(deer.events.includes('click'), true)
    assert.equal(h2.A.shimmers.counts().reindeer, 1)

    // FTHOF spell-conjured golden cookie is clicked immediately and does not set fadingLuckDone
    h2.A.store.set('spellsCast', 1)
    const conjured = spawnIn(s2, {
        class: 'shimmer',
        style: { backgroundImage: 'url(img/goldCookie.png)', opacity: '0.3' }
    })
    mod2.tick()
    assert.equal(conjured.events.includes('click'), true)
    assert.equal(h2.A.store.get('fadingLuckDone', false), false)

    // cookie first observed while already descending (0.5 -> 0.3 -> 0.08) still releases and clicks
    const midFade = spawnIn(s2, {
        class: 'shimmer',
        style: { backgroundImage: 'url(img/goldCookie.png)', opacity: '0.5' }
    })
    mod2.tick()
    assert.equal(midFade.events.includes('click'), false)
    midFade.style.opacity = '0.3'
    mod2.tick()
    assert.equal(midFade.events.includes('click'), false)
    midFade.style.opacity = '0.08'
    mod2.tick()
    assert.equal(midFade.events.includes('click'), true)
    assert.equal(h2.A.store.get('fadingLuckDone', false), true)

    // a 2-second (60-frame at 30fps) Cookie Chain cookie whose final frame
    // opacity is 1 - (29/30)^4 = 0.1268 (> 0.10) still releases and clicks
    // inside the < 1s Fading luck window before life reaches 0
    const time = require('./clock').clock()
    const h3 = boot({ clock: time })
    await h3.A.store.ready('t3')
    const s3 = h3.game.doc.getElementById('shimmers')
    const mod3 = h3.A.registry.get('shimmers')
    spawnIn(s3, {
        class: 'shimmer',
        style: { backgroundImage: 'url(img/goldCookie.png)', opacity: '0.4' }
    })
    mod3.tick()
    assert.equal(h3.A.shimmers.counts().golden, 1)

    const chainCookie = spawnIn(s3, {
        class: 'shimmer',
        style: { backgroundImage: 'url(img/goldCookie.png)', opacity: '0' }
    })
    let life = 60
    let clickedAtLife = null
    for (let t = 0; t <= 2000 && life > 0; t += 50) {
        if (t > 0) time.advance(50)
        life = 60 - Math.floor((t * 30) / 1000)
        if (life <= 0) {
            s3.children = s3.children.filter(c => c !== chainCookie)
            break
        }
        const curve = 1 - Math.pow((life / 60) * 2 - 1, 4)
        chainCookie.style.opacity = String(curve)
        mod3.tick()
        if (chainCookie.events.includes('click')) {
            clickedAtLife = life
            break
        }
    }
    assert.equal(chainCookie.events.includes('click'), true, '2s chain cookie clicked before expiring')
    assert.ok(
        clickedAtLife > 0 && clickedAtLife < 30,
        `clicked at life=${clickedAtLife} frames (< 30 frames for Fading luck)`
    )
    assert.equal(h3.A.store.get('fadingLuckDone', false), true)
})

for (const duration of [13, 52, 74]) {
    test(`throttled shimmer polling waits for the final second of a ${duration}s cookie`, async () => {
        const time = require('./clock').clock()
        const h = boot({ clock: time })
        await h.A.store.ready('throttled-shimmers')
        const parent = h.game.doc.getElementById('shimmers')
        const mod = h.A.registry.get('shimmers')
        const spawn = opacity => {
            const el = new El('div', {
                class: 'shimmer goldenCookie',
                style: { backgroundImage: 'url(img/goldCookie.png)', opacity: String(opacity) }
            })
            el.addEventListener('click', () => {
                parent.children = parent.children.filter(c => c !== el)
            })
            parent.append(el)
            return el
        }
        spawn(0.1)
        mod.tick() // secure Early bird first
        const cookie = spawn(0)
        const frames = duration * 30
        let clickedAtLife = null
        let previousMs = 0
        // Offset from the frame boundary so the final observation has 29 frames
        // left. At 59 frames the old two-observation predictor clicked too early.
        for (let ms = 50; ms < duration * 1000; ms += 1000) {
            time.advance(ms - previousMs)
            previousMs = ms
            const life = frames - Math.floor((ms * 30) / 1000)
            cookie.style.opacity = String(1 - Math.pow((life / frames) * 2 - 1, 4))
            mod.tick()
            if (cookie.events.includes('click')) {
                clickedAtLife = life
                break
            }
            if (life >= 30) assert.equal(h.A.store.get('fadingLuckDone', false), false)
        }
        assert.ok(clickedAtLife > 0 && clickedAtLife < 30, `clicked at ${clickedAtLife} frames`)
    })
}

test('manual FTHOF cookies neither get held when #grimoireInfo advances nor permanently suppress Fading luck when unconfirmed by the next save', async () => {
    let now = 1_750_000_010_000
    const bitsWithoutFadingLuck = '0'.repeat(300)
    const bitsWithFadingLuck = '0'.repeat(264) + '1' + '0'.repeat(31)
    const auto = fx.autosaves({ achievementBits: bitsWithoutFadingLuck }, { now: () => now })
    const h = boot({ localStorage: auto.localStorage })
    await h.A.store.ready('t-fading')
    const shimmers = h.game.doc.getElementById('shimmers')
    const mod = h.A.registry.get('shimmers')
    const saveWatch = h.A.registry.get('saveWatch')

    const grimoireInfo = new El('div', { id: 'grimoireInfo', text: 'Spells cast: 0 (total: 0)' })
    h.game.doc.body.append(grimoireInfo)

    const spawnGolden = opacity => {
        const el = new El('div', {
            class: 'shimmer goldenCookie',
            style: { backgroundImage: 'url(img/goldCookie.png)', opacity: String(opacity) }
        })
        el.addEventListener('click', () => {
            shimmers.children = shimmers.children.filter(c => c !== el)
        })
        shimmers.append(el)
        return el
    }

    // 1st golden cookie (Early bird)
    const first = spawnGolden(0.2)
    mod.tick()
    assert.equal(first.events.includes('click'), true)

    // manual FTHOF cast reflected in live #grimoireInfo without store.get('spellsCast') changing
    grimoireInfo.text = 'Spells cast: 1 (total: 1)'
    const manualVisible = spawnGolden(0.3)
    mod.tick()
    assert.equal(
        manualVisible.events.includes('click'),
        true,
        'manual FTHOF cookie detected via #grimoireInfo is clicked immediately'
    )
    assert.equal(h.A.store.get('fadingLuckDone', false), false)

    // if a held cookie was an untracked manual FTHOF cookie (e.g. #grimoireInfo not updated),
    // clicking it in the fade window sets fadingLuckDone provisionally until the next save
    const untrackedSpellCookie = spawnGolden(0.9)
    mod.tick()
    assert.equal(untrackedSpellCookie.events.includes('click'), false)
    untrackedSpellCookie.style.opacity = '0.08'
    mod.tick()
    assert.equal(untrackedSpellCookie.events.includes('click'), true)
    assert.equal(h.A.store.get('fadingLuckDone', false), true)

    // next autosave arrives with achievements[264] still false -> fadingLuckDone is cleared
    now += 60_000
    auto.change({ cookies: 2e6, achievementBits: bitsWithoutFadingLuck })
    auto.publish()
    await saveWatch.tick()
    mod.tick()
    assert.equal(
        h.A.store.get('fadingLuckDone', false),
        false,
        'unconfirmed Fading luck attempt is cleared once a newer save still lacks achievement 264'
    )

    // the next solo natural golden cookie is held again for Fading luck
    const naturalRetry = spawnGolden(0.9)
    mod.tick()
    assert.equal(naturalRetry.events.includes('click'), false, 'natural retry cookie is held')
    naturalRetry.style.opacity = '0.08'
    mod.tick()
    assert.equal(
        naturalRetry.events.includes('click'),
        true,
        'natural retry cookie is clicked in fade window'
    )
    assert.equal(h.A.store.get('fadingLuckDone', false), true)

    // next autosave confirms achievements[264] === true -> permanently done
    now += 60_000
    auto.change({ cookies: 3e6, achievementBits: bitsWithFadingLuck })
    auto.publish()
    await saveWatch.tick()
    const afterConfirmed = spawnGolden(0.4)
    mod.tick()
    assert.equal(afterConfirmed.events.includes('click'), true)
    assert.equal(h.A.store.get('fadingLuckDone', false), true)
})

test('wrinklers are canvas drawn, so there is nothing to find', () => {
    const h = boot({})
    assert.deepEqual(h.A.live.readWrinklers().elements, [])
})

//! Grimoire

test('max magic follows the source formula', () => {
    const G = boot({}).A.grimoire
    assert.equal(G.maxMagic(1, 1), 5)
    assert.equal(G.maxMagic(38, 1), 31)
    assert.equal(G.maxMagic(530, 1), 100)
    assert.ok(G.maxMagic(100, 10) > G.maxMagic(100, 1), 'levels raise capacity')
})

test('spell costs scale with capacity', () => {
    const G = boot({}).A.grimoire
    const fthof = G.SPELLS[1]
    assert.equal(G.spellCost(fthof, 20), 22)
    assert.equal(G.spellCost(fthof, 100), 70)
})

test('magic regenerates faster when the bar is fuller', () => {
    const G = boot({}).A.grimoire
    assert.ok(G.regenPerSecond(90, 100) > G.regenPerSecond(10, 100))
})

test('more wizard towers make the casting cycle longer', () => {
    const G = boot({}).A.grimoire
    assert.ok(G.cycleSeconds(600, 1) > G.cycleSeconds(100, 1))
    assert.match(G.towerAdvice(38, 1).note, /slower/)
})

test('capped magic casts Haggler Charm when Force the Hand of Fate stays covered & holds back otherwise', () => {
    function grimoireBoot(barText, towers = 530) {
        const h = boot({
            // no seed, so the outcome of the next cast cannot be worked out
            save: fx.save({
                seed: '',
                levels: { 7: 1 },
                amounts: { 7: towers },
                minigames: { 7: fx.grimoire({ magic: 100 }) }
            }).raw
        })
        const bar = new El('div', { id: 'grimoireBarText', text: barText })
        // the bar is only live while the panel is showing
        h.game.doc.getElementById('row7').classList.add('onMinigame')
        const spell0 = new El('div', { id: 'grimoireSpell0' })
        const spell4 = new El('div', { id: 'grimoireSpell4' })
        spell0.addEventListener('click', () => h.game.state.log.push('cast Conjure Baked Goods'))
        spell4.addEventListener('click', () => h.game.state.log.push("cast Haggler's Charm"))
        h.game.doc.body.append(bar, spell0, spell4)
        return h
    }

    // 96/100: capped (>= 95), Haggler costs 20, leaving 76 >= 70 (FTHOF cost)
    const covered = grimoireBoot('96/100')
    covered.A.registry.get('grimoire').tick()
    assert.deepEqual(covered.game.state.log, ["cast Haggler's Charm"])
    assert.equal(covered.A.store.get('spellsCast', 0), 1)

    // 50/50: capped, but Haggler costs 15 and would leave 35 < 40 (FTHOF cost)
    const uncovered = grimoireBoot('50/50', 100)
    uncovered.A.registry.get('grimoire').tick()
    assert.deepEqual(uncovered.game.state.log, [])
    assert.equal(uncovered.A.store.get('spellsCast', 0), 0)

    // 20/20: FTHOF costs 22 (> maxMagic), so Conjure Baked Goods is cast instead
    const tiny = grimoireBoot('20/20', 15)
    tiny.A.registry.get('grimoire').tick()
    assert.deepEqual(tiny.game.state.log, ['cast Conjure Baked Goods'])
})

//! Sugar lumps

function lumpSave(hours, lumps, levels, amounts) {
    return fx.save({
        lumps,
        lumpsTotal: 500,
        lumpT: Date.now() - hours * HOUR,
        lumpType: 2,
        levels,
        amounts
    }).raw
}

const OWNED = { 0: 100, 2: 30, 5: 5, 6: 3, 7: 2 }

test('lump ripeness is derived from the growth timestamp', () => {
    const at = h => h.A.lumps.lumpState()
    assert.equal(at(boot({ save: lumpSave(19, 1, {}, OWNED) })).ripe, false)
    assert.equal(at(boot({ save: lumpSave(21, 1, {}, OWNED) })).mature, true)
    assert.equal(at(boot({ save: lumpSave(21, 1, {}, OWNED) })).ripe, false)
    assert.equal(at(boot({ save: lumpSave(23.5, 1, {}, OWNED) })).ripe, true)
})

test('lumps buy the minigame unlocks first', () => {
    const h = boot({ save: lumpSave(5, 1, {}, OWNED) })
    assert.match(h.A.lumps.nextSpend(1).why, /Grimoire/)
})

test('lumps skip a building that has not been built', () => {
    const h = boot({ save: lumpSave(5, 5, {}, { 0: 100, 2: 30, 5: 5, 6: 3 }) })
    assert.match(h.A.lumps.nextSpend(5).why, /Pantheon/)
})

test('lumps are banked at a hundred rather than spent', () => {
    const done = { 7: 1, 6: 1, 2: 9, 5: 1, 0: 12 }
    assert.equal(boot({ save: lumpSave(5, 60, done, OWNED) }).A.lumps.nextSpend(60), null)
    assert.ok(boot({ save: lumpSave(5, 150, done, OWNED) }).A.lumps.nextSpend(150))
})

//* lumpBoot
// a save plus a page drawn at the same age, so the sprite and the timestamp
// agree the way they do in a real game. `life` is how long lumps live on this
// save, which upgrades and Rigidel shorten by hours.
function lumpBoot({
    hours,
    life = 24,
    lumps = 1,
    levels = {},
    amounts = OWNED,
    askLumps
}: Record<string, any> = {}) {
    const age = hours * HOUR
    return boot({
        save: lumpSave(hours, lumps, levels, amounts),
        game: { lumpLife: life, lumpAge: age, askLumps }
    })
}

async function lumpTick(h) {
    await h.A.store.ready('t')
    await h.A.registry.get('lumps').tick()
}

test('a lump that ripens early is harvested early', async () => {
    // Stevia Caelestis, Sugar aging process and Rigidel each take an hour off the
    // ripening, and the fall follows an hour behind it. On this save the lump is
    // ripe at 20 hours and gone at 21, so waiting for hour 23 harvests nothing.
    //
    // The sprite says nothing useful this late in a lump's life, which is exactly
    // why the reading is taken all the way through and remembered.
    const h = boot({
        save: lumpSave(20.5, 1, {}, OWNED),
        game: { lumpLife: 21, lumpAge: 20.5 * HOUR },
        disk: { 'legacy:t': { lumpLifeSpan: 21 * HOUR } }
    })
    await h.A.store.ready('t')
    assert.equal(h.A.lumps.lumpState().ripe, true)
    await h.A.registry.get('lumps').tick()
    assert.ok(h.game.state.log.includes('harvested a ripe lump'))
})

test('the same lump is left alone without that reading', async () => {
    // nothing remembered and nothing legible on screen, so the base timings
    // stand: an hour late is a cheap mistake, half a lump is not. The one
    // deliberate early harvest holds off for the same reason.
    const h = lumpBoot({ hours: 20.5, life: 21 })
    await lumpTick(h)
    const state = h.A.lumps.lumpState()
    assert.equal(state.ripe, false)
    assert.equal(state.measured, false)
    assert.ok(!h.game.state.log.some(l => /harvest/.test(l)))
})

test('the shortened lifespan is measured off the lump sprite', () => {
    const h = lumpBoot({ hours: 10, life: 21 })
    assert.ok(Math.abs(h.A.lumps.lifeSpan() - 21 * HOUR) < 60000)
    // and the same page with nothing shortening it reads as the full day
    const plain = lumpBoot({ hours: 10, life: 24 })
    assert.ok(Math.abs(plain.A.lumps.lifeSpan() - 24 * HOUR) < 60000)
})

test('an unreadable sprite falls back to the base timings', () => {
    const h = lumpBoot({ hours: 10, life: 21 })
    h.game.doc.getElementById('lumpsIcon').style.backgroundPosition = ''
    // nothing was measured, so the twenty four hour base stands and the lump is
    // not treated as ripe on the strength of a guess
    assert.equal(h.A.lumps.lifeSpan(), 24 * HOUR)
    assert.equal(h.A.lumps.lumpState().ripe, false)
})

test('an early lump is left alone until it is worth harvesting', async () => {
    const h = lumpBoot({ hours: 12, life: 21, lumps: 0 })
    await lumpTick(h)
    assert.ok(!h.game.state.log.some(l => /harvest/.test(l)))
})

test('a lump is spent on the level badge in the building row', async () => {
    const h = lumpBoot({ hours: 2, lumps: 1 })
    await lumpTick(h)
    // the Wizard tower, whose first level unlocks the Grimoire
    assert.ok(h.game.state.log.includes('levelled Wizard tower'))
})

test("a spend confirmation is answered, and another module's prompt is not", async () => {
    const h = lumpBoot({ hours: 2, lumps: 1, askLumps: true })
    await lumpTick(h)
    await sleep(200)
    assert.ok(h.game.state.log.includes('levelled Wizard tower'))
})

test('no other prompt is answered on the way past', async () => {
    // the game does not ask before a harvest, and does not ask about a level
    // unless that preference is on. Confirming blindly meant clicking whatever
    // prompt happened to be open, and the clone customizer's only option, at
    // #promptOption0 like every other confirmation in the game, is Done.
    const h = lumpBoot({ hours: 2, lumps: 1 })
    h.game.openCustomizer()
    await lumpTick(h)
    await sleep(200)
    assert.ok(
        !h.game.state.log.includes('levelled Wizard tower'),
        'deferred while a foreign prompt is open'
    )
    assert.ok(h.game.doc.getElementById('promptContentCustomizeYou'))
})

test('banked lumps are spent even when no lump is growing', async () => {
    // lumpT of zero is "no lump on screen", which used to return before the
    // spending half of the tick and quietly stall the levelling plan
    const h = boot({
        save: fx.save({ lumps: 1, lumpsTotal: 500, lumpT: 0, amounts: OWNED }).raw,
        game: {}
    })
    assert.equal(h.A.lumps.lumpState(), null)
    await lumpTick(h)
    assert.ok(h.game.state.log.includes('levelled Wizard tower'))
})

//! Garden

test('garden data covers every plant and recipe', () => {
    const P = boot({}).A.data.plants
    assert.equal(P.PLANTS.length, 34)
    assert.equal(P.byKey('bakerWheat').id, 0)
    assert.equal(P.byId(13).key, 'meddleweed')
    assert.ok(P.recipesFor('cronerice').length > 0)
})

test('a mutation is only reachable when its parents are unlocked and it fits', () => {
    const P = boot({}).A.data.plants
    const cronerice = P.recipesFor('cronerice')[0]
    assert.equal(P.reachable(cronerice, ['bakerWheat', 'thumbcorn'], 36), true)
    assert.equal(P.reachable(cronerice, ['bakerWheat'], 36), false)
    const everdaisy = P.recipesFor('everdaisy')[0]
    assert.equal(
        P.reachable(
            everdaisy,
            P.PLANTS.map(p => p.key),
            4
        ),
        false,
        'needs six tiles'
    )
})

test('the garden picks the best reachable seed as its goal', () => {
    const h = boot({
        save: fx.save({
            levels: { 2: 1 },
            amounts: { 2: 30 },
            minigames: { 2: fx.garden({ unlocked: [0, 1] }) }
        }).raw
    })
    const state = h.A.garden.state()
    assert.equal(state.unlockedCount, 2)
    assert.equal(h.A.garden.nextGoal(state).plant.key, 'cronerice')
})

test('a complete seed log has no goal left', () => {
    const all = Array.from({ length: 34 }, (_, i) => i)
    const h = boot({
        save: fx.save({
            levels: { 2: 9 },
            amounts: { 2: 30 },
            minigames: { 2: fx.garden({ unlocked: all }) }
        }).raw
    })
    const state = h.A.garden.state()
    assert.equal(state.complete, true)
    assert.equal(h.A.garden.nextGoal(state), null)
})

//! Market

test('the hidden trend mode drives the signal', () => {
    const goods = [
        { val: 5, mode: 3 },
        { val: 50, mode: 4, stock: 10 },
        { val: 50, mode: 5, stock: 10 }
    ]
    const h = boot({
        save: fx.save({ levels: { 5: 10 }, amounts: { 5: 20 }, minigames: { 5: fx.market({ goods }) } })
            .raw
    })
    const s = h.A.market.state()
    assert.equal(s.goods[0].signal, 'strong buy')
    assert.equal(s.goods[1].signal, 'strong sell')
    assert.equal(s.goods[2].signal, 'hold', 'chaotic has no usable bias')
})

test('trading is on by default and can be switched off', () => {
    const h = boot({
        save: fx.save({ levels: { 5: 10 }, amounts: { 5: 20 }, minigames: { 5: fx.market({}) } }).raw
    })
    assert.equal(h.A.market.state().trading, true)
    h.A.store.setSetting('marketTrading', false)
    assert.equal(h.A.market.state().trading, false)
})

test('resting value rises with the bank level', () => {
    const M = boot({}).A.market
    assert.equal(M.restingValue(0, 10), 19)
    assert.equal(M.restingValue(16, 10), 179)
})

test('market upgrades the office & hires brokers when affordable and skips them when off or dear', async () => {
    function officeBoot({
        bank = 1e6,
        cps = 25,
        rawCps = 50,
        tooltipCost = null,
        officeClass = '',
        brokerClass = '',
        drawn = true,
        ...saved
    }: Record<string, any> = {}) {
        const h = boot({
            save: fx.save({
                rawCps,
                levels: { 5: 1 },
                amounts: { 5: 20 },
                minigames: { 5: fx.market({ officeLevel: 1, brokers: 2 }) },
                ...saved
            }).raw,
            game: { bank, cps }
        })
        if (drawn) h.game.doc.getElementById('row5').classList.add('onMinigame')
        const office = new El('div', { id: 'bankOfficeUpgrade', class: officeClass })
        const brokers = new El('div', { id: 'bankBrokers' })
        const broker = new El('div', { id: 'bankBrokersBuy', class: brokerClass })
        brokers.append(broker)
        if (tooltipCost !== null) {
            brokers.setAttribute('onMouseOver', 'Game.tooltip.draw(...)')
            brokers.addEventListener('mouseover', () => {
                const tip = new El('div', { id: 'tooltipMarketBrokers' })
                tip.append(
                    new El('b', { class: 'hasTinyCookie green', text: '20 minutes' }),
                    new El('b', {
                        class: 'hasTinyCookie green',
                        text: `${tooltipCost.toLocaleString('en-US')} cookies`
                    })
                )
                h.game.tooltip.children = []
                h.game.tooltip.text = ''
                h.game.tooltip.append(tip)
            })
        }
        office.addEventListener('click', () => h.game.state.log.push('upgraded office'))
        broker.addEventListener('click', () => h.game.state.log.push('hired broker'))
        h.game.doc.body.append(office, brokers)
        return h
    }

    // broker costs 50 * 1200 = 60,000 <= 10% of 1,000,000 (100,000)
    const affordable = officeBoot({ tooltipCost: 60000 })
    await affordable.A.registry.get('market').tick()
    assert.deepEqual(affordable.game.state.log, ['upgraded office', 'hired broker'])

    // bankButtonOff on both buttons prevents clicking
    const locked = officeBoot({ officeClass: 'bankButtonOff', brokerClass: 'bankButtonOff' })
    await locked.A.registry.get('market').tick()
    assert.deepEqual(locked.game.state.log, [])

    // broker costs 500 * 1200 = 600,000 > 10% of 1,000,000
    const dear = officeBoot({ rawCps: 500, officeClass: 'bankButtonOff' })
    await dear.A.registry.get('market').tick()
    assert.deepEqual(dear.game.state.log, [])

    // stale saved rawCps (50) lags live CpS (750 -> 900,000 > 10% of 1,000,000)
    const staleLiveCps = officeBoot({ rawCps: 50, cps: 750, officeClass: 'bankButtonOff' })
    await staleLiveCps.A.registry.get('market').tick()
    assert.deepEqual(staleLiveCps.game.state.log, [])

    // stale saved rawCps (50) and low current CpS (25), but broker tooltip shows 900,000
    const staleTooltip = officeBoot({
        rawCps: 50,
        cps: 25,
        tooltipCost: 900000,
        officeClass: 'bankButtonOff'
    })
    await staleTooltip.A.registry.get('market').tick()
    assert.deepEqual(staleTooltip.game.state.log, [])

    // with the panel closed the marks are old and the save decides, once per save
    const closed = { drawn: false, officeClass: 'bankButtonOff', brokerClass: 'bankButtonOff' }
    const due = officeBoot({ ...closed, levels: { 0: 4, 5: 1 }, amounts: { 0: 200, 1: 30, 5: 20 } })
    await due.A.registry.get('market').tick()
    await due.A.registry.get('market').tick()
    assert.deepEqual(due.game.state.log, ['upgraded office', 'hired broker'])
    const short = officeBoot({ ...closed, levels: { 0: 4, 5: 1 }, amounts: { 0: 199, 1: 20, 5: 20 } })
    await short.A.registry.get('market').tick()
    assert.deepEqual(short.game.state.log, [])
})

//! Scheduler

test('a module that keeps throwing is switched off and the rest keep running', async () => {
    const h = boot({})
    await h.A.store.ready('t')
    await h.A.scheduler.start()
    h.A.registry.register({
        name: 'boom',
        interval: 30,
        tick() {
            throw new Error('kaboom')
        }
    })
    // five failures and two healthy ticks, however long a busy machine takes
    const module = name => h.A.scheduler.stats().find(m => m.name === name)
    assert.ok(await waitFor(() => module('boom').disabled && module('shimmers').ran > 1))
    h.A.scheduler.stop()
})

test('the master switch stops modules but never the HUD', async () => {
    const h = boot({})
    await h.A.store.ready('t')
    await h.A.scheduler.start()
    await sleep(150)
    const ranCount = name => h.A.scheduler.stats().find(m => m.name === name).ran

    h.A.store.setSetting('enabled', false)

    // a tick already in flight is allowed to finish, and a drain runs for up to
    // its whole time slice. rather than guess at how long that takes on a loaded
    // machine, wait until the count stops moving.
    let previous = -1
    let current = ranCount('purchase')
    while (current !== previous) {
        previous = current
        await sleep(300)
        current = ranCount('purchase')
    }

    const hudBefore = ranCount('hud')
    await sleep(400)

    assert.equal(ranCount('purchase'), current, 'purchase stays stopped once settled')
    assert.ok(ranCount('hud') > hudBefore, 'the HUD is how you turn everything back on')
    h.A.scheduler.stop()
})

//! The store's upgrade sections

const SECTIONED_CRATES = [
    { name: 'Reinforced index finger', price: 100, body: 'clicking gains +1% of your CpS' },
    {
        name: 'Specialized chocolate chips',
        price: 200,
        body: 'cookie production multiplier +1%',
        section: 'techUpgrades'
    },
    {
        name: 'Elder Pledge',
        price: 300,
        body: 'pledge to the elders, ends the grandmapocalypse',
        section: 'toggleUpgrades'
    },
    {
        name: 'Vaulted thing',
        price: 400,
        body: 'the player put this one away on purpose',
        section: 'vaultUpgrades'
    }
]

test('research upgrades are part of the store, toggles and the vault are not', () => {
    // #techUpgrades was never read, so research was invisible: not catalogued,
    // not scored, never bought, however long a run went on
    const h = boot({ game: { crates: SECTIONED_CRATES } })
    const crates = h.A.live.readUpgradeCrates()

    const ids = crates.map(c => c.key).sort()
    assert.deepEqual(ids, ['id:0', 'id:1'], 'the buyable sections are #upgrades and #techUpgrades')
})

test('crates are keyed by the game id, which is unique across sections', () => {
    // element ids restart at upgrade0 in every section, so #upgrades and
    // #techUpgrades each contain one. keying on that would collapse the two into
    // a single catalog entry and price one of them wrong.
    const h = boot({ game: { crates: SECTIONED_CRATES } })
    const crates = h.A.live.readUpgradeCrates()

    assert.equal(crates.length, 2)
    assert.equal(crates[0].element.id, 'upgrade0')
    assert.equal(crates[1].element.id, 'upgrade0', 'both sections number their crates from zero')
    assert.notEqual(crates[0].key, crates[1].key, 'but they must not share a catalog key')
})

test('the grandmapocalypse is never started by accident', () => {
    const c = boot({}).A.catalog
    // a plain research multiplier
    assert.equal(
        c.classifyUpgrade('cookie production multiplier +1%', 'Specialized chocolate chips', 68),
        'buy'
    )
    // the three that change what game is being played
    for (const name of ['One mind', 'Communal brainsweep', 'Elder Pact']) {
        assert.equal(
            c.classifyUpgrade('grandmas are twice as efficient', name),
            'skip',
            `${name} must not be bought on its own`
        )
    }
})

test('a research upgrade gets catalogued and bought like any other', async () => {
    const h = boot({ game: { bank: 1e5, crates: SECTIONED_CRATES } })
    await h.A.store.ready('t')
    await h.A.scheduler.start()

    const bought = () => h.game.state.log.filter(l => l.indexOf('buy upgrade') === 0)
    await waitFor(() => bought().some(l => l.indexOf('Specialized chocolate chips') !== -1))
    h.A.scheduler.stop()

    const log = bought()
    assert.ok(
        log.some(l => l.indexOf('Specialized chocolate chips') !== -1),
        `research should have been bought, log was ${JSON.stringify(log)}`
    )
    assert.equal(
        log.some(l => l.indexOf('Elder Pledge') !== -1 || l.indexOf('Vaulted thing') !== -1),
        false,
        'neither a toggle nor a vaulted upgrade may ever be bought'
    )
})

//! HUD

test('the panel does not repeat what the game already shows', async () => {
    const h = boot({ save: fx.save({ dragonLevel: 19, dragonAura: 15 }).raw })
    await h.A.store.ready('t')
    await h.A.registry.get('saveWatch').tick()
    await h.A.registry.get('dragon').tick()
    await h.A.registry.get('hud').setup()
    h.A.hud.render()
    const body = h.game.doc.getElementById('alakazam-hud-body')
    const viewText = body.innerText
    const labels = body.querySelectorAll('.az-row').map(row => row.firstChild.textContent)

    // the bank and CpS are rendered by the game a few inches above the panel, and
    // the rest of these are either visible in game or console material
    for (const gone of [
        'cookies',
        'per second',
        'catalog',
        'version',
        'save id',
        'ascending pays',
        'plan'
    ]) {
        assert.equal(labels.includes(gone), false, `${gone} should be gone from the panel`)
    }

    // what is left is what the game does not show anywhere
    assert.ok(labels.includes('dragon'), 'the dragon gets one row')
    assert.ok(viewText.indexOf('Radiant Appetite') !== -1, 'and it says what is worn')
    assert.ok(labels.includes('read'), 'the save read age stays')
})

test('the ascension section says what is planned, once', async () => {
    const h = boot({})
    await h.A.store.ready('t')
    h.debug().ascend = {
        current: 100,
        chipsBanked: 50,
        chipsGained: 10,
        chipsNeeded: 365,
        why: 'the plan wants five hundred chips',
        phase: 'watching',
        cookiesToTarget: 0,
        wrinklerHoard: 0
    }
    await h.A.registry.get('hud').setup()
    h.A.hud.render()
    const body = h.game.doc.getElementById('alakazam-hud-body')
    const viewText = body.innerText
    const labels = body.querySelectorAll('.az-row').map(row => row.firstChild.textContent)
    assert.ok(labels.includes('planned'))
    assert.equal(labels.includes('plan wants'), false, 'renamed, not duplicated')
    assert.equal(viewText.indexOf('the plan wants five hundred chips'), -1, 'the sentence is a log line')
})

test('the pantheon has no panel section of its own any more', async () => {
    const h = boot({
        save: fx.save({
            levels: { 6: 1 },
            amounts: { 6: 100 },
            minigames: { 6: fx.pantheon({ slots: [7, 8, 5], swaps: 2 }) }
        }).raw
    })
    await h.A.store.ready('t')
    await h.A.registry.get('saveWatch').tick()
    await h.A.registry.get('pantheon').tick()
    assert.ok(h.debug().pantheon, 'the state is still published for the console')
    await h.A.registry.get('hud').setup()
    h.A.hud.render()
    const body = h.game.doc.getElementById('alakazam-hud-body')
    const labels = body.querySelectorAll('.az-row').map(row => row.firstChild.textContent)
    assert.equal(labels.includes('swaps'), false)
    assert.equal(labels.includes('slots wrong'), false)
})

test('dragging the panel ignores the autoclicker synthetic events', async () => {
    const h = boot({})
    await h.A.store.ready('t')
    await h.A.scheduler.start()
    await sleep(120)

    const panel = h.game.doc.getElementById('alakazam-hud')
    const head = h.game.doc.getElementById('alakazam-hud-head')
    assert.ok(panel && head, 'the panel should have been built')

    const trusted = (type, x, y) => {
        const e = {
            type,
            pointerId: 1,
            button: 0,
            isTrusted: true,
            clientX: x,
            clientY: y,
            preventDefault() {}
        }
        head.dispatchEvent(e)
        return e
    }

    trusted('pointerdown', 700, 400)
    trusted('pointermove', 720, 420)
    const placed = panel.style.left

    // the autoclicker fires untrusted pointer events constantly; they must not move it
    head.dispatchEvent({
        type: 'pointermove',
        pointerId: 1,
        button: 0,
        isTrusted: false,
        clientX: 5,
        clientY: 5
    })
    assert.equal(panel.style.left, placed, 'synthetic moves must not drag the panel')

    trusted('pointerup', 720, 420)
    await h.A.store.flush()
    assert.ok(h.disk[h.A.store.fieldKey('legacy:t', 'hudPosition')].value, 'the position should stick')
    h.A.scheduler.stop()
})

test('the minimize button folds the panel instead of dragging it', async () => {
    // pointer capture retargets the click at whatever element captured the
    // pointer, so a drag started on the header swallowed the fold button's click
    // entirely: pressing minimize moved the panel and did nothing else
    const h = boot({})
    await h.A.store.ready('t')
    await h.A.scheduler.start()
    await sleep(120)

    const panel = h.game.doc.getElementById('alakazam-hud')
    const head = h.game.doc.getElementById('alakazam-hud-head')
    const fold = h.game.doc.getElementById('alakazam-hud-fold')
    assert.ok(panel && head && fold, 'the panel should have been built')

    try {
        const before = panel.style.left
        assert.equal(h.game.doc.getElementById('alakazam-hud-body').hidden, true, 'starts compact')

        // pressing the fold button bubbles to the header, exactly as in a browser
        fold.dispatchEvent({
            type: 'pointerdown',
            pointerId: 1,
            button: 0,
            isTrusted: true,
            clientX: 700,
            clientY: 12,
            preventDefault() {}
        })
        assert.equal(panel.style.left, before, 'grabbing the fold button must not move the panel')
        assert.equal(head.captured, undefined, 'and must not start a drag')

        fold.dispatchEvent({ type: 'click', isTrusted: true, stopPropagation() {} })
        assert.equal(h.game.doc.getElementById('alakazam-hud-body').hidden, false, 'opens configuration')
        assert.equal(fold.getAttribute('aria-expanded'), 'true')

        fold.dispatchEvent({ type: 'click', isTrusted: true, stopPropagation() {} })
        assert.equal(h.game.doc.getElementById('alakazam-hud-body').hidden, true, 'closes configuration')
    } finally {
        h.A.scheduler.stop()
    }
})

test('numbers are rendered with the suffixes the game itself uses', () => {
    const { formatNumber } = boot({}).A.parse
    assert.equal(formatNumber(543), '543')
    assert.equal(formatNumber(1234), '1.234k')
    assert.equal(formatNumber(1.5e6), '1.5M')
    assert.equal(formatNumber(3.2e9), '3.2B')
    // the panel's own table stopped at 10^24, so this rendered as
    // "54566999999999992.00Sp": seventeen digits of noise
    assert.equal(formatNumber(5.4567e40), '54.567DoD')
    assert.equal(formatNumber(2.2895e28), '22.895Oc')
    // past the biggest suffix the game has there is nothing to do but exponent
    assert.equal(formatNumber(1e300), '1.00e+300')
    assert.equal(formatNumber(Infinity), '-')
})

test('durations are rendered in units a person can act on', () => {
    const { formatDuration } = boot({}).A.parse
    assert.equal(formatDuration(0.4), '<1s')
    assert.equal(formatDuration(42), '42s')
    assert.equal(formatDuration(90), '1.5m')
    assert.equal(formatDuration(3600 * 5), '5h')
    assert.equal(formatDuration(86400 * 3), '3d')
    assert.equal(formatDuration(604800 * 9), '9w')
    assert.equal(formatDuration(31557600 * 4), '4y')
    // the panel showed this one as "263949956031657248.0s"
    assert.equal(formatDuration(2.639e17), '8.362B years')
    assert.equal(formatDuration(Infinity), 'never')
})

test('a decision reads as a sentence, with no action prefix and no raw seconds', () => {
    const h = boot({ game: { bank: 0, cps: 1 } })
    const view = h.A.purchase.buildView(0)
    const decision = h.A.strategy.decide(view)
    assert.equal(decision.action, 'wait')
    assert.match(decision.reason, /^saving for /)
    assert.equal(/\d+\.\ds\b/.test(decision.reason), false, `raw seconds in "${decision.reason}"`)
    // and the payback rides alongside it rather than inside it, so the panel can
    // put the two on separate rows
    assert.ok(Number.isFinite(decision.payback))
})

//! Achievement hunt

function achievementUI(
    h,
    { stats = true, log = true, bakery = true, tiny = true, slot = true }: Record<string, any> = {}
) {
    const d = h.game.doc
    const mk = (id, cls?: any) => {
        const e = new El('div', { id, class: cls || '' })
        d.body.append(e)
        return e
    }
    if (stats) {
        const b = mk('statsButton')
        b.append(new El('div'))
        const general = mk('statsGeneral')
        if (tiny) {
            const listing = new El('div', { class: 'listing' })
            const price = new El('div', { class: 'price' })
            price.append(new El('div', { class: 'tinyCookie' }))
            listing.append(price)
            general.append(listing)
        }
        if (slot) {
            const s = new El('div', { class: 'achievement' })
            s.setAttribute('data-id', '204')
            d.body.append(s)
        }
    }
    if (log) {
        const b = mk('logButton')
        b.append(new El('div'))
        const olden = mk('oldenDays')
        olden.append(new El('div', { class: 'icon' }))
    }
    if (bakery) {
        mk('bakeryName')
        mk('bakeryNameInput')
        mk('promptOption0')
    }
    mk('commentsText1')
}

test('a routine that finds nothing does not reopen the menu every tick', async () => {
    const disk = {}
    // the stats menu is there but has neither the tiny cookie nor the slot
    const h = boot({ disk })
    achievementUI(h, { tiny: false, slot: false })
    await h.A.store.ready('t')
    await h.A.scheduler.start()
    await sleep(4000)
    h.A.scheduler.stop()

    // it ran, so it counts, but the cooldown means it ran once rather than
    // once every three seconds
    assert.equal(h.A.achievements.attempts('statsPanel'), 1)
})

test('a routine that finds its target is retired immediately', async () => {
    const h = boot({})
    achievementUI(h)
    await h.A.store.ready('t')
    await h.A.scheduler.start()
    await sleep(3000)
    h.A.scheduler.stop()
    assert.equal(h.A.achievements.giveUp('statsPanel'), true, 'no reason to ever run it again')
})

test('a routine whose menu is not drawn yet costs nothing and is retried', async () => {
    const disk = {}
    let h = boot({ disk })
    achievementUI(h, { stats: false })
    await h.A.store.ready('t')
    await h.A.scheduler.start()
    await sleep(1500)
    assert.equal(h.A.achievements.attempts('statsPanel'), 0, 'never opened, so never attempted')
    h.A.scheduler.stop()
    await h.A.store.flush()

    h = boot({ disk })
    achievementUI(h)
    await h.A.store.ready('t')
    await h.A.scheduler.start()
    await sleep(3000)
    assert.ok(h.A.achievements.attempts('statsPanel') > 0, 'runs once the menu exists')
    h.A.scheduler.stop()
})

test('a routine is given up on after a few real attempts', async () => {
    const disk = { 'legacy:t': { 'attempts:statsPanel': 4 } }
    const h = boot({ disk })
    achievementUI(h)
    await h.A.store.ready('t')
    assert.equal(h.A.achievements.giveUp('statsPanel'), true)
    await h.A.scheduler.start()
    await sleep(300)
    assert.ok(!h.debug().achievements || !h.debug().achievements.waiting.includes('statsPanel'))
    h.A.scheduler.stop()
})

test('ticker clicks are only counted when the news actually changes', async () => {
    const h = boot({})
    const d = h.game.doc
    const comments = new El('div', { id: 'comments' })
    const text = new El('div', { id: 'commentsText' })
    const layer1 = new El('div', { id: 'commentsText1', class: 'commentsText', text: 'news 0' })
    text.append(layer1)
    comments.append(text)
    d.body.append(comments)

    // the game advances the news on a registered click, and only one per item
    let item = 0
    let lastAt = 0
    comments.addEventListener('click', () => {
        const now = Date.now()
        if (now - lastAt < 100) return // a second click on the same item does nothing
        lastAt = now
        item++
        layer1.text = 'news ' + item
    })

    await h.A.store.ready('t')
    await h.A.scheduler.start()
    await sleep(3000)
    h.A.scheduler.stop()

    const counted = h.A.store.get('tickerClicks', 0)
    assert.ok(counted > 0, 'should have registered some clicks')
    assert.equal(counted, item, `counted ${counted} but the game advanced ${item} times`)
})

test('the ticker gives up if no click ever registers', async () => {
    const h = boot({ disk: { 'legacy:t': { tickerTries: 500, tickerClicks: 0 } } })
    const comments = new El('div', { id: 'comments', text: 'static' })
    h.game.doc.body.append(comments)
    await h.A.store.ready('t')
    await h.A.scheduler.start()
    await sleep(1200)
    h.A.scheduler.stop()
    assert.equal(comments.events.filter(e => e === 'click').length, 0, 'should have stopped poking it')
})

test('tickerTarget and tickerText prefer #commentsText1 where the game binds its click handler', async () => {
    const h = boot({})
    const d = h.game.doc
    const comments = new El('div', { id: 'comments' })
    const text = new El('div', { id: 'commentsText' })
    const layer1 = new El('div', { id: 'commentsText1', class: 'commentsText', text: 'active news 0' })
    const layer2 = new El('div', { id: 'commentsText2', class: 'commentsText', text: 'fading news' })
    text.append(layer1, layer2)
    comments.append(text)
    d.body.append(comments)

    assert.equal(h.A.achievements.tickerTarget(), layer1)
    assert.equal(h.A.achievements.tickerText(), 'active news 0')

    // Cookie Clicker binds AddEvent(Game.tickerL, 'click', ...) on #commentsText1;
    // events bubble up from child to ancestor, never down from #comments.
    let clicks = 0
    layer1.addEventListener('click', () => {
        clicks++
        layer2.text = layer1.text
        layer1.text = 'active news ' + clicks
    })

    await h.A.store.ready('t')
    await h.A.achievements.clickTicker()
    assert.equal(clicks, 6)
    assert.equal(h.A.store.get('tickerClicks', 0), 6)
})

test('ticker clicking stops at 50 for Tabloid addiction, but still claims Fortune Cookies', async () => {
    const h = boot({ disk: { 'legacy:t': { tickerClicks: 50 } } })
    assert.equal(h.A.achievements.TICKER_TARGET, 50)

    const d = h.game.doc
    const comments = new El('div', { id: 'comments' })
    const text = new El('div', { id: 'commentsText' })
    const layer1 = new El('div', { id: 'commentsText1', class: 'commentsText', text: 'ordinary news' })
    const layer2 = new El('div', { id: 'commentsText2', class: 'commentsText' })
    text.append(layer1, layer2)
    comments.append(text)
    d.body.append(comments)

    let clicks = 0
    layer1.addEventListener('click', () => {
        clicks++
        // Game.TickerDraw() moves the clicked fortune into #commentsText2 as it fades out
        layer2.children = layer1.children.slice()
        layer2.children.forEach(c => (c.parentElement = layer2))
        layer1.children = []
        layer1.innerText = 'news after fortune ' + clicks
    })

    await h.A.store.ready('t')
    await h.A.registry.get('achievements').tick()
    assert.equal(clicks, 0, 'does not hammer the ticker past 50 on ordinary news')
    assert.equal(h.A.store.get('fortunesClicked', 0), 0)

    // a natural rotation spawns a Fortune Cookie inside #commentsText1
    layer1.text = ''
    layer1.append(new El('span', { class: 'fortune', text: 'Today is your lucky day!' }))

    await h.A.registry.get('achievements').tick()
    assert.equal(clicks, 1, 'clicks the fortune even after tickerClicks >= 50')
    assert.equal(h.A.store.get('fortunesClicked', 0), 1)
    assert.equal(h.debug().achievements.fortunesClicked, 1)

    // the departing fortune in #commentsText2 is not clicked a second time
    await h.A.registry.get('achievements').tick()
    assert.equal(clicks, 1)
    assert.equal(h.A.store.get('fortunesClicked', 0), 1)
})

test('persisted tickerClicks from an earlier reload do not stop before Tabloid addiction unlocks', async () => {
    // Game.TickerClicks resets to 0 on every reload and is not stored in the save.
    // If 49 clicks were recorded before a reload and save achievement 243 is still
    // locked, clicking must not stop after 1 click in the new session.
    const h = boot({
        localStorage: fx.storage({
            CookieClickerGame: fx.save({ achievementBits: '0'.repeat(300) }).raw
        }),
        disk: { 'legacy:t': { tickerClicks: 49 } }
    })
    assert.equal(h.A.save.get().achievements[243], false)

    const d = h.game.doc
    const comments = new El('div', { id: 'comments' })
    const text = new El('div', { id: 'commentsText' })
    const layer1 = new El('div', { id: 'commentsText1', class: 'commentsText', text: 'news 0' })
    text.append(layer1)
    comments.append(text)
    d.body.append(comments)

    let sessionClicks = 0
    layer1.addEventListener('click', () => {
        sessionClicks++
        layer1.text = 'news ' + sessionClicks
    })

    await h.A.store.ready('t')
    await h.A.achievements.clickTicker()
    assert.equal(
        sessionClicks,
        6,
        'continues past persisted tickerClicks === 50 when Tabloid addiction is still locked'
    )
    assert.equal(h.A.store.get('tickerClicks', 0), 55)
    assert.equal(h.A.achievements.hasTabloidAddiction(), false)

    while (sessionClicks < h.A.achievements.TICKER_TARGET) {
        await h.A.achievements.clickTicker()
    }
    assert.equal(sessionClicks, 50, 'stops once 50 clicks are registered in the current session')
    assert.equal(
        h.A.store.get('tabloidAddictionDone', false),
        false,
        'inferred completion stays in memory'
    )
    assert.equal(h.A.achievements.hasTabloidAddiction(), true)

    await h.A.achievements.clickTicker()
    assert.equal(sessionClicks, 50, 'does not click further after 50 session clicks')

    await h.A.store.flush()
    const reloaded = boot({
        save: fx.save({ achievementBits: '0'.repeat(300) }).raw,
        disk: h.disk
    })
    const headline = new El('div', { id: 'commentsText1', text: 'reloaded news' })
    let reloadClicks = 0
    headline.addEventListener('click', () => (headline.innerText = 'news ' + ++reloadClicks))
    reloaded.game.doc.body.append(headline)
    await reloaded.A.store.ready('t')
    await reloaded.A.achievements.clickTicker()
    assert.equal(reloadClicks, 6, 'reload before the game autosaves the achievement retries it')

    // A backup imported into this document must also invalidate inferred or
    // persisted completion when its newer save revision lacks the achievement.
    h.A.save.get().achievements[243] = true
    assert.equal(h.A.achievements.hasTabloidAddiction(), true)
    assert.equal(h.A.store.get('tabloidAddictionDone', false), true)
    h.ctx.localStorage.setItem(
        'CookieClickerGame',
        fx.save({ achievementBits: '0'.repeat(300), lastDate: Date.now() + 1 }).raw
    )
    await h.A.registry.get('saveWatch').tick()
    await h.A.achievements.clickTicker()
    assert.equal(sessionClicks, 56, 'an older backup with the achievement missing resumes clicking')
    assert.equal(h.A.store.get('tabloidAddictionDone', false), false)
})

test('a persisted Tabloid completion flag cannot override a missing save achievement', async () => {
    const h = boot({
        save: fx.save({ achievementBits: '0'.repeat(300) }).raw,
        disk: { 'legacy:t': { tickerClicks: 50, tabloidAddictionDone: true } }
    })
    await h.A.store.ready('t')
    assert.equal(h.A.achievements.hasTabloidAddiction(), false)
    assert.equal(h.A.store.get('tabloidAddictionDone', false), false)
})

test('justWrong sells a grandma only when at least two are owned and no ascension is running', async () => {
    const h = boot({
        game: { bank: 1e6, owned: [0, 1, 0, 0, 0, 0, 0, 0] },
        disk: {
            'legacy:t': {
                'attempts:statsPanel': 4,
                'attempts:oldenDays': 4,
                'attempts:godComplex': 4
            }
        }
    })
    await h.A.store.ready('t')
    const job = h.A.achievements.ONE_OFFS.find(j => j.name === 'justWrong')
    assert.ok(job, 'justWrong should be registered in ONE_OFFS')
    assert.equal(job.ready(), false, 'never sells the last grandma')

    h.A.registry.get('achievements').setup()
    await h.A.registry.get('achievements').tick()
    assert.equal(h.game.state.owned[1], 1)
    assert.equal(h.A.achievements.attempts('justWrong'), 0)

    // once two grandmas are owned, it still holds off while an ascension is in flight
    h.game.state.owned[1] = 2
    h.game.refresh()
    h.debug().ascend = { phase: 'loans' }
    assert.equal(job.ready(), false, 'holds off during ascension')

    h.debug().ascend = { phase: 'watching' }
    assert.equal(job.ready(), true)

    await h.A.registry.get('achievements').tick()
    assert.equal(h.game.state.owned[1], 1, 'sold one grandma for Just wrong')
    assert.equal(h.game.state.mode, 'buy', 'restored the store to buy mode')
    assert.equal(h.game.state.amount, 1)
    assert.equal(h.A.achievements.giveUp('justWrong'), true, 'retired after selling')
})

test('justWrong defers while purchase holds the store lease and sells once it is released', async () => {
    const h = boot({
        game: { bank: 1e6, owned: [0, 2, 0, 0, 0, 0, 0, 0] },
        disk: {
            'legacy:t': {
                'attempts:statsPanel': 4,
                'attempts:oldenDays': 4,
                'attempts:godComplex': 4
            }
        }
    })
    await h.A.store.ready('t')
    h.A.registry.get('achievements').setup()

    const held = h.A.transactions.acquire('purchase')
    assert.ok(held, 'purchase should acquire the store transaction lease')

    for (let i = 0; i < 5; i++) {
        await h.A.registry.get('achievements').tick()
        assert.equal(
            h.A.achievements.attempts('justWrong'),
            0,
            'deferring on lease contention must not count as an attempt'
        )
        assert.equal(h.game.state.owned[1], 2)
    }
    assert.equal(h.A.achievements.giveUp('justWrong'), false)

    held.release()
    await h.A.registry.get('achievements').tick()
    assert.equal(h.game.state.owned[1], 1, 'sold one grandma as soon as the purchase lease released')
    assert.equal(h.A.achievements.giveUp('justWrong'), true)
})

//! Version reporting

test('no version number is hardcoded into the popup markup', () => {
    const fs = require('fs')
    const path = require('path')
    const root = path.join(__dirname, '..')
    const html = fs.readFileSync(path.join(root, 'popup.html'), 'utf8')
    // it used to say "v1.0" forever, ten releases after that stopped being true
    assert.equal(/v\d+\.\d+/.test(html), false, 'the popup must read its version from the manifest')
    assert.match(fs.readFileSync(path.join(root, 'dist/popup.js'), 'utf8'), /getManifest\(\)/)
})

test('the manifest and package versions stay in step', () => {
    const fs = require('fs')
    const path = require('path')
    const root = path.join(__dirname, '..')
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'))
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
    assert.equal(manifest.version, pkg.version)
})

//! Click measurement

test('every module survives the manifest load order', async () => {
    // the clicks module once read the parsed save but was listed before the file
    // that defines it, so it threw on every tick and the scheduler switched it
    // off. Nothing surfaced except a zero in the panel.
    const h = boot({})
    await h.A.store.ready('t')
    await h.A.scheduler.start()
    await sleep(1200)
    const broken = h.A.scheduler.stats().filter(m => m.disabled || m.failures > 0)
    assert.deepEqual(
        broken.map(m => `${m.name}: ${m.lastError}`),
        [],
        'no module may fail on a clean boot'
    )
    h.A.scheduler.stop()
})

test('the autoclicker paces itself in time, not per frame', async () => {
    // it used to fire a burst every animation frame, which worked out at about
    // 240 events a second on a 60Hz display and rather more on a 144Hz one. the
    // corrected pointer clicks are measured separately from this dispatch budget.
    const h = boot({})
    assert.equal(h.A.autoclick.CLICKS_PER_SECOND, 15)

    await h.A.store.ready('t')
    await h.A.scheduler.start()
    try {
        const cookie = h.game.doc.getElementById('bigCookie')
        const clicks = () => cookie.events.filter(e => e === 'click').length
        const before = clicks()
        // sixty frames is a second of display time, delivered in an instant. a
        // per-frame burst would send sixty clicks or more; pacing sends one.
        for (let i = 0; i < 60; i++) h.frame()
        const sent = clicks() - before
        assert.ok(sent > 0, 'the autoclicker should be clicking at all')
        assert.ok(sent <= 2, `sixty frames in an instant sent ${sent} clicks`)
    } finally {
        h.A.scheduler.stop()
    }
})

test('a failed save read is retried, a successful one is not re-parsed', async () => {
    // The watcher skips any tick whose fingerprint matches the last one, which is
    // what keeps it from decoding twenty kilobytes twice a second. That is right
    // for a successful read and wrong for a failed one: a failure has no state
    // worth preserving, and latching on it means the next attempt waits for the
    // game to write its save, up to a minute away.
    const h = boot({ save: 'not a save at all !!' })
    let reads = 0
    const real = h.A.savefile.read
    h.A.savefile.read = () => {
        reads++
        return real()
    }

    await h.A.store.ready('t')
    await h.A.scheduler.start()
    try {
        const failing = await waitFor(() => reads >= 3)
        assert.equal(failing, true, `a failed read should be retried, saw ${reads}`)
        assert.equal(h.A.save.get().ok, false)

        // once it succeeds, the unchanged save must stop being re-read
        h.ctx.localStorage.getItem = () => fx.save({}).raw
        await waitFor(() => h.A.save.get().ok)
        const settled = reads
        await sleep(600)
        assert.equal(reads, settled, 'an unchanged save must not be decoded again')
    } finally {
        h.A.scheduler.stop()
    }
})

test('clicking upgrades are valued off the registered rate, not the dispatched one', () => {
    const S = boot({}).A.strategy
    const base = {
        cps: 1000,
        cookies: 1e6,
        buildings: [{ name: 'Cursor', owned: 10, price: 100, perUnitCps: 1, baseCps: 1 }],
        upgrades: []
    }
    const upgrade = { description: 'Clicking gains +1% of your CpS.' }

    // score the supplied registered rate, including higher rates and inactivity
    assert.equal(S.upgradeDeltaCps(upgrade, { ...base, clicksPerSecond: 3 }), 30)
    assert.equal(S.upgradeDeltaCps(upgrade, { ...base, clicksPerSecond: 15 }), 150)
    assert.equal(S.upgradeDeltaCps(upgrade, { ...base, clicksPerSecond: 0 }), 0)
    // dispatch counts never choose the scorer input
    assert.equal(S.upgradeDeltaCps(upgrade, { ...base, clicksPerSecond: 3000 }), 30000)
})
