// Saves to start from. They are made from the game's own prices and not from anybody's
// play, so every version of the extension starts from exactly the same place.
import { createContext, runInContext } from 'node:vm'
import { transformSync } from 'esbuild'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

export interface Stage {
    // cookies baked in the run that is going on
    baked: number
    // and the prestige from the runs before it
    prestige: number
    ascensions: number
    // what sugar lumps have gone into, by building
    levels: Record<string, number>
    // share of the achievements a building count or a cookie total does not give
    dragon: number
}

const MINIGAMES = { Farm: 1, Bank: 1, Temple: 1, 'Wizard tower': 1 }

export const STAGES: Record<string, Stage> = {
    // a few days in: the second run, every minigame open
    early: { baked: 1e15, prestige: 400, ascensions: 1, levels: MINIGAMES, dragon: 0 },
    // some weeks in
    middle: {
        baked: 1e22,
        prestige: 15000,
        ascensions: 3,
        levels: { ...MINIGAMES, Farm: 9, Cursor: 2 },
        dragon: 15
    },
    // months in
    late: {
        baked: 1e31,
        prestige: 4e6,
        ascensions: 7,
        levels: { ...MINIGAMES, Farm: 9, Cursor: 10, Bank: 5 },
        dragon: 21
    }
}

//* heavenly
// the upgrades the plan has bought by a prestige level
export function heavenly(prestige: number) {
    const source = readFileSync(resolve(__dirname, '../../src/data/heavenly.ts'), 'utf8')
    const window: any = { Alakazam: { data: {} } }
    runInContext(transformSync(source, { loader: 'ts', format: 'iife' }).code, createContext({ window }))
    const { PLAN, CUMULATIVE } = window.Alakazam.data.heavenly
    const names: string[] = []
    let spent = 0
    PLAN.forEach((step: any, i: number) => {
        if (CUMULATIVE[i] > prestige) return
        spent = CUMULATIVE[i]
        names.push(...step.upgrades.map(([name]: [string]) => name))
    })
    return { names, spent }
}

//* MAKE
// runs in the game's page
export const MAKE = `(async (stage, { names, spent }) => {
    Game.ClosePrompt()
    const { baked, prestige, ascensions, levels, dragon } = stage
    const byPrice = list => list.sort((a, b) => a.basePrice - b.basePrice)
    const own = u => { if (!u.bought) { u.unlocked = u.bought = 1; if (Game.CountsAsUpgradeOwned(u.pool)) Game.UpgradesOwned++ } }
    Game.resets = ascensions
    Game.prestige = prestige
    Game.cookiesReset = 1e12 * (prestige + 0.5) ** 3
    Game.heavenlyChips = prestige - spent
    Game.heavenlyChipsSpent = spent
    Game.cookiesEarned = baked
    Game.cookies = baked / 50
    for (const u of Object.values(Game.Upgrades))
        if (u.pool === 'prestige' && names.includes(u.name)) own(u)
    for (const o of Game.ObjectsById) {
        const count = Math.floor(Math.log(baked / 25 / o.basePrice) / Math.log(1.15))
        o.amount = o.bought = o.highest = Math.max(0, count)
        o.level = levels[o.name] || 0
        o.totalCookies = baked / 20
    }
    Game.BuildingsOwned = Game.ObjectsById.reduce((n, o) => n + o.amount, 0)
    Game.dragonLevel = dragon
    if (dragon) Game.dragonAura = 15
    // everything its own tooltip would let it buy, short of what the last hours earned
    const skip = [69, 71, 73, 74, 84, 85, 227]
    byPrice(Object.values(Game.Upgrades))
        .filter(u => ['', 'tech', 'cookie', 'kitten'].includes(u.pool) && !u.season && !skip.includes(u.id))
        .filter(u => u.tier !== 'fortune' && !(u.lockedBy || u.requiredSeason) && !(u.unlockAt && u.unlockAt.season))
        .filter(u => u.basePrice < baked / 100 && (!u.buildingTie || u.buildingTie.amount > 0))
        .filter(u => !/egg|roe|spawn|larva|heart biscuits|mint|^Christmas|Santa|biscuits$/i.test(u.name))
        .forEach(own)
    Game.handmadeCookies = baked / 10
    Game.cookieClicks = 15 * 3600 * 24
    Game.goldenClicks = Game.goldenClicksLocal = 200
    Game.lumpT = Date.now()
    Game.lumpsTotal = Math.max(1, Object.values(levels).reduce((n, l) => n + l * (l + 1) / 2, 0))
    Game.lumps = 0
    for (const o of Game.ObjectsById) {
        o.buyFunction()
        for (const a of Object.values(o.tieredAchievs)) if (a.tier && o.amount >= Game.Tiers[a.tier].achievUnlock) Game.Win(a.name)
    }
    Game.recalculateGains = 1
    Game.LoadMinigames()
    await __bench.advance(12000)
    Game.Notes.slice().forEach(n => Game.CloseNote(n.id))
    return { save: Game.WriteSave(1), at: Date.now(), cps: Game.cookiesPs, achievements: Game.AchievementsOwned }
})`
