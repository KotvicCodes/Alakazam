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
    function nextGoal(s) {
        let best = null
        let quickWaits = false
        const slots = s.plotTiles ?? SIZE * SIZE
        for (const plant of plants.PLANTS) {
            if (s.unlocked.indexOf(plant.key) !== -1) continue
            for (const recipe of plants.recipesFor(plant.key)) {
                if (!plants.reachable(recipe, s.unlocked, slots)) continue
                const candidate = { plant, recipe }
                // Total plot size alone cannot establish room for a recipe.
                // Immortal plants may permanently block every eight-parent
                // nursery while another mutation remains possible nearby.
                if (Array.isArray(s.occupied) && Array.isArray(s.empty) && !bestNursery(s, candidate)) {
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
            const nursery = bestNursery(s, goal)
            if (nursery && nursery.matchedTiles.some(p => p.x === tile.x && p.y === tile.y)) {
                return null
            }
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

    //* planPlanting
    // pair each missing recipe parent with an empty tile adjacent to the chosen
    // nursery tile while keeping that nursery tile empty for the mutation
    function planPlanting(s, goal) {
        const nursery = bestNursery(s, goal)
        if (!nursery || nursery.missing.length === 0) return []

        const pool = nursery.neighbors.slice()
        const active = nursery.matchedTiles.slice()
        const chosen = []

        while (chosen.length < nursery.missing.length && pool.length > 0) {
            let bestIdx = 0
            let bestAdj = -1
            for (let i = 0; i < pool.length; i++) {
                const adj = active.filter(p => isAdjacent(p, pool[i])).length
                if (adj > bestAdj) {
                    bestAdj = adj
                    bestIdx = i
                }
            }
            const [tile] = pool.splice(bestIdx, 1)
            chosen.push(tile)
            active.push(tile)
        }

        return chosen.map((tile, i) => ({ key: nursery.missing[i], tile }))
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
        hunting: { soils: ['woodChips'], why: 'to triple mutation chances' }
    }

    function preferSoil(s, goal) {
        const { soils, why } =
            SOIL_CHOICES[s.complete ? 'finished' : goal?.spores ? 'spores' : 'hunting']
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

    function fillPlot(s, crop = FARM_CROP) {
        if (seedsInflated()) return false
        return s.empty.filter(tile => plantAt(crop, tile)).length > 0
    }

    function finished(s) {
        // a crop about to die still counts as a harvest if it is taken first. They were
        // planted together and go together, so all of them now or most of them never.
        const taken = s.occupied.filter(
            tile => tile.plant?.key === FARM_CROP && isDying(tile) && harvest(tile, 'is about to die')
        )
        if (taken.length > 0) return true
        if (edenLeft()) return fillPlot(s)
        return s.sacrificed ? fillPlot(s) : sacrifice()
    }

    function finishedGoal(s) {
        if (edenLeft()) return 'filling the whole plot'
        return s.sacrificed ? 'growing wheat' : 'sacrificing the garden'
    }

    //* huntingGoal
    function huntingGoal(goal) {
        if (!goal) return 'none reachable'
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
            goal: s.complete ? finishedGoal(s) : huntingGoal(goal)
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
            if (!wild && !growing && fillPlot(s, plants.SPORES.from)) lastActionAt = Date.now()
            return
        }

        // then fill empty ground with whatever the current goal still lacks,
        // always keeping an empty nursery tile for the mutation to appear in
        if (seedsInflated()) return
        for (const step of planPlanting(s, goal)) {
            if (plantAt(step.key, step.tile)) lastActionAt = Date.now()
        }
    }

    registry.register({ name: 'garden', interval: INTERVAL_MS, tick })

    return { state, nextGoal, worthHarvesting, withSeed, plantAt }
})()
window.Alakazam.garden = api
