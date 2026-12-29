// wrapped in an IIFE so its top-level names stay private: all content scripts
// share one scope, so bare top-level declarations across files would collide
export const api = (function () {
    //! Wrinkler Controls
    // Wrinklers are painted on the left background canvas, so there is no element to
    // find. What there is instead is a layout that never changes: slot `i` of `max`
    // always sits at the same angle around the big cookie, whether or not anything
    // is in it. So the places to look and to click are known in advance, and what is
    // in each one is read the way a player reads it, off the picture.
    //
    //! How the game takes a click
    // Every fifth logic frame it marks the wrinkler under the pointer as selected,
    // and while one is selected the cursor over the left section turns into a hand.
    // A click then counts only if it lands on the canvas while something is
    // selected. The hand is therefore the game's own word that a wrinkler is there,
    // and nothing is clicked without it.
    //
    // The autoclicker moves the same pointer and claims the same click, so callers
    // hold everything else still while pressing: see safety.isolate.

    // slot count, from getWrinklersMax in main.js: ten, two more with the heavenly
    // upgrade Elder spice, and two more while the dragon wears Dragon Guts
    const BASE_SLOTS = 10
    const ELDER_SPICE = 364
    const DRAGON_GUTS = 21

    // Where to click, in canvas pixels from the middle of the cookie. The cookie's
    // own element reaches 128 and a wrinkler's body starts just inside that.
    const CLICK_RADIUS = 151

    //! Telling a shiny one apart
    // A shiny wrinkler is pale gold where an ordinary one is dark red, so the ratio
    // of green to red over the body separates them. One pixel of one frame does not:
    // they sway, and googly eyes, snow and sparkles drift across. Averaged over a
    // strip along the body and taken as the median of several frames, every ordinary
    // sprite measured 0.49 to 0.60, every shiny one 0.76 to 0.87, and an empty slot
    // shows the background at about 1.
    const STRIP_FROM = 160
    const STRIP_TO = 215
    const STRIP_HALF = 12
    const STRIP_STEP = 3
    const FRAMES = 7
    const FRAME_MS = 90
    const NORMAL_BELOW = 0.65
    const SHINY_BELOW = 0.95

    const SELECT_TIMEOUT_MS = 500
    const SELECT_POLL_MS = 40
    // two frames, so each click is taken before the next one arrives
    const CLICK_GAP_MS = 80

    function canvas() {
        return document.getElementById('backgroundLeftCanvas') as HTMLCanvasElement | null
    }

    //* readable
    // whether there is a picture to look at, without spending half a second on it
    function readable() {
        const cv = canvas()
        return !!cv && typeof cv.getContext === 'function' && cv.width > 0 && cv.height > 0
    }

    function slots() {
        const s = window.Alakazam.save.get()
        if (!s.ok || !s.scalars || !Array.isArray(s.upgrades)) return BASE_SLOTS
        const { dragonAura, dragonAura2 } = s.scalars
        return (
            BASE_SLOTS +
            (s.upgrades[ELDER_SPICE]?.bought ? 2 : 0) +
            (dragonAura === DRAGON_GUTS || dragonAura2 === DRAGON_GUTS ? 2 : 0)
        )
    }

    //* pointAt
    // a point `along` pixels out and `across` pixels to the side of slot `id`, in
    // the canvas's own pixels
    function pointAt(cv, id, max, along, across = 0) {
        const angle = (id / max) * 2 * Math.PI
        return {
            x: Math.floor(cv.width / 2) + Math.sin(angle) * along + Math.cos(angle) * across,
            y: Math.floor(cv.height * 0.4) + Math.cos(angle) * along - Math.sin(angle) * across
        }
    }

    // canvas pixels to CSS pixels within the element
    function toCss(cv, point) {
        const rect = cv.getBoundingClientRect()
        return {
            x: point.x * (cv.width ? rect.width / cv.width : 1),
            y: point.y * (cv.height ? rect.height / cv.height : 1)
        }
    }

    //* readFrame
    // the green to red ratio of every slot in the frame on screen, or null when the
    // canvas cannot be read
    function readFrame(cv, max) {
        try {
            const { data, width, height } = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height)
            return Array.from({ length: max }, (_, id) => {
                let red = 0
                let green = 0
                for (let along = STRIP_FROM; along <= STRIP_TO; along += STRIP_STEP) {
                    for (let across = -STRIP_HALF; across <= STRIP_HALF; across += STRIP_STEP) {
                        const p = pointAt(cv, id, max, along, across)
                        const x = Math.round(p.x)
                        const y = Math.round(p.y)
                        // a narrow column cuts off the slots at either side
                        if (x < 0 || y < 0 || x >= width || y >= height) continue
                        const at = (y * width + x) * 4
                        red += data[at]
                        green += data[at + 1]
                    }
                }
                return red > 0 ? green / red : NaN
            })
        } catch {
            return null
        }
    }

    function lookOf(ratio) {
        if (ratio < NORMAL_BELOW) return 'normal'
        if (ratio < SHINY_BELOW) return 'shiny'
        return 'empty'
    }

    //* survey
    // what is in every slot. Null when the canvas is missing or unreadable, which
    // callers must take as "do nothing" and never as "nothing there".
    //
    // Half a second of looking, with nothing touched: hovering a wrinkler makes it
    // flinch, so this has to come before any of them is approached.
    async function survey(wait) {
        const cv = canvas()
        if (!readable()) return null
        const max = slots()
        const seen: number[][] = Array.from({ length: max }, () => [])
        for (let i = 0; i < FRAMES; i++) {
            const frame = readFrame(cv, max)
            if (!frame) return null
            frame.forEach((ratio, id) => Number.isFinite(ratio) && seen[id].push(ratio))
            await wait(FRAME_MS)
        }
        return seen.map((ratios, id) => {
            const ratio = ratios.sort((a, b) => a - b)[Math.floor(ratios.length / 2)] ?? NaN
            return { id, max, ratio, look: lookOf(ratio) }
        })
    }

    //* safeToPress
    // An ordinary wrinkler whose neighbours are not shiny. Slots stand close enough
    // together at full count for a swaying neighbour to end up under the pointer.
    function safeToPress(seen, slot) {
        const beside = d => seen[(slot.id + d + slot.max) % slot.max]
        return slot.look === 'normal' && beside(-1).look !== 'shiny' && beside(1).look !== 'shiny'
    }

    function selected() {
        const section = document.getElementById('sectionLeft')
        return !!section && section.style.cursor === 'pointer'
    }

    async function until(condition, wait) {
        const deadline = Date.now() + SELECT_TIMEOUT_MS
        while (Date.now() < deadline) {
            if (condition()) return true
            await wait(SELECT_POLL_MS)
        }
        return condition()
    }

    //* press
    // Put the pointer on a slot, wait for the game to say something is there, and
    // click up to `clicks` times. Returns how many clicks were made and whether the
    // wrinkler was gone at the end of it.
    async function press(slot, clicks, ctx, wait) {
        const cv = canvas()
        if (!cv) return { clicked: 0, popped: false }
        const at = toCss(cv, pointAt(cv, slot.id, slot.max, CLICK_RADIUS))
        // something is covering the canvas here, so a player could not click it
        const rect = cv.getBoundingClientRect()
        if (document.elementFromPoint(rect.left + at.x, rect.top + at.y) !== cv)
            return { clicked: 0, popped: false }

        ctx.input('hoverAt', cv, at.x, at.y)
        if (!(await until(selected, wait))) return { clicked: 0, popped: false }
        let clicked = 0
        while (clicked < clicks) {
            ctx.input('simulateClickAt', cv, at.x, at.y)
            clicked++
            await wait(CLICK_GAP_MS)
            if (!selected()) return { clicked, popped: true }
        }
        return { clicked, popped: false }
    }

    window.Alakazam.act = window.Alakazam.act || ({} as typeof window.Alakazam.act)
    return { readable, slots, survey, safeToPress, press, lookOf, pointAt }
})()
window.Alakazam.act.wrinklers = api
