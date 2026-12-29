// wrapped in an IIFE so its top-level names stay private: all content scripts
// share one scope, so bare top-level declarations across files would collide
export const api = (function () {
    //! Seasons
    // Four of the five seasons hide a set of upgrades worth one or two percent of
    // production each, and the only way to them is to be in the season while they
    // drop. With the heavenly upgrade "Season switcher" any season can be started
    // at will, for a minute of production that grows by half with every switch.
    //
    // The order follows from how long a visit takes. Hearts unlock on the spot.
    // Christmas has Santa, who only wants cookies, and reindeer, who come every few
    // minutes. Eggs drop from one golden cookie in ten and take hours. Halloween's
    // cookies fall out of wrinklers, so it waits for a run that has them.
    //
    // With nothing left to find, Christmas is the season to live in: every reindeer
    // is worth a minute of production.
    //
    // Pure functions over the save.

    const { SEASONS, HEART_PRICES, HEART_UNLOCK_SHARE, SANTA_MAX } = window.Alakazam.data.seasons

    const ORDER = ['valentines', 'christmas', 'easter', 'halloween']
    const HOME = 'christmas'

    // what a switch may cost, in seconds of production. A season lasts a day and its
    // drops the rest of the run, so an hour is still a fair price. The eleventh
    // switch of a run is the last one under it.
    const MAX_COST_S = 60 * 60
    const SWITCH_BASE = 1e9
    const SWITCH_S = 60
    const SWITCH_GROWTH = 1.5

    // the first Santa levels cost next to nothing, and each one is a present
    const SANTA_BANK_SHARE = 0.05

    const HEART_BANK_FACTOR = 10

    //* switchCost
    function switchCost(seasonUses, cps) {
        const seconds = SWITCH_S * SWITCH_GROWTH ** Math.max(0, seasonUses || 0)
        return { seconds, cookies: SWITCH_BASE + seconds * Math.max(0, cps || 0) }
    }

    //* santaCost
    // the price of the next level. Only he knows how to count like this.
    function santaCost(level) {
        return level >= SANTA_MAX ? Infinity : (level + 1) ** (level + 1)
    }

    function santaAffordable(level, bank) {
        return santaCost(level) <= bank * SANTA_BANK_SHARE
    }

    //* missing
    // how many things a season still has to give right now
    function missing(season, s) {
        const { drops } = SEASONS[season]
        const locked = drops.filter(id => !s.upgrades[id]?.unlocked && !s.upgrades[id]?.bought).length
        switch (season) {
            case 'valentines': {
                const next = drops.findIndex(id => !s.upgrades[id]?.bought)
                if (next === -1) return 0
                // Only the next one appears, and only once this one is bought. The
                // bank has to make light of the price, or the purchase could be put
                // off and the visit would never end.
                return s.earned >= HEART_PRICES[next] * HEART_UNLOCK_SHARE &&
                    s.bank >= HEART_PRICES[next] * HEART_BANK_FACTOR
                    ? drops.length - next
                    : 0
            }
            case 'christmas':
                return (s.golden ? locked : 0) + (santaAffordable(s.santaLevel, s.bank) ? 1 : 0)
            case 'easter':
                return s.golden ? locked : 0
            case 'halloween':
                return s.wrinklers ? locked : 0
            default:
                return 0
        }
    }

    //* choose
    // where to go next, or null to stay. `available` says which biscuits are on
    // sale and `cps` prices them.
    function choose(s) {
        const here = s.season in SEASONS ? s.season : ''
        if (here && missing(here, s) > 0) return null
        const cost = switchCost(s.seasonUses, s.cps)
        if (cost.seconds > MAX_COST_S || cost.cookies > s.bank * 0.5) return null
        const next = ORDER.find(name => name !== here && s.available[name] && missing(name, s) > 0)
        if (next) return { season: next, why: `${missing(next, s)} left to find` }
        if (here !== HOME && s.available[HOME] && s.golden)
            return { season: HOME, why: 'for its reindeer' }
        return null
    }

    return { choose, missing, switchCost, santaCost, santaAffordable, ORDER, HOME, MAX_COST_S }
})()
window.Alakazam.strategy.seasons = api
