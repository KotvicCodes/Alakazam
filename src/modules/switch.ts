// wrapped in an IIFE so its top-level names stay private: all content scripts
// share one scope, so bare top-level declarations across files would collide
export const api = (function () {
    //! Golden Switch
    // Turns the golden switch on for a Click frenzy and off again after it. Whether a
    // combo is worth two hours of production is decided in strategy/switch.js, on how
    // fast the bank is actually filling: that has every multiplier in it already.

    const { save, live, store, registry, buffs, income, transactions } = window.Alakazam
    const { OFF, ON, PRICE_S, bonusOf, secondsLeft, rateOf, weigh } =
        window.Alakazam.strategy.goldenSwitch

    const INTERVAL_MS = 500
    // the store redraws a few frames after a click
    const REDRAW_MS = 1500
    // set while the switch is on because of this module. Kept with the run, so a
    // reload in the middle of a combo does not leave golden cookies off for good, and
    // a switch the player turned on is never touched.
    const MINE_KEY = 'goldenSwitchOn'

    // a claim on the bank lasts this long unless it is renewed, so that it cannot
    // outlive a module that was switched off in the middle of a combo
    const CLAIM_MS = 3 * INTERVAL_MS

    let samples = []
    let last = null
    let uses = 0
    let claimedUntil = 0

    function crate(id) {
        return document.querySelector<HTMLElement>(`#toggleUpgrades .crate.upgrade[data-id="${id}"]`)
    }

    //* isOn
    // null when the store does not say, which is always the case before the heavenly
    // upgrade that brings the switch
    function isOn() {
        if (crate(ON)) return true
        return crate(OFF) ? false : null
    }

    function mine() {
        return !!store.get(MINE_KEY, false) && isOn() === true
    }

    //* holding
    // what turning it off again is going to cost, so that nothing else spends it
    function holding() {
        return mine() ? PRICE_S * live.readGlobals().cps : 0
    }

    //* claiming
    // whether the bank is spoken for while a combo is being weighed or saved up for.
    // Buying on through it would hide how fast the bank fills, and then spend it.
    function claiming() {
        return Date.now() < claimedUntil
    }

    //* goldensOff
    // whether golden cookies are off to stay. Undefined leaves it to the save.
    function goldensOff() {
        const on = isOn()
        return on === null ? undefined : on && !store.get(MINE_KEY, false)
    }

    function clickBuffs() {
        return buffs
            .active()
            .filter(b => b.effect)
            .map(b => ({ key: b.effect.key, progress: b.progress }))
    }

    function sample(now, cookies) {
        if (last && now > last.now) samples.push((cookies - last.cookies) / ((now - last.now) / 1000))
        last = { now, cookies }
    }

    async function flip(from, to) {
        const button = crate(from)
        if (!button || !button.classList.contains('enabled')) return false
        const lease = transactions.acquire('goldenSwitch')
        if (!lease) return false
        try {
            // noted first: a page closed right after the click has to know
            if (to === ON) store.set(MINE_KEY, true)
            lease.ctx.input('simulateClick', button)
            const done = !!(await transactions.until(lease, () => crate(to), REDRAW_MS))
            if (to === OFF ? done : !done && isOn() === false) store.set(MINE_KEY, false)
            return done
        } finally {
            lease.release()
        }
    }

    async function tick() {
        const on = isOn()
        if (on === false && store.get(MINE_KEY, false)) store.set(MINE_KEY, false)
        window.__alakazam.goldenSwitch = { on, mine: mine(), uses }
        const phase = window.__alakazam.ascend?.phase
        if (on === null || (phase && phase !== 'watching')) return

        const upgrades = save.trusted() ? save.get().upgrades : null
        const seconds = secondsLeft(clickBuffs(), upgrades)
        if (seconds === 0) {
            samples = []
            last = null
            claimedUntil = 0
            // the way back is an hour of production too, and a Frenzy makes that seven
            if (mine() && !buffs.comboRunning() && (await flip(ON, OFF)))
                console.log('Alakazam: golden switch off, the combo is over')
            return
        }
        if (on || !upgrades || document.hidden) return

        const { cookies, cps } = live.readGlobals()
        sample(Date.now(), cookies)
        const rate = rateOf(samples)
        const { baseCps } = income.stats()
        const { worth } = weigh({
            rate,
            cps,
            baseCps: baseCps > 0 ? baseCps : cps,
            seconds,
            bonus: bonusOf(upgrades)
        })
        claimedUntil = worth || rate === 0 ? Date.now() + CLAIM_MS : 0
        if (!worth || !(await flip(OFF, ON))) return
        claimedUntil = 0
        uses++
        console.log('Alakazam: golden switch on for the combo')
    }

    function reset() {
        samples = []
        last = null
        claimedUntil = 0
    }

    registry.register({ name: 'goldenSwitch', interval: INTERVAL_MS, reset, tick })

    return { isOn, holding, claiming, goldensOff }
})()
window.Alakazam.goldenSwitch = api
