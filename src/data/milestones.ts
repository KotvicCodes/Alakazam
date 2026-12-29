// wrapped in an IIFE so its top-level names stay private: all content scripts
// share one scope, so bare top-level declarations across files would collide
export const api = (function () {
    //! Building Milestones
    // What owning a certain number of buildings unlocks, from Cookie Clicker 2.058.
    // Ids are the game's own and stable across languages.
    // tests/browser/milestones.spec.ts checks all of this against the pinned game.

    //* Tiers
    // every building but the cursor gets an upgrade at each of these counts that
    // doubles it, priced at a multiple of the building's own base price
    const TIERS = [
        { at: 1, price: 10 },
        { at: 5, price: 50 },
        { at: 25, price: 500 },
        { at: 50, price: 5e4 },
        { at: 100, price: 5e6 },
        { at: 150, price: 5e8 },
        { at: 200, price: 5e11 },
        { at: 250, price: 5e14 },
        { at: 300, price: 5e17 },
        { at: 350, price: 5e20 },
        { at: 400, price: 5e24 },
        { at: 450, price: 5e28 },
        { at: 500, price: 5e32 },
        { at: 550, price: 5e36 },
        { at: 600, price: 5e40 }
    ]

    //* Cursor tiers
    // these have prices of their own. From fifty cursors on they multiply Thousand
    // fingers, which is nearly all a cursor makes by then.
    const CURSOR_TIERS = [
        { at: 50, price: 1e7, factor: 5 },
        { at: 100, price: 1e8, factor: 10 },
        { at: 150, price: 1e9, factor: 20 },
        { at: 200, price: 1e10, factor: 20 },
        { at: 250, price: 1e13, factor: 20 },
        { at: 300, price: 1e16, factor: 20 },
        { at: 350, price: 1e19, factor: 20 },
        { at: 400, price: 1e22, factor: 20 },
        { at: 450, price: 1e25, factor: 20 },
        { at: 500, price: 1e28, factor: 20 },
        { at: 550, price: 1e31, factor: 20 }
    ]

    //* Achievements per building
    // the counts are the same for every building but the cursor
    const CURSOR_COUNTS = [1, 2, 50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000]
    const ACHIEVEMENT_COUNTS = [1, 50, 100, 150, 200, 250, 300, 350, 400, 450, 500, 550, 600, 650, 700]
    const ACHIEVEMENTS = [
        [34, 35, 36, 37, 38, 147, 148, 246, 398, 474, 493, 641, 642],
        [40, 41, 42, 101, 102, 149, 208, 209, 338, 339, 340, 399, 475, 556, 618],
        [43, 44, 45, 115, 150, 210, 250, 281, 341, 354, 400, 476, 494, 557, 619],
        [49, 50, 51, 117, 152, 211, 251, 282, 342, 355, 401, 477, 495, 558, 620],
        [46, 47, 48, 116, 151, 212, 252, 283, 343, 356, 402, 478, 496, 559, 621],
        [171, 172, 173, 174, 175, 213, 253, 284, 344, 357, 403, 479, 497, 560, 622],
        [176, 177, 178, 179, 180, 214, 254, 285, 345, 358, 404, 480, 498, 561, 623],
        [181, 182, 183, 184, 185, 215, 255, 286, 346, 359, 405, 481, 499, 562, 624],
        [52, 53, 54, 118, 153, 216, 256, 287, 347, 360, 406, 482, 500, 563, 625],
        [55, 56, 57, 119, 154, 217, 257, 288, 348, 361, 407, 483, 501, 564, 626],
        [58, 59, 60, 120, 155, 218, 258, 289, 349, 362, 408, 484, 502, 565, 627],
        [61, 62, 63, 121, 156, 219, 259, 290, 350, 363, 409, 485, 503, 566, 628],
        [87, 88, 89, 122, 157, 220, 260, 291, 351, 364, 410, 486, 504, 567, 629],
        [123, 124, 125, 126, 158, 221, 261, 292, 352, 365, 411, 487, 505, 568, 630],
        [325, 326, 327, 328, 329, 330, 331, 332, 353, 366, 412, 488, 506, 569, 631],
        [413, 414, 415, 416, 417, 418, 419, 420, 421, 422, 423, 489, 507, 570, 632],
        [433, 434, 435, 436, 437, 438, 439, 440, 441, 442, 443, 490, 508, 571, 633],
        [509, 510, 511, 512, 513, 514, 515, 516, 517, 518, 519, 520, 521, 572, 634],
        [539, 540, 541, 542, 543, 544, 545, 546, 547, 548, 549, 550, 551, 573, 635],
        [600, 601, 602, 603, 604, 605, 606, 607, 608, 609, 610, 611, 612, 613, 636]
    ]

    //* Across the whole store
    // `count` is what building `i` of `n` needs. A butter biscuit comes with each
    // of the centennials and adds a tenth to production.
    const EVERY = [
        { id: 64, name: 'One with everything', count: () => 1 },
        { id: 65, name: 'Mathematician', count: (i, n) => Math.min(128, 2 ** (n - i - 1)) },
        { id: 66, name: 'Base 10', count: (i, n) => (n - i) * 10 },
        { id: 91, name: 'Centennial', count: () => 100, biscuit: 1e29 },
        { id: 131, name: 'Centennial and a half', count: () => 150, biscuit: 1e32 },
        { id: 129, name: 'Bicentennial', count: () => 200, biscuit: 1e35 },
        { id: 242, name: 'Bicentennial and a half', count: () => 250, biscuit: 1e38 },
        { id: 273, name: 'Tricentennial', count: () => 300, biscuit: 1e41 },
        { id: 392, name: 'Tricentennial and a half', count: () => 350, biscuit: 1e44 },
        { id: 393, name: 'Quadricentennial', count: () => 400, biscuit: 1e47 },
        { id: 394, name: 'Quadricentennial and a half', count: () => 450, biscuit: 1e50 },
        { id: 395, name: 'Quincentennial', count: () => 500, biscuit: 1e53 },
        { id: 466, name: 'Quincentennial and a half', count: () => 550, biscuit: 1e56 },
        { id: 530, name: 'Sexcentennial', count: () => 600, biscuit: 1e59 },
        { id: 575, name: 'Sexcentennial and a half', count: () => 650, biscuit: 1e62 },
        { id: 599, name: 'Septcentennial', count: () => 700, biscuit: 1e65 }
    ]
    const BISCUIT_GAIN = 0.1
    const BUILDING_COUNT = 20

    //* Kittens
    // upgrade id to how strongly it multiplies production by milk
    const KITTENS = {
        31: 0.1,
        32: 0.125,
        54: 0.15,
        108: 0.175,
        187: 0.2,
        320: 0.2,
        321: 0.2,
        322: 0.2,
        425: 0.2,
        442: 0.175,
        462: 0.15,
        494: 0.125,
        613: 0.115,
        766: 0.11,
        865: 0.105,
        291: 0.1,
        641: 0.05
    }
    // every achievement that counts adds a twenty-fifth of a glass of milk
    const MILK_PER_ACHIEVEMENT = 1 / 25
    // shadow achievements give none
    const SHADOW = [
        70, 78, 93, 94, 95, 96, 97, 98, 99, 104, 159, 160, 207, 262, 271, 324, 367, 397, 463, 491, 597
    ]

    return {
        TIERS,
        CURSOR_TIERS,
        CURSOR_COUNTS,
        ACHIEVEMENT_COUNTS,
        ACHIEVEMENTS,
        EVERY,
        BISCUIT_GAIN,
        BUILDING_COUNT,
        KITTENS,
        MILK_PER_ACHIEVEMENT,
        SHADOW
    }
})()
window.Alakazam.data.milestones = api
