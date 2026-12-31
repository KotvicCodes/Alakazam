// wrapped in an IIFE so its top-level names stay private: all content scripts
// share one scope, so bare top-level declarations across files would collide
export const api = (function () {
    //! Garden Reference Data
    // Plant ids are positional in the game's own list, and that order is what the
    // garden writes into its part of the save: one character per plant in the seed
    // log, and plant id plus one in each plot tile (zero meaning empty).
    //
    // Every mutation is "these plants growing next to each other can produce that
    // one, with this chance per garden tick". Chances are per tick and small, so
    // unlocking the whole seed log is a matter of leaving the right pair planted
    // and waiting, not of doing anything clever.

    // in save order. the index is the id. A seed costs so many `minutes` of production,
    // and at the `least` so many cookies.
    const PLANTS = [
        { key: 'bakerWheat', name: "Baker's wheat", tier: 1, minutes: 1, least: 30 },
        { key: 'thumbcorn', name: 'Thumbcorn', tier: 1, minutes: 5, least: 100 },
        { key: 'cronerice', name: 'Cronerice', tier: 2, minutes: 15, least: 250 },
        { key: 'gildmillet', name: 'Gildmillet', tier: 2, minutes: 15, least: 1500 },
        { key: 'clover', name: 'Ordinary clover', tier: 2, minutes: 25, least: 77777 },
        { key: 'goldenClover', name: 'Golden clover', tier: 3, minutes: 125, least: 777777777777 },
        { key: 'shimmerlily', name: 'Shimmerlily', tier: 3, minutes: 60, least: 777777 },
        { key: 'elderwort', name: 'Elderwort', tier: 3, minutes: 180, least: 1e8 },
        { key: 'bakeberry', name: 'Bakeberry', tier: 4, minutes: 45, least: 1e8 },
        { key: 'chocoroot', name: 'Chocoroot', tier: 4, minutes: 15, least: 100000 },
        { key: 'whiteChocoroot', name: 'White chocoroot', tier: 4, minutes: 15, least: 100000 },
        { key: 'whiteMildew', name: 'White mildew', tier: 1, minutes: 20, least: 9999 },
        { key: 'brownMold', name: 'Brown mold', tier: 1, minutes: 20, least: 9999 },
        { key: 'meddleweed', name: 'Meddleweed', tier: 1, minutes: 1, least: 10 },
        { key: 'whiskerbloom', name: 'Whiskerbloom', tier: 4, minutes: 20, least: 1e6 },
        { key: 'chimerose', name: 'Chimerose', tier: 4, minutes: 15, least: 242424 },
        { key: 'nursetulip', name: 'Nursetulip', tier: 5, minutes: 40, least: 1e9 },
        { key: 'drowsyfern', name: 'Drowsyfern', tier: 5, minutes: 90, least: 100000 },
        { key: 'wardlichen', name: 'Wardlichen', tier: 5, minutes: 10, least: 10000 },
        { key: 'keenmoss', name: 'Keenmoss', tier: 5, minutes: 50, least: 1e6 },
        { key: 'queenbeet', name: 'Queenbeet', tier: 6, minutes: 90, least: 1e9 },
        {
            key: 'queenbeetLump',
            name: 'Juicy queenbeet',
            tier: 6,
            minutes: 120,
            least: 1e12,
            unplantable: true
        },
        { key: 'duketater', name: 'Duketater', tier: 6, minutes: 480, least: 1e12 },
        { key: 'crumbspore', name: 'Crumbspore', tier: 1, minutes: 10, least: 999 },
        { key: 'doughshroom', name: 'Doughshroom', tier: 6, minutes: 100, least: 1e8 },
        { key: 'glovemorel', name: 'Glovemorel', tier: 6, minutes: 30, least: 10000 },
        { key: 'cheapcap', name: 'Cheapcap', tier: 6, minutes: 40, least: 100000 },
        { key: 'foolBolete', name: "Fool's bolete", tier: 6, minutes: 15, least: 10000 },
        { key: 'wrinklegill', name: 'Wrinklegill', tier: 6, minutes: 20, least: 1e6 },
        { key: 'greenRot', name: 'Green rot', tier: 6, minutes: 60, least: 1e6 },
        { key: 'shriekbulb', name: 'Shriekbulb', tier: 7, minutes: 60, least: 4444444444444 },
        { key: 'tidygrass', name: 'Tidygrass', tier: 7, minutes: 90, least: 1e14 },
        { key: 'everdaisy', name: 'Everdaisy', tier: 7, minutes: 180, least: 1e20 },
        { key: 'ichorpuff', name: 'Ichorpuff', tier: 7, minutes: 120, least: 987654321 }
    ]

    //* Growth
    // the age at which a plant is mature, and by how much it ages per garden tick on
    // average. Unless it is immortal it dies at 100.
    const GROWTH = {
        bakerWheat: { mature: 35, ages: 8 },
        thumbcorn: { mature: 20, ages: 7 },
        cronerice: { mature: 55, ages: 0.75 },
        gildmillet: { mature: 40, ages: 2.75 },
        clover: { mature: 35, ages: 1.75 },
        goldenClover: { mature: 50, ages: 10 },
        shimmerlily: { mature: 70, ages: 8 },
        elderwort: { mature: 90, ages: 0.55 },
        bakeberry: { mature: 50, ages: 1.5 },
        chocoroot: { mature: 25, ages: 4 },
        whiteChocoroot: { mature: 25, ages: 4 },
        whiteMildew: { mature: 70, ages: 14 },
        brownMold: { mature: 70, ages: 14 },
        meddleweed: { mature: 50, ages: 13 },
        whiskerbloom: { mature: 60, ages: 3 },
        chimerose: { mature: 30, ages: 1.75 },
        nursetulip: { mature: 60, ages: 1.5 },
        drowsyfern: { mature: 30, ages: 0.1 },
        wardlichen: { mature: 65, ages: 7 },
        keenmoss: { mature: 65, ages: 6.5 },
        queenbeet: { mature: 80, ages: 1.2 },
        queenbeetLump: { mature: 85, ages: 0.08 },
        duketater: { mature: 95, ages: 0.45 },
        crumbspore: { mature: 65, ages: 4.5 },
        doughshroom: { mature: 85, ages: 2 },
        glovemorel: { mature: 80, ages: 12 },
        cheapcap: { mature: 40, ages: 14 },
        foolBolete: { mature: 50, ages: 17.5 },
        wrinklegill: { mature: 65, ages: 2.5 },
        greenRot: { mature: 65, ages: 18.5 },
        shriekbulb: { mature: 60, ages: 3.5 },
        tidygrass: { mature: 40, ages: 0.5 },
        everdaisy: { mature: 75, ages: 0.3 },
        ichorpuff: { mature: 35, ages: 1.75 }
    }

    //* Mutations
    // `parents` lists the plant keys that must be growing nearby. A repeated key
    // means two or more of that plant. `chance` is per garden tick, as a percent.
    // Recipes are ordered best-chance first within each target.
    const MUTATIONS = [
        { target: 'bakerWheat', parents: ['bakerWheat', 'bakerWheat'], chance: 20 },
        { target: 'thumbcorn', parents: ['thumbcorn', 'thumbcorn'], chance: 10 },
        { target: 'thumbcorn', parents: ['bakerWheat', 'bakerWheat'], chance: 5 },
        { target: 'cronerice', parents: ['bakerWheat', 'thumbcorn'], chance: 1 },
        { target: 'gildmillet', parents: ['cronerice', 'thumbcorn'], chance: 3 },
        { target: 'clover', parents: ['bakerWheat', 'gildmillet'], chance: 3 },
        { target: 'goldenClover', parents: ['bakerWheat', 'gildmillet'], chance: 0.07 },
        { target: 'shimmerlily', parents: ['clover', 'gildmillet'], chance: 2 },
        { target: 'elderwort', parents: ['shimmerlily', 'cronerice'], chance: 1 },
        { target: 'bakeberry', parents: ['bakerWheat', 'bakerWheat'], chance: 0.1 },
        { target: 'chocoroot', parents: ['bakerWheat', 'brownMold'], chance: 10 },
        { target: 'whiteChocoroot', parents: ['chocoroot', 'whiteMildew'], chance: 10 },
        { target: 'whiteMildew', parents: ['brownMold'], chance: 50 },
        { target: 'brownMold', parents: ['whiteMildew'], chance: 50 },
        { target: 'meddleweed', parents: [], chance: 0.2 },
        { target: 'whiskerbloom', parents: ['shimmerlily', 'whiteChocoroot'], chance: 1 },
        { target: 'chimerose', parents: ['shimmerlily', 'whiskerbloom'], chance: 5 },
        { target: 'nursetulip', parents: ['whiskerbloom', 'whiskerbloom'], chance: 5 },
        { target: 'keenmoss', parents: ['greenRot', 'brownMold'], chance: 10 },
        { target: 'drowsyfern', parents: ['chocoroot', 'keenmoss'], chance: 0.5 },
        { target: 'wardlichen', parents: ['cronerice', 'keenmoss'], chance: 0.5 },
        { target: 'wardlichen', parents: ['cronerice', 'whiteMildew'], chance: 0.5 },
        { target: 'queenbeet', parents: ['bakeberry', 'chocoroot'], chance: 1 },
        { target: 'duketater', parents: ['queenbeet', 'queenbeet'], chance: 0.1 },
        { target: 'crumbspore', parents: ['doughshroom', 'doughshroom'], chance: 0.5 },
        { target: 'doughshroom', parents: ['crumbspore', 'crumbspore'], chance: 0.5 },
        { target: 'glovemorel', parents: ['crumbspore', 'thumbcorn'], chance: 2 },
        { target: 'cheapcap', parents: ['crumbspore', 'shimmerlily'], chance: 4 },
        { target: 'foolBolete', parents: ['doughshroom', 'greenRot'], chance: 4 },
        { target: 'wrinklegill', parents: ['crumbspore', 'brownMold'], chance: 6 },
        { target: 'greenRot', parents: ['whiteMildew', 'clover'], chance: 5 },
        { target: 'tidygrass', parents: ['bakerWheat', 'whiteChocoroot'], chance: 0.2 },
        { target: 'shriekbulb', parents: ['wrinklegill', 'elderwort'], chance: 0.1 },
        { target: 'ichorpuff', parents: ['elderwort', 'crumbspore'], chance: 0.2 },
        {
            target: 'everdaisy',
            parents: ['tidygrass', 'tidygrass', 'tidygrass', 'elderwort', 'elderwort', 'elderwort'],
            chance: 0.2
        },
        {
            target: 'queenbeetLump',
            parents: [
                'queenbeet',
                'queenbeet',
                'queenbeet',
                'queenbeet',
                'queenbeet',
                'queenbeet',
                'queenbeet',
                'queenbeet'
            ],
            chance: 0.1
        }
    ]

    //* Worth harvesting for their effect
    // these give a large one-off cookie payout or a sugar lump when harvested ripe.
    // everything else is only worth harvesting to unlock its seed or clear a tile.
    const VALUABLE = [
        'bakeberry',
        'chocoroot',
        'whiteChocoroot',
        'queenbeet',
        'duketater',
        'queenbeetLump'
    ]

    //* Payouts
    // What the cookie crops above pay: `seconds` of the CpS showing at harvest, but
    // never more than `share` of the bank. Dividing one by the other gives the bank
    // each of them needs before it pays in full.
    const PAYOUTS = {
        bakeberry: { seconds: 30 * 60, share: 0.03 },
        chocoroot: { seconds: 3 * 60, share: 0.03 },
        whiteChocoroot: { seconds: 3 * 60, share: 0.03 },
        queenbeet: { seconds: 60 * 60, share: 0.04 },
        duketater: { seconds: 2 * 60 * 60, share: 0.08 }
    }

    //* Weeds
    // these spread on their own and crowd out whatever is being cultivated
    const WEEDS = ['meddleweed', 'brownMold', 'whiteMildew', 'crumbspore']

    //* Spores
    // Crumbspore and doughshroom only grow from each other, and so do brown mold and
    // white mildew. The way in is a meddleweed, which grows wild on empty ground and
    // leaves one of these behind when it is uprooted: 0.2% likely per point of its age,
    // so nearly a fifth of the time just before it dies at 100.
    const SPORES = { from: 'meddleweed', keys: ['brownMold', 'crumbspore'] }

    //* Soils
    // id order matches the game's soil list. wood chips triple mutation rates at
    // the cost of plant effectiveness, which is exactly the trade to make while
    // hunting for seeds rather than farming a crop.
    const SOILS = [
        { id: 0, key: 'dirt', farms: 1, tickMinutes: 5 },
        { id: 1, key: 'fertilizer', farms: 50, tickMinutes: 3 },
        { id: 2, key: 'clay', farms: 100, tickMinutes: 15 },
        { id: 3, key: 'pebbles', farms: 200, tickMinutes: 5 },
        { id: 4, key: 'woodChips', farms: 300, tickMinutes: 5, mutationBoost: 3 }
    ]

    //* Plot limits
    // unlocked [x0, y0, x1, y1] bounds per farm level from 1 to 9+. the save
    // always serializes all 36 tiles even while outer rings are still locked.
    const PLOT_LIMITS = [
        [2, 2, 4, 4],
        [2, 2, 5, 4],
        [2, 2, 5, 5],
        [1, 2, 5, 5],
        [1, 1, 5, 5],
        [1, 1, 6, 5],
        [1, 1, 6, 6],
        [0, 1, 6, 6],
        [0, 0, 6, 6]
    ]

    function isTileUnlocked(x, y, level = 1) {
        if (!Number.isFinite(level) || level < 1) return false
        const limits = PLOT_LIMITS[Math.max(1, Math.min(PLOT_LIMITS.length, Math.floor(level))) - 1]
        return x >= limits[0] && x < limits[2] && y >= limits[1] && y < limits[3]
    }

    function byKey(key) {
        const id = PLANTS.findIndex(p => p.key === key)
        return id === -1 ? null : { id, ...PLANTS[id] }
    }

    function byId(id) {
        return PLANTS[id] ? { id, ...PLANTS[id] } : null
    }

    //* seedPrice
    // `cps` with everything the price follows: buffs, and what the wrinklers eat
    function seedPrice(key, cps) {
        const { minutes, least } = byKey(key)
        return Math.max(least, cps * minutes * 60)
    }

    //* growingTicks
    // how many garden ticks a plant of this age still needs until it is mature
    function growingTicks(key, age = 0) {
        const { mature, ages } = GROWTH[key]
        return Math.max(0, mature - age) / ages
    }

    //* recipesFor
    // every way to grow a given plant, best chance first
    function recipesFor(key) {
        return MUTATIONS.filter(m => m.target === key).sort((a, b) => b.chance - a.chance)
    }

    //* reachable
    // whether a mutation can be attempted right now: every parent it needs must
    // already be in the seed log and plantable, and the plot must fit all parents
    // plus at least one empty tile for the mutation to appear in
    function reachable(mutation, unlockedKeys, slots) {
        if (mutation.parents.length === 0) return false
        if (mutation.parents.length + 1 > slots) return false
        return mutation.parents.every(p => {
            const plant = byKey(p)
            return Boolean(plant && !plant.unplantable && unlockedKeys.indexOf(p) !== -1)
        })
    }

    window.Alakazam = window.Alakazam || ({} as typeof window.Alakazam)
    window.Alakazam.data = window.Alakazam.data || ({} as typeof window.Alakazam.data)
    return {
        PLANTS,
        GROWTH,
        MUTATIONS,
        VALUABLE,
        PAYOUTS,
        WEEDS,
        SPORES,
        SOILS,
        PLOT_LIMITS,
        byKey,
        byId,
        seedPrice,
        growingTicks,
        recipesFor,
        reachable,
        isTileUnlocked
    }
})()
window.Alakazam.data.plants = api
