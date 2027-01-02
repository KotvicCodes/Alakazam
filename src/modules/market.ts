// wrapped in an IIFE so its top-level names stay private: all content scripts
// share one scope, so bare top-level declarations across files would collide
export const api = (function () {
    //! Stock Market
    // Every good in the market is secretly in one of six trend modes: stable,
    // rising slowly, falling slowly, rising fast, falling fast, or chaotic. The
    // page never shows which. A player has to infer it from the graph, and mostly
    // guesses wrong.
    //
    // The save records it outright, along with each good's momentum and how many
    // ticks the current mode has left. So the decisions here are not predictions;
    // they are reading the answer, which makes the market reliably profitable.
    // strategy/market.js turns the two into a decision.
    //
    // Trading is on by default. Switch it off and the module keeps watching and
    // reporting its signals to the HUD without touching your money.

    const { simulateClick, hoverOn, hoverOff } = window.Alakazam.safety.input('market')
    const { save, store, registry } = window.Alakazam
    const {
        signalFor,
        promise,
        returnRate,
        openings,
        brokerGain,
        orderFor,
        overheadOf,
        capacityOf,
        officeDue,
        brokersAllowed,
        HELD_S
    } = window.Alakazam.strategy.market
    const { reserve } = window.Alakazam.strategy

    const INTERVAL_MS = 15000

    // the market advances once a minute, so acting more often than that just
    // repeats the same decision against the same prices
    const TRADE_COOLDOWN_MS = 60000

    //* Goods
    // id order is positional and matches the buildings from Farm upwards
    const GOODS = [
        'Cereals',
        'Chocolate',
        'Butter',
        'Sugar',
        'Nuts',
        'Salt',
        'Vanilla',
        'Eggs',
        'Cinnamon',
        'Cream',
        'Jam',
        'White chocolate',
        'Honey',
        'Cookies',
        'Recipes',
        'Subsidiaries',
        'Publicists',
        'You'
    ]

    const MODES = ['stable', 'slow rise', 'slow fall', 'fast rise', 'fast fall', 'chaotic']

    const CURSOR = 0
    const GRANDMA = 1
    const BANK = 5
    // the goods follow the buildings from the farm upwards
    const FIRST_BUILDING = 2

    let lastTradeAt = 0
    // when an order was last placed, whether or not it was seen going through
    let lastOrderAt = 0
    // how many orders may come to nothing before the pass is given up
    const MAX_REFUSALS = 3
    // whether the last pass had orders refused and got nothing through
    let stuck = false
    const { firstNumberIn } = window.Alakazam.parse

    // off the page while it is up to date, and otherwise off the save
    const drawn = () => window.Alakazam.live.minigameDrawn(BANK)

    function number(id) {
        const node = document.getElementById(id)
        return node ? firstNumberIn(node.innerText) : NaN
    }

    function holdings(id) {
        return number(`bankGood-${id}-stock`)
    }

    //* restingValue
    // every good drifts toward this price, and the bank's sugar lump level raises
    // it. buying well under it is buying something that is likely to come back up.
    function restingValue(id, bankLevel) {
        return 10 * (id + 1) + Math.max(1, bankLevel) - 1
    }

    //! State

    function state() {
        const market = save.minigame('market')
        const bank = save.building(BANK)
        if (!market || !bank || bank.level < 1) return null

        const overhead = overheadOf(market.brokers)
        const live = drawn()
        const goods = market.goods.map(good => {
            const stock = live ? holdings(good.id) : NaN
            const current = {
                ...good,
                stock: Number.isFinite(stock) ? stock : good.stock,
                resting: restingValue(good.id, bank.level)
            }
            return {
                ...current,
                name: GOODS[good.id] || `good ${good.id}`,
                modeName: MODES[good.mode] || 'unknown',
                signal: signalFor(current, overhead),
                promise: promise(current, overhead)
            }
        })

        return {
            unlocked: true,
            officeLevel: market.officeLevel,
            brokers: market.brokers,
            profit: market.profit,
            overhead,
            goods,
            drawn: live,
            trading: store.setting('marketTrading') === true
        }
    }

    function usable(id) {
        const button = document.getElementById(id)
        const off =
            !button ||
            button.style.display === 'none' ||
            button.classList.contains('bankButtonOff') ||
            button.classList.contains('disabled')
        return off ? null : button
    }

    //! Offices & Brokers

    //* onOffer
    // A button the game would answer to. Its marks say so while the market is drawn. While
    // it is not, `due` says so from the save, and the game checks again on the click. What
    // came of a click is only known once there is a later save.
    const pressedAt = {}

    function onOffer(id, due) {
        if (drawn()) return usable(id)
        const market = save.minigame('market')
        if (!market || !((save.stats().savedAt || 0) > (pressedAt[id] || 0))) return null
        return due(market) ? document.getElementById(id) : null
    }

    function press(button) {
        simulateClick(button)
        pressedAt[button.id] = Date.now()
    }

    function nextOffice() {
        return onOffer('bankOfficeUpgrade', ({ officeLevel }) => {
            const cursors = save.building(CURSOR)
            return !!cursors && officeDue(cursors, officeLevel)
        })
    }

    function nextBroker() {
        return onOffer('bankBrokersBuy', ({ brokers }) => {
            const grandmas = save.building(GRANDMA)
            return !!grandmas && brokers < brokersAllowed(grandmas)
        })
    }

    //* upgradeOffice
    // cursor levels 2, 4, 8, 10 and 12 unlock the five office tiers, which expand
    // warehouse capacity, reveal the three loan slots, and award Pyramid scheme at
    // the Palace of Greed
    function upgradeOffice(lease) {
        const button = nextOffice()
        if (!button || (lease && !lease.valid())) return false
        press(button)
        console.log('Alakazam: upgraded stock market office')
        return true
    }

    function brokerTooltipCost(tip) {
        const brokerTip = document.getElementById('tooltipMarketBrokers')
        if (brokerTip) {
            const tags = brokerTip.querySelectorAll<HTMLElement>('.hasTinyCookie')
            if (tags.length) {
                const cost = firstNumberIn(tags[tags.length - 1].innerText)
                if (Number.isFinite(cost)) return cost
            }
        }
        const raw = `${tip?.text || ''}\n${document.getElementById('tooltip')?.innerHTML || ''}`
        const match = raw.match(/cost you\s+(?:<[^>]*>\s*)*([^<\n]+)/i)
        if (match) {
            const cost = firstNumberIn(match[1])
            if (Number.isFinite(cost)) return cost
        }
        if (Number.isFinite(tip?.price) && /broker/i.test(`${tip?.name || ''} ${raw}`)) {
            return tip.price
        }
        return NaN
    }

    //* hireBroker
    // each broker takes 5% off trading overhead multiplicatively and costs 20
    // minutes of highest raw CpS. One is hired when that is small change, or when what it
    // saves on the stock that is being turned over beats every other use of the money.
    function worthHiring(cost) {
        const { cookies } = window.Alakazam.live.readGlobals()
        if (cost <= cookies * 0.1) return true
        const s = state()
        if (!s || cost > spendable()) return false
        const invested = s.goods.reduce((sum, g) => sum + g.stock * g.value, 0)
        const gain = brokerGain(invested, s.overhead, rawCps())
        const model = window.Alakazam.purchase.reserve() || reserve.empty(1)
        return gain > 0 && reserve.worthSpending(model, spendable(), cost, gain, outlook())
    }

    function rawCps() {
        const { scalars } = save.get()
        return scalars?.trusted ? scalars.cookiesPsRawHighest : NaN
    }

    async function hireBroker(lease) {
        const button = nextBroker()
        if (!button || (lease && !lease.valid())) return false
        const globals = window.Alakazam.live.readGlobals()
        const liveCps =
            !window.Alakazam.live.hasProductionBuff() && Number.isFinite(globals.cps) ? globals.cps : 0
        const baseCost = Math.max(rawCps(), liveCps) * 1200
        if (!Number.isFinite(baseCost) || baseCost < 0 || !worthHiring(baseCost)) return false
        const brokers = document.getElementById('bankBrokers')
        const ctx = lease?.ctx || window.Alakazam.safety.scope('market')
        const tip = await window.Alakazam.catalog.readTooltip(brokers || button, ctx)
        if (!tip || (lease && !lease.valid())) return false
        const tooltipCost = brokerTooltipCost(tip)
        if (
            brokers &&
            (brokers.getAttribute('onmouseover') || brokers.getAttribute('onMouseOver')) &&
            !Number.isFinite(tooltipCost)
        )
            return false
        const cost = Number.isFinite(tooltipCost) ? Math.max(baseCost, tooltipCost) : baseCost
        if (!nextBroker() || !worthHiring(cost)) return false
        press(button)
        console.log('Alakazam: hired stock market broker')
        return true
    }

    //! Trading

    //* spendable
    // what turning the golden switch off again costs is spoken for
    function spendable() {
        const { live, goldenSwitch } = window.Alakazam
        return live.readGlobals().cookies - goldenSwitch.holding()
    }

    //* figures
    // what is held of a good, what it goes for and how much more there is room for: from
    // the page while it is drawn, and otherwise from the save, up to a minute behind
    function figures(good, s) {
        const { id } = good
        if (s.drawn) {
            const stock = holdings(id)
            const room = number(`bankGood-${id}-stockMax`) - stock
            return { stock, value: number(`bankGood-${id}-val`), room }
        }
        const building = save.building(id + FIRST_BUILDING)
        const room = (building ? capacityOf(building, s.officeLevel) : 0) - good.stock
        return { stock: good.stock, value: good.value, room }
    }

    //* candidate
    // the button for a trade that can go through right now, and what it would cost
    function candidate(good, selling, s, budget) {
        const { stock, value, room } = figures(good, s)
        if (!Number.isFinite(stock)) return null
        if (selling) {
            const button = usable(`bankGood-${good.id}_-All`)
            return button && stock > 0 ? { button, stock, times: 1, cost: 0 } : null
        }
        const unitCost = value * rawCps() * (1 + s.overhead)
        const order = orderFor(room, unitCost, Math.min(budget, spendable()), s.drawn)
        const button = order && usable(`bankGood-${good.id}_${order.button}`)
        if (!button) return null
        return { button, stock, times: order.times, cost: order.count * order.times * unitCost }
    }

    //* outlook
    // what the market could do with the bank, for whoever else wants to spend it. Nothing
    // while it is not trading: money kept for it then would be kept for no one.
    const OUTLOOK_MS = 5000
    let looked = { at: 0, open: [] }

    function outlook() {
        const now = Date.now()
        if (now - looked.at < OUTLOOK_MS) return looked.open
        const s = store.setting('enabled') && !stuck && settled() ? state() : null
        const goods = s?.trading ? s.goods.map(good => ({ ...good, ...figures(good, s) })) : []
        looked = { at: now, open: openings(goods, s?.overhead, rawCps()) }
        return looked.open
    }

    // whether the run goes on
    function settled() {
        const phase = window.__alakazam?.ascend?.phase
        return !phase || phase === 'watching'
    }

    //* budgetFor
    // What an order with this return may cost: what is left of the bank once golden cookies
    // have what they make better use of. Nothing while the store is about to have the price
    // of something that returns more, as the money would not be back in time.
    function budgetFor(rate, money, model) {
        const next = window.Alakazam.purchase.next()
        if (next && 1 / next.payback > rate && next.seconds < HELD_S / 2) return 0
        return money - reserve.kept(model, rate)
    }

    //* trade
    // Everything that is due in one pass: prices only move once a minute, and by then the
    // next good may have turned. Sales go first, since they pay for what is bought.
    //
    // While the market is not drawn an order cannot be seen going through. It counts as
    // done, and nothing more is traded until a later save shows what came of it.
    async function trade(s, lease) {
        if (!s.drawn && !((save.stats().savedAt || 0) > lastOrderAt)) return false
        const sells = s.goods
            .filter(g => /sell/.test(g.signal))
            .sort((a, b) => (a.signal === 'strong sell' ? 0 : 1) - (b.signal === 'strong sell' ? 0 : 1))
        // what earns the most per cookie goes first
        const buys = s.goods.filter(g => /buy/.test(g.signal)).sort((a, b) => b.promise - a.promise)
        let refusals = 0
        let traded = false
        let money = null
        const model = window.Alakazam.purchase.reserve()
        for (const good of sells.concat(buys)) {
            // the page and the save are not to be mixed up within one pass
            if (!lease.valid() || refusals >= MAX_REFUSALS || drawn() !== s.drawn) break
            const selling = /sell/.test(good.signal)
            // a golden cookie may have been clicked while an order was going through
            if (!selling && window.Alakazam.shimmers.chainPossible()) break
            // the counter on the page takes a moment to come down after an order
            if (!selling) money = Math.min(money ?? Infinity, spendable())
            // reread holdings, capacity and funds after every preceding wait
            const budget = selling ? 0 : budgetFor(returnRate(good, s.overhead), money, model)
            const executable = candidate(good, selling, s, budget)
            if (!executable) continue
            lastOrderAt = Date.now()
            for (let i = 0; i < executable.times; i++) simulateClick(executable.button)
            if (!s.drawn) {
                traded = true
                if (!selling) money -= executable.cost
                lastTradeAt = Date.now()
                console.log(`Alakazam: ordered to ${selling ? 'sell' : 'buy'} ${good.name}`)
                continue
            }
            // Trading changes internal holdings without dirtying the market graph.
            // Enter the row again to request its normal DOM redraw, including when
            // the pointer was already over this good before the trade.
            const row = document.getElementById(`bankGood-${good.id}`) || executable.button
            hoverOff(row)
            hoverOn(row)
            const executed = () => {
                const current = holdings(good.id)
                return selling ? current < executable.stock : current > executable.stock
            }
            let filled
            try {
                filled = await window.Alakazam.transactions.until(lease, executed)
            } finally {
                hoverOff(row)
            }
            if (!filled && !executed()) {
                refusals++
                continue
            }
            traded = true
            if (!selling) money -= executable.cost
            lastTradeAt = Date.now()
            console.log(`Alakazam: ${selling ? 'sold' : 'bought'} ${good.name}`)
        }
        stuck = refusals > 0 && !traded
        looked.at = 0
        return traded
    }

    async function tick() {
        const s = state()
        if (!s) return

        const notable = s.goods
            .filter(g => g.signal !== 'hold')
            .map(g => `${g.name} ${g.signal} @${g.value.toFixed(1)}`)

        window.__alakazam.market = {
            office: s.officeLevel,
            brokers: s.brokers,
            overhead: `${(s.overhead * 100).toFixed(1)}%`,
            profit: s.profit,
            trading: s.trading,
            signals: notable
        }

        if (!s.trading) return
        const { chainPossible } = window.Alakazam.shimmers
        if (chainPossible()) return
        const lease = window.Alakazam.transactions.acquire('marketTrading')
        if (!lease) return
        try {
            if (!window.__alakazam?.ascend?.phase || window.__alakazam.ascend.phase === 'watching') {
                upgradeOffice(lease)
                await hireBroker(lease)
            }
            if (Date.now() - lastTradeAt < TRADE_COOLDOWN_MS) return
            await trade(s, lease)
        } finally {
            lease.release()
        }
    }

    // gated on its own setting, which defaults to off: see the header
    registry.register({ name: 'market', interval: INTERVAL_MS, setting: 'marketTrading', tick })

    // the advisory half runs even with trading off, so it registers separately
    registry.register({
        name: 'marketWatch',
        interval: INTERVAL_MS,
        setting: 'enabled',
        tick() {
            if (store.setting('marketTrading') === true) return
            const s = state()
            if (!s) return
            window.__alakazam.market = {
                office: s.officeLevel,
                brokers: s.brokers,
                profit: s.profit,
                trading: false,
                signals: s.goods.filter(g => g.signal !== 'hold').map(g => `${g.name} ${g.signal}`)
            }
        }
    })

    return {
        state,
        signalFor,
        restingValue,
        outlook,
        upgradeOffice,
        hireBroker,
        GOODS,
        MODES
    }
})()
window.Alakazam.market = api
