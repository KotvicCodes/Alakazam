// who plays. A player is anything that can be put on the game's page.
import type { Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

export interface Player {
    name: string
    // what it is allowed to do, for the comparison
    plays: 'pointer events' | 'game functions'
    load(page: Page, ext: string): Promise<void>
}

//* alakazam
// The built content scripts in the page itself. The installed extension keeps them in a
// world of their own, which the browser tests cover; the fast clock only reaches the page.
function alakazam(name: string, settings: Record<string, any>): Player {
    return {
        name,
        plays: 'pointer events',
        async load(page, ext) {
            const manifest = JSON.parse(readFileSync(resolve(ext, 'manifest.json'), 'utf8'))
            for (const file of manifest.content_scripts[0].js)
                await page.addScriptTag({ path: resolve(ext, file) })
            await page.evaluate(
                `for (const [key, value] of Object.entries(${JSON.stringify(settings)}))
                    Alakazam.store.setSetting(key, value)`
            )
        }
    }
}

//* clicker
// the plainest thing people use: the big cookie and every golden cookie, at the same pace
// as Alakazam, and nothing bought
const clicker: Player = {
    name: 'clicker',
    plays: 'pointer events',
    async load(page) {
        await page.evaluate(`setInterval(() => {
            const click = el => {
                const at = { bubbles: true, cancelable: true, detail: 1, clientX: 200, clientY: 400 }
                for (const type of ['mousedown', 'mouseup', 'click']) el.dispatchEvent(new MouseEvent(type, at))
            }
            click(document.getElementById('bigCookie'))
            document.querySelectorAll('#shimmers .shimmer').forEach(click)
        }, 1000 / 15)`)
    }
}

// `alakazam-market` is Alakazam with stock trading switched off, and so on
const SWITCHES: Record<string, string> = {
    autoclick: 'autoclick',
    golden: 'shimmers',
    market: 'marketTrading',
    garden: 'garden',
    grimoire: 'grimoire',
    pantheon: 'pantheon',
    dragon: 'dragon',
    seasons: 'seasons',
    lumps: 'lumps',
    achievements: 'achievements',
    wrinklers: 'wrinklers',
    ruin: 'ruin',
    switch: 'goldenSwitch',
    ascend: 'ascend'
}

export function PLAYERS(name: string): Player | null {
    if (name === 'alakazam') return alakazam(name, {})
    if (name === 'clicker') return clicker
    const off = /^alakazam-(\w+)$/.exec(name)?.[1]
    return off && SWITCHES[off] ? alakazam(name, { [SWITCHES[off]]: false }) : null
}
