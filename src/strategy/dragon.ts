// wrapped in an IIFE so its top-level names stay private: all content scripts
// share one scope, so bare top-level declarations across files would collide
export const api = (function () {
    //! Which Aura
    // score each aura against measured production, click income and golden-cookie
    // income. Normal pointer clicks are not subject to the detail-zero throttle;
    // no fixed registration ceiling belongs in these comparisons. Dragonflight
    // and Dragon Cursor can become valuable as the measured click share rises.
    // Dragon's Fortune instead depends on goldens remaining on screen.
    // Every candidate returns the terms behind its score for explain().
    //
    //! Units
    // Every gain is in cookies per second, compared against measured income, so the
    // score is a multiplier on income and any two candidates are comparable. Where a
    // term cannot be measured it is either assumed from a named constant, and said
    // so, or scored at zero. Nothing is guessed silently.

    const { AURAS, auraById, trainedAuras } = window.Alakazam.data.dragon

    // Elder Battalion counts non-grandma buildings owned; the building-type count
    // stays as a fallback when only type counts are supplied
    const BUILDING_TYPES = 20
    const ELDER_BATTALION = 3
    const REALITY_BENDING = 18

    function unboostedGrandmaShare(rawShare, boost, state) {
        const clamped = Math.min(1, Math.max(0, rawShare || 0))
        let activeMult = 0
        if (state.aura === ELDER_BATTALION || state.aura2 === ELDER_BATTALION) activeMult += 1
        if (state.aura === REALITY_BENDING || state.aura2 === REALITY_BENDING) activeMult += 0.1
        const activeBoost = boost * activeMult
        if (!(activeBoost > 0) || clamped <= 0) return clamped
        return clamped / (1 + activeBoost * (1 - clamped))
    }

    // How often a golden cookie turns out a Dragon Harvest or a Dragonflight. The aura
    // only puts its outcome in the pool, 19% of the time, and the cookie then picks one
    // of everything in there. With both auras worn they share the same roll and compete
    // with each other as well. tests/browser/dragon.spec.ts draws both from the game.
    const ROLL_CHANCE = 0.071
    const ROLL_CHANCE_BOTH = 0.052
    const ROLLS = ['harvestRoll', 'flightRoll']

    // How long a Dragonflight lasts. Its multiplier, like Dragon Harvest's, is the
    // aura's own `amount` in data/dragon.js rather than a second copy here.
    const FLIGHT_SECONDS = 10

    // How long a golden cookie buff runs, used only to turn the measured share of
    // time spent buffed into a rate of golden cookies. A stated assumption.
    const BUFF_SECONDS = 45

    //* gainOf
    // what one aura would add to income, in cookies per second, plus a sentence
    // saying where the number came from. `others` is every other trained aura, which
    // only Reality Bending needs.
    function gainOf(aura, state, others) {
        const cps = state.cps || 0
        const clickCps = state.clickCps || 0
        const goldenCps = state.goldenCps || 0
        const buffBonusCps = state.buffBonusCps || 0
        const amount = aura.amount || 0

        switch (aura.kind) {
            case 'production':
                // doubles production. Click power partly follows CpS through the
                // mouse upgrades, so this understates itself: fine, an understated
                // favourite can only ever lose a comparison it deserved to lose.
                return { gain: amount * cps, why: 'doubles measured production' }

            case 'click':
                return {
                    gain: amount * clickCps,
                    why: `${pct(amount)} of ${round(clickCps)} click income`
                }

            case 'grandmas': {
                const count = Number.isFinite(state.otherBuildings)
                    ? state.otherBuildings
                    : state.otherBuildingTypes || BUILDING_TYPES - 1
                const boost = amount * count
                const share = unboostedGrandmaShare(state.grandmaShare, boost, state)
                return {
                    gain: boost * share * cps,
                    why: `${pct(boost)} of the ${pct(share)} of production that is grandmas`
                }
            }

            case 'goldenRate':
                return {
                    gain: amount * goldenCps,
                    why: `${pct(amount)} more golden cookies, worth ${round(goldenCps)}/s`
                }

            case 'goldenGain':
                return { gain: amount * goldenCps, why: `${pct(amount)} of golden cookie income` }

            case 'goldenDuration':
                return {
                    gain: amount * buffBonusCps,
                    why: `${pct(amount)} longer buffs, worth ${round(buffBonusCps)}/s`
                }

            case 'harvestRoll': {
                const mult = Math.max(1, state.buffMult || 1)
                const gain = goldenCps * ROLL_CHANCE * Math.max(0, amount / mult - 1)
                return {
                    gain,
                    why: `${pct(ROLL_CHANCE)} of goldens become x${amount} instead of x${round(mult)}`
                }
            }

            case 'flightRoll': {
                const rate = (state.buffedShare || 0) / BUFF_SECONDS
                const perFlight = clickCps * (amount - 1) * FLIGHT_SECONDS
                const gain = ROLL_CHANCE * (rate * perFlight - goldenCps)
                return {
                    gain,
                    why: `${FLIGHT_SECONDS}s of x${amount} clicking at ${round(clickCps)}/s, instead of a buff`
                }
            }

            case 'perGolden': {
                const onScreen = state.goldensOnScreen || 0
                return {
                    gain: amount * onScreen * cps,
                    why: `${round(onScreen, 3)} goldens on screen on average: they are clicked at once`
                }
            }

            case 'buildingCost':
            case 'upgradeCost':
                return {
                    gain: amount * cps,
                    why: `${pct(amount)} cheaper, and nearly all income is spent`
                }

            case 'prestige': {
                const share = state.prestigeShare || 0
                return {
                    gain: amount * share * cps,
                    why: `${pct(amount)} of the ${pct(share)} of production that is prestige`
                }
            }

            case 'milk': {
                const share = window.Alakazam.strategy.milestones.breathOfMilkGain(state.milk, amount)
                return {
                    gain: share * cps,
                    why: `${pct(amount)} stronger milk, ${pct(share)} production`
                }
            }

            case 'minigames': {
                const pantheon = state.pantheonGain || 0
                const spells = 0.11 * (state.grimoireCps || 0)
                return {
                    gain: pantheon + spells,
                    why: 'promotes every pantheon slot; spells 10% cheaper and 10% likelier to backfire'
                }
            }

            case 'wrinklers': {
                const wrinklerCps = state.wrinklerCps || 0
                return {
                    gain: amount * wrinklerCps,
                    why: wrinklerCps
                        ? `${pct(amount)} of ${round(wrinklerCps)}/s accruing in wrinklers`
                        : 'nothing is harvesting wrinklers'
                }
            }

            case 'sellback':
                return { gain: 0, why: 'only pays when buildings are sold, and nothing sells them' }

            case 'orbs':
                return {
                    gain: 0,
                    why: 'needs a sale with no buff and no golden up, which never happens'
                }

            case 'lumps':
                return { gain: 0, why: 'faster lumps, which are not income' }

            case 'drops':
                return { gain: 0, why: 'more upgrade drops, too rare to price' }

            case 'wrathGain':
                return { gain: 0, why: 'wrath cookies need the grandmapocalypse, which is off' }

            case 'combined': {
                let total = 0
                for (const other of others) {
                    if (other.kind === 'combined') continue
                    total += gainOf(other, state, others).gain
                }
                return {
                    gain: amount * total,
                    why: `a tenth of the ${others.length - 1} other auras, combined`
                }
            }

            default:
                return { gain: 0, why: 'no effect' }
        }
    }

    function pct(n) {
        return `${Math.round(n * 1000) / 10}%`
    }

    function round(n, digits?: any) {
        const p = Math.pow(10, digits || 0)
        return Math.round(n * p) / p
    }

    //* scoreAuras
    // every aura the dragon knows, best first. `score` is the multiplier on income,
    // so 1 is "changes nothing" and 2 is "doubles the run".
    function scoreAuras(state) {
        const trained = trainedAuras(state.level || 0)
            .map(auraById)
            .filter(a => a && a.kind !== 'none')
        const income = Math.max(1, (state.cps || 0) + (state.clickCps || 0))

        return trained
            .map(aura => {
                const others = trained.filter(a => a.id !== aura.id)
                const { gain, why } = gainOf(aura, state, others)
                const base =
                    aura.kind === 'click' || aura.kind === 'flightRoll'
                        ? state.clickCps || 0
                        : state.cps || 0
                return {
                    aura: aura.id,
                    name: aura.name,
                    kind: aura.kind,
                    gain,
                    score: 1 + gain / income,
                    mult: base > 0 ? 1 + gain / base : 1 + gain / income,
                    why
                }
            })
            .sort((a, b) => b.gain - a.gain)
    }

    //* chooseAuras
    // the best aura, and the best of the rest for the second slot once a fully
    // trained dragon has one. The game refuses to put the same aura in both, and
    // taking the two best separately is the same answer as scoring every pair unless
    // two auras overlap: see pairGain.
    function chooseAuras(state) {
        const table = scoreAuras(state)
        const best = table[0] || null
        const second =
            state.slot2 && best
                ? table.slice(1).sort((a, b) => pairGain(best, b) - pairGain(best, a))[0] || null
                : null

        return {
            primary: best ? best.aura : 0,
            secondary: second ? second.aura : 0,
            why: best ? `${best.name}: ${best.why}` : 'the dragon knows no auras yet',
            table
        }
    }

    //* pairGain
    // What two auras are worth together, which is less than their sum when they overlap.
    // Reality Bending lends out a tenth of an aura that the other slot is already
    // providing in full, and it stacks additively on that multiplier. The two auras
    // that change what a golden cookie turns into get in each other's way.
    function pairGain(first, second) {
        if (!first || !second) return (first || second)?.gain || 0
        const sum = first.gain + second.gain
        if (ROLLS.includes(first.kind) && ROLLS.includes(second.kind)) {
            return sum * (ROLL_CHANCE_BOTH / ROLL_CHANCE)
        }
        const lent = first.aura === REALITY_BENDING ? second : first
        const bending = first.aura === REALITY_BENDING || second.aura === REALITY_BENDING
        const mult = lent.mult || lent.score
        return bending && mult > 1 ? sum - 0.1 * lent.gain * (1 - 1 / mult) : sum
    }

    window.Alakazam = window.Alakazam || ({} as typeof window.Alakazam)
    window.Alakazam.strategy = window.Alakazam.strategy || ({} as typeof window.Alakazam.strategy)
    return { scoreAuras, chooseAuras, pairGain, AURAS }
})()
window.Alakazam.strategy.dragon = api
