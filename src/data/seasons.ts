// wrapped in an IIFE so its top-level names stay private: all content scripts
// share one scope, so bare top-level declarations across files would collide
export const api = (function () {
    //! Season Reference Data
    // Upgrade ids from Cookie Clicker 2.058, stable across languages.
    // tests/browser/seasons.spec.ts checks them against the pinned game.
    //
    // Business Day has no upgrades of its own, so there is never a reason to go.

    //* trigger
    // the biscuit in the switches section that starts the season
    const SEASONS = {
        christmas: { trigger: 182, drops: [143, 144, 145, 146, 147, 148, 149] },
        valentines: { trigger: 184, drops: [169, 170, 171, 172, 173, 174, 645] },
        easter: {
            trigger: 209,
            drops: [
                210, 211, 212, 213, 214, 215, 216, 217, 218, 219, 220, 221, 222, 223, 224, 225, 226, 227,
                228, 229
            ]
        },
        halloween: { trigger: 183, drops: [134, 135, 136, 137, 138, 139, 140] }
    }

    //* Hearts
    // Each unlocks once the one before it is bought and a twentieth of its price has
    // been baked this run. Nothing is left to chance, so a visit takes seconds.
    const HEART_PRICES = [1e6, 1e9, 1e12, 1e15, 1e18, 1e21, 1e24]
    const HEART_UNLOCK_SHARE = 1 / 20

    //* Santa
    const FESTIVE_HAT = 152
    const SANTA_DROPS = [153, 154, 155, 156, 157, 158, 159, 160, 161, 162, 163, 164, 165, 166]
    const SANTA_MAX = 14
    // the dragon's egg, which decides how many tabs share the corner with him
    const CRUMBLY_EGG = 324

    const ETERNAL_SEASONS = 186

    return {
        SEASONS,
        HEART_PRICES,
        HEART_UNLOCK_SHARE,
        FESTIVE_HAT,
        SANTA_DROPS,
        SANTA_MAX,
        CRUMBLY_EGG,
        ETERNAL_SEASONS
    }
})()
window.Alakazam.data.seasons = api
