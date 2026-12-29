// wrapped in an IIFE so its top-level names stay private: all content scripts
// share one scope, so bare top-level declarations across files would collide
export const api = (function () {
    //! Santa Controls
    // Santa sits in the same corner as the dragon: a tab painted on the left canvas,
    // and one popup the two of them share. act/dragon.js has the story of why that
    // click needs the page held still.
    //
    // He is always the first tab. The tabs stand on the bottom edge, 48 apart, so
    // the first of `n` is at `height - 24 - 48n`.

    const { CRUMBLY_EGG } = window.Alakazam.data.seasons

    const TAB_X = 24
    const TAB_SIZE = 48
    const TAB_MARGIN = 24
    const PORTRAIT = 96
    const DRAW_MS = 150

    function el(id) {
        return document.getElementById(id)
    }

    //* level
    // read off the portrait, or null when his panel is not the one on screen
    function level() {
        const popup = el('specialPopup')
        if (!popup || popup.classList.contains('offScreen')) return null
        const style = el('specialPic')?.getAttribute('style') || ''
        if (!style.includes('santa.png')) return null
        const frame = /background-position:\s*-?(\d+)px/.exec(style)
        return frame ? Number(frame[1]) / PORTRAIT : null
    }

    //* anyOpen
    // the popup is in use, by him or by the dragon
    function anyOpen() {
        const popup = el('specialPopup')
        return !!popup && !popup.classList.contains('offScreen') && !!el('specialPic')
    }

    async function open(ctx, wait) {
        const cv = el('backgroundLeftCanvas') as HTMLCanvasElement | null
        // whoever opened it is still using it
        if (!cv || !cv.height || anyOpen()) return false
        const tabs = window.Alakazam.save.get().upgrades?.[CRUMBLY_EGG]?.bought ? 2 : 1
        const rect = cv.getBoundingClientRect()
        const y = cv.height - TAB_MARGIN - TAB_SIZE * tabs
        ctx.input('simulateClickAt', cv, TAB_X * (rect.width / cv.width), y * (rect.height / cv.height))
        await wait(DRAW_MS)
        return level() !== null
    }

    //* evolve
    // One level. The price is greyed out when it cannot be paid, which is the
    // game's own answer to whether the button would do anything.
    async function evolve(ctx, wait) {
        const before = level()
        const button = document.querySelector<HTMLElement>('#specialPopup .optionBox a.option')
        if (before === null || !button) return false
        const greyed = Array.from(button.querySelectorAll('div')).some(div =>
            (div.getAttribute('style') || '').includes('777')
        )
        if (greyed) return false
        ctx.input('simulateClick', button)
        await wait(DRAW_MS)
        return level() === before + 1
    }

    async function close(ctx, wait) {
        if (level() === null) return true
        const button = el('specialPopup').querySelector<HTMLElement>('.close')
        if (!button) return false
        ctx.input('simulateClick', button)
        await wait(DRAW_MS)
        return level() === null
    }

    return { level, open, evolve, close }
})()
window.Alakazam.act.santa = api
