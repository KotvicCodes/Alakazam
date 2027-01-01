// wrapped in an IIFE so its top-level names stay private: all content scripts
// share one scope, so bare top-level declarations across files would collide
export const api = (function () {
    //! Golden Switch
    // While it is on, no golden cookies come and production is half as high again, or
    // more with Residual luck. Clicks follow production, so a Click frenzy gains the
    // same share, and that is when it pays: an hour of production buys it, another
    // hour gets the golden cookies back, and a good combo earns hundreds.
    //
    // Pure functions over the save and the measured income.

    // stable upgrade ids from Cookie Clicker 2.058
    const OFF = 331 // "Golden switch [off]" is the crate that turns it on
    const ON = 332
    const GET_LUCKY = 86
    const RESIDUAL_LUCK = 365
    // each of these is worth another ten percent under Residual luck
    const LUCK = [52, 53, GET_LUCKY, 222, 282, 283, 284, 411, 412, 413]

    const BONUS = 0.5
    const LUCK_BONUS = 0.1
    const PRICE_S = 3600

    // what the game grants before anything makes it longer
    const CLICKS_S = { 'click frenzy': 13, dragonflight: 10 }
    // everything else that speeds up the bank, for as long as it lasts
    const RATE_S = {
        ...CLICKS_S,
        frenzy: 77,
        'elder frenzy': 6,
        'dragon harvest': 60,
        'cookie storm': 7,
        'cursed finger': 10
    }
    const BUILDING_S = 30
    // and what Get lucky does not make any longer
    const FIXED_S = {
        devastation: 10,
        'sugar frenzy': 3600,
        'loan 1': 2 * 3600,
        'loan 2': 40,
        'loan 3': 48 * 3600
    }

    // what it earns has to cover the price this many times over: the buff may be cut
    // short, and a smaller bank makes the next Lucky smaller
    const MARGIN = 1.5

    const has = (upgrades, id) => !!upgrades?.[id]?.bought

    //* bonusOf
    // the share the switch adds to production on this save
    function bonusOf(upgrades) {
        if (!has(upgrades, RESIDUAL_LUCK)) return BONUS
        return BONUS + LUCK_BONUS * LUCK.filter(id => has(upgrades, id)).length
    }

    //* lasts
    // seconds a buff runs for at the least, or NaN when its end makes nothing slower
    function lasts({ key, production }, upgrades) {
        const lucky = has(upgrades, GET_LUCKY) ? 2 : 1
        return FIXED_S[key] ?? (RATE_S[key] ?? (production ? BUILDING_S : NaN)) * lucky
    }

    //* secondsLeft
    // How long the bank keeps filling as fast as it does now, at the least, or 0 when
    // clicks are not multiplied. What is measured is every buff together, so the one that
    // ends first decides, whether it is about clicks or not.
    function secondsLeft(buffs, upgrades) {
        if (!buffs.some(b => CLICKS_S[b.key])) return 0
        return Math.min(
            ...buffs.map(b => lasts(b, upgrades) * (1 - b.progress)).filter(left => !Number.isNaN(left))
        )
    }

    //* rateOf
    // Income per second out of how the bank moved lately. The counter on the page runs
    // up to a lump sum over a few frames, so a Lucky can lift two samples far above the
    // rest, and anything bought lowers one. The third best is neither, once there are as
    // many as this. Before that it may be the one that was lowered.
    const SAMPLES = 5

    function rateOf(samples) {
        const recent = samples.slice(-SAMPLES)
        return recent.length < 3 ? 0 : Math.max(0, recent.sort((a, b) => b - a)[2])
    }

    //* weigh
    // `rate` is everything coming in right now, `cps` the production in it, which sets
    // the price, and `baseCps` the production once the buffs are gone, which sets the
    // price of the way back.
    function weigh({ rate, cps, baseCps, seconds, bonus }) {
        const gain = rate * seconds * bonus
        const cost = PRICE_S * (cps + baseCps * (1 + bonus))
        return { gain, cost, worth: cost > 0 && gain >= MARGIN * cost }
    }

    return { OFF, ON, PRICE_S, SAMPLES, bonusOf, secondsLeft, rateOf, weigh }
})()
window.Alakazam.strategy.goldenSwitch = api
