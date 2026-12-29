// wrapped in an IIFE so its top-level names stay private: all content scripts
// share one scope, so bare top-level declarations across files would collide
export const api = (function () {
    //! Wrinklers
    // A wrinkler latches onto the cookie, withers production by five percent and
    // swallows everything the whole set withers. Ten of them hand back about five
    // and a half times normal production when they are popped, so the cookies in
    // their bellies are most of the income of a run that has them.
    //
    // That leaves one question, which is when. Popped too often, slots stand empty
    // while new ones crawl in. Popped too rarely, the income sits there instead of
    // buying anything. Both costs are known, so the interval is worked out below
    // rather than picked.
    //
    // A shiny one appears once in ten thousand. It returns three times as much and
    // is worth keeping for as long as the run lasts, so it is only popped by an
    // ascension that would otherwise throw it away.
    //
    // How they are found and clicked on a canvas is in act/wrinklers.js.

    const { save, store, registry, live, buffs, act, income, safety } = window.Alakazam

    const INTERVAL_MS = 1000

    // ids from Cookie Clicker 2.058
    const UNHOLY_BAIT = 292
    const WRINKLER_DOORMAT = 142
    const WRINKLER_POKER = 598

    const FPS = 30
    // what one slot's roll is worth per frame, for each grandmapocalypse stage
    const SPAWN_CHANCE = 0.00001
    const APPROACH_S = 10

    // roughly how long a cookie put into the store takes to earn itself back once a
    // run is far enough along to have wrinklers. Only its square root matters.
    const REINVEST_S = 5 * 60 * 60

    // clicks before giving up on one. An ordinary wrinkler takes three and a shiny
    // one nine, and both heal a little in between.
    const CLICKS = 6
    const SHINY_CLICKS = 16

    const PASS_COOLDOWN_MS = 60000

    //* Wrinkler poker
    // fifty clicks on one wrinkler without popping it. They regain a click's worth
    // of health in 0.63s, so one poke per tick never gets ahead of them.
    const POKES = 50
    const POKER_ATTEMPTS = 2
    // how long to leave it when the wrinkler could not be reached at all
    const POKER_RETRY_MS = 30000

    let wanted: (() => void) | null = null
    let passAt = 0
    let collectedAt = 0
    let popped = 0
    let advised = false
    let poker = { target: null, pokes: 0, attempts: 0, at: 0, retryAt: 0 }

    function state() {
        const s = save.get()
        if (!s.ok || !s.scalars) return null
        return {
            active: s.scalars.wrinklersNumber,
            hoard: s.scalars.wrinklersAmount,
            shiny: s.scalars.wrinklersShiny || 0,
            sucked: s.scalars.cookiesSucked,
            popped: s.scalars.wrinklersPopped,
            // popping returns more than was taken, and every wrinkler beyond the
            // first multiplies what the others digest
            worthPopping: s.scalars.wrinklersNumber >= act.wrinklers.slots()
        }
    }

    //! When to pop

    //* respawnSeconds
    // how long an emptied slot stays empty on average
    function respawnSeconds(elderWrath, upgrades) {
        const has = id => !!upgrades?.[id]?.bought
        const chance = has(WRINKLER_DOORMAT)
            ? 0.1
            : SPAWN_CHANCE * Math.max(1, elderWrath || 0) * (has(UNHOLY_BAIT) ? 5 : 1)
        return 1 / (chance * FPS) + APPROACH_S
    }

    //* popInterval
    // Every pop costs the income of slots standing empty for a respawn. Every
    // second of not popping delays what the hoard could have bought. The total is
    // smallest where the two are equal, which is a square root of their product.
    function popInterval(respawn) {
        return Math.sqrt(2 * respawn * REINVEST_S)
    }

    //* due
    // whether a full set is holding an interval's worth of what it digests
    function due(w = state()) {
        const s = save.get()
        if (!w || !w.worthPopping || !save.trusted()) return false
        const digested = income.wrinklerIncome(live.readGlobals().cps, w.active)
        if (!(digested > 0)) return false
        return w.hoard >= digested * popInterval(respawnSeconds(s.scalars.elderWrath, s.upgrades))
    }

    //! Popping

    function wait(ms) {
        return safety.wait('wrinklers', ms)
    }

    //* alone
    // hold every other module still for as long as one wrinkler takes: the pointer
    // is shared, and the autoclicker would keep taking it away
    async function alone(body) {
        const release = safety.isolate('wrinklers')
        if (!release) return null
        try {
            return await body(safety.scope('wrinklers'))
        } finally {
            release()
        }
    }

    //* collect
    // one pass over the set. Returns how many were popped and whether that was all of
    // the ones it went for, or null when the canvas could not be read or something shiny is out
    // there and cannot be placed.
    async function collect({ shiny = false } = {}) {
        const seen = await act.wrinklers.survey(wait)
        if (!seen) return null
        const w = state()
        const placed = seen.filter(slot => slot.look === 'shiny').length
        if (!shiny && w && w.shiny > placed) return null

        let count = 0
        let complete = true
        for (const slot of seen) {
            if (slot.look === 'empty') continue
            if (!shiny && !act.wrinklers.safeToPress(seen, slot)) continue
            const result = await alone(ctx =>
                act.wrinklers.press(slot, slot.look === 'shiny' ? SHINY_CLICKS : CLICKS, ctx, wait)
            )
            // no result means another module is in the middle of something only it may
            // touch, and one that is still there may be behind something else
            if (result?.popped) count++
            else complete = false
            // golden cookies do not wait, so give everything else a turn in between
            await wait(120)
        }
        popped += count
        return { count, complete }
    }

    //! Wrinkler poker

    function pokerMissing() {
        const s = save.get()
        return !!(
            save.trusted() &&
            Array.isArray(s.achievements) &&
            s.achievements.length > WRINKLER_POKER &&
            !s.achievements[WRINKLER_POKER]
        )
    }

    async function poke() {
        if (poker.attempts >= POKER_ATTEMPTS || Date.now() < poker.retryAt || !pokerMissing()) return
        if (poker.pokes >= POKES) {
            // the save will say whether that did it
            if ((save.stats().savedAt || 0) <= poker.at) return
            poker = { ...poker, target: null, pokes: 0, attempts: poker.attempts + 1, at: 0 }
            return
        }
        // another slot moves all of them around the cookie
        if (poker.target && poker.target.max !== act.wrinklers.slots())
            poker = { ...poker, target: null, pokes: 0 }
        if (!poker.target) {
            const seen = await act.wrinklers.survey(wait)
            poker.target = seen?.find(slot => act.wrinklers.safeToPress(seen, slot)) || null
            if (!poker.target) return
        }
        const result = await alone(ctx => act.wrinklers.press(poker.target, 1, ctx, wait))
        if (!result) return
        if (!result.clicked) {
            // gone by another hand, or behind something. Nothing was tried, so this is
            // not one of the attempts.
            poker = { ...poker, target: null, pokes: 0, at: 0, retryAt: Date.now() + POKER_RETRY_MS }
            return
        }
        if (result.popped) {
            // the count was that wrinkler's, so start over
            poker = { ...poker, target: null, pokes: 0, attempts: poker.attempts + 1, at: 0 }
            return
        }
        poker.pokes++
        poker.at = Date.now()
    }

    //! Tick

    function advise(w) {
        // say it once per full set rather than on every tick
        if (advised) return
        advised = true
        store.set('wrinklerAdviceAt', Date.now())
        console.log(
            `Alakazam: ${w.active} wrinklers are holding a hoard worth popping, but they could ` +
                'not be read off the canvas, so this one is yours: click each one three times ' +
                'and leave any shiny ones alone.'
        )
    }

    async function tick() {
        const w = state()
        if (!w) return
        if (!w.worthPopping) advised = false
        window.__alakazam.wrinklers = {
            ...w,
            poppedHere: popped,
            poker: poker.pokes,
            unreadable: advised
        }
        // the game stops drawing and hit-testing in a tab nobody is looking at. Whoever
        // asked can ask again, and has not been charged for this one.
        if (document.hidden) {
            wanted = null
            return
        }

        // whoever asks has read a fresh export, so this does not wait for the save to
        // have heard of them
        if (wanted) {
            wanted()
            wanted = null
            const pass = await collect({ shiny: true })
            if (pass) advised = false
            if (pass?.complete) collectedAt = Date.now()
            return
        }
        if (w.active <= 0) return

        const phase = window.__alakazam.ascend?.phase
        if (phase && phase !== 'watching') return
        // holding the clicker still costs the most while a combo is running
        if (buffs.blocksAscension() || live.readShimmers().length > 0) return

        // the hoard in the save is from before the last pass until a newer one lands
        const fresh = (save.stats().savedAt || 0) > passAt
        if (due(w) && fresh && Date.now() - passAt > PASS_COOLDOWN_MS) {
            const pass = await collect()
            passAt = Date.now()
            if (!pass) advise(w)
            else advised = false
            if (pass?.count > 0) console.log(`Alakazam: popped ${pass.count} wrinkler(s)`)
            poker = { ...poker, target: null, pokes: 0 }
            return
        }
        await poke()
    }

    //* requestCollect
    // asked for by the ascension planner, which is about to end the run and lose
    // them. Shiny ones go too. `tried` is told when a pass begins, which a tab hidden in
    // the meantime can prevent.
    function requestCollect(tried = () => {}) {
        if (!store.moduleEnabled('wrinklers') || document.hidden || !act.wrinklers.readable())
            return false
        wanted = tried
        return true
    }

    function reset() {
        wanted = null
        passAt = 0
        collectedAt = 0
        advised = false
        poker = { target: null, pokes: 0, attempts: 0, at: 0, retryAt: 0 }
    }

    registry.register({ name: 'wrinklers', interval: INTERVAL_MS, reset, tick })

    return {
        state,
        due,
        collect,
        requestCollect,
        collectedAt: () => collectedAt,
        respawnSeconds,
        popInterval
    }
})()
window.Alakazam.wrinklers = api
