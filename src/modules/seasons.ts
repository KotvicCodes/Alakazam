// wrapped in an IIFE so its top-level names stay private: all content scripts
// share one scope, so bare top-level declarations across files would collide
export const api = (function () {
    //! Seasons
    // Walks through the seasons for the upgrades hidden in them and trains Santa.
    // Which season and when is decided in strategy/seasons.js; this reads the page,
    // and clicks.
    //
    // The drops themselves need nothing from here: golden cookies, reindeer and
    // wrinklers are taken by their own modules, and what they drop is an ordinary
    // upgrade that the purchase module buys.

    const { save, store, registry, live, buffs, act, safety } = window.Alakazam
    const { SEASONS, FESTIVE_HAT, SANTA_MAX } = window.Alakazam.data.seasons
    const strategy = window.Alakazam.strategy.seasons

    const INTERVAL_MS = 5000
    // a visit to Santa stops the big cookie for about a second, so a level he
    // could not take is not tried again right away
    const SANTA_RETRY_MS = 60000

    let actedAt = 0
    let santaRetryAt = 0
    let switches = 0

    //* biscuit
    // The switch that starts a season, or null when it is not on offer. A season
    // that is running keeps its biscuit in the same place with a timer on it, and
    // clicking that one ends the season for nothing.
    function biscuit(name) {
        const crate = document.querySelector<HTMLElement>(
            `#toggleUpgrades .crate.upgrade[data-id="${SEASONS[name].trigger}"]`
        )
        if (!crate || !crate.classList.contains('enabled') || crate.querySelector('.pieTimer'))
            return null
        return crate
    }

    function state() {
        const s = save.get()
        if (!s.ok || !s.scalars || !Array.isArray(s.upgrades) || !save.trusted()) return null
        const { cookies, cps } = live.readGlobals()
        return {
            season: s.scalars.season || '',
            seasonUses: s.scalars.seasonUses,
            santaLevel: s.scalars.santaLevel || 0,
            hat: !!s.upgrades[FESTIVE_HAT]?.bought,
            earned: s.scalars.cookiesEarned,
            upgrades: s.upgrades,
            bank: cookies,
            cps,
            golden: store.moduleEnabled('shimmers'),
            wrinklers: s.scalars.elderWrath > 0 && store.moduleEnabled('wrinklers'),
            available: Object.fromEntries(Object.keys(SEASONS).map(name => [name, !!biscuit(name)]))
        }
    }

    function wait(ms) {
        return safety.wait('seasons', ms)
    }

    //* trainSanta
    async function trainSanta(s) {
        const release = safety.isolate('seasons')
        if (!release) return 0
        const ctx = safety.scope('seasons')
        let gained = 0
        try {
            try {
                // the visit can be called off while the panel is still opening
                if (!(await act.santa.open(ctx, wait))) return 0
                let at = act.santa.level()
                while (at < SANTA_MAX && strategy.santaAffordable(at, live.readGlobals().cookies)) {
                    if (!(await act.santa.evolve(ctx, wait))) break
                    at++
                    gained++
                }
            } finally {
                await ctx.cleanup(() => act.santa.close(ctx, ms => new Promise(r => setTimeout(r, ms))))
            }
        } finally {
            release()
        }
        return gained
    }

    async function tick() {
        const s = state()
        if (!s) return
        window.__alakazam.seasons = {
            season: s.season,
            santa: s.hat ? s.santaLevel : null,
            missing: s.season in SEASONS ? strategy.missing(s.season, s) : 0,
            switches
        }
        // everything below is decided on the save, so let it catch up with what was
        // done last
        if ((save.stats().savedAt || 0) <= actedAt) return
        const phase = window.__alakazam.ascend?.phase
        if (phase && phase !== 'watching') return
        // neither is worth a second of a combo
        if (buffs.blocksAscension() || document.hidden) return

        if (s.hat && s.santaLevel < SANTA_MAX && Date.now() >= santaRetryAt) {
            if (strategy.santaAffordable(s.santaLevel, s.bank)) {
                const gained = await trainSanta(s)
                if (gained > 0) {
                    actedAt = Date.now()
                    console.log(`Alakazam: Santa grew ${gained} level(s)`)
                    return
                }
                santaRetryAt = Date.now() + SANTA_RETRY_MS
            }
        }

        const next = strategy.choose(s)
        const crate = next && biscuit(next.season)
        if (!crate) return
        safety.scope('seasons').input('simulateClick', crate)
        actedAt = Date.now()
        switches++
        console.log(`Alakazam: starting the ${next.season} season, ${next.why}`)
    }

    function reset() {
        actedAt = 0
        santaRetryAt = 0
    }

    registry.register({ name: 'seasons', interval: INTERVAL_MS, reset, tick })

    return { state, biscuit }
})()
window.Alakazam.seasons = api
