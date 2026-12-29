// wrapped in an IIFE so its top-level names stay private: all content scripts
// share one scope, so bare top-level declarations across files would collide
export const api = (function () {
    //! Building Milestones
    // A building is worth more than what it bakes when it is on the way to
    // something. The hundredth farm unlocks an upgrade that doubles the other
    // ninety nine, wins an achievement, and may finish a set of a hundred of
    // everything. Each achievement is milk, and every kitten multiplies milk.
    //
    // So each milestone within reach is priced as a bundle: all the buildings it
    // still needs plus the upgrade it unlocks, against everything the bundle adds.
    // That puts it on the same payback scale as a single building, and a building
    // is then worth the better of the two.
    //
    // Pure functions over the save and the measured rates.

    const {
        TIERS,
        TIER_UPGRADES,
        BASE_PRICES,
        UNSHACKLED_BUILDINGS,
        UNSHACKLED_TIERS,
        CURSOR_TIERS,
        THOUSAND_FINGERS,
        FINGER,
        CURSOR_COUNTS,
        ACHIEVEMENT_COUNTS,
        ACHIEVEMENTS,
        EVERY,
        BISCUIT_GAIN,
        BUILDING_COUNT,
        KITTENS,
        SANTAS_MILK,
        MILK_PER_ACHIEVEMENT,
        SHADOW
    } = window.Alakazam.data.milestones
    const { PRICE_GROWTH } = window.Alakazam.data.buildings

    const shadow = new Set(SHADOW)

    // the aura that makes milk stronger, the one that lifts every spirit a tier, and the
    // spirit that makes milk stronger
    const BREATH_OF_MILK = 1
    const SUPREME_INTELLECT = 20
    const MOTHER_SPIRIT = 8

    const BORN_AGAIN = 1

    //* milkStrength
    // what the milk is multiplied by before the kittens see it
    function milkStrength({ upgrades, auras = [], slots = [] }: Record<string, any>) {
        const { gods, dragon } = window.Alakazam.data
        const tiers = auras.includes(SUPREME_INTELLECT) ? gods.TIERS.promoted : gods.TIERS.plain
        const spirit = gods.effectsOf(MOTHER_SPIRIT).find(e => e.kind === 'milk')
        const slot = slots.indexOf(MOTHER_SPIRIT)
        const aura = dragon.AURAS.find(a => a.id === BREATH_OF_MILK)
        return (
            (upgrades?.[SANTAS_MILK.id]?.bought ? 1 + SANTAS_MILK.gain : 1) *
            (auras.includes(BREATH_OF_MILK) ? 1 + aura.amount : 1) *
            (slot === -1 ? 1 : 1 + spirit.values[tiers[slot]])
        )
    }

    //* milkGain
    // the share of production one more achievement adds, through the kittens owned
    function milkGain(upgrades, achievements, strength = 1) {
        if (!Array.isArray(upgrades) || !Array.isArray(achievements)) return 0
        const won = achievements.reduce((n, has, id) => n + (has && !shadow.has(id) ? 1 : 0), 0)
        const glass = MILK_PER_ACHIEVEMENT * strength
        const milk = won * glass
        let mult = 1
        for (const [id, rate] of Object.entries(KITTENS)) {
            if (!upgrades[Number(id)]?.bought) continue
            mult *= (1 + (milk + glass) * rate) / (1 + milk * rate)
        }
        return mult - 1
    }

    function seriesPrice(next, count) {
        return (next * (PRICE_GROWTH ** count - 1)) / (PRICE_GROWTH - 1)
    }

    //* bundle
    // `cost` includes whatever has to be bought at the end to collect the gain. The
    // bundle pays nothing extra until it is finished, so the time it takes to earn
    // it counts as well as the time it takes to earn itself back.
    function bundle(name, needs, cost, gain, rate) {
        return { name, needs, cost, gain, payback: cost / gain + cost / rate }
    }

    //* fingers
    // What one cursor makes before the multipliers it shares with everything, and a click
    // with a `base` of one: that base, doubled a few times, plus the fingers.
    function fingers(base, has, others) {
        let doubled = base
        let add = has(THOUSAND_FINGERS) ? FINGER * others : 0
        for (const t of CURSOR_TIERS) {
            if (!has(t.id)) continue
            if (t.doubles) doubled *= 2
            else add *= t.factor
        }
        // the unshackled cursors multiply the fingers and not the tiers
        if (has(UNSHACKLED_BUILDINGS[0])) add *= 25
        return doubled + add
    }

    //* nextTier
    // The next upgrade a building count unlocks that is not owned already: buildings can
    // be sacrificed or sold after it was bought. `gain` is what it adds to every one of
    // them, as a share of what they make now, and `click` what it adds to a click.
    function nextTier(b, others, upgrades, ascensionMode) {
        const has = id => !!upgrades?.[id]?.bought
        if (b.index === 0) {
            const tier = CURSOR_TIERS.find(t => t.at > b.owned && !has(t.id))
            if (!tier) return null
            const then = id => id === tier.id || has(id)
            return {
                at: tier.at,
                price: tier.price,
                gain: fingers(0.1, then, others) / fingers(0.1, has, others) - 1,
                click: fingers(1, then, others) - fingers(1, has, others)
            }
        }
        const at = TIERS.findIndex((t, i) => t.at > b.owned && !has(TIER_UPGRADES[b.index]?.[i]))
        if (at === -1) return null
        const unshackled =
            ascensionMode !== BORN_AGAIN &&
            has(UNSHACKLED_BUILDINGS[b.index]) &&
            has(UNSHACKLED_TIERS[at])
        const extra = b.index === 1 ? 0.5 : (BUILDING_COUNT - b.index) * 0.1
        return {
            at: TIERS[at].at,
            price: TIERS[at].price * BASE_PRICES[b.index],
            gain: unshackled ? 1 + extra : 1,
            click: 0
        }
    }

    //* goals
    // everything within reach worth more than the buildings alone
    function goals({
        buildings,
        cps,
        effectiveCps,
        clicksPerSecond = 0,
        upgrades,
        achievements,
        ascensionMode = 0,
        auras,
        slots
    }: Record<string, any>) {
        const rate = Math.max(cps || 0, effectiveCps || 0)
        if (!(cps > 0) || !Array.isArray(achievements)) return []
        const perAchievement =
            cps * milkGain(upgrades, achievements, milkStrength({ upgrades, auras, slots }))
        const missing = id => achievements.length > id && !achievements[id]
        const unit = b => (b.perUnitCps > 0 ? b.perUnitCps : b.baseCps)
        const others = buildings.reduce((n, b) => n + (b.index !== 0 && b.owned > 0 ? b.owned : 0), 0)
        const out = []

        for (const b of buildings) {
            if (!Number.isInteger(b.owned) || !(b.price > 0) || !(unit(b) > 0)) continue
            const tier = nextTier(b, others, upgrades, ascensionMode)
            const counts = b.index === 0 ? CURSOR_COUNTS : ACHIEVEMENT_COUNTS
            const next = counts.findIndex(at => at > b.owned)
            const achievement = ACHIEVEMENTS[b.index]?.[next]

            const add = (at, extraCost, extraGain) => {
                const count = at - b.owned
                const cost = seriesPrice(b.price, count) + extraCost
                const gain = count * unit(b) + extraGain
                if (extraGain > 0) out.push(bundle(`number ${at}`, { [b.index]: at }, cost, gain, rate))
            }
            if (tier) {
                const wins = achievement !== undefined && counts[next] <= tier.at
                add(
                    tier.at,
                    tier.price,
                    tier.at * unit(b) * tier.gain +
                        tier.click * clicksPerSecond +
                        (wins && missing(achievement) ? perAchievement : 0)
                )
            }
            if (achievement !== undefined && missing(achievement)) add(counts[next], 0, perAchievement)
        }

        // the ones that need the whole store, which has to be on sale to begin with
        if (buildings.length === BUILDING_COUNT) {
            for (const goal of EVERY) {
                if (!missing(goal.id)) continue
                const needs = {}
                let cost = goal.biscuit || 0
                let gain = perAchievement + (goal.biscuit ? cps * BISCUIT_GAIN : 0)
                for (const b of buildings) {
                    const at = goal.count(b.index, BUILDING_COUNT)
                    if (!Number.isInteger(b.owned) || !(b.price > 0)) gain = 0
                    if (b.owned >= at) continue
                    needs[b.index] = at
                    cost += seriesPrice(b.price, at - b.owned)
                    gain += (at - b.owned) * (unit(b) || 0)
                }
                // buildings alone already reached it, so the game is about to say so
                if (Object.keys(needs).length === 0 || !(gain > 0)) continue
                out.push(bundle(goal.name, needs, cost, gain, rate))
            }
        }
        return out
    }

    //* goalFor
    // the best bundle a building is part of
    function goalFor(list, building) {
        let best = null
        for (const goal of list)
            if (goal.needs[building.index] > building.owned && (!best || goal.payback < best.payback))
                best = goal
        return best
    }

    return { milkStrength, milkGain, goals, goalFor }
})()
window.Alakazam.strategy.milestones = api
