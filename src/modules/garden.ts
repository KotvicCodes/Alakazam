// wrapped in an IIFE so its top-level names stay private: all content scripts
// share one scope, so bare top-level declarations across files would collide
export const api = (function () {
    //! Garden
    // A 6x6 plot where planting the right pair of seeds next to each other can
    // mutate into a new species. Unlocking the whole seed log is the long game:
    // it is worth ten sugar lumps and a permanent bonus when sacrificed.
    //
    // The garden is the clearest case for reading the save. The plot contents and
    // the seed log are both in there exactly, and neither is rendered anywhere:
    // working them out from the page would mean hovering all thirty six tiles
    // every pass. Reading them costs nothing, so this module knows the whole
    // garden state for free.
    //
    // One thing the save does not settle is whether a plant has finished growing.
    // Tiles carry an age, but the age at which a plant counts as mature differs
    // per species, and those thresholds are not something this extension can read.
    // So maturity is confirmed from the live growth sprite, the same four stages
    // a player sees. Tooltip descriptions also mention maturity on young plants
    // and cannot establish that a plant is ready to harvest.

    const { simulateClick } = window.Alakazam.safety.input('garden')
    const { save, store, registry, live, buffs, income } = window.Alakazam
    const plants = window.Alakazam.data.plants

    const INTERVAL_MS = 20000
    const SIZE = 6

    let lastActionAt = 0

    // ids from Cookie Clicker 2.058
    const EDEN = 380
    // the tool that sacrifices the garden, unlocked only by a complete seed log
    const SACRIFICE_TOOL = 'gardenTool-3'
    const FARM_CROP = 'bakerWheat'
    const FARM = 2

    // a mutation this likely per tick, in percent, is quicker than waiting for weeds
    const QUICK_CHANCE = 1

    //! Reading the plot

    function unlockedKeys(garden) {
        const keys = []
        for (let i = 0; i < plants.PLANTS.length; i++) {
            if (garden.unlocked[i]) keys.push(plants.PLANTS[i].key)
        }
        return keys
    }

    function state() {
        const garden = save.minigame('garden')
        const farm = save.building(FARM)
        if (!garden || !farm || farm.level < 1) return null

        const unlocked = unlockedKeys(garden)
        const occupied = []
        const empty = []

        for (let y = 0; y < SIZE; y++) {
            for (let x = 0; x < SIZE; x++) {
                if (!plants.isTileUnlocked(x, y, farm.level)) continue
                const tile = garden.plot[y][x]
                if (tile.empty) empty.push({ x, y })
                else occupied.push({ ...tile, plant: plants.byId(tile.plantId) })
            }
        }

        return {
            unlocked,
            unlockedCount: unlocked.length,
            total: plants.PLANTS.length,
            complete: unlocked.length >= plants.PLANTS.length,
            soil: garden.soil,
            sacrificed: garden.convertTimes > 0,
            frozen: garden.frozen,
            occupied,
            empty,
            // the plot only grows to a full 6x6 at farm level 9, so tiles beyond
            // the unlocked area simply never report as plantable
            plotTiles: occupied.length + empty.length
        }
    }

    //! Goals

    //* nextGoal
    // the cheapest not-yet-unlocked plant we could actually attempt: every parent
    // its recipe needs is already in the seed log. picking the highest chance
    // among those keeps the wait down.
    //
    // One that has already sprouted only has to ripen, which can take a thousand ticks.
    // More parents would do nothing for it, so the ground goes to the next one.
    function nextGoal(s) {
        let best = null
        const sprouted = (s.occupied || []).map(tile => tile.plant?.key)
        let quickWaits = false
        const slots = s.plotTiles ?? SIZE * SIZE
        for (const plant of plants.PLANTS) {
            if (s.unlocked.indexOf(plant.key) !== -1 || sprouted.indexOf(plant.key) !== -1) continue
            for (const recipe of plants.recipesFor(plant.key)) {
                if (!plants.reachable(recipe, s.unlocked, slots)) continue
                const candidate = { plant, recipe }
                // Total plot size alone cannot establish room for a recipe.
                // Immortal plants may permanently block every eight-parent
                // nursery while another mutation remains possible nearby.
                if (Array.isArray(s.occupied) && Array.isArray(s.empty) && !nurseryFor(s, candidate)) {
                    // on a full plot nothing has room, and a quick one only waits for some
                    if (s.empty.length === 0 && recipe.chance >= QUICK_CHANCE) quickWaits = true
                    continue
                }
                if (!best || recipe.chance > best.recipe.chance) best = candidate
            }
        }
        if (best && best.recipe.chance >= QUICK_CHANCE) return best
        return quickWaits ? null : sporeGoal(s) || best
    }

    //* sporeGoal
    // Most of the seed log grows from two spores that no mutation leads to: see SPORES
    // in data/plants.js. `growing` is when both are on their way and only have to ripen,
    // `wild` when there is no meddleweed seed yet and one has to turn up by itself.
    function sporeGoal(s) {
        const { from, keys } = plants.SPORES
        const missing = keys.filter(key => s.unlocked.indexOf(key) === -1)
        if (missing.length === 0) return null
        const planted = (s.occupied || []).map(tile => tile.plant?.key)
        return {
            plant: plants.byKey(missing[0]),
            recipe: { target: missing[0], parents: [], chance: 0 },
            spores: {
                wild: s.unlocked.indexOf(from) === -1,
                growing: missing.every(key => planted.indexOf(key) !== -1)
            }
        }
    }

    //! Acting on tiles

    function tileEl(x, y) {
        return document.getElementById(`gardenTile-${x}-${y}`)
    }

    function seedEl(plantId) {
        return document.getElementById(`gardenSeed-${plantId}`)
    }

    //* stageOf
    // buildPlot in the game's minigameGarden.js renders bud/sprout/bloom/mature
    // in columns 1/2/3/4 of its 48px sprite sheet. buildPanel renders each seed
    // in column 0 of the same species row (which is NOT always the plant id).
    // https://github.com/ozh/cookieclicker/blob/gh-pages/minigameGarden.js
    // compare those live sprites instead of interpreting localized tooltip prose.
    // never cache readiness: even the same species can be replanted between ticks.
    // the game keeps the sprites up to date while the garden is closed, so whether the
    // tile takes up any room on the page says nothing about them.
    function stageOf(tile) {
        const el = tileEl(tile.x, tile.y)
        const icon = document.getElementById(`gardenTileIcon-${tile.x}-${tile.y}`)
        const seed = seedEl(tile.plantId)
        const seedIcon = seed ? seed.querySelector<HTMLElement>('.gardenSeedIcon') : null
        if (!el || !el.isConnected || !icon || !el.contains(icon) || !seedIcon) return null
        if (el.style.display !== 'block' || icon.style.display !== 'block') return null

        const position = spritePosition(icon)
        const reference = spritePosition(seedIcon)
        if (!position || !reference || reference.x !== 0 || position.y !== reference.y) return null
        const stage = -position.x / 48
        return Number.isInteger(stage) && stage >= 1 && stage <= 4 ? stage : null
    }

    function spritePosition(el) {
        const match = /^(-?\d+)px\s+(-?\d+)px$/.exec(el.style.backgroundPosition || '')
        if (!match) return null
        const x = Number(match[1])
        const y = Number(match[2])
        return y <= 0 && y % 48 === 0 ? { x, y } : null
    }

    function isAdjacent(a, b) {
        return Math.abs(a.x - b.x) <= 1 && Math.abs(a.y - b.y) <= 1 && (a.x !== b.x || a.y !== b.y)
    }

    function compareScores(a, b) {
        for (let i = 0; i < a.length; i++) {
            if (a[i] !== b[i]) return a[i] - b[i]
        }
        return 0
    }

    //* bestNursery
    // find the best empty tile that can host the current recipe's mutation, along
    // with the adjacent occupied parent tiles it uses and the empty neighbors left
    // to plant into
    function bestNursery(s, goal) {
        if (
            !s ||
            !goal ||
            !goal.recipe ||
            !Array.isArray(s.occupied) ||
            !Array.isArray(s.empty) ||
            s.empty.length === 0
        )
            return null

        const parents = goal.recipe.parents
        const neededCounts = {}
        for (const key of parents) {
            neededCounts[key] = (neededCounts[key] || 0) + 1
        }

        let best = null
        for (const center of s.empty) {
            const seenCounts = {}
            const matchedTiles = []
            for (const tile of s.occupied) {
                if (!isAdjacent(tile, center)) continue
                const key = tile.plant && tile.plant.key
                if (key && (seenCounts[key] || 0) < (neededCounts[key] || 0)) {
                    seenCounts[key] = (seenCounts[key] || 0) + 1
                    matchedTiles.push(tile)
                }
            }

            const missing = []
            for (const key of parents) {
                if (seenCounts[key] > 0) seenCounts[key]--
                else missing.push(key)
            }

            const neighbors = s.empty.filter(t => isAdjacent(t, center))
            if (neighbors.length < missing.length) continue

            const score = [
                matchedTiles.length,
                neighbors.length,
                neighbors.indexOf(s.empty[0]) !== -1 ? 1 : 0
            ]
            if (!best || compareScores(score, best.score) > 0) {
                best = { center, matchedTiles, missing, neighbors, score }
            }
        }
        return best
    }

    //* nurseryFor
    // the same with what may be uprooted for it out of the way, when there is no room
    // for it as things stand
    function nurseryFor(s, goal) {
        const nursery = bestNursery(s, goal)
        if (nursery || !Array.isArray(s.occupied) || !Array.isArray(s.empty)) return nursery
        const inTheWay = s.occupied.filter(tile => replaceable(tile, s, goal))
        const left = s.occupied.filter(tile => !inTheWay.includes(tile))
        return bestNursery({ ...s, occupied: left, empty: s.empty.concat(inTheWay) }, goal)
    }

    //* layoutFor
    // the plant every tile should hold for the current goal, or null when nothing can be
    // planted for it. A full plot of seeds may cost at most this share of the bank. The
    // fewest parents that work are always allowed: the game refuses what cannot be paid.
    const SEED_SHARE = 0.5
    // A layout is kept until the recipe, much of the ground or the money for it changes: one
    // worked out anew each time would keep moving parents that take hours to grow.
    const RICHER = 2
    let planned = { recipe: '', affordable: [], plan: null }

    function layoutFor(s, goal) {
        if (!goal?.recipe?.parents.length || goal.spores) return null
        if (!nurseryFor(s, goal)) return null
        const { parents } = goal.recipe
        const { cookies, cps } = live.readGlobals()
        const prices = Object.fromEntries(
            parents.map(key => [key, plants.seedPrice(key, income.grossCps(cps || 0))])
        )
        const budget = (cookies || 0) * SEED_SHARE
        const tiles = s.empty
            .map(tile => ({ x: tile.x, y: tile.y, plant: null }))
            .concat(
                s.occupied
                    .filter(tile => replaceable(tile, s, goal))
                    .map(tile => ({
                        x: tile.x,
                        y: tile.y,
                        plant: tile.plant.key,
                        dear: plants.VALUABLE.indexOf(tile.plant.key) !== -1,
                        ticks: plants.growingTicks(tile.plant.key)
                    }))
            )
            .sort((a, b) => a.y - b.y || a.x - b.x)
        const affordable = parents.map(key => Math.min(tiles.length, Math.floor(budget / prices[key])))
        const { layout, stillFits } = window.Alakazam.strategy.garden
        const recipe = parents.join()
        const open = usableTiles(s, goal)
        const keeps =
            planned.plan && planned.recipe === recipe && stillFits({ ...planned.plan, parents, open })
        const bill = tiles.reduce((sum, { x, y, plant }) => {
            const key = planned.plan?.roles[`${x},${y}`]
            return key && key !== plant ? sum + prices[key] : sum
        }, 0)
        const richer = affordable.some((n, i) => n > 0 && n >= planned.affordable[i] * RICHER)
        if (!keeps || bill > budget || richer)
            planned = { recipe, affordable, plan: layout({ tiles, parents, prices, budget }) }
        return planned.plan
    }

    //* usableTiles
    // the tiles a layout can use, by "x,y": the empty ones and those with nothing on them
    // that has to stay
    function usableTiles(s, goal) {
        const free = s.occupied.filter(tile => replaceable(tile, s, goal))
        return [...s.empty, ...free].map(({ x, y }) => `${x},${y}`)
    }

    //* dueTiles
    // the empty tiles whose parent should be planted now, going by the ages in the save
    function dueTiles(s, goal, roles) {
        const { parents } = goal.recipe
        const growing = {}
        for (const { x, y, plant, age } of s.occupied) {
            const at = `${x},${y}`
            if (plant && roles[at] === plant.key) growing[at] = plants.growingTicks(plant.key, age)
        }
        const byTile = new Map<string, any>(s.empty.map(tile => [`${tile.x},${tile.y}`, tile]))
        const missing = [...byTile.keys()].filter(at => roles[at])
        const ticks = Object.fromEntries(parents.map(key => [key, plants.growingTicks(key)]))
        const open = usableTiles(s, goal)
        const { due } = window.Alakazam.strategy.garden
        return due({ roles, parents, open, missing, growing, ticks }).map(at => byTile.get(at))
    }

    //* replaceable
    // A plant whose seed is still missing is what all of this is for, and one that pays
    // out is worth its tile. Everything else stands where the layout wants it or goes.
    function replaceable(tile, s, goal) {
        const key = tile.plant?.key
        if (!key || s.unlocked.indexOf(key) === -1) return false
        return plants.VALUABLE.indexOf(key) === -1 || goal.recipe.parents.indexOf(key) !== -1
    }

    //* isDying
    // the game fades a plant that will be gone at the next garden tick
    function isDying(tile) {
        const icon = document.getElementById(`gardenTileIcon-${tile.x}-${tile.y}`)
        return !!icon && icon.style.opacity === '0.5'
    }

    //* payoutReady
    // A ripe cookie crop keeps until it dies, and what it pays is capped by the
    // bank. So it waits for a bank that covers it, and for a Clot to pass, and is
    // taken regardless on its last tick: a partial payout beats none.
    function payoutReady(tile, key) {
        const payout = plants.PAYOUTS[key]
        if (!payout || isDying(tile)) return true
        if (buffs.active().some(b => b.effect && b.effect.key === 'clot')) return false
        const { cookies, cps } = live.readGlobals()
        return cookies * payout.share >= income.grossCps(cps) * payout.seconds
    }

    //* worthHarvesting
    // three reasons to pull a plant: it is a species we have never harvested and
    // doing so writes it into the seed log, it pays out cookies or a sugar lump,
    // or it is a weed crowding the plot. active mutation parents adjacent to the
    // chosen nursery stay planted once their own seed is unlocked so they can
    // mature and mutate; excess or non-viable copies are still harvested.
    function worthHarvesting(tile, s, goal = s ? nextGoal(s) : null) {
        if (!tile.plant) return null
        const key = tile.plant.key
        if (s.unlocked.indexOf(key) === -1) return 'unlocks its seed'
        if (goal?.spores && !goal.spores.growing) {
            // the older a weed, the likelier it leaves a spore
            if (key === plants.SPORES.from) return isDying(tile) ? 'may leave a spore' : null
            // and a wild one only comes up with nothing growing around it
            if (plants.VALUABLE.indexOf(key) === -1) return 'makes room for meddleweed'
        }
        if (goal && goal.recipe && goal.recipe.parents.indexOf(key) !== -1) {
            if (!Array.isArray(s.occupied) || !Array.isArray(s.empty)) return null
            const placed = layoutFor(s, goal)?.roles[`${tile.x},${tile.y}`] === key
            // a parent stands until its last tick, and then still pays what it can
            if (placed) return plants.PAYOUTS[key] && isDying(tile) ? 'is about to die' : null
        }
        if (plants.VALUABLE.indexOf(key) !== -1) {
            return payoutReady(tile, key) ? 'pays out when harvested' : null
        }
        if (plants.WEEDS.indexOf(key) !== -1) return 'is a weed'
        return null
    }

    function selectedSeed() {
        return document.querySelector<HTMLElement>('#gardenSeeds .gardenSeed.on')
    }

    function withSeed(seed, body) {
        const { safety } = window.Alakazam
        const ctx = safety.scope('garden')
        ctx.check()
        const lease = safety.acquire('gardenSeed', 'garden')
        if (!lease) return false
        const previous = selectedSeed()
        let after = previous
        try {
            if (previous !== seed) {
                if (previous) ctx.input('simulateClick', previous)
                if (seed) ctx.input('simulateClick', seed)
            }
            if (selectedSeed() !== seed) return false
            after = selectedSeed()
            const result = body()
            after = selectedSeed() // successful planting normally deselects the seed
            return result
        } finally {
            try {
                if (lease.valid() && selectedSeed() === after) {
                    ctx.cleanup(() => {
                        const current = selectedSeed()
                        if (current !== previous) {
                            if (current) ctx.input('simulateClick', current)
                            if (previous) ctx.input('simulateClick', previous)
                        }
                    })
                }
            } finally {
                lease.release()
            }
        }
    }

    function harvest(tile, why) {
        const el = tileEl(tile.x, tile.y)
        // the save can lag behind a harvest, death or replant. verify the current
        // visible species and stage immediately before clicking, without a hover
        // or an await during which the tile could change.
        if (!el || stageOf(tile) !== 4) return false
        if (!withSeed(null, () => simulateClick(el))) return false
        store.update('gardenHarvests', 0, n => n + 1)
        console.log(`Alakazam: harvesting ${tile.plant.name} at ${tile.x},${tile.y} (${why})`)
        return true
    }

    //* uproot
    // clears a tile the layout needs, at any age. What stands there is checked on the page
    // first, as for a harvest: the save may be a minute behind.
    function uproot(tile) {
        const el = tileEl(tile.x, tile.y)
        if (!el || stageOf(tile) === null) return false
        return withSeed(null, () => simulateClick(el))
    }

    //* plant
    // planting is two clicks a player would also make: pick the seed, click the
    // tile. a locked seed has no button, so this fails quietly rather than
    // planting the wrong thing.
    function plantAt(plantKey, tile) {
        const plant = plants.byKey(plantKey)
        if (!plant) return false
        const seed = seedEl(plant.id)
        const el = tileEl(tile.x, tile.y)
        if (!seed || !el) return false
        if (el.style && el.style.display === 'none') return false
        if (seed.classList && seed.classList.contains('locked')) return false
        // an autosave may still call this empty after a plant has appeared here.
        // clicking an occupied tile would unearth it instead of planting.
        const icon = document.getElementById(`gardenTileIcon-${tile.x}-${tile.y}`)
        if (!icon || !el.contains(icon) || icon.style.display !== 'none') return false
        return withSeed(seed, () => simulateClick(el))
    }

    //* preferSoil
    // wood chips triple the mutation rate at the cost of how much the plants
    // themselves produce, which is the right trade while hunting for seeds and the
    // wrong one once the log is complete. Clay is the other way round. Neither suits
    // meddleweed: wood chips hold back nine weeds in ten, and fertilizer grows them
    // fastest, or plain dirt on a farm too small for it.
    const SOIL_CHOICES = {
        finished: { soils: ['clay'], why: 'for stronger crops' },
        spores: { soils: ['fertilizer', 'dirt'], why: 'to let meddleweed grow' },
        // until anything can mutate, and once it only has to ripen, all that counts is
        // how often the garden ticks: every three minutes instead of five
        growing: { soils: ['fertilizer'], why: 'so that plants grow faster' },
        hunting: { soils: ['woodChips', 'fertilizer'], why: 'for more mutations' }
    }

    //* mutatesNow
    // whether some empty tile has all the parents it needs next to it, fully grown. When
    // the page does not show how far they are, they might be.
    function mutatesNow(s, goal) {
        if (!goal) return false
        const { parents } = goal.recipe
        const near = s.occupied
            .filter(tile => parents.indexOf(tile.plant?.key) !== -1)
            .map(tile => ({ ...tile, stage: stageOf(tile) }))
        if (near.some(tile => tile.stage === null)) return true
        const grown = near.filter(tile => tile.stage === 4)
        return s.empty.some(spot =>
            parents.every(
                key =>
                    grown.filter(tile => tile.plant.key === key && isAdjacent(tile, spot)).length >=
                    parents.filter(other => other === key).length
            )
        )
    }

    function soilFor(s, goal) {
        if (s.complete) return 'finished'
        if (goal?.spores) return 'spores'
        return mutatesNow(s, goal) ? 'hunting' : 'growing'
    }

    function preferSoil(s, goal) {
        const { soils, why } = SOIL_CHOICES[soilFor(s, goal)]
        for (const key of soils) {
            const soil = plants.SOILS.find(soil => soil.key === key)
            const el = soil && document.getElementById('gardenSoil-' + soil.id)
            // the game greys out what the farm is too small for, but only while the
            // garden is open, so that is read off the farm instead
            if (!el || (save.building(FARM)?.amount || 0) < soil.farms) continue
            const chosen = () => el.classList.contains('on')
            if (chosen()) return
            simulateClick(el)
            // refused within ten minutes of the last change
            if (chosen()) console.log(`Alakazam: switching the garden soil ${why}`)
            return
        }
    }

    //! With every seed unlocked
    // A finished seed log is worth more given up than kept, once: ten sugar lumps,
    // an achievement, and seeds that cost less and grow faster from then on. The
    // hunt then starts over from one seed.
    //
    // Before that, the full 6x6 plot is filled once for an achievement of its own.
    // A log finished a second time is kept, and the plot grows wheat: a tile of it on
    // clay bakes about 1.75 minutes of production over its life and costs one.

    //* openTiles
    // The plot grows the moment the farm levels, and the save hears of it later. A
    // garden given up in between would lose the full plot it was about to have.
    function openTiles() {
        let count = 0
        for (let y = 0; y < SIZE; y++) {
            for (let x = 0; x < SIZE; x++) {
                if (tileEl(x, y)?.style.display === 'block') count++
            }
        }
        return count
    }

    //* edenLeft
    function edenLeft() {
        const { achievements } = save.get()
        return (
            save.trusted() &&
            openTiles() === SIZE * SIZE &&
            Array.isArray(achievements) &&
            achievements.length > EDEN &&
            !achievements[EDEN]
        )
    }

    //* sacrifice
    // Everything is checked against the page and not the save, which lags: the tool
    // locks itself the moment the log is gone.
    function sacrifice() {
        const { ownsPrompt } = window.Alakazam.safety
        const ready = () => {
            const tool = document.getElementById(SACRIFICE_TOOL)
            return tool && !tool.classList.contains('locked') ? tool : null
        }
        const tool = ready()
        if (!tool) return false
        simulateClick(tool)
        // anything else that happens to be open has a first button too
        if (!ownsPrompt('garden', 'SacrificeGarden')) return false
        simulateClick(document.getElementById('promptOption0'))
        if (ready()) return false
        console.log('Alakazam: sacrificed the finished garden for ten sugar lumps')
        return true
    }

    //* seedsInflated
    // seeds are priced on the production showing, so not while a buff inflates it. A
    // buff nobody has named yet might, and is named within a second or so.
    function seedsInflated() {
        return buffs.active().some(b => !b.effect || b.effect.production)
    }

    function fillPlot(tiles, crop = FARM_CROP) {
        if (seedsInflated()) return false
        return tiles.filter(tile => plantAt(crop, tile)).length > 0
    }

    function finished(s) {
        // a crop about to die still counts as a harvest if it is taken first. They were
        // planted together and go together, so all of them now or most of them never.
        const taken = s.occupied.filter(
            tile => tile.plant?.key === FARM_CROP && isDying(tile) && harvest(tile, 'is about to die')
        )
        if (taken.length > 0) return true
        if (edenLeft()) return fillPlot(s.empty)
        return s.sacrificed ? fillPlot(s.empty) : sacrifice()
    }

    function finishedGoal(s) {
        if (edenLeft()) return 'filling the whole plot'
        return s.sacrificed ? 'growing wheat' : 'sacrificing the garden'
    }

    //* huntingGoal
    function huntingGoal(goal, growing) {
        if (!goal) return growing ? 'ripening what has sprouted' : 'none reachable'
        if (!goal.spores) return `${goal.plant.name} (${goal.recipe.chance}% per tick)`
        if (goal.spores.growing) return 'ripening spores'
        return goal.spores.wild ? 'waiting for a wild meddleweed' : `${goal.plant.name} from meddleweed`
    }

    //! Tick

    async function tick() {
        const s = state()
        if (!s) return

        const goal = nextGoal(s)
        window.__alakazam.garden = {
            unlocked: `${s.unlockedCount}/${s.total}`,
            complete: s.complete,
            soil: s.soil,
            occupied: s.occupied.length,
            empty: s.empty.length,
            goal: s.complete
                ? finishedGoal(s)
                : huntingGoal(
                      goal,
                      s.occupied.some(t => t.plant && s.unlocked.indexOf(t.plant.key) === -1)
                  )
        }

        if (s.frozen) return

        // crops that waited for the bank until their last tick are all due at once, as
        // are the weeds of a whole plot, and whatever is not taken now is lost
        const waited = key => plants.PAYOUTS[key] || key === plants.SPORES.from
        const due = s.occupied.filter(tile => tile.plant && waited(tile.plant.key) && isDying(tile))
        for (const tile of due) {
            const why = worthHarvesting(tile, s, goal)
            if (why && harvest(tile, why)) lastActionAt = Date.now()
        }

        // planting and harvesting both take effect on the garden's own tick, so
        // acting more often than that achieves nothing
        if (Date.now() - lastActionAt < 30000) return

        // the soil matters only to a garden that will stand for a while
        if (!s.complete || s.sacrificed) preferSoil(s, goal)

        // harvest anything finished and worth taking
        for (const tile of s.occupied) {
            const why = worthHarvesting(tile, s, goal)
            if (!why) continue
            if (!harvest(tile, why)) continue
            lastActionAt = Date.now()
            return
        }

        if (s.complete) {
            if (finished(s)) lastActionAt = Date.now()
            return
        }

        if (goal?.spores) {
            const { wild, growing } = goal.spores
            // a grown weed takes over whatever stands right next to it
            const wanted = s.occupied.filter(
                t => t.plant && t.plant.key !== plants.SPORES.from && !replaceable(t, s, goal)
            )
            const safe = s.empty.filter(
                a => !wanted.some(b => Math.abs(a.x - b.x) + Math.abs(a.y - b.y) === 1)
            )
            if (!wild && !growing && fillPlot(safe, plants.SPORES.from)) lastActionAt = Date.now()
            return
        }

        // then clear what grew where a mutation should, and plant the parents that are
        // still missing
        const plan = layoutFor(s, goal)
        if (!plan) return
        for (const tile of s.occupied) {
            if (!replaceable(tile, s, goal)) continue
            if (plan.roles[`${tile.x},${tile.y}`] === tile.plant.key) continue
            if (uproot(tile)) lastActionAt = Date.now()
        }
        if (seedsInflated()) return
        for (const tile of dueTiles(s, goal, plan.roles)) {
            if (plantAt(plan.roles[`${tile.x},${tile.y}`], tile)) lastActionAt = Date.now()
        }
    }

    registry.register({ name: 'garden', interval: INTERVAL_MS, tick })

    return { state, nextGoal, worthHarvesting, withSeed, plantAt }
})()
window.Alakazam.garden = api
