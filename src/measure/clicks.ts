// wrapped in an IIFE so content scripts do not share top-level declarations
export const api = (function () {
    //! Registered Click Income
    // Difference the game's saved cookieClicks and handmadeCookies counters over
    // save timestamps, not scheduler ticks. Dispatches are a separate diagnostic.
    const { save, live, registry, store } = window.Alakazam
    const TICK_MS = 1000
    const STALE_MS = 150000 // two missed minute autosaves, plus polling slack
    const SMOOTHING = 0.4

    let dispatched = 0
    let dispatchedRate = 0
    let lastDispatched = 0
    let lastDispatchAt = null
    let income = 0
    let rate = 0
    let perClick = NaN
    let samples = 0
    let baseline = null
    let seenRevision = null
    let reason = 'Waiting for two saves.'
    let allowEstimate = true

    //* the multiplier
    // Click frenzy, Dragonflight and Godzamok multiply every click while they run, and
    // the saved totals only know the sum. So the clicks are counted here too, once as
    // they are and once multiplied. Between two saves one divided by the other is the
    // share that clicks earned on their own, and it is taken out before anything is
    // averaged, since a click is not worth the same from one save to the next. It has
    // to be clicks and not time: a bonus nobody clicked through multiplied nothing.
    // `boost` is the part of the multiplier that Godzamok is responsible for, and
    // `unboosted` the clicks multiplied by all the rest.
    let multiplier = 1
    let boost = 1
    let unsettled = 0
    let counted = 0
    let multiplied = 0
    let unboosted = 0
    let plainShare = 1
    let unboostedShare = 1
    let plainIncome = 0
    let unboostedIncome = 0

    // what Sugar frenzy does to production, and with it to clicks, whose cookies are nearly
    // all a share of production. Averages are kept at the current one, see measure/income.js.
    let weather = 1
    let weathered = 0
    // a buff has no name yet, so what production is multiplied by is not known, and these
    // are the clicks from since then
    let unsure = false
    let unsureClicks = 0

    function record(count) {
        if (!Number.isFinite(count) || count <= 0) return
        dispatched += count
        unsettled += count
    }

    // the player's own clicks are in the saved totals as well
    document.addEventListener(
        'click',
        event => {
            if (event.isTrusted && (event.target as HTMLElement)?.closest?.('#bigCookie')) unsettled++
        },
        true
    )

    function reset(why, estimate = true) {
        income = 0
        rate = 0
        perClick = NaN
        samples = 0
        baseline = null
        dispatched = 0
        dispatchedRate = 0
        lastDispatched = 0
        lastDispatchAt = null
        reason = why
        allowEstimate = estimate
        unsettled = counted = multiplied = unboosted = weathered = unsureClicks = 0
        plainShare = unboostedShare = 1
        plainIncome = unboostedIncome = 0
    }

    //* setMultiplier
    // what clicks are multiplied by from this moment on, by Godzamok and by the rest
    function setMultiplier(others, ruin = 1) {
        settleMultiplier()
        const valid = value => (Number.isFinite(value) && value > 0 ? value : 1)
        boost = valid(ruin)
        multiplier = valid(others) * boost
    }

    //* setWeather
    // null while nobody can tell
    function setWeather(next) {
        settleMultiplier()
        unsure = next === null
        if (unsure) return
        income *= next / weather
        plainIncome *= next / weather
        unboostedIncome *= next / weather
        weather = next
        weathered += unsureClicks * next
        unsureClicks = 0
    }

    function settleMultiplier() {
        if (unsure) unsureClicks += unsettled * multiplier
        else weathered += unsettled * multiplier * weather
        counted += unsettled
        multiplied += unsettled * multiplier
        unboosted += (unsettled * multiplier) / boost
        unsettled = 0
    }

    function blend(current, sample) {
        return current * (1 - SMOOTHING) + sample * SMOOTHING
    }

    function sampleGameTotals(now) {
        const s = save.get()
        const meta = save.stats()
        if (!s.ok || s.stale || !s.scalars || !s.scalars.trusted || meta.trusted === false) {
            reset('Click measurement unavailable: save is not trustworthy.', false)
            seenRevision = null
            return
        }
        // The save-lifecycle PR supplies this contract. Parsed metadata is the
        // compatibility path until that PR lands; changed parsed objects act as
        // revisions, including saves with unchanged click totals.
        const revision = meta.revision ?? s
        const savedAt = meta.savedAt ?? (s.run && s.run.lastDate)
        const runId =
            meta.runId ||
            (s.run && [s.key, s.run.fullDate, s.run.seed, s.run.startDate, s.scalars.resets].join('|'))
        const clicks = s.scalars.cookieClicks
        const handmade = s.scalars.handmadeCookies
        if (
            !runId ||
            !Number.isFinite(savedAt) ||
            savedAt <= 0 ||
            !Number.isFinite(clicks) ||
            clicks < 0 ||
            !Number.isFinite(handmade) ||
            handmade < 0 ||
            savedAt > now + 5000
        ) {
            reset('Click measurement unavailable: invalid save totals or time.', false)
            seenRevision = null
            return
        }
        if (now - savedAt > STALE_MS) {
            reset('Click measurement expired: no recent save.', false)
            seenRevision = revision
            return
        }
        if (revision === seenRevision) return
        seenRevision = revision
        const next = { runId, savedAt, clicks, handmade }
        if (
            !baseline ||
            baseline.runId !== runId ||
            clicks < baseline.clicks ||
            handmade < baseline.handmade ||
            savedAt <= baseline.savedAt
        ) {
            reset('Waiting for two saves in this run.')
            baseline = next
            return
        }
        const seconds = (savedAt - baseline.savedAt) / 1000
        const gainedClicks = clicks - baseline.clicks
        const gainedCookies = handmade - baseline.handmade
        if (gainedClicks === 0 && gainedCookies > 0) {
            reset('Click measurement unavailable: inconsistent saved counters.', false)
            baseline = next
            return
        }
        const first = samples === 0
        settleMultiplier()
        // cookies that cannot be put on the basis of the others are left out
        if (unsure && gainedCookies > 0) {
            counted = multiplied = unboosted = weathered = unsureClicks = 0
            baseline = next
            return
        }
        // clicks that were saved but not seen here say nothing about the multiplier, and
        // the shares from before stand
        if (multiplied > 0) {
            plainShare = counted / multiplied
            unboostedShare = unboosted / multiplied
        }
        // clicks from before the weather turned count for what they would be now
        const turned = weathered > 0 ? (multiplied * weather) / weathered : 1
        counted = multiplied = unboosted = weathered = unsureClicks = 0
        // A newly saved zero interval proves inactivity. Clear the old combo
        // immediately; zero is a measured value and must not select a fallback.
        const gained = (gainedCookies / seconds) * turned
        const average = (current, sample) =>
            first || gainedCookies === 0 ? sample : blend(current, sample)
        income = average(income, gained)
        plainIncome = average(plainIncome, gained * plainShare)
        unboostedIncome = average(unboostedIncome, gained * unboostedShare)
        rate = first || gainedClicks === 0 ? gainedClicks / seconds : blend(rate, gainedClicks / seconds)
        perClick = gainedClicks > 0 ? gainedCookies / gainedClicks : NaN
        samples++
        reason = ''
        allowEstimate = false
        baseline = next
    }

    function sampleDispatched(now) {
        if (lastDispatchAt !== null && now > lastDispatchAt) {
            dispatchedRate = (dispatched - lastDispatched) / ((now - lastDispatchAt) / 1000)
        }
        lastDispatched = dispatched
        lastDispatchAt = now
    }

    function tick() {
        const now = Date.now()
        sampleGameTotals(now)
        sampleDispatched(now)
        window.__alakazam.clicks = stats()
    }

    function clickCps() {
        return income
    }

    //* plainClickCps
    // the same without anything that multiplied it
    function plainClickCps() {
        return plainIncome
    }

    //* unboostedClickCps
    // the same without what Godzamok added, but with the click buffs of the game. It is
    // read off the measurement, so it holds for as long as an old bonus is still in there
    function unboostedClickCps() {
        return unboostedIncome
    }

    function estimatedRate() {
        const autoclick = window.Alakazam.autoclick
        return allowEstimate && store.moduleEnabled('autoclick') && autoclick
            ? autoclick.configuredRate()
            : 0
    }

    // The startup estimate is explicit and follows configured pacing. It is not
    // presented as registration. Measured zero and expired samples stay zero.
    function clicksPerSecond() {
        return samples > 0 ? rate : estimatedRate()
    }

    function cookiesPerClick() {
        return perClick
    }

    function effectiveCps(passiveCps) {
        const passive = Number.isFinite(passiveCps) ? passiveCps : live.readGlobals().cps
        return passive + clickCps()
    }

    function measured() {
        return samples > 0
    }

    function stats() {
        return {
            clickCps: clickCps(),
            registeredPerSecond: measured() ? Math.round(rate * 10) / 10 : null,
            estimatedPerSecond: measured() ? null : estimatedRate(),
            dispatchedPerSecond: Math.round(dispatchedRate * 10) / 10,
            cookiesPerClick: cookiesPerClick(),
            measured: measured(),
            samples,
            reason
        }
    }

    function resetRun() {
        reset('Waiting for two saves after a run transition.')
        seenRevision = null
    }

    registry.register({ name: 'clicks', interval: TICK_MS, always: true, tick, reset: resetRun })
    return {
        record,
        reset: resetRun,
        setMultiplier,
        setWeather,
        clickCps,
        plainClickCps,
        unboostedClickCps,
        clicksPerSecond,
        cookiesPerClick,
        effectiveCps,
        measured,
        stats
    }
})()
window.Alakazam.clicks = api
