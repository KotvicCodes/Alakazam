// wrapped in an IIFE so its top-level names stay private: all content scripts
// share one scope, so bare top-level declarations across files would collide
export const api = (function () {
    //! Local Strategy Engine
    // Pure functions over a view of the store: given what we measured, decide the
    // single best next purchase and how many of it to buy. Nothing here touches
    // the DOM; it returns a decision and the purchase module executes it through
    // the fair-play input layer. Keeping this pure and separate is what lets
    // smarter scorers (buff timing, ascension) slot in later.
    //
    // Everything is scored on one scale: payback in seconds, price divided by the
    // cookies per second it adds. Buildings and upgrades compete directly, which
    // is what stops the extension buying a worthless upgrade purely because it
    // happened to be the cheapest thing on screen.

    const { PRICE_GROWTH, COUNT_THRESHOLDS } = window.Alakazam.data.buildings

    //! Saving for the right thing
    // Upgrades used to be bought cheapest first the moment the bank covered them, and
    // never saved for. Buildings are always on sale, so they ate the bank a purchase at a
    // time and an upgrade that would have doubled production stayed out of reach.
    //
    // Everything on offer now competes, whether it can be paid for yet or not, on the time
    // until it has been earned and has then earned itself back:
    //
    //   (price - bank) / income + price / added production
    //
    // What wins is bought, or saved for. Anything that pays for itself before the target
    // could be reached brings the target closer, and comes out ahead of it by that figure.
    //
    // An upgrade whose effect could not be read has no such figure. It is bought once it
    // is pocket change, and is otherwise taken to be worth a few percent of production.

    // crossing a count threshold unlocks that building's next tiered upgrade, so
    // the purchase is worth more than the buildings alone. rather than invent a
    // CpS figure for an upgrade that does not exist yet, credit it as a discount
    // on payback: a threshold-crossing batch is treated as a third better.
    const THRESHOLD_DISCOUNT = 0.67

    // buying a batch that costs no more than this share of the bank is treated as
    // spending pocket change: see the second rule in chooseAmount
    const SURPLUS_SHARE = 0.05

    // and an upgrade nothing is known about is bought once it costs no more than this
    const TRIFLE_SHARE = 0.1

    //* secondsToAfford
    // how long the bank needs to reach a price at the current rate. Zero when it
    // is already there, Infinity when nothing is being produced, which reads as
    // "never" and is exactly right: with no income, waiting achieves nothing.
    function secondsToAfford({ price }, view) {
        const short = price - view.cookies
        if (!(short > 0)) return 0
        const rate =
            Number.isFinite(view.effectiveCps) && view.effectiveCps > 0 ? view.effectiveCps : view.cps
        if (!Number.isFinite(rate) || rate <= 0) return Infinity
        return short / rate
    }

    //* paybackSeconds
    // how long the thing takes to pay for itself: price divided by the cookies per
    // second it adds. lower is better. returns Infinity when it cannot be scored.
    function paybackSeconds(price, deltaCps) {
        if (!Number.isFinite(price) || !Number.isFinite(deltaCps) || deltaCps <= 0) {
            return Infinity
        }
        return price / deltaCps
    }

    //* sumPrice
    // total cost of buying `count` units, as a geometric series over the 15% per
    // unit price growth. kept here as well as in act/store so this file stays pure
    // and independently testable.
    function sumPrice(nextUnitPrice, count) {
        if (!Number.isFinite(nextUnitPrice) || count <= 0) return Infinity
        if (count === 1) return nextUnitPrice
        return (nextUnitPrice * (Math.pow(PRICE_GROWTH, count) - 1)) / (PRICE_GROWTH - 1)
    }

    //! Upgrade effects
    // Upgrade tooltips describe their effect in prose. These patterns cover the
    // shapes that carry almost all of the value in a run; anything unrecognised
    // falls back to the pessimistic prior above rather than being guessed at.

    //* normaliseName
    // tooltips say "Cursors", "Factories" and "Clones"; the store says "Cursor",
    // "Factory" and "You". compare on a lowercase, de-pluralised form.
    function normaliseName(name) {
        const n = (name || '').trim().toLowerCase()
        const singular = n.endsWith('ies') ? n.slice(0, -3) + 'y' : n.endsWith('s') ? n.slice(0, -1) : n
        return singular === 'clone' ? 'you' : singular
    }

    function findBuilding(buildings, name) {
        const wanted = normaliseName(name)
        // The catalog includes the tooltip heading and tags before the effect.
        // Only the building immediately before "are"/"gain" names the target.
        return (
            buildings.find(b => {
                const key = normaliseName(b.name)
                return wanted === key || wanted.endsWith(' ' + key)
            }) || null
        )
    }

    //* buildingContribution
    // how much of current production one building line is responsible for
    function buildingContribution(building) {
        const cps = Number.isFinite(building.perUnitCps) ? building.perUnitCps : building.baseCps
        if (!Number.isFinite(cps) || !Number.isFinite(building.owned)) return NaN
        return cps * building.owned
    }

    // percent of the prestige level that each heavenly chip upgrade in the store reaches
    const PRESTIGE_SHARES = [5, 25, 50, 75, 100]

    function clickStrength(view) {
        if (!Array.isArray(view.owned)) return 1
        const { milestones } = window.Alakazam.strategy
        const cursors = view.buildings.find(b => b.index === 0)?.owned
        return milestones.clickStrength({ ...view, upgrades: view.owned, cursors })
    }

    //* productionClicks
    // the part of what clicking brings in that is a share of production. Only that part
    // grows with a Frenzy: the base click and the fingers are the same in and out of one.
    function productionClicks(view, cps) {
        const share = window.Alakazam.strategy.milestones.mouseShare({ ...view, upgrades: view.owned })
        const made = share * cps * (view.clicksPerSecond || 0) * clickStrength(view)
        return Math.min(made, view.clickCps || 0)
    }

    //* knownGain
    // the upgrades whose text does not say what they are worth: the fingers, which depend
    // on each other and on the rest of the store, and the ones about golden cookies
    function knownGain(id, view, cps) {
        if (!Number.isInteger(id) || !Array.isArray(view.owned)) return NaN
        const { milestones, reserve } = window.Alakazam.strategy
        const cursors = view.buildings.find(b => b.index === 0)
        const others = view.buildings.reduce(
            (n, b) => n + (b.index !== 0 && b.owned > 0 ? b.owned : 0),
            0
        )
        const more = milestones.fingerGain(id, { ...view, upgrades: view.owned }, others)
        if (more) {
            const clicks = Number.isFinite(view.clicksPerSecond) ? view.clicksPerSecond : 0
            const made = cursors ? buildingContribution(cursors) : 0
            return (made || 0) * more.gain + more.click * clicks * clickStrength(view)
        }
        return reserve.goldenGain(id, view.reserve, cps + productionClicks(view, cps), view.cookies)
    }

    //* upgradeDeltaCps
    // estimated cookies per second an upgrade would add. NaN when the description
    // is missing entirely; the prior is applied by the caller so that the reason
    // for a guess stays visible.
    function upgradeDeltaCps(upgrade, view) {
        const text = (upgrade.description || '').replace(/\s+/g, ' ')
        if (!text) return NaN
        // the reserve is priced on production without buffs, and buildings are scaled
        // to match, so a share of production has to be a share of the same one
        const cps = view.reserve ? view.reserve.baseCps : view.cps

        // Kittens scale with milk rather than stating a number, so theirs is worked out
        // from the save. The crate is stamped with the id of its upgrade.
        const kitten = window.Alakazam.strategy.milestones.kittenGain(
            { ...view, upgrades: view.owned, achievements: view.won },
            /^id:(\d+)$/.exec(upgrade.key || '')?.[1]
        )
        if (Number.isFinite(kitten) && Number.isFinite(cps)) return cps * kitten

        const id = /^id:(\d+)$/.exec(upgrade.key || '')?.[1]
        const known = knownGain(Number(id), view, cps)
        if (Number.isFinite(known)) return known

        // This doubles the base mouse/cursor terms before additive finger and
        // clicking bonuses. The measured totals do not separate those terms,
        // and their size cannot establish which bonuses are owned. Keep the
        // gain unknown until those base components can be measured separately.
        if (/mouse and cursors are twice as efficient/i.test(text)) {
            return NaN
        }

        // "Cursors are twice as efficient." / "... are 4 times as efficient."
        let m = /([\w' ]+?) are (twice|thrice|[\d.]+ times) as efficient/i.exec(text)
        if (m) {
            const building = findBuilding(view.buildings, m[1])
            const factor =
                m[2].toLowerCase() === 'twice'
                    ? 2
                    : m[2].toLowerCase() === 'thrice'
                      ? 3
                      : parseFloat(m[2])
            const contribution = building ? buildingContribution(building) : NaN
            if (Number.isFinite(contribution) && Number.isFinite(factor)) {
                let delta = contribution * (factor - 1)
                // grandma synergies also boost another building line by +1% per N grandmas
                const syn =
                    /([\w' ]+?) gain \+?([\d.]+)% (?:cps|cookies per second) per (?:(\d+) )?grandmas?/i.exec(
                        text
                    )
                if (syn && building) {
                    const target = findBuilding(view.buildings, syn[1])
                    const targetCps = target ? buildingContribution(target) : NaN
                    const pct = parseFloat(syn[2])
                    const per = syn[3] ? parseFloat(syn[3]) : 1
                    if (
                        Number.isFinite(targetCps) &&
                        Number.isFinite(building.owned) &&
                        Number.isFinite(pct) &&
                        per > 0
                    ) {
                        delta += targetCps * (pct / 100) * (building.owned / per)
                    }
                }
                return delta
            }
        }

        // "Farms gain +5% CpS per wizard tower. Wizard towers gain +0.1% CpS per farm."
        const pairs = [
            ...text.matchAll(
                /([\w' ]+?) gain \+?([\d.]+)% (?:CpS|cookies per second) per ([\w' ]+?)\./gi
            )
        ]
        if (pairs.length) {
            const gains = pairs.map(([, name, pct, per]) => {
                const gaining = findBuilding(view.buildings, name)
                const counted = findBuilding(view.buildings, per)
                if (!gaining || !counted) return 0
                return buildingContribution(gaining) * (parseFloat(pct) / 100) * counted.owned
            })
            const sum = gains.reduce((a, b) => a + b, 0)
            if (Number.isFinite(sum)) return sum
        }

        // "Grandmas gain +1% ..." / "Farms are 5% more efficient"
        m = /([\w' ]+?) (?:gain|are)\s*\+?([\d.]+)% (?:more )?(?:efficient|productive|cookies)/i.exec(
            text
        )
        if (m) {
            const building = findBuilding(view.buildings, m[1])
            const contribution = building ? buildingContribution(building) : NaN
            const pct = parseFloat(m[2])
            if (Number.isFinite(contribution) && Number.isFinite(pct)) {
                return contribution * (pct / 100)
            }
        }

        // "Cookie production multiplier +5%" and its phrasings
        m = /(?:cookie production(?: multiplier)?|cookies? per second)\s*\+?([\d.]+)%/i.exec(text)
        if (!m) m = /\+([\d.]+)% (?:cookie production|cookies? per second)/i.exec(text)
        if (m) {
            const pct = parseFloat(m[1])
            if (Number.isFinite(pct) && Number.isFinite(cps)) return cps * (pct / 100)
        }

        // "Unlocks 25% of the potential of your prestige level." Each names the share
        // reached with it, and the ones before it are always owned.
        m = /unlocks ([\d.]+)% of the potential/i.exec(text)
        if (m && view.prestige >= 0 && Number.isFinite(cps)) {
            const share = parseFloat(m[1])
            const before = PRESTIGE_SHARES.filter(at => at < share).pop() || 0
            const level = view.prestige / 1e4
            return (cps * level * (share - before)) / (1 + level * before)
        }

        // a kitten without a save to read the milk from. they are reliably strong, so
        // treat them as a solid multiplier rather than unknown.
        if (/you gain more cps the more milk you have/i.test(text)) {
            return Number.isFinite(cps) ? cps * 0.1 : NaN
        }

        //! Clicking upgrades
        // These were the worst blind spot. Their entire effect lands on click
        // income, which nothing was measuring, so every one of them parsed to
        // "unknown" no matter how strong it was. With a measured click rate they
        // convert to cookies per second like anything else.
        const rate = Number.isFinite(view.clicksPerSecond) ? view.clicksPerSecond : 0
        if (rate >= 0) {
            // "Clicking is 10% more powerful."
            m = /clicking is ([\d.]+)% more powerful/i.exec(text)
            if (m && Number.isFinite(view.clickCps)) return view.clickCps * (parseFloat(m[1]) / 100)

            // "Clicking gains +1% of your CpS."
            m = /clicking gains \+?([\d.]+)% of your (?:cps|cookies per second)/i.exec(text)
            if (m && Number.isFinite(cps)) {
                return rate * cps * (parseFloat(m[1]) / 100) * clickStrength(view)
            }

            // "The mouse and cursors gain +0.1 cookies for each non-cursor object owned."
            m = /gain \+?([\d.]+) cookies? for each non-cursor/i.exec(text)
            if (m) {
                const nonCursor = view.buildings
                    .filter(b => normaliseName(b.name) !== 'cursor')
                    .reduce((n, b) => n + (Number.isFinite(b.owned) ? b.owned : 0), 0)
                return rate * parseFloat(m[1]) * nonCursor
            }
        }

        return NaN
    }

    //* scoreUpgrades
    // every buyable upgrade with a payback attached. `estimated` records whether
    // the figure came from the tooltip or from the fallback prior, so the log can
    // say which, and so a future version can prefer measured effects.
    function scoreUpgrades(view) {
        return view.upgrades
            .filter(u => u.kind === 'buy')
            .map(u => {
                const parsed = upgradeDeltaCps(u, view)
                const measured = Number.isFinite(parsed) && parsed > 0
                return {
                    ...u,
                    deltaCps: measured ? parsed : NaN,
                    measured,
                    // worked out, and it adds nothing as things are: a click upgrade while
                    // nobody clicks. That is not the same as a gain nobody can tell.
                    useless: parsed <= 0,
                    payback: measured ? paybackSeconds(u.price, parsed) : Infinity
                }
            })
            .sort((a, b) => a.price - b.price)
    }

    //! Buildings

    //* crossesThreshold
    // whether buying `count` more takes this building past a tier boundary
    function crossesThreshold(owned, count) {
        if (!Number.isFinite(owned)) return false
        return COUNT_THRESHOLDS.some(t => owned < t && owned + count >= t)
    }

    //* rankBuildings
    // scores every building we could eventually buy by payback, best first. a
    // building with no readable per-unit CpS (Infinity payback) sorts to the back.
    //
    // `goals` are the milestones within reach, priced: see strategy/milestones.js.
    // Without them, when the save cannot be read, a tier within reach is worth a
    // flat discount instead.
    function rankBuildings(buildings, goals = null) {
        const { goalFor } = window.Alakazam.strategy.milestones
        return buildings
            .map(b => {
                // prefer the exact tooltip figure; before a building is owned that
                // is NaN, so fall back to its published base production
                const cps = Number.isFinite(b.perUnitCps) && b.perUnitCps > 0 ? b.perUnitCps : b.baseCps
                let payback = paybackSeconds(b.price, cps)
                if (goals) {
                    const goal = goalFor(goals, b)
                    const helps = !!goal && goal.payback < payback
                    if (helps) payback = goal.payback
                    return { ...b, scoredCps: cps, payback, goal: helps ? goal : null }
                }
                const nextUnitCrosses = crossesThreshold(b.owned, 1)
                if (nextUnitCrosses && Number.isFinite(payback)) payback *= THRESHOLD_DISCOUNT
                return { ...b, scoredCps: cps, payback, crossesThreshold: nextUnitCrosses }
            })
            .sort((a, b) => a.payback - b.payback)
    }

    // what a batch is for, when it is for more than the buildings in it
    function tierNote(building, count) {
        if (building.goal) return `, towards ${building.goal.name}`
        if (building.goal === null) return ''
        return crossesThreshold(building.owned, count) ? ', crosses tier' : ''
    }

    //! chooseAmount
    // How many to buy in one go. Three rules, and the largest wins.
    //
    // Rule one, efficiency. Buying one at a time always has the best payback,
    // because each unit costs 15% more than the last. So the question is not "is
    // bulk cheaper" (it never is) but "how many would a one-at-a-time loop have
    // bought before something else became the better target". Buying exactly that
    // many in one click gives an identical outcome far quicker. That count is
    // where this building's payback would overtake the runner-up:
    //
    //   price * 1.15^n / cps <= runnerUpPayback
    //   n <= log(runnerUpPayback * cps / price) / log(1.15)
    //
    // Rule two, thresholds. If a batch would take the building past 10, 25, 50 and
    // so on, it unlocks that building's next tiered upgrade, which is usually
    // worth more than the buildings in the batch. Reaching the boundary is worth
    // paying slightly worse payback for.
    //
    // Rule three, surplus. In practice buildings stay tightly ranked, so rule one
    // almost always says one and the extension spends the whole game clicking
    // singles. That is the wrong trade once the bank dwarfs the purchase: every
    // single costs a click and a redraw wait, so converting a big bank into
    // buildings one at a time wastes far more in elapsed time than the few percent
    // of ordering efficiency it protects. When a batch costs under a twentieth of
    // the bank, take the batch.
    //
    // All three are capped by what is affordable and snapped to a size the store
    // offers.
    function chooseAmount(best, runnerUpPayback, bank) {
        const offered = [100, 10, 1]
        if (!Number.isFinite(best.scoredCps) || best.scoredCps <= 0) return 1

        let efficient = Infinity
        if (Number.isFinite(runnerUpPayback) && runnerUpPayback > 0) {
            const ratio = (runnerUpPayback * best.scoredCps) / best.price
            // ratio <= 1 means the runner-up is already at least as good: buy one
            // and re-evaluate rather than committing to a batch
            efficient = ratio <= 1 ? 1 : Math.floor(Math.log(ratio) / Math.log(PRICE_GROWTH))
        }

        // everything a milestone still needs is one purchase in several parts
        if (best.goal && best.payback <= runnerUpPayback) {
            efficient = Math.max(efficient, best.goal.needs[best.index] - best.owned)
        }

        for (const n of offered) {
            const cost = sumPrice(best.price, n)
            if (cost > bank) continue
            if (n <= efficient) return n
            // a priced milestone has already had its say above
            if (best.goal === undefined && crossesThreshold(best.owned, n)) return n
            if (cost <= bank * SURPLUS_SHARE) return n
        }
        return 1
    }

    //* soonest
    // seconds until something has been earned and has earned itself back. `gain` is what
    // it adds per second. A milestone is paid for in one go, whatever it is made of.
    function soonest(view, price, gain) {
        return secondsToAfford({ price }, view) + paybackSeconds(price, gain)
    }

    //* contest
    // every purchase that does something, the best first
    function contest(view, upgrades, buildings) {
        const base = view.reserve ? view.reserve.baseCps : view.cps
        const entries = upgrades
            .filter(u => !u.useless)
            .map(target => {
                const gain = target.measured
                    ? target.deltaCps
                    : window.Alakazam.strategy.reserve.assumedGain({ baseCps: base })
                return {
                    upgrade: true,
                    target,
                    gain,
                    payback: paybackSeconds(target.price, gain),
                    score: soonest(view, target.price, gain)
                }
            })
        for (const target of buildings) {
            const { goal } = target
            entries.push({
                upgrade: false,
                target,
                gain: target.scoredCps,
                payback: target.payback,
                score:
                    goal && goal.cost > 0
                        ? Math.min(
                              soonest(view, goal.cost, goal.gain),
                              soonest(view, target.price, target.scoredCps)
                          )
                        : soonest(view, target.price, target.price / target.payback)
            })
        }
        return entries.sort((a, b) => a.score - b.score || a.payback - b.payback)
    }

    //* runnerUp
    // The figure of the best of the others, with all but the last of a batch bought. What is
    // still being saved for counts with the time that takes: a batch must not run past the
    // point where waiting for it is the better plan. Nor past the point where an upgrade for
    // the very building has become worth more than another one of them.
    function runnerUp(rivals, target, count, view) {
        const later = {
            ...view,
            buildings: view.buildings.map(b =>
                b.name === target.name ? { ...b, owned: b.owned + count - 1 } : b
            )
        }
        const scores = rivals.map(e => {
            if (count === 1 || !e.upgrade || !e.target.measured) return e.score
            const gain = upgradeDeltaCps(e.target, later)
            return gain > e.gain ? soonest(view, e.target.price, gain) : e.score
        })
        return Math.min(Infinity, ...scores)
    }

    //* order
    // The purchase a contestant comes down to, or null when the bank earns more from
    // golden cookies than any amount of it would: see strategy/reserve.js
    function order(entry, entries, view) {
        const { reserve } = window.Alakazam.strategy
        const bank = view.reserve || null
        const { target } = entry
        if (entry.upgrade) {
            if (!reserve.worthSpending(bank, view.cookies, target.price, target.deltaCps)) return null
            return {
                action: 'buyUpgrade',
                target,
                amount: 1,
                payback: target.payback,
                measured: target.measured,
                reason: `upgrade ${target.name}`
            }
        }
        const rivals = entries.filter(e => e !== entry && e.score >= entry.score)
        const second = runnerUp(rivals, target, 1, view)
        let most = chooseAmount(target, second, view.cookies)
        for (const n of [100, 10]) {
            const then = most < n ? second : runnerUp(rivals, target, n, view)
            if (then >= second) continue
            // with an upgrade for it about to go first, the next tier can wait as well
            const plain = { ...target, goal: target.goal ?? null }
            most = Math.min(most, chooseAmount(plain, then, view.cookies))
        }
        const worth = n => {
            const plain = target.scoredCps * n
            // a batch may go past the milestone, and the rest is only buildings
            const towards = target.goal ? Math.min(n, target.goal.needs[target.index] - target.owned) : 0
            const gain = target.goal
                ? Math.max(
                      plain,
                      sumPrice(target.price, towards) / target.goal.payback +
                          target.scoredCps * (n - towards)
                  )
                : target.goal === undefined && crossesThreshold(target.owned, n)
                  ? plain / THRESHOLD_DISCOUNT
                  : plain
            return reserve.worthSpending(bank, view.cookies, sumPrice(target.price, n), gain)
        }
        const amount = bank ? [most, 10, 1].find(n => n <= most && worth(n)) : most
        if (!amount) return null
        return {
            action: 'buyBuilding',
            target,
            amount,
            payback: target.payback,
            measured: true,
            reason: `${target.name} x${amount}${tierNote(target, amount)}`
        }
    }

    //! decide
    // Returns { action, target, amount, reason } where target carries the element.
    //
    // `payback` is carried as a number rather than written into the reason. The two say
    // different things and change on different timescales: what is being bought, and how
    // good a deal it is.
    function decide(view) {
        const upgrades = scoreUpgrades(view)
        const { milestones } = window.Alakazam.strategy
        const goals = view.won
            ? milestones.goals({
                  ...view,
                  // a milestone outlasts the buff that happens to be running
                  cps: view.reserve ? view.reserve.baseCps : view.cps,
                  upgrades: view.owned,
                  achievements: view.won
              })
            : null
        const buildings = rankBuildings(view.buildings, goals).filter(b => Number.isFinite(b.payback))
        const entries = contest(view, upgrades, buildings)

        const trifle = upgrades.find(
            u => !u.measured && u.affordable && u.price <= view.cookies * TRIFLE_SHARE
        )
        const taken = trifle && order({ upgrade: true, target: trifle }, entries, view)
        if (taken) return taken

        const best = entries[0]
        if (!best) {
            return {
                action: 'none',
                target: null,
                amount: 0,
                payback: Infinity,
                measured: false,
                reason: 'nothing scorable yet'
            }
        }

        const wait = (reason: string) => ({
            action: 'wait',
            target: best.target,
            amount: 0,
            payback: best.payback,
            measured: true,
            reason
        })
        if (!best.target.affordable) return wait(`saving for ${best.target.name}`)

        const now = order(best, entries, view)
        if (now) return now
        // The reserve is holding it back until the bank has that much to spare. Buildings
        // are always on sale, and would eat the surplus before it got there.
        if (best.upgrade) return wait(`banking for ${best.target.name} and Lucky`)
        for (const entry of entries.slice(1)) {
            const instead = entry.target.affordable && order(entry, entries, view)
            if (instead) return { ...instead, reason: `${instead.reason}, spending past the reserve` }
        }
        return wait('banking for Lucky')
    }

    window.Alakazam = window.Alakazam || ({} as typeof window.Alakazam)
    return {
        decide,
        rankBuildings,
        scoreUpgrades,
        upgradeDeltaCps,
        paybackSeconds,
        chooseAmount,
        crossesThreshold,
        sumPrice
    }
})()
window.Alakazam.strategy = api as typeof window.Alakazam.strategy
