// wrapped in an IIFE so its top-level names stay private: all content scripts
// share one scope, so bare top-level declarations across files would collide
export const api = (function () {
    //! Bank Reserve
    // Cookies in the bank are not idle. Lucky, the most common golden cookie, pays
    // fifteen percent of the bank, capped at fifteen minutes of production. A bank
    // that is always spent down to nothing turns every one of them into thirteen
    // cookies.
    //
    // The usual advice is a flat rule: always keep 6000 seconds of CpS. That is
    // right late in a run and badly wrong early in one, when the same cookies would
    // buy buildings that pay for themselves in two minutes. So this does not keep a
    // fixed amount back. It prices the bank the way everything else is priced, by
    // what a cookie earns per second where it is:
    //
    //   one banked cookie = 0.15 * P(Lucky) / seconds between golden cookies
    //
    // up to the cap, and nothing past it. A purchase is worth it when the production
    // it adds beats the golden cookie income its price was earning. Early on every
    // purchase wins easily. Later the reserve fills up by itself, and once it is
    // full the surplus is free to spend again.
    //
    // Pure functions over the save and the measured rates; nothing here reads the
    // DOM or clicks anything.

    // stable upgrade ids from Cookie Clicker 2.058
    const LUCKY_DAY = 52
    const SERENDIPITY = 53
    const GET_LUCKY = 86
    const GOLDEN_GOOSE_EGG = 222
    const HEAVENLY_LUCK = 282
    // while "Golden switch [off]" is owned, golden cookies do not spawn at all
    const GOLDEN_SWITCH_OFF = 331

    // Lucky pays min(15% of the bank, 900s of CpS), so its cap is reached at 6000s
    const LUCKY_SHARE = 0.15
    const LUCKY_CAP_S = 6000
    // a Frenzy multiplies CpS by seven, and the cap with it
    const FRENZY_MULT = 7
    const FRENZY_S = 77

    // An ordinary golden cookie rolls between Frenzy and Lucky plus a few rarer
    // effects, and is pushed off repeating itself four times in five. Over a long
    // run that settles a little under half.
    const P_LUCKY = 0.45
    // a wrath cookie offers Lucky as one of three, with Ruin (5% of the bank) as
    // another, so the bank is worth less while they are the ones appearing
    const WRATH_NET = (0.15 - 0.05) / 3
    // how often a golden cookie comes up wrath at each grandmapocalypse stage
    const WRATH_SHARE = [0, 1 / 3, 2 / 3, 1]
    // the chance that the cookie before a Lucky was the Frenzy it lands in
    const FRENZY_BEFORE_LUCKY = 0.8

    // golden cookies appear between five and fifteen minutes apart before upgrades
    const MIN_S = 300
    const MAX_S = 900
    const FPS = 30

    // an upgrade whose tooltip could not be turned into a number is assumed to be
    // worth this share of production, for this comparison only. It never decides
    // whether an upgrade is bought, only whether it waits for the reserve first.
    const UNMEASURED_GAIN = 0.05

    //* spawnScale
    // the game spawns with probability ((t - min) / (max - min))^5 every frame. The
    // chance of still waiting after a fraction x of that span is exp(-frames*x^6/6),
    // so the wait is concentrated around this fraction of it.
    function spawnScale(spanSeconds) {
        return Math.pow(6 / (spanSeconds * FPS), 1 / 6)
    }

    //* arrivesWithin
    // the chance the next golden cookie shows up inside `seconds`
    function arrivesWithin(seconds, mod) {
        const min = MIN_S * mod
        const span = (MAX_S - MIN_S) * mod
        if (seconds <= min) return 0
        const x = Math.min(1, (seconds - min) / span)
        return 1 - Math.exp((-span * FPS * Math.pow(x, 6)) / 6)
    }

    //* intervalFor
    // the average wait for a golden cookie. 0.928 is gamma(7/6), the mean of that spawn
    // distribution over its scale
    function intervalFor(mod) {
        const span = (MAX_S - MIN_S) * mod
        return MIN_S * mod + span * Math.min(1, 0.928 * spawnScale(span))
    }

    //! Golden cookie upgrades
    // what an average golden cookie pays in seconds of production: a Frenzy adds six times
    // production for 77 seconds to just under half of them, and a Lucky fifteen percent of
    // the bank. The rarer effects are left out, so this is on the low side.
    const P_FRENZY = 0.45
    // what Lucky day, Serendipity and Golden goose egg multiply the wait by
    const SOONER = { [LUCKY_DAY]: 0.5, [SERENDIPITY]: 0.5, [GOLDEN_GOOSE_EGG]: 0.95 }

    //* goldenGain
    // cookies per second one of them adds, or NaN when it is none of them or nobody is
    // clicking golden cookies. `income` is what production and clicks make together.
    function goldenGain(id, m, income, bank) {
        if (!m || !(income > 0)) return NaN
        const frenzy =
            P_FRENZY * (1 - m.wrath) * (FRENZY_MULT - 1) * FRENZY_S * (m.long ? 2 : 1) * income
        if (id === GET_LUCKY) return frenzy / m.interval
        if (!SOONER[id]) return NaN
        const click = frenzy + earning(m, bank) * m.interval
        return click / intervalFor(m.mod * SOONER[id]) - click / m.interval
    }

    //* model
    // what golden cookies are worth to the bank on this save. Null when there is
    // nothing to reserve for, which leaves the engine spending as it always has.
    function model({
        upgrades,
        elderWrath = 0,
        baseCps,
        incomeMult = 1,
        goldensOff
    }: Record<string, any>) {
        if (!Array.isArray(upgrades) || !(baseCps > 0)) return null
        const has = id => !!(upgrades[id] && upgrades[id].bought)
        // the save is up to a minute behind the switch
        if (goldensOff ?? has(GOLDEN_SWITCH_OFF)) return null

        const mod =
            (has(LUCKY_DAY) ? 0.5 : 1) *
            (has(SERENDIPITY) ? 0.5 : 1) *
            (has(GOLDEN_GOOSE_EGG) ? 0.95 : 1) *
            (has(HEAVENLY_LUCK) ? 0.95 : 1)
        const interval = intervalFor(mod)

        const wrath = WRATH_SHARE[Math.max(0, Math.min(3, Math.floor(elderWrath) || 0))]
        const perClick = P_LUCKY * LUCKY_SHARE * (1 - wrath) + WRATH_NET * wrath
        // wrath cookies carry no Frenzy, so they weaken this as well
        const frenzied =
            FRENZY_BEFORE_LUCKY * (1 - wrath) * arrivesWithin(FRENZY_S * (has(GET_LUCKY) ? 2 : 1), mod)

        return {
            mod,
            interval,
            wrath,
            long: has(GET_LUCKY),
            // cookies per second earned by one banked cookie below the first cap
            rate: perClick / interval,
            // and what is left of that between the first cap and the Frenzy one
            frenzied,
            cap: LUCKY_CAP_S * baseCps,
            frenzyCap: LUCKY_CAP_S * FRENZY_MULT * baseCps,
            baseCps,
            // production also feeds Frenzies and Luckies, so a cookie per second
            // added is worth a little more than a cookie per second
            incomeMult: Math.min(10, Math.max(1, Number.isFinite(incomeMult) ? incomeMult : 1))
        }
    }

    //* earning
    // golden cookie income per second that a bank of this size supports
    function earning(m, bank) {
        const first = Math.min(Math.max(0, bank), m.cap)
        const second = Math.min(Math.max(0, bank - m.cap), m.frenzyCap - m.cap)
        return m.rate * (first + second * m.frenzied)
    }

    //* uses
    // What else the bank can be for, the best return per cookie first. `stock` is what the
    // market has to offer: see strategy/market.js
    function uses(m, stock = []) {
        return [
            { rate: m.rate, size: m.cap },
            { rate: m.rate * m.frenzied, size: m.frenzyCap - m.cap },
            ...stock
        ]
            .filter(use => use.rate > 0 && use.size > 0)
            .sort((a, b) => b.rate - a.rate)
    }

    //* bankWorth
    // what the bank brings in per second with every cookie where it earns the most
    function bankWorth(m, bank, stock = []) {
        let left = Math.max(0, bank)
        let worth = 0
        for (const { rate, size } of uses(m, stock)) {
            const put = Math.min(left, size)
            worth += put * rate
            left -= put
        }
        return worth
    }

    //* holdCost
    // the income given up by spending `price` out of `bank`
    function holdCost(m, bank, price, stock = []) {
        if (!m) return 0
        return bankWorth(m, bank, stock) - bankWorth(m, bank - price, stock)
    }

    //* kept
    // how much of the bank golden cookies make better use of than something that returns
    // `rate` a second on every cookie
    function kept(m, rate) {
        if (!m) return 0
        return uses(m).reduce((sum, use) => sum + (use.rate > rate ? use.size : 0), 0)
    }

    //* empty
    // stands in for the model when golden cookies have no use for the bank
    function empty(baseCps) {
        return { rate: 0, frenzied: 0, cap: 0, frenzyCap: 0, baseCps, incomeMult: 1 }
    }

    //* worthSpending
    // whether adding `deltaCps` beats leaving `price` in the bank
    function worthSpending(m, bank, price, deltaCps, stock = []) {
        if (!m) return true
        const cost = holdCost(m, bank, price, stock)
        if (!(cost > 0)) return true
        const gain = Number.isFinite(deltaCps) && deltaCps > 0 ? deltaCps : UNMEASURED_GAIN * m.baseCps
        return gain * m.incomeMult >= cost
    }

    //* assumedGain
    // the production figure to use for an upgrade nothing could be read off
    function assumedGain(m) {
        return UNMEASURED_GAIN * m.baseCps
    }

    return {
        model,
        earning,
        holdCost,
        kept,
        empty,
        goldenGain,
        worthSpending,
        assumedGain,
        arrivesWithin,
        LUCKY_CAP_S
    }
})()
window.Alakazam.strategy.reserve = api
