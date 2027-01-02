const { test } = require('node:test')
const assert = require('node:assert/strict')
const { boot, sleep } = require('./harness')
const { El } = require('./dom')
const fx = require('./fixtures')

const purchaseTick = h => h.A.registry.get('purchase').tick({ budget: h.A.scheduler.budget(1) })
const click = (h, id) => h.A.input.simulateClick(h.game.doc.getElementById(id))

const { slowStore } = require('./store-fixture')

test('purchase decisions & restored controls are independent of quantity and mode', async () => {
    let expected
    for (const mode of ['buy', 'sell']) {
        for (const quantity of [1, 10, 100, 'max']) {
            if (mode === 'buy' && quantity === 'max') continue
            const h = boot({
                game: { bank: 5000, crates: [], owned: [9, 0, 0, 0, 0, 0, 0, 0] },
                save: fx.save({ amounts: { 0: 0 } }).raw
            })
            click(h, mode === 'buy' ? 'storeBulkBuy' : 'storeBulkSell')
            click(h, 'storeBulk' + (quantity === 'max' ? 'Max' : quantity))
            await h.A.act.store.withBulk('buy', 1, () => {
                assert.equal(h.A.purchase.buildView().buildings[0].owned, 9)
            })
            await purchaseTick(h)
            const decision = h.debug().decision
            const actual = [
                decision.target.index,
                decision.amount,
                decision.target.price,
                decision.target.owned
            ]
            expected ||= actual
            assert.deepEqual(actual, expected, `${mode}/${quantity}`)
            assert.equal(h.game.state.mode, mode)
            assert.equal(h.game.state.amount, quantity)
        }
    }
})

test('invalid live counts fall back to save; blank owned labels mean zero', () => {
    const h = boot({ save: fx.save({ amounts: { 0: 50 } }).raw })
    const owned = h.game.doc.getElementById('product0').querySelector('.owned')
    for (const text of ['unreadable', '-1', '1.5']) {
        owned.innerText = text
        assert.equal(h.A.purchase.buildView().buildings[0].owned, 50)
    }
    owned.innerText = ''
    assert.equal(h.A.purchase.buildView().buildings[0].owned, 0)
})

test('a purchase updates scoring immediately before autosave', async () => {
    const h = boot({ game: { bank: 5000, crates: [] }, save: fx.save({}).raw })
    await purchaseTick(h)
    const view = h.A.purchase.buildView()
    const index = h.debug().decision.target.index
    assert.equal(view.buildings[index].owned, h.game.state.owned[index])
    assert.ok(view.buildings[index].owned > 0)
    assert.equal(h.A.save.building(index).amount, 0)
    assert.equal(view.buildings[index].price, h.game.unitPrice(index))
})

for (const [key, keyCode] of [
    ['Shift', 16],
    ['Control', 17]
]) {
    test(`store automation waits for a held ${key} key to be released`, async () => {
        const h = boot({ game: { bank: 5000, crates: [] } })
        await h.A.store.ready('held-modifier')
        h.game.doc.fire('keydown', { isTrusted: true, key, keyCode })
        assert.equal(h.A.transactions.acquire('purchase'), null)
        assert.equal(h.A.transactions.acquire('marketTrading'), null)
        await purchaseTick(h)
        assert.equal(h.game.state.log.filter(line => /^buy /.test(line)).length, 0)
        // Synthetic key releases cannot clear the real player's held state.
        h.game.doc.fire('keyup', { isTrusted: false, key, keyCode })
        assert.equal(h.A.transactions.acquire('purchase'), null)
        h.game.doc.fire('keyup', { isTrusted: true, key, keyCode })
        await purchaseTick(h)
        assert.equal(h.game.state.log.filter(line => /^buy /.test(line)).length, 1)
    })
}

test('slow redraws cannot turn bulk or sell prices into a unit buy', async () => {
    const h = boot({ game: { bank: 5000, crates: [] } })
    click(h, 'storeBulk10')
    slowStore(h)
    await purchaseTick(h)
    assert.equal(h.debug().decision.target.price, 100)
    assert.equal(h.game.state.amount, 10)
    assert.equal(h.game.state.log.filter(s => /^buy /.test(s)).length, 1)
    await sleep(180)
})

test('transactions exclude competing store operations and cancel after a wait', async () => {
    for (const cancel of ['setting', 'pause', 'stop', 'user']) {
        const h = boot({ game: { bank: 5000, crates: [] } })
        click(h, 'storeBulk10')
        slowStore(h)
        const purchasing = purchaseTick(h)
        await sleep(30)
        const product = h.A.live.readProducts()[0]
        assert.equal(await h.A.act.store.sell(product, 10), false)
        if (cancel === 'setting') h.A.store.setSetting('purchase', false)
        if (cancel === 'pause') h.A.scheduler.pause()
        if (cancel === 'stop') h.A.scheduler.stop()
        if (cancel === 'user') {
            const target = h.game.bulk.storeBulk100
            h.game.doc.fire('pointerdown', { isTrusted: true, target })
            click(h, target.id)
        }
        await purchasing
        assert.equal(h.game.state.owned[0], 0, cancel)
        assert.equal(h.game.state.amount, cancel === 'user' ? 100 : 10, cancel)
        await sleep(180)
    }
})

test('a cancelled switch restored before redraw does not stall subsequent purchases', async () => {
    const h = boot({ game: { bank: 5000, crates: [] } })
    click(h, 'storeBulk10')
    slowStore(h)
    const purchasing = purchaseTick(h)
    await sleep(30)
    h.A.scheduler.pause()
    await purchasing
    await sleep(180)
    assert.equal(h.game.state.amount, 10)
    h.A.scheduler.resume()
    await purchaseTick(h)
    assert.equal(h.debug().decision.target.price, 100)
    assert.equal(h.game.state.log.filter(s => /^buy /.test(s)).length, 1)
    assert.equal(h.game.state.amount, 10)
    await sleep(180)
})

test('player controls changed between transactions replace the pending restoration redraw', async () => {
    for (const settled of [false, true]) {
        const h = boot({ game: { bank: 1e6, crates: [] } })
        click(h, 'storeBulkSell')
        click(h, 'storeBulk10')
        slowStore(h, 40)
        await purchaseTick(h)
        await sleep(60)
        assert.equal(h.game.state.mode, 'sell')
        assert.equal(h.game.state.amount, 10)

        click(h, 'storeBulkBuy')
        click(h, 'storeBulk1')
        if (settled) await sleep(60)
        const purchases = () => h.game.state.log.filter(s => /^buy /.test(s)).length
        const before = purchases()
        await purchaseTick(h)
        assert.equal(purchases(), before + 1)
        await purchaseTick(h)
        assert.equal(purchases(), before + 2)
        assert.equal(h.game.state.mode, 'buy')
        assert.equal(h.game.state.amount, 1)
        await sleep(60)
    }
})

test('the available balance is checked again after changing purchase quantity', async () => {
    const h = boot({ game: { bank: 5000, crates: [] } })
    slowStore(h)
    const buying = h.A.act.store.buy(h.A.live.readProducts()[0], 10, 5000)
    await sleep(30)
    h.game.state.bank = 1
    h.game.refresh()
    const result = await buying
    assert.equal(result.bought, false)
    assert.match(result.reason, /budget/)
    assert.equal(h.game.state.owned[0], 0)
    assert.equal(h.game.state.amount, 1)
    await sleep(180)
})

test('a refused purchase is not counted, and partial fills report observed quantity', async () => {
    for (const partial of [0, 3]) {
        const h = boot({ game: { bank: 5000, crates: [] } })
        const product = h.A.live.readProducts()[0]
        product.element.listeners.click = [
            () => {
                h.game.state.owned[0] += partial
                h.game.refresh()
            }
        ]
        const result = await h.A.act.store.buy(product, 10, 5000)
        assert.equal(result.bought, partial > 0)
        assert.equal(result.amount, partial)
        assert.equal(h.game.state.amount, 1)
    }
})

test('a refused rounded-price purchase recovers after a fresh delayed redraw', async () => {
    const h = boot({ game: { bank: 14, crates: [] } })
    const store = h.A.act.store
    const product = store.unitProducts()[0]
    // The rendered price can round down below the actual cost of 15.
    product.element.querySelector('.price').innerText = '14'
    slowStore(h)
    const refused = await store.buy(product, 1, 14)
    assert.equal(refused.bought, false)
    assert.equal(refused.reason, 'purchase not observed')
    assert.equal(h.game.state.owned[0], 0)
    assert.equal(h.game.state.log.length, 1, 'only one product click was attempted')

    // Funds recover without a store redraw, as with passive production.
    h.game.state.bank = 5000
    h.game.doc.getElementById('cookies').innerText = '5000 cookies'
    const preparing = store.withBulk('buy', 1, () => store.unitProducts().length)
    await sleep(30)
    assert.equal(store.unitProducts().length, 0, 'prices stay blocked until the requested draw')
    assert.equal(h.game.state.log.length, 1, 'refreshing quantity never retries the purchase')
    assert.equal(await preparing, 8, 'a quantity refresh restores all unit prices')
    const recovered = await store.buy(store.unitProducts()[0], 1, 5000)
    assert.equal(recovered.bought, true)
    assert.equal(h.game.state.owned[0], 1)
    assert.equal(h.game.state.log.length, 2)
})

test('a refused purchase stays blocked if its requested redraw never arrives', async () => {
    const h = boot({ game: { bank: 5000, crates: [] } })
    const store = h.A.act.store
    const product = store.unitProducts()[0]
    let clicks = 0
    product.element.listeners.click = [() => clicks++]
    // Neither the refused product click nor reselecting quantity draws prices.
    h.game.bulk.storeBulk1.listeners.click = []
    assert.equal((await store.buy(product, 1, 5000)).bought, false)
    assert.equal((await store.buy(product, 1, 5000)).bought, false)
    assert.equal(clicks, 1, 'a timeout alone cannot authorize a repeat product click')
    assert.equal(store.unitProducts().length, 0)
})

test('a cancelled unobserved purchase recovers without acting while paused', async () => {
    const h = boot({ game: { bank: 5000, crates: [] } })
    const store = h.A.act.store
    const product = store.unitProducts()[0]
    product.element.listeners.click = []
    slowStore(h)
    const buying = store.buy(product, 1, 5000)
    await sleep(30)
    h.A.scheduler.pause()
    assert.equal((await buying).bought, false)
    assert.equal(await store.withBulk('buy', 1, () => true), null)
    h.A.scheduler.resume()
    assert.equal(await store.withBulk('buy', 1, () => store.unitProducts().length), 8)
    assert.equal(h.game.state.owned[0], 0)
})

test('an observed purchase cannot repeat before its delayed price redraw', async () => {
    const h = boot({ game: { bank: 5000, crates: [] } })
    const store = h.A.act.store
    const product = store.unitProducts()[0]
    const price = product.element.querySelector('.price')
    let shown = price.innerText
    let pending
    Object.defineProperty(price, 'innerText', {
        get: () => shown,
        set: value => (pending = value)
    })
    assert.equal((await store.buy(product, 1, 5000)).bought, true)
    assert.equal(h.game.state.owned[0], 1)
    assert.equal(store.unitProducts().length, 0)
    assert.equal((await store.buy(product, 1, 5000)).bought, false)
    assert.equal(h.game.state.owned[0], 1, 'timeout cannot release a successful purchase barrier')
    shown = pending
    assert.equal(await store.withBulk('buy', 1, () => store.unitProducts()[0].price), 18)
})

const DONE = { 0: 12, 2: 9, 5: 1, 6: 1, 7: 1, 1: 1 }
const AMOUNTS = { 0: 10, 1: 10, 2: 10, 5: 10, 6: 10, 7: 10 }
function lumpsBoot({
    lumps = 102,
    levels = DONE,
    askLumps = false,
    delay = 0,
    onPrompt
}: Record<string, any> = {}) {
    const h = boot({
        save: fx.save({ lumps, lumpsTotal: 500, levels, amounts: AMOUNTS }).raw,
        game: {
            lumps,
            levels: Array.from({ length: 8 }, (_, i) => levels[i] || 0),
            askLumps,
            lumpPromptDelay: delay,
            onLumpPrompt: onPrompt
        }
    })
    // make Grandma the highest producer, eligible for a two-lump post-plan upgrade
    h.A.save.get().buildings[1].totalCookies = 1e12
    return h
}
const lumpTick = h => h.A.registry.get('lumps').tick()

test('102 lumps permits one two-lump post-plan upgrade, before autosave', async () => {
    for (const askLumps of [false, true]) {
        const h = lumpsBoot({ askLumps })
        await lumpTick(h)
        await lumpTick(h)
        await lumpTick(h)
        assert.equal(h.game.state.lumps, 100)
        assert.equal(h.game.state.levels[1], 2)
        assert.equal(h.A.save.get().scalars.lumps, 102)
        assert.equal(h.game.state.log.filter(s => /^levelled/.test(s)).length, 1)
    }
})

test('pending lump spends remain reserved when live counters are missing', async () => {
    const h = lumpsBoot()
    const node = h.game.doc.getElementById('lumpsAmount')
    node.parent.children = node.parent.children.filter(n => n !== node)
    await lumpTick(h)
    await lumpTick(h)
    assert.equal(h.game.state.lumps, 100)
    assert.equal(h.game.state.levels[1], 2)
})

test('unobserved lump spends are reserved until autosave reconciles them', async () => {
    const h = lumpsBoot()
    const amount = h.game.doc.getElementById('lumpsAmount')
    amount.parent.children = amount.parent.children.filter(n => n !== amount)
    const badge = h.game.levelBadges[1]
    Object.defineProperty(badge, 'innerText', { get: () => '', set: () => {} })
    await lumpTick(h)
    await lumpTick(h)
    assert.equal(h.game.state.lumps, 100)
    assert.equal(h.game.state.log.filter(s => /^levelled/.test(s)).length, 1)
    // autosave acknowledges the reservation; newly earned lumps become usable
    const saved = h.A.save.get()
    saved.buildings[1].level = 2
    saved.scalars.lumps = 103
    h.game.state.lumps = 103
    await lumpTick(h)
    assert.equal(h.game.state.log.filter(s => /^levelled/.test(s)).length, 2)
    assert.equal(h.game.state.lumps, 100)
})

test('autosave releases a lump ceiling left below the balance by harvesting and spending', async () => {
    const h = lumpsBoot()
    const saved = h.A.save.get()
    saved.scalars.lumpT = Date.now() - 23.5 * 3600000
    // Harvesting changes the game balance before its next displayed update.
    h.game.doc.getElementById('lumps').listeners.click = [() => h.game.state.lumps++]
    await lumpTick(h)
    assert.equal(h.game.state.lumps, 101)
    assert.equal(h.game.state.levels[1], 2)

    h.game.state.lumps = 104
    h.game.doc.getElementById('lumpsAmount').innerText = '104'
    await lumpTick(h)
    assert.equal(h.game.state.levels[1], 2, 'unacknowledged spends remain reserved')
    saved.buildings[1].level = 2
    saved.scalars.lumps = 104
    await lumpTick(h)
    assert.equal(h.game.state.levels[1], 3)
    assert.equal(h.game.state.lumps, 101)
})

test('early minigame unlocks may intentionally spend below the reserve', async () => {
    const h = lumpsBoot({ lumps: 1, levels: {} })
    await lumpTick(h)
    assert.equal(h.game.state.lumps, 0)
    assert.equal(h.game.state.levels[7], 1)
})

test('lump confirmation rechecks changed balances, levels, costs and settings', async () => {
    for (const change of ['balance', 'level', 'cost', 'setting', 'prompt']) {
        const h = lumpsBoot({
            askLumps: true,
            delay: 150,
            onPrompt: doc => {
                if (change === 'cost')
                    doc.getElementById('promptContentSpendLump').innerText = 'Spend 3 lumps?'
                if (change === 'prompt') h.game.openCustomizer()
            }
        })
        const spending = lumpTick(h)
        await sleep(40)
        if (change === 'balance') {
            h.game.state.lumps = 101
            h.game.doc.getElementById('lumpsAmount').innerText = '101'
        }
        if (change === 'level') {
            h.game.state.levels[1] = 2
            h.game.levelBadges[1].innerText = 'lvl 2'
        }
        if (change === 'setting') h.A.store.setSetting('lumps', false)
        await spending
        await sleep(180)
        assert.equal(h.game.state.log.filter(s => /^levelled/.test(s)).length, 0, change)
        if (change === 'prompt') assert.ok(h.game.doc.getElementById('promptContentCustomizeYou'))
    }
})

function marketBoot(goods, { hoverRedraw = false, drawn = true, ...more }: Record<string, any> = {}) {
    const h = boot({
        save: fx.save({
            rawCps: 10,
            levels: { 5: 1 },
            amounts: { 5: 10, ...more.amounts },
            minigames: { 5: fx.market({ goods, ...more }) }
        }).raw,
        game: { bank: 1e6 }
    })
    if (drawn) h.game.doc.getElementById('row5').classList.add('onMinigame')
    let ahead = 0
    const now = () => Date.now() + ahead
    h.ctx.Date = class extends Date {
        static now() {
            return now()
        }
    }
    Object.assign(h, { now, advance: ms => (ahead += ms) })
    goods.forEach((good, id) => {
        const row = new El('div', { id: `bankGood-${id}` })
        h.game.doc.body.append(row)
        const add = (suffix, text) => {
            const node = new El('div', { id: `bankGood-${id}${suffix}`, text: String(text) })
            row.append(node)
            return node
        }
        let held = good.stock || 0
        const stock = add('-stock', held)
        add('-stockMax', '/' + (good.capacity || 10))
        add('-val', '$' + good.val)
        const draw = () => {
            stock.innerText = String(held)
        }
        if (hoverRedraw) {
            // The real market only draws changed holdings when its graph is dirty.
            // Start hovered so a repeated mouseover alone cannot request a redraw.
            let hovered = true
            row.addEventListener('mouseout', () => {
                hovered = false
            })
            row.addEventListener('mouseover', () => {
                if (!hovered) setTimeout(draw, good.delay || 25)
                hovered = true
            })
        }
        const execute = (selling, order = 100) => {
            h.game.state.log.push(`attempt ${selling ? 'sell' : 'buy'} ${id}`)
            if (good.refused) return
            const quantity = selling ? -held : Math.min(good.fill ?? order, good.capacity - held)
            held += quantity
            if (hoverRedraw) return
            if (good.delay) setTimeout(draw, good.delay)
            else draw()
        }
        for (const [suffix, order] of Object.entries({ _1: 1, _10: 10, _100: 100, _Max: Infinity })) {
            add(suffix, suffix.slice(1)).addEventListener('click', () => execute(false, order))
        }
        add('_-All', 'All').addEventListener('click', () => execute(true))
    })
    return h
}
const marketTick = h => h.A.registry.get('market').tick()

test('market trades request a holdings redraw before retrying or starting cooldown', async () => {
    for (const selling of [false, true]) {
        const h = marketBoot(
            [{ val: 1, mode: selling ? 4 : 3, stock: selling ? 8 : 0, capacity: 1000 }],
            { hoverRedraw: true }
        )
        await marketTick(h)
        assert.deepEqual(h.game.state.log, [`attempt ${selling ? 'sell' : 'buy'} 0`])
        assert.equal(h.game.doc.getElementById('bankGood-0-stock').innerText, selling ? '0' : '1000')
        await marketTick(h)
        assert.equal(h.game.state.log.length, 1, 'the observed fill starts cooldown')
    }
})

test('full Cereals at 91/91 cannot starve Chocolate at 0/10', async () => {
    const h = marketBoot([
        { val: 1, mode: 3, stock: 91, capacity: 91 },
        { val: 5, mode: 3, stock: 0, capacity: 10 }
    ])
    await marketTick(h)
    assert.deepEqual(h.game.state.log, ['attempt buy 1'])
    assert.equal(h.game.doc.getElementById('bankGood-1-stock').innerText, '10')
    await marketTick(h)
    assert.equal(h.game.state.log.length, 1, 'successful partial fill starts cooldown')
})

test('a zero fill tries the next candidate; zero fills do not start cooldown', async () => {
    const h = marketBoot([
        { val: 1, mode: 3, stock: 0, capacity: 10, refused: true },
        { val: 5, mode: 3, stock: 0, capacity: 10, refused: true }
    ])
    await marketTick(h)
    assert.deepEqual(h.game.state.log, ['attempt buy 0', 'attempt buy 1'])
    await marketTick(h)
    assert.equal(h.game.state.log.length, 4)
    const second = h.game.doc.getElementById('bankGood-1_Max')
    second.listeners.click = [
        () => {
            h.game.doc.getElementById('bankGood-1-stock').innerText = '4'
        }
    ]
    await marketTick(h)
    assert.equal(h.game.state.log.at(-1), 'attempt buy 0')
    const count = h.game.state.log.length
    await marketTick(h)
    assert.equal(h.game.state.log.length, count)
})

test('market retries are bounded and unavailable, unaffordable candidates are filtered', async () => {
    const h = marketBoot(
        Array.from({ length: 8 }, () => ({ val: 1, mode: 3, capacity: 10, refused: true }))
    )
    await marketTick(h)
    assert.equal(h.game.state.log.length, 3)
    h.game.state.log.length = 0
    h.game.state.bank = 0
    h.game.refresh()
    await marketTick(h)
    assert.equal(h.game.state.log.length, 0)
})

test('slow market redraws are verified before the next trade and the cooldown', async () => {
    const h = marketBoot([
        { val: 20, mode: 4, stock: 8, capacity: 10, delay: 180 },
        { val: 5, mode: 3, stock: 0, capacity: 10 }
    ])
    const selling = marketTick(h)
    await sleep(40)
    assert.equal(h.game.state.log.length, 1)
    await selling
    assert.equal(h.game.doc.getElementById('bankGood-0-stock').innerText, '0')
    assert.deepEqual(h.game.state.log, ['attempt sell 0', 'attempt buy 1'])
    await marketTick(h)
    assert.equal(h.game.state.log.length, 2)
})

test('refused sells try another candidate and partial sells start cooldown', async () => {
    const h = marketBoot([
        { val: 20, mode: 4, stock: 8, capacity: 10, refused: true },
        { val: 30, mode: 4, stock: 8, capacity: 10 }
    ])
    const second = h.game.doc.getElementById('bankGood-1_-All')
    second.listeners.click = [
        () => {
            h.game.doc.getElementById('bankGood-1-stock').innerText = '5'
        }
    ]
    await marketTick(h)
    assert.deepEqual(h.game.state.log, ['attempt sell 0'])
    assert.equal(h.game.doc.getElementById('bankGood-1-stock').innerText, '5')
    await marketTick(h)
    assert.equal(h.game.state.log.length, 1)
})

test('user changes while verifying a market fill stop further attempts', async () => {
    const h = marketBoot([
        { val: 1, mode: 3, capacity: 10, refused: true },
        { val: 5, mode: 3, capacity: 10 }
    ])
    const trading = marketTick(h)
    await sleep(40)
    h.A.store.setSetting('marketTrading', false)
    await trading
    assert.equal(h.game.state.log.length, 1)
})

test('one pass trades every good that is due, sales first', async () => {
    const h = marketBoot([
        { val: 5, mode: 1, d: 2, capacity: 10 },
        // where it rests, so there is nothing to gain from it
        { val: 20, mode: 5, d: 0.1, capacity: 10 },
        { val: 5, mode: 3, capacity: 10 },
        { val: 5, mode: 2, d: -1, stock: 4, capacity: 10 },
        { val: 5, mode: 4, stock: 4, capacity: 10 }
    ])
    await marketTick(h)
    assert.deepEqual(h.game.state.log, [
        'attempt sell 4',
        'attempt sell 3',
        'attempt buy 2',
        'attempt buy 0'
    ])
})

test('while the market is not drawn the save is traded on, once per save', async () => {
    const goods = [
        { val: 5, mode: 3, capacity: 900 },
        { val: 5, mode: 4, stock: 40, capacity: 900 },
        // no building of this one was ever owned, so there is nowhere to put it
        { val: 5, mode: 3, capacity: 900 }
    ]
    const h = marketBoot(goods, { drawn: false, amounts: { 2: 400, 3: 400 } })
    const page = (id, text) => (h.game.doc.getElementById(id).innerText = text)
    // what the page said the last time anyone looked
    page('bankGood-0-stockMax', '/11')
    page('bankGood-1-stock', '0')
    const bought = []
    for (const size of ['1', '10', '100', 'Max'])
        h.game.doc
            .getElementById(`bankGood-0_${size}`)
            .addEventListener('click', () => bought.push(size))

    await marketTick(h)
    // room for 675, filled by the hundred
    const orders = ['attempt sell 1', ...Array(6).fill('attempt buy 0')]
    assert.deepEqual(h.game.state.log, orders)
    assert.deepEqual([...new Set(bought)], ['100'], 'never Max, which could take the whole bank')

    h.advance(61000)
    await marketTick(h)
    assert.equal(h.game.state.log.length, 7, 'nothing more until a save shows what came of it')

    h.A.save.stats = () => ({ savedAt: h.now() })
    await marketTick(h)
    assert.deepEqual(h.game.state.log, [...orders, ...orders])
})

test('an order that was not seen going through is not placed again on an older save', async () => {
    const good = { val: 5, mode: 3, capacity: 900, refused: true }
    const h = marketBoot([good], { amounts: { 2: 400 } })
    const panel = h.game.doc.getElementById('row5').classList
    // the panel closes between the click and the redraw
    h.game.doc
        .getElementById('bankGood-0_Max')
        .addEventListener('click', () => panel.remove('onMinigame'))
    await marketTick(h)
    assert.deepEqual(h.game.state.log, ['attempt buy 0'])
    await marketTick(h)
    assert.equal(h.game.state.log.length, 1, 'the save is older than the order')
    h.A.save.stats = () => ({ savedAt: h.now() })
    await marketTick(h)
    assert.ok(h.game.state.log.length > 1, 'placed again once the save is newer')
})

test('no stock is bought while a golden cookie may have started a chain', async () => {
    const h = marketBoot([
        { val: 5, mode: 4, stock: 4, capacity: 10, delay: 100 },
        { val: 5, mode: 3, capacity: 10 }
    ])
    let golden = Date.now()
    h.A.shimmers.lastGoldenAt = () => golden
    await marketTick(h)
    assert.deepEqual(h.game.state.log, [], 'right after the click')

    golden = 0
    const trading = marketTick(h)
    await sleep(20)
    golden = Date.now()
    await trading
    assert.deepEqual(h.game.state.log, ['attempt sell 0'], 'clicked while a sale went through')
})

test('stock takes only what nothing else makes better use of', async () => {
    // a unit is $1, or ten cookies and the overhead of twelve brokers
    const held = async (change: (h) => void) => {
        const h = marketBoot(Array.from({ length: 3 }, () => ({ val: 1, mode: 3, capacity: 500 })))
        h.game.state.bank = 5000
        h.game.refresh()
        change(h)
        await marketTick(h)
        return [0, 1, 2].map(id => Number(h.game.doc.getElementById(`bankGood-${id}-stock`).innerText))
    }
    const cost = stock => stock.reduce((sum, n) => sum + n, 0) * 10 * 1.1
    const lucky = rate => ({ rate, frenzied: 0, cap: 3000, frenzyCap: 3000, baseCps: 1, incomeMult: 1 })

    const all = await held(() => {})
    assert.ok(cost(all) > 4000 && cost(all) <= 5000, String(all))
    assert.ok(all[2] >= all[0], 'the one furthest below its resting price goes first')

    // golden cookies return more on the first 3000 than any stock does
    const rest = await held(h => (h.A.purchase.reserve = () => lucky(1)))
    assert.ok(cost(rest) > 1000 && cost(rest) <= 2000, String(rest))
    // and less than it here
    const beaten = await held(h => (h.A.purchase.reserve = () => lucky(1e-9)))
    assert.deepEqual(beaten, all)

    // the store is about to afford something that pays back in ten seconds
    const saving = seconds => h => (h.A.purchase.next = () => ({ payback: 10, seconds }))
    assert.deepEqual(await held(saving(60)), [0, 0, 0])
    // which is too far off to leave the money lying about for
    assert.deepEqual(await held(saving(36000)), all)
})

for (const witness of ['price', 'productName']) {
    test(`identical-price rebuilds witnessed by ${witness} allow later transactions`, async () => {
        const h = boot({ game: { bank: 5000, crates: [] } })
        const price = h.game.doc.getElementById('product0').querySelector('.price')
        const initial = price.innerText
        const observers = new Set<any>()
        h.ctx.MutationObserver = class {
            [key: string]: any
            constructor(callback) {
                this.callback = callback
            }
            observe() {
                observers.add(this)
            }
            disconnect() {
                observers.delete(this)
            }
        }
        // Model free buildings being bought back: ownership increases while the
        // game's draw writes the same price text. The event handler still buys.
        Object.defineProperty(price, 'innerText', {
            get: () => initial,
            set: () => {
                const records =
                    witness === 'price'
                        ? [{ target: price }]
                        : h.game.doc
                              .querySelectorAll('.product.unlocked .productName')
                              .map(target => ({ target }))
                for (const observer of observers) observer.callback(records)
            }
        })
        for (let i = 0; i < 3; i++) {
            const product = h.A.act.store.unitProducts().find(item => item.index === 0)
            assert.ok(product, 'unit prices remain usable after the previous redraw')
            const result = await h.A.act.store.buy(product, 1, 5000)
            assert.equal(result.bought, true)
            assert.equal(h.game.state.owned[0], i + 1)
        }
        assert.equal(observers.size, 0, 'observers are disconnected after the redraw')
    })
}
