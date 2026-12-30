// wrapped in an IIFE so its top-level names stay private: all content scripts
// share one scope, so bare top-level declarations across files would collide
export const api = (function () {
    //! Pantheon
    // Three slots, eleven spirits, and a swap budget that regenerates slowly:
    // three swaps banked at most, and refilling one takes an hour at best and
    // sixteen at worst. That scarcity is the whole design constraint. Getting the
    // layout right once and leaving it alone beats reacting to anything.
    //
    // So this module is deliberately reluctant. It sets the pantheon up when it is
    // empty, corrects a slot when it is clearly wrong and swaps are plentiful, and
    // otherwise does nothing at all.
    //
    // strategy/pantheon.js prices every layout using measured income shares.
    // Corrected pointer events can increase the click share substantially; this
    // module acts only when the resulting gain justifies a scarce swap.

    const { act, save, store, income, registry } = window.Alakazam
    const { PRESETS, SLOTS, nameOf } = window.Alakazam.data.gods

    const drag = window.Alakazam.safety.bind('pantheon', act.drag)

    const INTERVAL_MS = 60000

    // never spend the last swap on routine tidying: it is the one that would be
    // needed if a combo or an ascension wanted a real change
    const RESERVE_SWAPS = 1

    // a drag takes a moment and the save takes a minute to catch up
    const SETTLE_MS = 90000

    // and the new layout has to be worth this much more than the one already in
    // place, or a swap that takes four hours to earn back goes on a rounding error
    const RESLOT_MARGIN = 0.03

    // the aura that promotes every slot one tier
    const SUPREME_INTELLECT = 20

    // the table, when the answer changes and on a timer otherwise
    const LOG_MS = 10 * 60 * 1000

    // clicks need two autosaves, which are a minute apart
    const MEASURE_MS = 5 * 60 * 1000

    // how long a drag waits for a trade in the store to finish
    const STORE_MS = 5000

    let emptySince = 0
    let lastActionAt = 0
    let lastLogged = ''
    let lastLogAt = 0

    //* scoringState
    // what the scorer prices against. Shared with modules/dragon.js, which asks for
    // it to find out what Supreme Intellect would be worth in here.
    function scoringState() {
        const measured = income.stats()
        const { ruin, clicks } = window.Alakazam
        const scalars = (save.get() || {}).scalars || {}
        const promoted =
            scalars.dragonAura === SUPREME_INTELLECT || scalars.dragonAura2 === SUPREME_INTELLECT
        return {
            ...income.shares(),
            cps: measured.cps,
            // without what Godzamok already adds, since that depends on the layout
            clickCps: clicks.unboostedClickCps(),
            ruin: ruin.earningsByTier(),
            goldenCps: measured.goldenCps,
            buffBonusCps: Math.max(0, measured.cps - measured.baseCps),
            buffedShare: measured.buffedShare,
            promoted,
            measured: measured.measured
        }
    }

    //* wanted
    // the layout to aim for. Until the measurements have settled, a minute of
    // samples, the idle preset stands in: it is the layout the guides would pick and
    // it is a reasonable thing to be wearing while the numbers come in.
    function wanted() {
        const inputs = scoringState()
        if (!inputs.measured) {
            const preset = PRESETS.idle
            return {
                slots: [preset.diamond, preset.ruby, preset.jade],
                gain: 0,
                why: `${preset.why} (waiting on measurements)`,
                settled: false,
                inputs
            }
        }
        const best = window.Alakazam.strategy.pantheon.best(inputs)
        return { ...best, settled: true, inputs }
    }

    function state() {
        const p = save.minigame('pantheon')
        const temple = save.building(6)
        if (!p || !temple || temple.level < 1) return null

        const target = wanted()
        const current = p.slots
        const desired = target.slots

        const wrong = []
        for (let i = 0; i < 3; i++) {
            if (current[i] !== desired[i]) wrong.push(i)
        }

        // what is already in place, scored the same way, so a swap is only spent on
        // a difference that is worth one. Until the measurements have settled there
        // is no honest difference to report, so there is none: the preset standing in
        // for a scored layout is not something to spend swaps chasing.
        const held = window.Alakazam.strategy.pantheon.score(current, target.inputs)
        const total = Math.max(1, target.inputs.cps + target.inputs.clickCps)
        const gain = target.settled ? target.gain - held.gain : 0

        return {
            unlocked: true,
            swaps: p.swaps,
            swapT: p.swapT,
            current,
            desired,
            wrong,
            why: target.why,
            settled: target.settled,
            promoted: target.inputs.promoted,
            gain,
            worthIt: gain > RESLOT_MARGIN * total
        }
    }

    //* claimStore
    // A trade cut short still puts the store's buttons back, and those clicks are let
    // through whoever has the page to themselves. So it has to be over first, and none
    // may start.
    async function claimStore() {
        const { safety } = window.Alakazam
        const deadline = Date.now() + STORE_MS
        for (;;) {
            const lease = safety.acquire('store', 'pantheon')
            if (lease || Date.now() >= deadline) return lease
            await safety.wait('pantheon', 25)
        }
    }

    //* slot
    // drag a spirit onto a slot. the spirit's handle is #templeGodDrag<id> and the
    // slots are #templeSlot0/1/2, diamond through jade.
    //
    // The game drops whatever is being dragged on any mouseup that reaches the
    // document, and every click on the big cookie ends in one. So nothing else may
    // click until the spirit has landed.
    async function slot(godId, slotIndex) {
        const trades = await claimStore()
        if (!trades) return false
        try {
            return await dragInto(godId, slotIndex)
        } finally {
            trades.release()
        }
    }

    async function dragInto(godId, slotIndex) {
        const source = document.getElementById('templeGodDrag' + godId)
        const target = document.getElementById('templeSlot' + slotIndex)
        if (!source || !target) {
            console.warn('Alakazam: pantheon controls not found, leaving the temple alone')
            return false
        }
        const release = window.Alakazam.safety.isolate('pantheon')
        if (!release) return false
        let ok = false
        try {
            ok = await drag.dragTo(source, target)
        } finally {
            release()
        }
        const spirit = document.getElementById('templeGod' + godId)
        if (ok && spirit && !target.contains(spirit)) {
            console.warn(`Alakazam: ${nameOf(godId)} did not stay in the ${SLOTS[slotIndex]} slot`)
            return false
        }
        if (ok) {
            store.update('pantheonSwaps', 0, n => n + 1)
            console.log(`Alakazam: slotting ${nameOf(godId)} into the ${SLOTS[slotIndex]} slot`)
        }
        return ok
    }

    //* afterSwap
    // the layout a single worship swap produces when dragging `desired[slotIndex]`
    // into `slotIndex`: if that spirit is already in another slot, the game swaps
    // the two occupants; otherwise it replaces whatever was in `slotIndex`.
    function afterSwap(current, desired, slotIndex) {
        const next = current.slice()
        const god = desired[slotIndex]
        const other = next.indexOf(god)
        if (other !== -1) next[other] = next[slotIndex]
        next[slotIndex] = god
        return next
    }

    //* pickFix
    // choose which wrong slot to fix next by scoring the layout a single worship
    // swap would leave behind. That keeps a scarce swap from going on a zero-gain
    // filler slot ahead of a real upgrade, while breaking ties in favor of filling
    // an empty slot or completing a direct two-for-one swap.
    function pickFix(s) {
        const inputs = scoringState()
        const scorer = window.Alakazam.strategy.pantheon
        const held = scorer.score(s.current, inputs).gain
        const candidates = s.wrong.map(i => {
            const other = s.current.indexOf(s.desired[i])
            return {
                slot: i,
                gain: scorer.score(afterSwap(s.current, s.desired, i), inputs).gain - held,
                empty: s.current[i] === -1,
                directSwap: other !== -1 && s.desired[other] === s.current[i]
            }
        })
        candidates.sort((a, b) => {
            if (Math.abs(b.gain - a.gain) > 1e-9) return b.gain - a.gain
            if (a.empty !== b.empty) return a.empty ? -1 : 1
            if (a.directSwap !== b.directSwap) return a.directSwap ? -1 : 1
            return a.slot - b.slot
        })
        return candidates[0].slot
    }

    async function tick() {
        const s = state()
        if (!s) return
        window.__alakazam.pantheon = s
        logOccasionally(s)

        const empty = s.current.every(god => god === -1)
        if (!empty) emptySince = 0
        if (s.wrong.length === 0) return
        // give the last change time to show up in the save before deciding anything
        // else is wrong
        if (Date.now() - lastActionAt < SETTLE_MS) return

        // Setting up an empty pantheon is what the three starting swaps are for. They take
        // a day to come back, so the preset only gets them when the measurements that
        // would pick something better are not coming.
        if (empty && s.swaps >= 3) {
            emptySince = emptySince || Date.now()
            const measured = s.settled && window.Alakazam.clicks.measured()
            if (!measured && Date.now() - emptySince < MEASURE_MS) return
            for (let i = 0; i < 3; i++) {
                if (!(await slot(s.desired[i], i))) break
                lastActionAt = Date.now()
            }
            return
        }

        // otherwise only correct a slot while swaps are plentiful, one at a time, and
        // only when the layout on offer is worth the swap
        if (s.swaps <= RESERVE_SWAPS) return
        if (!s.worthIt) return
        const fix = pickFix(s)
        if (await slot(s.desired[fix], fix)) {
            lastActionAt = Date.now()
        }
    }

    function logOccasionally(s) {
        const signature = s.desired.join('/') + (s.promoted ? '+si' : '')
        if (signature === lastLogged && Date.now() - lastLogAt < LOG_MS) return
        lastLogged = signature
        lastLogAt = Date.now()
        explain(s)
    }

    //* explain
    // the whole comparison on the console, callable by hand as
    // window.Alakazam.pantheon.explain()
    function explain(known) {
        const s = known || state()
        if (!s) {
            console.log('Alakazam pantheon: the temple is not unlocked in this save')
            return null
        }
        const inputs = scoringState()
        console.log('Alakazam pantheon layout:', {
            slotted: s.current.map(nameOf).join(' / '),
            wanted: s.desired.map(nameOf).join(' / '),
            gainOverCurrent: s.gain,
            worthASwap: s.worthIt,
            supremeIntellect: s.promoted,
            swaps: s.swaps,
            cps: inputs.cps,
            clickCps: inputs.clickCps,
            goldenCps: inputs.goldenCps,
            settled: inputs.measured
        })
        console.log(
            window.Alakazam.strategy.pantheon.rank(inputs, 8).map(row => ({
                layout: row.slots.map(nameOf).join(' / '),
                score: Math.round(row.score * 1000) / 1000,
                gain: row.gain,
                moving: row.moving,
                why: row.terms
                    .filter(t => t.gain !== 0)
                    .map(t => `${t.god} ${t.why}`)
                    .join(', ')
            }))
        )
        return s
    }

    // a new run starts with an empty temple, and with nothing measured
    function reset() {
        emptySince = 0
    }

    registry.register({ name: 'pantheon', interval: INTERVAL_MS, reset, tick })

    return { state, wanted, slot, scoringState, explain }
})()
window.Alakazam.pantheon = api
