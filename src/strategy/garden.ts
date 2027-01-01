// wrapped in an IIFE so its top-level names stay private: all content scripts
// share one scope, so bare top-level declarations across files would collide
export const api = (function () {
    //! Where To Plant
    // A mutation appears on an empty tile whose neighbours are the right parents, and
    // every such tile rolls for it on every garden tick. So the parents go where as many
    // empty tiles as possible touch enough of each, which on a full plot is about 26 of
    // 36 instead of the one or two around a single pair.
    //
    // There is no neat pattern that fits every recipe, plot size and plant already in
    // the way, so this looks for one: random changes, kept when they help and now and
    // then when they do not, less and less often. It draws from a generator of its own,
    // so the same plot always gets the same answer.

    const STEPS = 14000
    const START_HEAT = 0.8

    // What a parent already standing in the right place is worth, in tiles. Without it
    // two equally good layouts could take turns uprooting each other. One that is dear
    // or slow to grow is worth several, so it only goes if it is badly in the way.
    const KEEP = 0.3
    const KEEP_DEAR = 4
    const KEEP_TICKS = 15

    // How many ticks too soon a quick parent may go in: growth is random, so one planted to
    // the tick is as often late as early, and late costs more than a little of its life.
    const EARLY = 1

    function generator(seed) {
        return () => {
            seed = (seed + 0x6d2b79f5) | 0
            let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
            t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296
        }
    }

    //* layout
    // `tiles` are the ones that can be used, each with the plant key standing on it or
    // null, whether that is a `dear` one and how many `ticks` it takes to grow. `parents`
    // is the recipe, `prices` what a seed of each costs, and `budget` what all the seeds
    // still to be planted may cost together. The cheapest way to a single tile that can
    // mutate is always allowed.
    // Returns the plant each tile should hold, by "x,y", and how many tiles are left that
    // can mutate.
    function layout({ tiles, parents, prices, budget }: Record<string, any>) {
        const kinds = [...new Set<string>(parents)]
        const need = kinds.map(kind => parents.filter(p => p === kind).length)
        const price = kinds.map(kind => prices[kind] || 0)
        const near = tiles.map(a =>
            tiles.flatMap((b, i) =>
                b !== a && Math.abs(a.x - b.x) <= 1 && Math.abs(a.y - b.y) <= 1 ? [i] : []
            )
        )
        const stands = tiles.map(t => kinds.indexOf(t.plant))

        const role = tiles.map(() => -1)
        const count = tiles.map(() => kinds.map(() => 0))
        const mutates = i => role[i] === -1 && need.every((n, k) => count[i][k] >= n)
        const keep = tiles.map(({ dear, ticks }) =>
            dear ? KEEP_DEAR : Math.min(KEEP_DEAR, KEEP + (ticks || 0) / KEEP_TICKS)
        )
        const worth = (i, k) => (k !== -1 && stands[i] === k ? keep[i] : 0)
        const cost = (i, k) => (k === -1 || stands[i] === k ? 0 : price[k])

        // what the seeds around a tile come to that it lacks as things stand
        const missing = i =>
            need.map((n, k) => Math.max(0, n - near[i].filter(j => stands[j] === k).length))
        const bill = i => missing(i).reduce((sum, n, k) => sum + n * price[k], 0)
        const bills = tiles.map((_, i) => (near[i].length < parents.length ? Infinity : bill(i)))
        const least = Math.min(...bills)
        const limit = least < Infinity ? Math.max(budget, least) : budget

        let spots = 0
        let score = 0
        let spent = 0
        // gives a tile another role and returns how much better the plot is for it
        const set = (i, k) => {
            const around = near[i]
            let gained = -Number(mutates(i))
            for (const j of around) gained -= Number(mutates(j))
            const was = role[i]
            role[i] = k
            for (const j of around) {
                if (was !== -1) count[j][was]--
                if (k !== -1) count[j][k]++
            }
            gained += Number(mutates(i))
            for (const j of around) gained += Number(mutates(j))
            spots += gained
            spent += cost(i, k) - cost(i, was)
            const better = gained + worth(i, k) - worth(i, was)
            score += better
            return better
        }

        let best = null
        const note = () => {
            if (spots > 0 && (!best || score > best.score + 1e-9))
                best = { score, spots, role: [...role] }
        }

        // start from what is there, so a plot that is planted well stays as it is
        stands.forEach((k, i) => k !== -1 && set(i, k))
        note()
        // and otherwise from the fewest seeds that work, which a tight budget leaves no
        // room to stumble upon
        if (!best && least < Infinity) {
            const open = i => [i, ...near[i]].filter(j => role[j] === -1).length
            const centre = tiles
                .map((_, i) => i)
                .filter(i => bills[i] === least)
                .sort((a, b) => open(b) - open(a))[0]
            const lacks = missing(centre)
            // what the recipe has no use for makes way, empty ground first
            const spare = need.slice()
            const free = near[centre]
                .filter(j => stands[j] === -1 || --spare[stands[j]] < 0)
                .sort((a, b) => stands[b] - stands[a])
            set(centre, -1)
            lacks.forEach((n, k) => {
                for (; n > 0; n--) set(free.pop(), k)
            })
            note()
        }
        const random = generator(1)
        for (let step = 0; step < STEPS && tiles.length > 0; step++) {
            const heat = 0.05 + START_HEAT * (1 - step / STEPS)
            const i = Math.floor(random() * tiles.length)
            const k = Math.floor(random() * (kinds.length + 1)) - 1
            const was = role[i]
            if (k === was) continue
            if (spent + cost(i, k) - cost(i, was) > limit) continue
            const better = set(i, k)
            if (better >= 0 || random() < Math.exp(better / heat)) note()
            else set(i, was)
        }

        if (!best) return null
        best.role.forEach((k, i) => set(i, k))
        // a parent that no tile needs only spreads, unless it is there to pay out or took
        // long to grow: what made it useless may be a weed that is gone again soon
        for (let i = 0; i < role.length; i++) {
            const k = role[i]
            const before = spots
            if (k === -1 || (stands[i] === k && keep[i] >= 1)) continue
            set(i, -1)
            if (spots < before) set(i, k)
        }
        const roles: Record<string, string | null> = {}
        tiles.forEach((t, i) => (roles[`${t.x},${t.y}`] = role[i] === -1 ? null : kinds[role[i]]))
        return { roles, spots }
    }

    //* around
    // the tiles next to one, by "x,y", that a layout says something about
    function around(roles, at) {
        const [x, y] = at.split(',').map(Number)
        const near = []
        for (let dy = -1; dy <= 1; dy++)
            for (let dx = -1; dx <= 1; dx++) if (dx || dy) near.push(`${x + dx},${y + dy}`)
        return near.filter(key => key in roles)
    }

    //* stillFits
    // Whether a layout is good enough for the ground there is now, `open` being the tiles
    // that can be used. Something is always coming up where it is not wanted, and planning
    // anew for every weed would dig up parents that took hours to grow. So it takes a
    // quarter of the tiles that can mutate to go, or a sixth more ground to come.
    function stillFits({ roles, spots, parents, open }: Record<string, any>) {
        const usable = new Set(open)
        const fresh = open.filter(at => !(at in roles)).length
        if (fresh * 6 >= Object.keys(roles).length) return false
        const left = open.filter(spot => {
            if (roles[spot] !== null) return false
            const near = around(roles, spot).filter(at => usable.has(at))
            return parents.every(
                kind =>
                    near.filter(at => roles[at] === kind).length >=
                    parents.filter(p => p === kind).length
            )
        })
        return left.length * 4 >= spots * 3
    }

    //* due
    // Which of the parents still to be planted should go in now, as "x,y". Some take ten
    // times as long to grow as others, and a quick one planted along with a slow one is
    // dead before anything can come of the two. So it waits until it would be ripe as
    // soon as the others are around the first tile that needs it.
    //
    // `roles` is the layout, `open` the tiles that can be used, `missing` the ones that are
    // not planted yet, `growing` how many ticks each standing parent still needs, all by
    // "x,y", and `ticks` how many a new seed of each kind takes. A kept layout may name
    // tiles that something worth keeping has come up on since: nothing mutates there, and
    // no parent will stand there.
    function due({ roles, parents, open, missing, growing, ticks }: Record<string, any>) {
        const kinds = [...new Set<string>(parents)]
        const usable = new Set(open)
        const near = at => around(roles, at).filter(next => usable.has(next))
        // when the others a tile needs next to it are ripe, or never if some are not there
        const ready = (spot, planting) => {
            const waits = kinds
                .filter(kind => kind !== planting)
                .map(kind => {
                    const times = near(spot)
                        .filter(at => roles[at] === kind)
                        .map(at => growing[at] ?? ticks[kind])
                        .sort((a, b) => a - b)
                    return times[parents.filter(p => p === kind).length - 1] ?? Infinity
                })
            return Math.max(0, ...waits)
        }
        return missing.filter(at => {
            const kind = roles[at]
            const spots = near(at).filter(spot => roles[spot] === null)
            return ticks[kind] + EARLY >= Math.min(...spots.map(spot => ready(spot, kind)))
        })
    }

    return { layout, stillFits, due }
})()
window.Alakazam.strategy.garden = api
