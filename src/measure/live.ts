// wrapped in an IIFE so its top-level names stay private: all content scripts
// share one scope, so bare top-level declarations across files would collide
export const api = (function () {
    //! Live Measurement
    // The hot path. Everything here is a plain DOM read of text that is already
    // on screen, so a full pass costs well under a millisecond and can run many
    // times a second.
    //
    // Critically it hovers nothing. The old measurement pass moved the pointer
    // onto every building and every upgrade with a 90ms wait each, which is why a
    // single cycle took seconds and why prices were stale by the time they were
    // used. Tooltip-derived data now lives in measure/catalog.js, on its own
    // slower schedule, and is never in the way of a purchase decision.

    const { parseGameNumber, firstNumberIn } = window.Alakazam.parse

    //! Global counters

    function readGlobals() {
        const cookiesEl = document.getElementById('cookies')
        const cpsEl = document.getElementById('cookiesPerSecond')

        // #cookies text is like "1,234\ncookies\nper second : 5"; the first number
        // is the bank. firstNumberIn stops at that first number.
        const cookies = cookiesEl ? firstNumberIn(cookiesEl.innerText) : NaN

        // #cookiesPerSecond text is like "per second: 5" -> take the number
        const cps = cpsEl ? firstNumberIn(cpsEl.innerText.replace(/per second/i, '')) : NaN

        return {
            cookies: Number.isNaN(cookies) ? 0 : cookies,
            cps: Number.isNaN(cps) ? 0 : cps
        }
    }

    //! Store products
    // the price on a product's face is the authoritative next-unit price, already
    // including every discount in play. it is also re-rendered by the game to show
    // the summed price whenever a bulk amount is selected, which is what makes
    // bulk buying measurable rather than guessed.

    function readProducts() {
        const products = []
        for (const el of document.querySelectorAll<HTMLElement>('.product.unlocked')) {
            const priceEl = el.querySelector<HTMLElement>('.price')
            if (!priceEl) continue

            const price = parseGameNumber(priceEl.innerText)
            if (Number.isNaN(price)) continue

            // the name is used for the base-production lookup and for logging, so
            // a miss must not skip the building the way requiring it once did
            const nameEl =
                el.querySelector<HTMLElement>('.productName') || el.querySelector<HTMLElement>('.title')

            products.push({
                index: indexOf(el, products.length),
                name: nameEl ? nameEl.innerText.trim() : '',
                price,
                owned: ownedFrom(el),
                element: el,
                priceElement: priceEl
            })
        }
        return products
    }

    //* indexOf
    // products render as #product0 .. #product19 in the game's own building order,
    // which is the same order the save file uses. that shared index is how live
    // DOM readings get matched up with save records.
    function indexOf(el, fallback) {
        const match = /(\d+)$/.exec(el.id || '')
        return match ? parseInt(match[1], 10) : fallback
    }

    //* ownedFrom
    // the rendered count updates before autosave. a blank owned label means zero;
    // a missing or unreadable label means callers may fall back to the save.
    function ownedFrom(el) {
        const ownedEl = el.querySelector('.owned')
        if (!ownedEl) return NaN
        if (!ownedEl.innerText.trim()) return 0
        const n = firstNumberIn(ownedEl.innerText)
        return Number.isNaN(n) ? NaN : n
    }

    //! Upgrades in the store
    // crates carry no price or name on their face, so all that comes from the
    // catalog. what is readable live is which crates exist and what they look
    // like.
    //
    // The store splits its crates across four sections, and only one of them was
    // ever being read:
    //
    //   #upgrades       ordinary upgrades
    //   #techUpgrades   research, unlocked by the Bingo center
    //   #toggleUpgrades switches: seasons, pledges, things that are not purchases
    //   #vaultUpgrades  upgrades the player has explicitly vaulted
    //
    // Research was invisible: never catalogued, never scored, never bought. It is
    // read now. The two remaining sections are left alone deliberately. A vaulted
    // upgrade is the player saying do not buy this, which outranks anything the
    // strategy engine has to say, and the toggles are state changes dressed up as
    // purchases. classifyUpgrade in measure/catalog.js screens canonical ids as
    // well, so a section moving between game versions cannot make us buy one.
    const BUYABLE_SECTIONS = ['#upgrades', '#techUpgrades']

    function readUpgradeCrates() {
        const crates = []
        for (const section of BUYABLE_SECTIONS) {
            for (const el of document.querySelectorAll<HTMLElement>(`${section} .crate.upgrade`)) {
                crates.push({ key: crateKey(el), element: el })
            }
        }
        return crates
    }

    //* crateKey
    // The game stamps every crate with the upgrade's own id in data-id, which is
    // the identity to use: unique, stable, and meaningful across redraws.
    //
    // The sprite offset is the fallback. It used to be the primary key, which was
    // survivable while only one section was read but is not now: crate element ids
    // restart at upgrade0 in each section, so #upgrades and #techUpgrades both
    // contain an element called upgrade0, and two upgrades can share an icon.
    function crateKey(el) {
        const id = el.getAttribute ? el.getAttribute('data-id') : null
        if (id) return `id:${id}`
        const pos = el.style && el.style.backgroundPosition ? el.style.backgroundPosition : ''
        return pos || el.id || ''
    }

    //! Shimmers, buffs, wrinklers

    const SEASONAL_SHIMMER_SHEET = /hearts\.png|bunnies\.png|familiars\.png|spamCookies\.gif/i
    const NEGATIVE_SPRITE_Y = /^[^\s]+\s+-0*[1-9]/

    //* readShimmers
    // The class the game actually uses is .goldenCookie, not .golden, so the type
    // is read from the class list as-is rather than guessed at.
    //
    // Wrath cookies share the .goldenCookie class and are told apart by their
    // sprite, alt attribute, or seasonal row offset (row 1 on seasonal sheets).
    function readShimmers() {
        const shimmers = []
        document.querySelectorAll<HTMLElement>('#shimmers .shimmer').forEach(sh => {
            const classType = Array.from(sh.classList).find(c => c !== 'shimmer')
            const image = (sh.style && sh.style.backgroundImage) || ''
            const position = ((sh.style && sh.style.backgroundPosition) || '').trim()
            const alt = sh.getAttribute?.('alt') || ''
            const isReindeer =
                classType === 'reindeer' || /reindeer/i.test(image) || /reindeer|renne/i.test(alt)
            const type = isReindeer ? 'reindeer' : classType || 'unknown'
            const seasonalWrath = SEASONAL_SHIMMER_SHEET.test(image) && NEGATIVE_SPRITE_Y.test(position)
            shimmers.push({
                type,
                wrath:
                    !isReindeer &&
                    (/wrath|wrinkler/i.test(image) ||
                        sh.classList.contains('wrath') ||
                        /wrath|colère/i.test(alt) ||
                        seasonalWrath),
                element: sh
            })
        })
        return shimmers
    }

    //* readBuffs
    // How many buffs are running, and their elements. Nothing more, because there
    // is nothing more here to read.
    //
    // This used to claim to read a name and a countdown off each buff. It could
    // not: the game builds a buff as an icon crate containing a pie timer and no
    // text whatsoever, so the name came back as the empty string every time and
    // every caller matching on it got false. Identifying a buff needs its tooltip,
    // which needs a hover, which is exactly what this file is not allowed to do.
    // That work is in measure/buffs.js.
    function readBuffs() {
        const buffs = []
        document.querySelectorAll<HTMLElement>('#buffs .buff').forEach(b => {
            buffs.push({ id: b.id || '', element: b })
        })
        return buffs
    }

    //* hasProductionBuff
    // whether anything is currently multiplying production.
    //
    // Delegated to measure/buffs.js, which loads after this file, so the lookup is
    // deliberately made at call time rather than destructured at the top. Callers
    // kept this name; only the thing answering it changed.
    function hasProductionBuff() {
        const buffs = window.Alakazam.buffs
        return buffs ? buffs.hasProductionBuff() : false
    }

    //* readWrinklers
    // Wrinklers are drawn onto #backgroundLeftCanvas, not built as elements: the
    // game's stylesheet has no .wrinkler rule at all. So there is nothing here to
    // find or click, and the old selector this replaced always matched zero.
    //
    // Their count and hoard are in the save instead, which is what the wrinklers
    // module works from. Finding and clicking them on the canvas is act/wrinklers.js.
    function readWrinklers() {
        return { canvas: document.getElementById('backgroundLeftCanvas'), elements: [] }
    }

    //! Minigames

    //* minigameDrawn
    // The game writes a minigame's page only while it draws it: with its panel open and
    // unmuted, and no menu over it. Otherwise prices, stock, bars and the marks on buttons
    // all still say whatever they said then.
    function minigameDrawn(building) {
        const row = document.getElementById('row' + building)
        return (
            !!row?.classList.contains('onMinigame') &&
            !row.classList.contains('muted') &&
            !document.getElementById('game')?.classList.contains('onMenu')
        )
    }

    //! snapshot
    // one cheap pass over everything live. safe to call as often as you like.
    function snapshot() {
        const globals = readGlobals()
        return {
            timestamp: Date.now(),
            ...globals,
            products: readProducts(),
            crates: readUpgradeCrates(),
            shimmers: readShimmers(),
            buffs: readBuffs(),
            wrinklers: readWrinklers()
        }
    }

    window.Alakazam = window.Alakazam || ({} as typeof window.Alakazam)
    return {
        snapshot,
        readGlobals,
        readProducts,
        readUpgradeCrates,
        readShimmers,
        readBuffs,
        hasProductionBuff,
        readWrinklers,
        minigameDrawn,
        crateKey
    }
})()
window.Alakazam.live = api
