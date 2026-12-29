// wrapped in an IIFE so its top-level names stay private: all content scripts
// share one scope, so bare top-level declarations across files would collide
export const api = (function () {
    //! Grimoire
    // The wizard tower minigame. Magic regenerates on its own and is spent on
    // spells; the one that matters is Force the Hand of Fate, which conjures a
    // golden cookie on demand and is how combos are started at will.
    //
    // The formulas below are taken from the game's own minigameGrimoire.js rather
    // than from the wiki, which states them differently:
    //
    //   magicM  = floor(4 + towers^0.6 + log((towers + (level-1)*10)/15 + 1) * 15)
    //   magicPS = max(0.002, sqrt(magic / max(magicM, 100))) * 0.002   per frame
    //   cost    = floor(costMin + magicM * costPercent)
    //
    // Two consequences worth knowing, both of which fall straight out of the
    // regeneration curve and are surfaced as advice rather than acted on:
    //
    //   - Refill time grows with max magic, while Force the Hand of Fate does the
    //     same thing however much magic you have. So wizard towers bought for
    //     production actively slow down how often you can cast it.
    //   - Regeneration is proportional to the square root of how full you are, so
    //     magic accumulates fastest when the bar is already high. Spending down to
    //     empty is the slowest possible way to run the minigame.

    const { simulateClick } = window.Alakazam.safety.input('grimoire')
    const { parseGameNumber, firstNumberIn } = window.Alakazam.parse
    const { live, save, store, registry, buffs, strategy } = window.Alakazam

    const INTERVAL_MS = 2000
    const FPS = 30

    //* Spells
    // id order is positional in the game's spell list, and the id is what the
    // button element is named after
    const SPELLS = [
        { id: 0, name: 'Conjure Baked Goods', costMin: 2, costPercent: 0.4 },
        { id: 1, name: 'Force the Hand of Fate', costMin: 10, costPercent: 0.6 },
        { id: 2, name: 'Stretch Time', costMin: 8, costPercent: 0.2 },
        { id: 3, name: 'Spontaneous Edifice', costMin: 20, costPercent: 0.75 },
        { id: 4, name: "Haggler's Charm", costMin: 10, costPercent: 0.1 },
        { id: 5, name: 'Summon Crafty Pixies', costMin: 10, costPercent: 0.2 },
        { id: 6, name: "Gambler's Fever Dream", costMin: 3, costPercent: 0.05 },
        { id: 7, name: 'Resurrect Abomination', costMin: 20, costPercent: 0.1 },
        { id: 8, name: 'Diminish Ineptitude', costMin: 5, costPercent: 0.2 }
    ]

    const FTHOF = SPELLS[1]
    const CONJURE = SPELLS[0]
    const HAGGLER = SPELLS[4]

    // casting drops the bar a long way, and regeneration is slowest when the bar
    // is low, so idle spending only happens while comfortably full
    const IDLE_CAST_FRACTION = 0.95

    // how far through a production buff a combo is still worth starting
    const COMBO_PROGRESS = 0.85

    // outcomes worked out ahead for the panel
    const FORECAST = 5

    // the dragon aura that makes spells cheaper and backfires likelier, and by how
    // much either way
    const SUPREME_INTELLECT = 20
    // and the one that lends out a tenth of every other aura
    const REALITY_BENDING = 18
    const SPELL_DISCOUNT = 0.1

    let lastCastAt = 0
    let idleMagicBefore = null

    // whether the last cast is known to have gone through
    let settled = false

    // the last known magic and when it was known, carried forward by the game's own
    // regeneration curve while the panel is closed
    let known: { magic: number; at: number } | null = null
    let knownRevision = null
    // magic only grows while the game is running, so a save from yesterday has as much
    // of it as when it was written
    const LOADED_AT = Date.now()
    // spells ever cast and when that was known, for as long as no save is newer
    // `outdated` is what the panel said before a cast nobody here made
    let counted: { total: number; at: number; outdated?: number } | null = null
    // the panel rounds from here on ("1.234 million"), and a seed needs every digit
    const EXACT_BELOW = 1e6
    const REDRAW_MS = 1000
    // the season biscuit that was running when the current save was first seen
    let seasonSeen = { revision: null, running: null }
    const SEASON_SWITCHES = {
        182: 'christmas',
        183: 'halloween',
        184: 'valentines',
        185: 'fools',
        209: 'easter'
    }
    // when the player last did something the save has yet to hear of, and the biscuit that
    // was running at the time
    const touched = { save: -Infinity, season: -Infinity, running: '' }
    // a file is chosen first and read after, and nothing says when that is done
    const LOAD_MS = 60000
    let casting = false
    // the save revision a prediction last failed at; see cast
    let misreadAt = null
    const fates = new WeakMap<Element, { effect: string; backfire: boolean }>()

    //! Formulas

    //* maxMagic
    // capacity from the wizard tower count and its sugar lump level
    function maxMagic(towers, level) {
        const t = Math.max(towers, 1)
        const l = Math.max(level, 1)
        return Math.floor(4 + Math.pow(t, 0.6) + Math.log((t + (l - 1) * 10) / 15 + 1) * 15)
    }

    //* spellCost
    // Supreme Intellect makes every spell a tenth cheaper, and it also makes them a
    // tenth likelier to backfire. This used to say the aura was not readable and
    // charge the full price, which was true of the DOM and never true of the save:
    // dragonAura and dragonAura2 have been parsed all along. Overestimating the cost
    // only ever meant casting later than the magic allowed, which is a small, silent
    // loss on every cast of the run.
    function spellCost(spell, magicM, discount?: any) {
        const cost = spell.costMin + magicM * spell.costPercent
        return Math.floor(cost * (1 - (discount || 0)))
    }

    //* supremeIntellect
    // the discount the dragon is currently granting on spells, and how much likelier
    // a cast is to backfire because of it
    function supremeIntellect() {
        const scalars = (save.get() || {}).scalars || {}
        const on = scalars.dragonAura === SUPREME_INTELLECT || scalars.dragonAura2 === SUPREME_INTELLECT
        return { on, discount: on ? SPELL_DISCOUNT : 0, backfire: on ? SPELL_DISCOUNT : 0 }
    }

    //* regenPerSecond
    // the game's per-frame regeneration, scaled to seconds
    function regenPerSecond(magic, magicM) {
        return Math.max(0.002, Math.sqrt(magic / Math.max(magicM, 100))) * 0.002 * FPS
    }

    //* secondsToRefill
    // Integrating the regeneration curve. dm/dt = k*sqrt(m), so the time between
    // two magic levels is (2/k) * (sqrt(to) - sqrt(from)) with k = 0.002*fps
    // divided by sqrt(max(magicM,100)).
    function secondsToRefill(from, to, magicM) {
        if (to <= from) return 0
        const k = (0.002 * FPS) / Math.sqrt(Math.max(magicM, 100))
        return (2 * (Math.sqrt(to) - Math.sqrt(from))) / k
    }

    //! Reading the current state

    //* panelOpen
    // the grimoire only redraws its text while its panel is showing. Closed, or
    // behind the stats menu, the bar and the spell count keep whatever they last
    // said, however long ago that was.
    function panelOpen() {
        const row = document.getElementById('row7')
        if (row && !row.classList.contains('onMinigame')) return false
        const game = document.getElementById('game')
        return !(game && game.classList.contains('onMenu'))
    }

    //* readBar
    // #grimoireBarText renders as "120/200 (+0.5/s)". it is live, unlike the save,
    // so it is preferred while the panel is open to keep it that way.
    function readBar() {
        if (!panelOpen()) return null
        const bar = document.getElementById('grimoireBarText')
        if (!bar) return null
        const match = /([\d.,a-zA-Z ]+)\/([\d.,a-zA-Z ]+)/.exec(bar.innerText || '')
        if (!match) return null
        const magic = parseGameNumber(match[1])
        const magicM = parseGameNumber(match[2])
        if (!Number.isFinite(magic) || !Number.isFinite(magicM)) return null
        return { magic, magicM }
    }

    //* regrown
    // how much magic there is some seconds after there was `magic` of it. The same
    // square root curve secondsToRefill inverts.
    function regrown(magic, seconds, magicM) {
        const k = (0.002 * FPS) / Math.sqrt(Math.max(magicM, 100))
        return Math.min(magicM, Math.pow(Math.sqrt(Math.max(0, magic)) + (k * seconds) / 2, 2))
    }

    //* estimateMagic
    // what the bar would say if it were being drawn: the last figure known for
    // certain, from the bar, the save or a cast made here, plus what has grown back.
    function estimateMagic(magicM) {
        const { revision, savedAt } = save.stats()
        const fromSave = save.minigame('grimoire')
        if (fromSave && revision !== knownRevision) {
            knownRevision = revision
            const at = Number.isFinite(savedAt) ? Math.max(savedAt, LOADED_AT) : Date.now()
            if (!known || at >= known.at) known = { magic: fromSave.magic, at }
        }
        if (!known) return NaN
        return regrown(known.magic, Math.max(0, Date.now() - known.at) / 1000, magicM)
    }

    //* spellPrice
    // the cost printed on the spell, which the game keeps current even while the
    // panel is closed. The formula covers a panel that has never been drawn.
    function spellPrice(spell, magicM, discount?: any) {
        const label = document.getElementById('grimoirePrice' + spell.id)
        const shown = label ? parseGameNumber(label.innerText) : NaN
        return Number.isFinite(shown) && shown > 0 ? shown : spellCost(spell, magicM, discount)
    }

    //* watchPlayer
    // The save is up to a minute behind, and a closed panel says nothing. So a spell
    // cast by hand, another save loaded or a season switched is noted as it happens, and
    // whatever it changed is unknown until the panel or a save has it.
    function watchPlayer(event) {
        const target = event.target as HTMLElement
        const now = Date.now()
        const spell = target?.closest?.('[id^="grimoireSpell"]')
        // whether there was magic for it is drawn late as well, so any click will do
        if (spell && !casting) counted = { total: NaN, at: now, outdated: shownTotal() }
        const biscuit = target?.closest?.('#toggleUpgrades .crate.upgrade')
        if (biscuit && SEASON_SWITCHES[biscuit.getAttribute('data-id')]) {
            touched.season = now
            touched.running = runningBiscuit()
        }
        // a save is loaded from a file, or pasted into a prompt. The prompt that exports
        // one looks the same, and mistaking it costs a minute without a forecast.
        const pasted = target?.closest?.('#promptOption0') && document.getElementById('textareaPrompt')
        if (pasted || (event.type === 'change' && target?.id === 'FileLoadInput')) touched.save = now
    }

    //* unsaved
    // whether the newest save is from before something happened
    function unsaved(at) {
        return !(save.stats().savedAt > at)
    }

    //* shownTotal
    // "Spells cast: 3 (total: 1,234)", in whichever language, as it was last drawn
    function shownTotal() {
        const label = /\(([^)]*)\)/.exec(document.getElementById('grimoireInfo')?.innerText || '')
        return label ? firstNumberIn(label[1]) : NaN
    }

    //* castTotal
    // how many spells this save has ever cast, which is the half of the seed that
    // moves. The newest reading wins and not the largest, because loading an older
    // save takes the count back. Null when nothing readable has it.
    function castTotal() {
        const now = Date.now()
        const shown = panelOpen() ? shownTotal() : NaN
        // a cast takes a moment to be drawn, and one made by hand is drawn once the
        // figure moves, which a hidden tab can put off
        const undrawn =
            counted &&
            (Number.isNaN(counted.total)
                ? shown === counted.outdated
                : shown < counted.total && now - counted.at < REDRAW_MS)
        if (Number.isFinite(shown) && shown >= 0 && !undrawn) counted = { total: shown, at: now }
        else if (counted && save.stats().savedAt > counted.at) counted = null

        const saved = save.minigame('grimoire')
        const total = counted ? counted.total : saved ? saved.spellsCastTotal : NaN
        return total >= 0 && total < EXACT_BELOW ? total : null
    }

    //* runningBiscuit
    // the season of the biscuit with a timer on it, if there is one
    function runningBiscuit() {
        const crate = Array.from(
            document.querySelectorAll<HTMLElement>('#toggleUpgrades .crate.upgrade')
        ).find(c => SEASON_SWITCHES[c.getAttribute('data-id')] && c.querySelector('.pieTimer'))
        return crate ? SEASON_SWITCHES[crate.getAttribute('data-id')] : ''
    }

    //* currentSeason
    // A season started from its biscuit shows a timer on it at once, a minute before
    // the save knows. Null when one was running and is not any more: what follows it
    // is up to the calendar.
    function currentSeason() {
        const { revision } = save.stats()
        const running = runningBiscuit()
        if (seasonSeen.revision !== revision) seasonSeen = { revision, running }
        // the timer from before a switch stays until the store is redrawn, and with Eternal
        // seasons there is none to see
        if (touched.season > -Infinity && unsaved(touched.season))
            return running && running !== touched.running ? running : null
        if (running) return running
        return seasonSeen.running ? null : save.get().scalars.season
    }

    //* fateState
    // everything the next cast's outcome depends on, or null when any of it cannot
    // be vouched for. Without it the module casts the way it did before it could
    // see ahead.
    function fateState() {
        const s = save.get()
        const cast = castTotal()
        if (!save.trusted() || cast === null || !s.run || !s.run.seed) return null
        if (misreadAt !== null && misreadAt === save.stats().revision) return null
        if (touched.save > -Infinity && unsaved(touched.save + LOAD_MS)) return null
        const season = currentSeason()
        const effects = buffs.active().map(b => b.effect && b.effect.key)
        // its drops look like golden cookies and do not count, so what does is unknown. A
        // buff not named yet may be one.
        if (season === null || effects.some(e => !e || e === 'cookie storm')) return null
        const products = live.readProducts()
        const aura = id => s.scalars.dragonAura === id || s.scalars.dragonAura2 === id
        return {
            seed: s.run.seed,
            cast,
            season,
            shimmers: live.readShimmers().filter(x => x.type !== 'reindeer').length,
            buildings: products.reduce((n, p) => n + (Number.isFinite(p.owned) ? p.owned : 0), 0),
            supremeIntellect:
                (aura(SUPREME_INTELLECT) ? 1 : 0) +
                (aura(REALITY_BENDING) && s.scalars.dragonLevel >= SUPREME_INTELLECT + 4 ? 0.1 : 0),
            dragonflight: effects.includes('dragonflight'),
            adept: effects.includes('magic adept'),
            inept: effects.includes('magic inept')
        }
    }

    //* forecast
    // the next few outcomes of Force the Hand of Fate, for the panel and the console
    function forecast(count = 10) {
        const s = fateState()
        return s ? strategy.fate.forecast(s, count) : []
    }

    function state() {
        const tower = save.building(7)
        const fromSave = save.minigame('grimoire')
        const bar = readBar()

        if (!bar && !fromSave) return null

        const shop = live.readProducts().find(p => p.index === 7)
        const towers = shop && Number.isFinite(shop.owned) ? shop.owned : tower ? tower.amount : 0
        const level = tower ? tower.level : 0
        const magicM = bar ? bar.magicM : maxMagic(towers, level)
        if (bar) known = { magic: bar.magic, at: Date.now() }
        const estimate = bar ? bar.magic : estimateMagic(magicM)
        const magic = Number.isFinite(estimate) ? estimate : fromSave.magic
        const dragon = supremeIntellect()
        const fthofCost = spellPrice(FTHOF, magicM, dragon.discount)

        return {
            unlocked: !!(bar || (fromSave && tower && tower.level >= 1)),
            towers,
            level,
            magic,
            magicM,
            regen: regenPerSecond(magic, magicM),
            supremeIntellect: dragon.on,
            discount: dragon.discount,
            backfireExtra: dragon.backfire,
            fthofCost,
            secondsToFthof: secondsToRefill(magic, fthofCost, magicM)
        }
    }

    //! Advice

    //* towerAdvice
    // What another wizard tower does to spell cadence. Buying towers raises
    // capacity, which raises the cost of Force the Hand of Fate faster than it
    // raises regeneration, so each one makes casting rarer. This is reported, not
    // acted on: production is usually worth more than cast frequency, and it is
    // the player's call.
    function towerAdvice(towers, level) {
        const now = cycleSeconds(towers, level)
        const more = cycleSeconds(towers + 10, level)
        return {
            towers,
            cycleSeconds: Math.round(now),
            cycleWithTenMore: Math.round(more),
            note:
                more > now
                    ? 'each wizard tower makes Force the Hand of Fate slower to recharge'
                    : 'more towers would not slow casting here'
        }
    }

    //* cycleSeconds
    // how long a full cast-and-recharge cycle takes at a given tower count: cast
    // at full, refill from what is left back to full
    function cycleSeconds(towers, level) {
        const magicM = maxMagic(towers, level)
        const cost = spellCost(FTHOF, magicM, supremeIntellect().discount)
        return secondsToRefill(Math.max(0, magicM - cost), magicM, magicM)
    }

    //! Casting

    function cast(spell, why, magicBefore) {
        const button = document.getElementById('grimoireSpell' + spell.id)
        if (!button) return false
        // the game marks a spell ready while it can be paid for, panel open or not
        const priced = !!document.getElementById('grimoirePrice' + spell.id)
        if (priced && !button.classList.contains('ready')) return false

        const from = fateState()
        const total = castTotal()
        const cost = spellPrice(spell, 0)
        const onScreen = new Set(live.readShimmers().map(s => s.element))
        casting = true
        try {
            simulateClick(button)
        } finally {
            casting = false
        }
        lastCastAt = Date.now()
        settled = priced
        if (priced) {
            if (total !== null) counted = { total: total + 1, at: lastCastAt }
            known = { magic: Math.max(0, magicBefore - cost), at: lastCastAt }
        }
        const conjured = live.readShimmers().find(s => !onScreen.has(s.element))
        if (spell === FTHOF && from && conjured) {
            const fate = strategy.fate.predict(from)
            // the one part of the outcome that shows is whether it backfired. If that
            // was wrong the count or the seed is off, so stop predicting until the
            // next save settles both rather than act on nonsense.
            if (conjured.wrath === fate.backfire) fates.set(conjured.element, fate)
            else {
                misreadAt = save.stats().revision
                counted = null
            }
        }
        idleMagicBefore = spell === HAGGLER ? magicBefore : null
        store.update('spellsCast', 0, n => n + 1)
        console.log(`Alakazam: casting ${spell.name} (${why})`)
        return true
    }

    //* followFate
    // Casting with the outcome known. A combo outcome is worth holding for as long as
    // it takes for a production buff to turn up, and Haggler's Charm is the cheapest
    // way past an outcome that is not worth waiting for.
    function followFate(s, fate, running) {
        // a cast that cannot be confirmed gets time to show up before another
        if (!settled && Date.now() - lastCastAt < 5000) return
        // a buff about to end would run out before the conjured cookie is worth it
        const combo =
            running &&
            buffs.active().some(b => b.effect && b.effect.production && b.progress < COMBO_PROGRESS)
        const next = strategy.fate.plan({
            state: fate,
            magic: s.magic,
            maxMagic: s.magicM,
            fate: s.fthofCost,
            skip: spellPrice(HAGGLER, s.magicM, s.discount),
            combo
        })
        const { effect } = strategy.fate.predict(fate)
        if (next === 'fate') cast(FTHOF, `it will conjure ${effect}`, s.magic)
        else if (next === 'skip') cast(HAGGLER, `moving past ${effect}`, s.magic)
    }

    //! Tick

    function tick() {
        const s = state()
        if (!s || !s.unlocked) return
        const guard = buffs.guardStatus()
        window.__alakazam.grimoire = { ...s, blocked: guard.blocked ? guard.reason : '' }
        if (guard.blocked) return

        const running = buffs.hasSpellComboBuff()
        const fate = fateState()
        window.__alakazam.grimoire.forecast = fate
            ? strategy.fate.forecast(fate, FORECAST).map(f => f.effect)
            : []
        // too few towers to ever pay for Fate leaves only the idle spells below
        if (fate && s.fthofCost <= s.magicM) {
            followFate(s, fate, running)
            return
        }

        const comboReady = running && s.magic >= s.fthofCost
        // A confirmed idle cast must not delay a newly available combo. Keep
        // the normal cooldown until the live bar reflects that idle spend.
        const idleCastConfirmed = idleMagicBefore !== null && s.magic < idleMagicBefore
        if (Date.now() - lastCastAt < 5000 && !(comboReady && idleCastConfirmed)) return

        // the whole point of Force the Hand of Fate is starting a combo, and a
        // conjured golden cookie is worth far more stacked on a production buff
        // than used on its own
        if (comboReady) {
            cast(FTHOF, 'production buff is up', s.magic)
            return
        }

        // otherwise, only spend when the bar is essentially full: regeneration
        // scales with how full it is, so running it down is self-defeating
        const conjureCost = spellCost(CONJURE, s.magicM, s.discount)
        // Saved auras can lag manual aura changes. Reserve undiscounted costs
        // so removing Supreme Intellect cannot spend Fate's promised magic.
        const hagglerCost = spellCost(HAGGLER, s.magicM)
        const fateReserve = spellCost(FTHOF, s.magicM)
        if (s.magic >= s.magicM * IDLE_CAST_FRACTION) {
            // hold the bar for Force the Hand of Fate if it is nearly affordable,
            // rather than spending it on cookies moments before a buff lands
            if (s.magic < s.fthofCost) {
                if (s.magic >= conjureCost)
                    cast(CONJURE, 'magic is capped and would otherwise be wasted', s.magic)
            } else if (s.magic >= hagglerCost && s.magic - hagglerCost >= fateReserve) {
                cast(HAGGLER, 'magic is capped and Force the Hand of Fate remains covered', s.magic)
            }
        }
    }

    // counts and magic belong to one save; an import or an ascension starts over
    function reset() {
        known = null
        knownRevision = null
        counted = null
        misreadAt = null
        seasonSeen = { revision: null, running: null }
        lastCastAt = 0
        settled = false
        idleMagicBefore = null
    }

    document.addEventListener('click', watchPlayer, true)
    document.addEventListener('change', watchPlayer, true)

    registry.register({ name: 'grimoire', interval: INTERVAL_MS, reset, tick })

    return {
        state,
        maxMagic,
        spellCost,
        regenPerSecond,
        secondsToRefill,
        cycleSeconds,
        towerAdvice,
        forecast,
        // what a conjured cookie on screen is known to hold, if it was cast from here
        fateOf: element => fates.get(element) || null,
        SPELLS
    }
})()
window.Alakazam.grimoire = api
