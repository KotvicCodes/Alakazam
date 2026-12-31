// wrapped in an IIFE so its top-level names stay private: all content scripts
// share one scope, so bare top-level declarations across files would collide
export const api = (function () {
    //! Where The Cookies Come From
    // Both the dragon's auras and the pantheon's spirits are choices between "more
    // production", "more clicking" and "more golden cookies", and until now those
    // were picked from guides written for someone playing by hand. This measures the
    // three so they can be compared for this save, at this point in this run.
    //
    // Production is the easy one: it is on screen. Clicking is already differenced
    // out of the game's own counters by measure/clicks.js. Golden cookies are the
    // interesting one, and they pay in two ways:
    //
    //   1. A buff, which multiplies CpS for a while. That shows up in the number on
    //      screen, so the bonus is the difference between CpS now and CpS with
    //      nothing running. Both are sampled once a second and smoothed.
    //   2. A lump sum, which Lucky and a wrinkler popping both hand over at once.
    //      That never appears in CpS at all. It is recovered by comparing what the
    //      save says has been earned against the CpS that was on screen while it was
    //      being earned, and taking clicking off the difference.
    //
    // Everything here decays over about ten minutes, so it follows a run rather than
    // averaging a whole session flat. Nothing here is exact and it does not need to
    // be: the choices it feeds are between candidates that differ by tens of
    // percent, and being wrong about the tenth of a percent changes none of them.

    const { live, save, buffs, catalog, registry } = window.Alakazam

    const TICK_MS = 1000

    // how long a sample takes to lose most of its weight
    const TAU_MS = 10 * 60 * 1000

    // a minute of samples before anything here is worth quoting
    const MIN_SAMPLES = 60

    let meanCps = 0
    let baseCps = 0
    let buffedCps = 0
    let buffedShare = 0
    let goldensOnScreen = 0
    let windfallCps = 0
    let samples = 0
    let lastAt = 0

    // the running integral of what production alone should have earned since the
    // save last moved, which is what the save's own total is compared against
    let producedSinceSave = 0
    let earnedAtSave = null
    let saveWindowMs = 0
    let lastRevision = null
    let lastRunId = null

    // Sugar frenzy triples production for an hour. That is the weather and no buff to
    // average out: everything here is kept as the page shows it, and moved over in one go
    // when the weather turns, as measure/clicks.js does. Production, clicks and lump sums
    // follow each other, so they can be compared on either side of it.
    let weather = 1
    let weatherAt = 0
    // when the save was written that the next one is compared with
    let savedAt = 0

    function follow(now) {
        const next = buffs.background()
        if (next === weather) return
        const turn = next / weather
        meanCps *= turn
        baseCps *= turn
        buffedCps *= turn
        windfallCps *= turn
        weather = next
        weatherAt = now
    }

    //* decay
    // an exponential moving average that respects how long it actually was since
    // the last sample, because a scheduler tick is not a promise about time.
    function decay(previous, sample, dt) {
        const weight = Math.min(1, dt / TAU_MS)
        return previous + (sample - previous) * weight
    }

    function tick() {
        const now = Date.now()
        const runId = save.stats().runId
        if (lastRunId !== null && lastRunId !== runId) reset()
        lastRunId = runId
        const dt = lastAt ? now - lastAt : TICK_MS
        lastAt = now

        const globals = live.readGlobals()
        const cps = Number.isFinite(globals.cps) ? globals.cps : 0
        // what a buff without a name does to production is anyone's guess, so nothing is
        // averaged until it has one. The cookies still come in.
        const unnamed = buffs.unnamed()
        if (!unnamed) {
            follow(now)
            average(cps, dt)
        }

        producedSinceSave += (cps * dt) / 1000
        saveWindowMs += dt
        watchWithered()
        readWindfall(unnamed)
    }

    function average(cps, dt) {
        const buffed = buffs.hasProductionBuff()
        const shimmers = live.readShimmers().filter(s => !s.wrath).length

        samples++
        meanCps = samples === 1 ? cps : decay(meanCps, cps, dt)
        buffedShare = decay(buffedShare, buffed ? 1 : 0, dt)
        goldensOnScreen = decay(goldensOnScreen, shimmers, dt)
        if (buffed) {
            buffedCps = buffedCps === 0 ? cps : decay(buffedCps, cps, dt)
        } else {
            baseCps = baseCps === 0 ? cps : decay(baseCps, cps, dt)
        }
    }

    //* openWindow
    // start counting towards the next save
    function openWindow() {
        producedSinceSave = saveWindowMs = 0
        savedAt = save.stats().savedAt || 0
    }

    //* readWindfall
    // the part of the run's income that never passed through CpS. The save moves
    // about once a minute, which is exactly the cadence this wants: long enough for
    // the integral to be meaningful, short enough to follow the run.
    function readWindfall(unnamed) {
        if (!save.trusted()) {
            windfallCps = 0
            earnedAtSave = null
            openWindow()
            return
        }
        const revision = save.stats().revision
        if (revision === lastRevision) return
        lastRevision = revision
        const scalars = save.get().scalars
        if (!scalars || !Number.isFinite(scalars.cookiesEarned)) return
        const earned = scalars.cookiesEarned

        // First read, or a new run: take a baseline and measure from there. The same goes
        // for a save that covers some of either weather, or perhaps does. That is rare
        // enough to leave it out.
        const mixed = unnamed || weatherAt > savedAt
        if (earnedAtSave === null || earned < earnedAtSave || mixed) {
            earnedAtSave = earned
            openWindow()
            return
        }

        const seconds = saveWindowMs / 1000
        if (seconds >= 1) {
            const clickCps = window.Alakazam.clicks.stats().clickCps || 0
            const extra = (earned - earnedAtSave - producedSinceSave) / seconds - clickCps
            windfallCps = decay(windfallCps, Math.max(0, extra), saveWindowMs)
        }
        earnedAtSave = earned
        openWindow()
    }

    //* stats
    // `goldenCps` is what golden cookies are worth per second on average: the buff
    // bonus plus the lump sums. It is a floor, not a ceiling, because anything the
    // measurement cannot see is left out rather than guessed at.
    function stats() {
        const clicks = window.Alakazam.clicks.stats()
        const buffBonus = Math.max(0, meanCps - baseCps)
        const goldenCps = buffBonus + windfallCps
        const income = Math.max(1, meanCps + clicks.clickCps)
        return {
            cps: meanCps,
            baseCps,
            clickCps: clicks.clickCps,
            goldenCps,
            goldenShare: goldenCps / income,
            clickShare: clicks.clickCps / income,
            buffedShare,
            buffMult: baseCps > 0 && buffedCps > 0 ? buffedCps / baseCps : 1,
            goldensOnScreen,
            measured: samples >= MIN_SAMPLES,
            samples
        }
    }

    //! Shares of production
    // The scorers do not only need to know how much comes in, they need to know what
    // it is made of: an aura worth 5% of grandma output is worth nothing on a save
    // with no grandmas. Measured where it can be, assumed where it cannot, and the
    // assumptions are named so a table printed from them can be read honestly.

    // each wrinkler holds back this share of CpS and hands back a little more than it
    // took when it is finally popped
    const WRINKLER_BITE = 0.05
    const WRINKLER_RETURN = 1.1

    //* wrinklerIncome
    // What a set of them takes in per second. Every one swallows the whole withered
    // amount rather than its own share of it, so this grows with the square of the
    // count: ten turn half of production into five and a half times all of it.
    // `cps` is the figure on screen, which is what they left over.
    function wrinklerIncome(cps, count) {
        if (!(count > 0) || !(cps > 0)) return 0
        const withered = Math.min(0.95, count * WRINKLER_BITE)
        return (cps / (1 - withered)) * withered * count * WRINKLER_RETURN
    }

    const DRAGON_GUTS = 21

    // the counter follows a buff a frame or more behind
    const BUFF_LAG_MS = 1000
    // how closely a fall of the counter has to fit a whole number of wrinklers
    const FIT = 0.005
    const MOST_WRINKLERS = 14

    // how many are eating, and what the page looked like when that was worked out
    const unwithered = { count: 0, shown: 0, owned: 0, buffs: '', buffsAt: 0, revision: null }
    let withered = { ...unwithered }

    //* latched
    // How many are eating now that the counter has fallen from one figure to another, if
    // that is what happened: each takes the same share, so only certain falls will do.
    function latched(count, bite, fall) {
        const left = 1 - count * bite
        const now = Math.round((1 - left * fall) / bite)
        if (now <= count || now > MOST_WRINKLERS || now * bite >= 1) return count
        return Math.abs((left * fall) / (1 - now * bite) - 1) < FIT ? now : count
    }

    //* watchWithered
    // The save says how many wrinklers are eating, up to a minute late, and the counter
    // only that some are. In between, one more shows as a fall of the counter that no
    // buff and no building sold accounts for. Returns how much larger production is than
    // what the counter shows.
    function watchWithered() {
        const now = Date.now()
        const shown = live.readGlobals().cps || 0
        const running = live
            .readBuffs()
            .map(b => b.id)
            .join()
        const owned = live.readProducts().reduce((n, p) => n + (p.owned > 0 ? p.owned : 0), 0)
        const { revision } = save.stats()
        const { wrinklersNumber = 0, dragonAura, dragonAura2 } = save.get()?.scalars || {}
        const guts = dragonAura === DRAGON_GUTS || dragonAura2 === DRAGON_GUTS
        const bite = WRINKLER_BITE * (guts ? 1.2 : 1)
        const buffsAt = running === withered.buffs ? withered.buffsAt : now
        const before = withered

        let count = 0
        if (document.getElementById('cookiesPerSecond')?.classList.contains('wrinkled')) {
            count = revision === before.revision ? before.count : wrinklersNumber
            const settled = now - buffsAt > BUFF_LAG_MS && owned >= before.owned
            if (revision === before.revision && settled && before.shown > 0)
                count = latched(count, bite, shown / before.shown)
            count = Math.max(1, count)
        }
        withered = { count, shown, owned, buffs: running, buffsAt, revision }
        return count * bite < 1 ? 1 / (1 - count * bite) : 1
    }

    //* grossCps
    // production before the wrinklers take their share. The counter shows what is left
    // of it, while the game caps Lucky and the garden's payouts by the whole.
    function grossCps(cps) {
        return cps * watchWithered()
    }

    function shares() {
        const saved:
            import('../core/savefile').ParsedSave | Partial<import('../core/savefile').ParsedSave> =
            save.get() || {}
        const scalars = saved.scalars || {}
        const buildings = saved.buildings || []
        const cps = Math.max(0, meanCps || live.readGlobals().cps || 0)
        const products = live.readProducts()

        const grandmas = products.find(p => p.index === 1)
        const oneGrandma = catalog.buildingShare(1)
        const grandmaShare =
            grandmas && Number.isFinite(oneGrandma) ? Math.min(1, oneGrandma * (grandmas.owned || 0)) : 0

        // prestige releases 1% of base production per level, once the heavenly
        // upgrades that unlock it are owned. Assuming they are overstates this on a
        // young account and is right on an old one, which is where any of this
        // matters. Stated rather than measured.
        const prestigeMult = (scalars.prestige || 0) * 0.01
        const prestigeShare = prestigeMult / (1 + prestigeMult)

        // what they are holding is income being stored rather than income being lost:
        // the wrinklers module pops them
        const wrinklerCps = wrinklerIncome(cps, scalars.wrinklersNumber || 0)

        const otherBuildings = products.length
            ? products.reduce((sum, p) => sum + (p.index === 1 ? 0 : p.owned || 0), 0)
            : buildings.reduce((sum, b, i) => sum + (i === 1 ? 0 : (b && b.amount) || 0), 0)

        // what the kittens make of the milk, for strategy/milestones.js to work out
        const milk = save.trusted()
            ? {
                  upgrades: saved.upgrades,
                  achievements: saved.achievements,
                  ascensionMode: scalars.ascensionMode,
                  auras: [scalars.dragonAura, scalars.dragonAura2],
                  dragonLevel: scalars.dragonLevel,
                  slots: save.minigame('pantheon')?.slots || []
              }
            : null

        return {
            milk,
            grandmaShare,
            prestigeShare,
            wrinklerCps,
            otherBuildings,
            otherBuildingTypes: Math.max(0, products.filter(p => p.owned > 0).length - 1),
            prestigeAssumed: true
        }
    }

    // measures only, so it runs on the master switch rather than a setting of its
    // own, the same as buffs and clicks
    function reset() {
        meanCps = baseCps = buffedCps = buffedShare = goldensOnScreen = windfallCps = 0
        samples = lastAt = 0
        openWindow()
        earnedAtSave = lastRevision = lastRunId = null
        withered = { ...unwithered }
    }

    registry.register({ reset, name: 'income', interval: TICK_MS, setting: 'enabled', tick })

    window.Alakazam = window.Alakazam || ({} as typeof window.Alakazam)
    return { stats, shares, wrinklerIncome, grossCps }
})()
window.Alakazam.income = api
