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
        CURSOR_TIERS,
        CURSOR_COUNTS,
        ACHIEVEMENT_COUNTS,
        ACHIEVEMENTS,
        EVERY,
        BISCUIT_GAIN,
        BUILDING_COUNT,
        KITTENS,
        MILK_PER_ACHIEVEMENT,
        SHADOW
    } = window.Alakazam.data.milestones
    const { PRICE_GROWTH } = window.Alakazam.data.buildings

    const shadow = new Set(SHADOW)

    //* milkGain
    // the share of production one more achievement adds, through the kittens owned
    function milkGain(upgrades, achievements) {
        if (!Array.isArray(upgrades) || !Array.isArray(achievements)) return 0
        const won = achievements.reduce((n, has, id) => n + (has && !shadow.has(id) ? 1 : 0), 0)
        const milk = won * MILK_PER_ACHIEVEMENT
        let mult = 1
        for (const [id, rate] of Object.entries(KITTENS)) {
            if (!upgrades[Number(id)]?.bought) continue
            mult *= (1 + (milk + MILK_PER_ACHIEVEMENT) * rate) / (1 + milk * rate)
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

    //* goals
    // everything within reach worth more than the buildings alone
    function goals({ buildings, cps, effectiveCps, upgrades, achievements }: Record<string, any>) {
        const rate = Math.max(cps || 0, effectiveCps || 0)
        if (!(cps > 0) || !Array.isArray(achievements)) return []
        const perAchievement = cps * milkGain(upgrades, achievements)
        const missing = id => achievements.length > id && !achievements[id]
        const unit = b => (b.perUnitCps > 0 ? b.perUnitCps : b.baseCps)
        const out = []

        for (const b of buildings) {
            if (!Number.isInteger(b.owned) || !(b.price > 0) || !(unit(b) > 0)) continue
            // the upgrade is priced off what the first one of these cost
            const base = b.price / PRICE_GROWTH ** b.owned
            const tier =
                b.index === 0
                    ? CURSOR_TIERS.find(t => t.at > b.owned)
                    : TIERS.map(t => ({ ...t, price: t.price * base, factor: 2 })).find(
                          t => t.at > b.owned
                      )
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
                    tier.at * unit(b) * (tier.factor - 1) +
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

    return { milkGain, goals, goalFor }
})()
window.Alakazam.strategy.milestones = api
