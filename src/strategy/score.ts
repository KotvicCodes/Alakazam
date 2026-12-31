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
    const { formatDuration } = window.Alakazam.parse

    //! Why upgrades are not scored against buildings
    // They used to be. An upgrade whose tooltip could not be parsed was given an
    // assumed gain of a few percent of current production, and then had to beat
    // the best building on payback like anything else.
    //
    // That was wrong in a way that got worse the longer you played. The assumed
    // gain scaled with CpS, so the very same hundred-cookie upgrade scored a 2000
    // second payback at 1 CpS and a 2 second payback at 1000 CpS. Early on, when
    // upgrades matter most, none of them were ever bought. Later, every one of
    // them looked irresistible. The behaviour flipped purely because production
    // had grown, which is not a reason to change your mind about an upgrade.
    //
    // Cookie Clicker upgrades are almost always worth buying the moment you can
    // afford them: they are cheap relative to their effect and most are permanent
    // multipliers. So they are simply bought, cheapest first, ahead of buildings.
    // Buying the cheapest first means the drain loop works through them in order
    // and an expensive one waits until it is comfortably affordable.
    //
    // Parsed effects are still computed, because they are worth reporting and
    // they break ties, but nothing hinges on whether a tooltip could be read.

    // crossing a count threshold unlocks that building's next tiered upgrade, so
    // the purchase is worth more than the buildings alone. rather than invent a
    // CpS figure for an upgrade that does not exist yet, credit it as a discount
    // on payback: a threshold-crossing batch is treated as a third better.
    const THRESHOLD_DISCOUNT = 0.67

    // buying a batch that costs no more than this share of the bank is treated as
    // spending pocket change: see the second rule in chooseAmount
    const SURPLUS_SHARE = 0.05

    //* WAIT_LIMIT_S
    // How long the engine will hold cookies back for something it cannot afford.
    // A minute is generous: past that, buying the best thing already on the shelf
    // wins, because it starts paying at once and its production shortens the wait
    // for the expensive one rather than lengthening it. See the note in decide.
    const WAIT_LIMIT_S = 60

    //* secondsToAfford
    // how long the bank needs to reach a price at the current rate. Zero when it
    // is already there, Infinity when nothing is being produced, which reads as
    // "never" and is exactly right: with no income, waiting achieves nothing.
    function secondsToAfford(building, view) {
        const short = building.price - view.cookies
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
            // "Clicking gains +1% of your CpS."
            m = /clicking gains \+?([\d.]+)% of your (?:cps|cookies per second)/i.exec(text)
            if (m && Number.isFinite(cps)) {
                return rate * cps * (parseFloat(m[1]) / 100)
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
                    // reported, not used to decide whether to buy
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

    //* saveOrSpend
    // The same choice as below, for a bank that golden cookies are paying out of.
    // Returns null when the reserve has no objection to the ordinary answer.
    function saveOrSpend(view, bank, buildings, inReach) {
        const { reserve } = window.Alakazam.strategy
        const best = buildings[0]
        const wait = (target, reason) => ({
            action: 'wait',
            target,
            amount: 0,
            payback: target.payback,
            measured: true,
            reason
        })

        // An upgrade the bank could pay for but the reserve is holding back needs
        // the surplus to build up. Buildings are always on sale, so without this
        // they would eat that surplus a purchase at a time and it never would.
        const held = inReach[0]
        if (held) {
            const gain = held.measured ? held.deltaCps : reserve.assumedGain(bank)
            if (paybackSeconds(held.price, gain) <= best.payback) {
                return wait(best, `banking for ${held.name} and Lucky`)
            }
        }

        const affordable = buildings.filter(b => b.affordable)
        if (affordable.length === 0) return null
        // out of reach but close enough to wait for, as below
        if (!best.affordable && secondsToAfford(best, view) <= WAIT_LIMIT_S) return null

        for (let i = 0; i < affordable.length; i++) {
            const pick = affordable[i]
            const worth = n => {
                const plain = pick.scoredCps * n
                // a batch may go past the milestone, and the rest is only buildings
                const towards = pick.goal ? Math.min(n, pick.goal.needs[pick.index] - pick.owned) : 0
                const gain = pick.goal
                    ? Math.max(
                          plain,
                          sumPrice(pick.price, towards) / pick.goal.payback +
                              pick.scoredCps * (n - towards)
                      )
                    : pick.goal === undefined && crossesThreshold(pick.owned, n)
                      ? plain / THRESHOLD_DISCOUNT
                      : plain
                return reserve.worthSpending(bank, view.cookies, sumPrice(pick.price, n), gain)
            }
            const runnerUp = affordable[i + 1] ? affordable[i + 1].payback : Infinity
            const amount = [chooseAmount(pick, runnerUp, view.cookies), 10, 1].find(
                (n, at, all) => n <= all[0] && worth(n)
            )
            if (!amount) continue
            // the ordinary path says the same thing with a better reason attached
            if (pick === best && amount === chooseAmount(pick, runnerUp, view.cookies)) return null
            const tier = tierNote(pick, amount)
            return {
                action: 'buyBuilding',
                target: pick,
                amount,
                payback: pick.payback,
                measured: true,
                reason: `${pick.name} x${amount}${tier}, spending past the reserve`
            }
        }
        return wait(best, 'banking for Lucky')
    }

    //! decide
    // Everything competes on payback. Upgrades no longer jump the queue simply for
    // being cheap: an upgrade is bought when it genuinely pays back faster than the
    // best building does, and otherwise cookies go into buildings. When nothing
    // affordable is worth it, wait rather than settle for a worse purchase.
    // Returns { action, target, amount, reason } where target carries the element.
    function decide(view) {
        const upgrades = scoreUpgrades(view)
        const { reserve, milestones } = window.Alakazam.strategy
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
        const bank = view.reserve || null

        // upgrades first, cheapest first: see the note at the top of the file. The
        // one thing that holds an upgrade back is a bank that is earning more from
        // golden cookies than the upgrade would add: see strategy/reserve.js
        const inReach = upgrades.filter(u => u.affordable)
        const nextUpgrade =
            inReach.find(u => reserve.worthSpending(bank, view.cookies, u.price, u.deltaCps)) || null
        const bestBuilding = buildings.length > 0 ? buildings[0] : null

        // `payback` is carried as a number rather than written into the reason.
        // The two say different things and change on different timescales: what
        // is being bought, and how good a deal it is. Folding them into one
        // sentence made a long line that wrapped over three rows in the panel and
        // left the reader picking the number back out of it.
        if (nextUpgrade) {
            return {
                action: 'buyUpgrade',
                target: nextUpgrade,
                amount: 1,
                payback: nextUpgrade.measured ? nextUpgrade.payback : Infinity,
                measured: nextUpgrade.measured,
                reason: `upgrade ${nextUpgrade.name}`
            }
        }

        if (!bestBuilding) {
            return {
                action: 'none',
                target: null,
                amount: 0,
                payback: Infinity,
                measured: false,
                reason: 'nothing scorable yet'
            }
        }

        if (bank) {
            const banked = saveOrSpend(view, bank, buildings, inReach)
            if (banked) return banked
        }

        if (bestBuilding.affordable) {
            const runnerUp = buildings.length > 1 ? buildings[1].payback : Infinity
            const amount = chooseAmount(bestBuilding, runnerUp, view.cookies)
            const tier = tierNote(bestBuilding, amount)
            return {
                action: 'buyBuilding',
                target: bestBuilding,
                amount,
                payback: bestBuilding.payback,
                measured: true,
                reason: `${bestBuilding.name} x${amount}${tier}`
            }
        }

        //! Saving, and when to stop
        // The best building is out of reach. Waiting for it is only right while it
        // is nearly here: cookies held back earn nothing, whereas a building bought
        // now starts paying immediately and brings the target closer rather than
        // pushing it away.
        //
        // There used to be no limit on this at all. Whenever the top of the ranking
        // was unaffordable the engine simply waited, however long that was going to
        // take, and never looked at the rest of the list. Cursors rank top for most
        // of a run and their price climbs 15% per cursor, so by the seven hundredth
        // one they cost thousands of times the bank: the engine sat there for hours
        // announcing "saving for Cursor" with a store full of buildings it could
        // have bought outright many times over.
        const away = secondsToAfford(bestBuilding, view)
        const affordable = buildings.filter(b => b.affordable)

        if (affordable.length > 0 && away > WAIT_LIMIT_S) {
            const pick = affordable[0]
            const runnerUp = affordable.length > 1 ? affordable[1].payback : Infinity
            const amount = chooseAmount(pick, runnerUp, view.cookies)
            const tier = tierNote(pick, amount)
            return {
                action: 'buyBuilding',
                target: pick,
                amount,
                payback: pick.payback,
                measured: true,
                reason: `${pick.name} x${amount}${tier}, ${bestBuilding.name} is ${formatDuration(away)} off`
            }
        }

        return {
            action: 'wait',
            target: bestBuilding,
            amount: 0,
            payback: bestBuilding.payback,
            measured: true,
            reason: `saving for ${bestBuilding.name}`
        }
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
