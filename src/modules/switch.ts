// wrapped in an IIFE so its top-level names stay private: all content scripts
// share one scope, so bare top-level declarations across files would collide
export const api = (function () {
    //! Golden Switch
    // Turns the golden switch on for a Click frenzy and off again after it. Whether a
    // combo is worth two hours of production is decided in strategy/switch.js, on how
    // fast the bank is actually filling: that has every multiplier in it already.

    const { save, live, store, registry, buffs, income, transactions } = window.Alakazam
    const { OFF, ON, PRICE_S, SAMPLES, bonusOf, secondsLeft, rateOf, weigh } =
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
    // the buffs that the samples were taken under
    let sampledUnder = ''
    let uses = 0
    let claimedUntil = 0
    // when the switch was last pressed, and which way. The page says nothing for sure
    // until the store has been drawn again.
    let pressedAt = 0
    let pressedTo = null
    // the player turned it off in the middle of a combo, and that settles this one
    let declined = false

    function crate(id) {
        return document.querySelector<HTMLElement>(`#toggleUpgrades .crate.upgrade[data-id="${id}"]`)
    }

    const affordable = button => button.classList.contains('enabled')

    //* isOn
    // null when the store does not say, which is always the case before the heavenly
    // upgrade that brings the switch
    function isOn() {
        if (crate(ON)) return true
        return crate(OFF) ? false : null
    }

    // With the module off nothing is going to turn it back, so it is the player's then.
    function managed() {
        return !!store.get(MINE_KEY, false) && store.moduleEnabled('goldenSwitch')
    }

    function mine() {
        return managed() && isOn() === true
    }

    //* state
    // read off the page, since nothing ticks while the module is off
    function state() {
        return { on: isOn(), mine: mine(), uses }
    }

    // Whoever clicks the switch by hand has it from then on, whether the module is on or
    // not. It would not notice one that went off and on again.
    document.addEventListener(
        'click',
        event => {
            if (!event.isTrusted || !store.get(MINE_KEY, false)) return
            const button = (event.target as HTMLElement)?.closest?.('#toggleUpgrades .crate.upgrade')
            if (!button || (button !== crate(ON) && button !== crate(OFF))) return
            if (!affordable(button)) return
            store.set(MINE_KEY, false)
            store.flush().catch(() => {})
            declined = true
        },
        true
    )

    // The switch is priced on production before the wrinklers take their share, and the
    // counter shows what they leave.
    const price = cps => PRICE_S * income.grossCps(cps)

    //* holding
    // what turning it off again is going to cost, so that nothing else spends it
    function holding() {
        return mine() ? price(live.readGlobals().cps) : 0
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
        return on === null ? undefined : on && !managed()
    }

    // every buff on the page, or null while one of them could be anything
    function running() {
        const active = buffs.active()
        if (!active.every(b => b.effect)) return null
        return active.map(b => ({ ...b.effect, progress: b.progress }))
    }

    const clicksMultiplied = () =>
        buffs.active().some(b => b.effect && secondsLeft([{ ...b.effect, progress: 0 }], null) > 0)

    // Income from before a buff came or went says nothing about what comes in now.
    function sample(now, cookies, under) {
        if (under !== sampledUnder) forget()
        sampledUnder = under
        if (last && now > last.now) samples.push((cookies - last.cookies) / ((now - last.now) / 1000))
        last = { now, cookies }
    }

    function ascending() {
        const phase = window.__alakazam.ascend?.phase
        return !!phase && phase !== 'watching'
    }

    // which buffs are running, or null while one of them could be anything
    function names() {
        const present = running()
        return (
            present &&
            present
                .map(b => b.key)
                .sort()
                .join()
        )
    }

    //* pays
    // whether the rest of the combo is worth the price, by the income measured so far.
    // Never when that was measured under other buffs than there are now.
    function pays() {
        const present = running()
        if (!present || names() !== sampledUnder || !save.trusted() || ascending()) return false
        const { upgrades } = save.get()
        const { cps } = live.readGlobals()
        const { baseCps } = income.stats()
        return weigh({
            rate: rateOf(samples),
            cps: income.grossCps(cps),
            baseCps: income.grossCps(baseCps > 0 ? baseCps : cps),
            seconds: secondsLeft(present, upgrades),
            bonus: bonusOf(upgrades)
        }).worth
    }

    async function flip(from, to) {
        const button = crate(from)
        if (!button || !affordable(button)) return false
        const lease = transactions.acquire('goldenSwitch')
        if (!lease) return false
        try {
            // A page closed right after the click has to know, so the note is written for
            // good before there is one. That takes a moment, in which the player may come
            // in, the store may be drawn again and the combo may end.
            if (to === ON) {
                store.set(MINE_KEY, true)
                const noted = await store.flush().catch(() => false)
                const same = crate(from) === button && affordable(button)
                if (!noted || !lease.valid() || !same || !pays()) {
                    store.set(MINE_KEY, false)
                    return false
                }
            }
            pressedAt = Date.now()
            pressedTo = to
            lease.ctx.input('simulateClick', button)
            // a click of the player ends the wait early, and the switch may turn all the
            // same. So the note stays until tick() sees for itself that it is off.
            return !!(await transactions.until(lease, () => crate(to), REDRAW_MS))
        } finally {
            lease.release()
        }
    }

    async function tick() {
        if (Date.now() - pressedAt < REDRAW_MS) return
        const on = isOn()
        if (on === false && store.get(MINE_KEY, false)) {
            store.set(MINE_KEY, false)
            declined = pressedTo === ON
        }
        window.__alakazam.goldenSwitch = state()
        if (on === null || ascending()) return

        if (!clicksMultiplied()) {
            forget()
            claimedUntil = 0
            declined = false
            // the way back is an hour of production too, and a Frenzy makes that seven
            if (mine() && !buffs.comboRunning() && (await flip(ON, OFF)))
                console.log('Alakazam: golden switch off, the combo is over')
            return
        }
        if (on || declined || !save.trusted() || document.hidden) return

        const under = names()
        if (under === null) return
        sample(Date.now(), live.readGlobals().cookies, under)
        const worth = pays()
        // Letting go of the bank is final: whatever is bought then hides how fast it fills.
        // So a purchase that was still on its way in must not be what decides that.
        const unsure = samples.length < SAMPLES || rateOf(samples) === 0
        claimedUntil = worth || unsure ? Date.now() + CLAIM_MS : 0
        if (!worth || !(await flip(OFF, ON))) return
        claimedUntil = 0
        uses++
        console.log('Alakazam: golden switch on for the combo')
    }

    function forget() {
        samples = []
        last = null
    }

    function reset() {
        forget()
        claimedUntil = 0
        declined = false
    }

    registry.register({ name: 'goldenSwitch', interval: INTERVAL_MS, reset, tick })

    return { isOn, state, holding, claiming, goldensOff }
})()
window.Alakazam.goldenSwitch = api
