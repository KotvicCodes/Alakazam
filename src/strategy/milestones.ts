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
        DISCOUNTS,
        FIVE_FINGER,
        DIVINE_BAKERIES,
        CLICK_BOOSTS,
        MICE,
        MOUSE_SHARE,
        AURA_GLOVES,
        LUMINOUS_GLOVES,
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
        ASLEEP,
        MILK_PER_ACHIEVEMENT,
        SHADOW
    } = window.Alakazam.data.milestones
    const { PRICE_GROWTH } = window.Alakazam.data.buildings

    const shadow = new Set(SHADOW)
    const asleep = new Set(ASLEEP)

    const BREATH_OF_MILK = 1
    const DRAGON_CURSOR = 2
    const MASTER_OF_THE_ARMORY = 6
    // lends out a tenth of every aura the dragon has learned
    const REALITY_BENDING = 18
    // lifts every spirit a tier
    const SUPREME_INTELLECT = 20

    const SPIRIT_OF_LABOR = 6
    const MOTHER_SPIRIT = 8

    const BORN_AGAIN = 1

    //! What the rest of the run does to it

    //* owns
    // whether an upgrade is there and does anything
    function owns({ upgrades, ascensionMode }: Record<string, any>) {
        return id => !!upgrades?.[id]?.bought && !(ascensionMode === BORN_AGAIN && asleep.has(id))
    }

    //* auraGain
    // what an aura adds to the thing it is about, in full or lent out
    function auraGain(id, { auras = [], dragonLevel = 0 }: Record<string, any>) {
        const lent = auras.includes(REALITY_BENDING) && dragonLevel >= id + 4 ? 0.1 : 0
        const { amount } = window.Alakazam.data.dragon.AURAS.find(a => a.id === id)
        return amount * ((auras.includes(id) ? 1 : 0) + lent)
    }

    //* spiritGain
    // the same for a spirit, which counts for more the better its slot
    function spiritGain(id, kind, { auras = [], slots = [] }: Record<string, any>) {
        const { gods } = window.Alakazam.data
        const slot = slots.indexOf(id)
        if (slot === -1) return 0
        const tiers = auras.includes(SUPREME_INTELLECT) ? gods.TIERS.promoted : gods.TIERS.plain
        return gods.effectsOf(id).find(e => e.kind === kind).values[tiers[slot]]
    }

    //* milkStrength
    // what the milk is multiplied by before the kittens see it
    function milkStrength(run: Record<string, any>) {
        return (
            (owns(run)(SANTAS_MILK.id) ? 1 + SANTAS_MILK.gain : 1) *
            (1 + auraGain(BREATH_OF_MILK, run)) *
            (1 + spiritGain(MOTHER_SPIRIT, 'milk', run))
        )
    }

    //* upgradePrice
    // What an upgrade that is not in the store yet will ask for, as a share of its base
    // price. Buffs that change prices are left out: they will be over by then.
    function upgradePrice(run: Record<string, any>, { cookie = false } = {}) {
        const has = owns(run)
        let mult = 1 - auraGain(MASTER_OF_THE_ARMORY, run)
        for (const [id, factor] of Object.entries(DISCOUNTS)) if (has(Number(id))) mult *= factor
        if (has(FIVE_FINGER.id)) mult *= FIVE_FINGER.factor ** ((run.cursors || 0) / 100)
        if (cookie && has(DIVINE_BAKERIES.id)) mult *= DIVINE_BAKERIES.factor
        return mult
    }

    //* clickStrength
    // what a click is multiplied by, after the fingers and without buffs
    function clickStrength(run: Record<string, any>) {
        const has = owns(run)
        let mult = 1 + auraGain(DRAGON_CURSOR, run)
        mult *= 1 + spiritGain(SPIRIT_OF_LABOR, 'click', run)
        for (const [id, factor] of Object.entries(CLICK_BOOSTS)) if (has(Number(id))) mult *= factor
        if (has(AURA_GLOVES.id)) {
            const cap = has(LUMINOUS_GLOVES.id) ? LUMINOUS_GLOVES.cap : AURA_GLOVES.cap
            mult *= 1 + AURA_GLOVES.gain * Math.min(run.cursorLevel || 0, cap)
        }
        return mult
    }

    //* mouseShare
    // how much of production each click is worth on top of the fingers
    function mouseShare(run: Record<string, any>) {
        return MICE.filter(owns(run)).length * MOUSE_SHARE
    }

    //* kittens
    // what all of them together multiply production by, at a given strength of the milk.
    // Each multiplies by its own share of it, so stronger milk compounds over the set.
    function kittens(run: Record<string, any>, strength) {
        const has = owns(run)
        const milk = achievementsWon(run.achievements) * MILK_PER_ACHIEVEMENT * strength
        let mult = 1
        for (const [id, rate] of Object.entries(KITTENS)) if (has(Number(id))) mult *= 1 + milk * rate
        return mult
    }

    //* milkSourceGain
    // What one source of stronger milk adds, as a share of production without it. Every
    // other aura and spirit is worth the same share whether it is worn or not, so this
    // has to be as well: measured against production as it is, a source would lose value
    // the moment it was taken up, and could be swapped back out for what it replaced.
    //
    // `without` and `by` are what the milk is multiplied by before and after. Nothing is
    // known without a save, and nothing is claimed then either.
    function milkSourceGain(run, now, without, by) {
        if (!Array.isArray(run?.upgrades) || !Array.isArray(run?.achievements)) return 0
        const rest = milkStrength(run) / now
        return kittens(run, rest * by) / kittens(run, rest * without) - 1
    }

    //* breathOfMilkGain
    // Reality Bending lends out a tenth of the aura, and goes on doing so without it
    function breathOfMilkGain(run, amount) {
        if (!run) return 0
        const bare = { ...run, auras: (run.auras || []).filter(id => id !== BREATH_OF_MILK) }
        const lent = 1 + auraGain(BREATH_OF_MILK, bare)
        return milkSourceGain(run, 1 + auraGain(BREATH_OF_MILK, run), lent, lent + amount)
    }

    //* motherSpiritGain
    function motherSpiritGain(run, amount) {
        if (!run) return 0
        return milkSourceGain(run, 1 + spiritGain(MOTHER_SPIRIT, 'milk', run), 1, 1 + amount)
    }

    //* kittenGain
    // What one more kitten adds to production, as a share of it. NaN for an upgrade that
    // is none, or when there is no save to say how much milk there is.
    function kittenGain(run, id) {
        const rate = KITTENS[id]
        if (!rate || !Array.isArray(run?.upgrades) || !Array.isArray(run?.achievements)) return NaN
        return achievementsWon(run.achievements) * MILK_PER_ACHIEVEMENT * milkStrength(run) * rate
    }

    function achievementsWon(achievements) {
        return achievements.reduce((n, has, id) => n + (has && !shadow.has(id) ? 1 : 0), 0)
    }

    //* milkGain
    // the share of production one more achievement adds, through the kittens owned
    function milkGain(upgrades, achievements, strength = 1, ascensionMode = 0) {
        if (!Array.isArray(upgrades) || !Array.isArray(achievements)) return 0
        const has = owns({ upgrades, ascensionMode })
        const glass = MILK_PER_ACHIEVEMENT * strength
        const milk = achievementsWon(achievements) * glass
        let mult = 1
        for (const [id, rate] of Object.entries(KITTENS)) {
            if (!has(Number(id))) continue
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

    //* fingerGain
    // what one of the finger upgrades adds: to every cursor as a share of what it makes
    // now, and to a click before whatever multiplies clicks. Null for any other upgrade.
    function fingerGain(id, run, others) {
        if (!CURSOR_TIERS.some(t => t.id === id)) return null
        const has = owns(run)
        const then = other => other === id || has(other)
        return {
            gain: fingers(0.1, then, others) / fingers(0.1, has, others) - 1,
            click: fingers(1, then, others) - fingers(1, has, others)
        }
    }

    //* nextTier
    // The next upgrade a building count unlocks that is not owned already: buildings can
    // be sacrificed or sold after it was bought. `gain` is what it adds to every one of
    // them, as a share of what they make now, and `click` what it adds to a click before
    // whatever multiplies clicks.
    function nextTier(b, others, has) {
        if (b.index === 0) {
            const tier = CURSOR_TIERS.find(t => t.at > b.owned && !has(t.id))
            if (!tier) return null
            // the very first cursor unlocks two at once
            const unlocked = CURSOR_TIERS.filter(t => t.at === tier.at && !has(t.id))
            const then = id => unlocked.some(t => t.id === id) || has(id)
            return {
                at: tier.at,
                price: unlocked.reduce((sum, t) => sum + t.price, 0),
                gain: fingers(0.1, then, others) / fingers(0.1, has, others) - 1,
                click: fingers(1, then, others) - fingers(1, has, others)
            }
        }
        const at = TIERS.findIndex((t, i) => t.at > b.owned && !has(TIER_UPGRADES[b.index]?.[i]))
        if (at === -1) return null
        const unshackled = has(UNSHACKLED_BUILDINGS[b.index]) && has(UNSHACKLED_TIERS[at])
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
        dragonLevel,
        slots,
        cursorLevel
    }: Record<string, any>) {
        const rate = Math.max(cps || 0, effectiveCps || 0)
        // at the very start clicks are all there is
        if (!(rate > 0) || !Array.isArray(achievements)) return []
        const cursors = buildings.find(b => b.index === 0)?.owned
        const run = { upgrades, ascensionMode, auras, dragonLevel, slots, cursorLevel, cursors }
        const has = owns(run)
        const perAchievement = cps * milkGain(upgrades, achievements, milkStrength(run), ascensionMode)
        // the cursors make it cheaper, and there may be more of them by then
        const priced = (at, options?: { cookie: boolean }) =>
            upgradePrice({ ...run, cursors: Math.max(cursors || 0, at || 0) }, options)
        const clicked = clicksPerSecond * clickStrength(run)
        const missing = id => achievements.length > id && !achievements[id]
        const unit = b => (b.perUnitCps > 0 ? b.perUnitCps : b.baseCps)
        const others = buildings.reduce((n, b) => n + (b.index !== 0 && b.owned > 0 ? b.owned : 0), 0)
        const out = []

        for (const b of buildings) {
            if (!Number.isInteger(b.owned) || !(b.price > 0) || !(unit(b) > 0)) continue
            const tier = nextTier(b, others, has)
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
                    tier.price * priced(b.index === 0 ? tier.at : 0),
                    tier.at * unit(b) * tier.gain +
                        tier.click * clicked +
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
                let cost = (goal.biscuit || 0) * priced(goal.count(0, BUILDING_COUNT), { cookie: true })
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

    return {
        milkStrength,
        breathOfMilkGain,
        motherSpiritGain,
        kittenGain,
        upgradePrice,
        clickStrength,
        mouseShare,
        fingerGain,
        milkGain,
        goals,
        goalFor
    }
})()
window.Alakazam.strategy.milestones = api
