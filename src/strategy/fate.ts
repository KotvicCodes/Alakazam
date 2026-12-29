// wrapped in an IIFE so its top-level names stay private: all content scripts
// share one scope, so bare top-level declarations across files would collide
export const api = (function () {
    //! Reading Fate
    // Force the Hand of Fate is not random. Before every cast the grimoire seeds
    // the game's generator with the run's seed and the number of spells ever cast,
    // rolls the outcome, and unseeds it again. Both numbers are known here (one is in
    // the save, the other is printed under the spell list) so the next cast can be
    // worked out before it is made, and so can the one after it.
    //
    // What has to be reproduced exactly is the generator and the order the game
    // draws from it. Every roll counts, including the ones that only place the
    // cookie on screen. The order below is castSpell in minigameGrimoire.js and the
    // golden shimmer's initFunc in main.js, Cookie Clicker 2.058.
    //
    // Pure functions: nothing here reads the page or casts anything.

    const WIDTH = 256 // the generator's state size
    const CHUNKS = 6
    const START = Math.pow(WIDTH, CHUNKS)
    const SIGNIFICANCE = Math.pow(2, 52)
    const OVERFLOW = SIGNIFICANCE * 2

    //* seeded
    // David Bau's seedrandom as bundled with the game: RC4 keyed on the seed's
    // characters, with the first 256 outputs thrown away, read 52 bits at a time.
    // The bundled mixer only alters keys longer than 256 characters, which a five
    // letter seed and a counter never are.
    function seeded(seed: string) {
        const key = Array.from(seed, c => c.charCodeAt(0) & 255)
        const state = Array.from({ length: WIDTH }, (_, i) => i)
        for (let i = 0, j = 0; i < WIDTH; i++) {
            const held = state[i]
            j = (j + key[i % key.length] + held) & 255
            state[i] = state[j]
            state[j] = held
        }

        let i = 0
        let j = 0
        function draw(count: number) {
            let out = 0
            while (count--) {
                i = (i + 1) & 255
                const held = state[i]
                j = (j + held) & 255
                state[i] = state[j]
                state[j] = held
                out = out * WIDTH + state[(state[i] + held) & 255]
            }
            return out
        }
        draw(WIDTH)

        return () => {
            let n = draw(CHUNKS)
            let d = START
            let x = 0
            while (n < SIGNIFICANCE) {
                n = (n + x) * WIDTH
                d *= WIDTH
                x = draw(1)
            }
            while (n >= OVERFLOW) {
                n /= 2
                d /= 2
                x >>>= 1
            }
            return (n + x) / d
        }
    }

    // these seasons swap the golden cookie's picture for one of several, and the
    // roll that picks it comes out of the same sequence
    const SPRITE_ROLL_SEASONS = ['valentines', 'fools', 'easter', 'halloween']

    interface FateState {
        seed: string
        // spells cast over the whole save, before this one
        cast: number
        season?: string
        // golden and wrath cookies on screen; each makes a backfire likelier
        shimmers?: number
        buildings?: number
        // 1 when the dragon wears it, 0.1 when Reality Bending lends a tenth of it
        supremeIntellect?: number
        dragonflight?: boolean
        adept?: boolean
        inept?: boolean
    }

    function failChance(s: FateState) {
        let chance = 0.15
        if (s.adept) chance *= 0.1
        if (s.inept) chance *= 5
        chance *= 1 + 0.1 * (s.supremeIntellect || 0)
        return chance + 0.15 * (s.shimmers || 0)
    }

    //* predict
    // what Force the Hand of Fate would conjure if it were cast in this state
    function predict(s: FateState): { effect: string; backfire: boolean } {
        const roll = seeded(s.seed + '/' + s.cast)
        const choose = (list: string[]) => list[Math.floor(roll() * list.length)]

        const backfire = !(roll() < 1 - failChance(s))
        if (SPRITE_ROLL_SEASONS.indexOf(s.season || '') !== -1) roll()
        roll() // where it appears: x
        roll() // and y

        if (backfire) {
            let choices = ['clot', 'ruin cookies']
            if (roll() < 0.1) choices.push('cursed finger', 'blood frenzy')
            if (roll() < 0.003) choices.push('free sugar lump')
            if (roll() < 0.1) choices = ['blab']
            return { effect: choose(choices), backfire }
        }

        let choices = ['frenzy', 'multiply cookies']
        if (!s.dragonflight) choices.push('click frenzy')
        if (roll() < 0.1) choices.push('cookie storm', 'cookie storm', 'blab')
        // with fewer than ten buildings the game never makes this roll at all
        if ((s.buildings || 0) >= 10 && roll() < 0.25) choices.push('building special')
        if (roll() < 0.15) choices = ['cookie storm drop']
        if (roll() < 0.0001) choices.push('free sugar lump')
        return { effect: choose(choices), backfire }
    }

    //* forecast
    // the next `count` casts in order. Any spell moves the sequence along by one,
    // so the nth entry is what Fate gives after n cheaper spells.
    function forecast(s: FateState, count: number) {
        return Array.from({ length: count }, (_, n) => predict({ ...s, cast: s.cast + n }))
    }

    //! What an outcome is worth
    //   combo   multiplies clicking or production by enough to be worth holding for
    //           a moment when something else is already running
    //   always  worth taking whenever it can be had
    //   useful  worth a cast when nothing better is within reach
    //   poor    not worth the magic
    const GRADES: Record<string, 'combo' | 'always' | 'useful' | 'poor'> = {
        'click frenzy': 'combo',
        'building special': 'combo',
        'blood frenzy': 'combo', // Elder frenzy, production x666 for a few seconds
        'free sugar lump': 'always',
        frenzy: 'useful',
        'multiply cookies': 'useful', // Lucky
        'cookie storm': 'useful'
    }

    function grade(effect: string) {
        return GRADES[effect] || 'poor'
    }

    //* plan
    // What to do with the magic there is. `fate` and `skip` are the costs of Force
    // the Hand of Fate and of the cheap spell used to move past an outcome.
    //
    //   'fate'  cast it now
    //   'skip'  cast the cheap spell; a better outcome is behind this one
    //   'hold'  keep the magic
    function plan({
        state,
        magic,
        maxMagic,
        fate,
        skip,
        combo
    }: {
        state: FateState
        magic: number
        maxMagic: number
        fate: number
        skip: number
        combo: boolean
    }): 'fate' | 'skip' | 'hold' {
        const now = grade(predict(state).effect)
        const affordable = magic >= fate
        if (now === 'always' && affordable) return 'fate'

        // the bar is as full as it gets, so magic not spent now is magic lost
        const full = magic >= maxMagic * 0.95

        if (combo && affordable) {
            if (now === 'combo') return 'fate'
            // how many outcomes can be passed over with Fate still paid for
            const reach = Math.max(0, Math.floor((magic - fate) / skip))
            const ahead = forecast(state, reach + 1).slice(1)
            if (ahead.some(o => ['combo', 'always'].includes(grade(o.effect)))) return 'skip'
            if (now === 'useful') return 'fate'
            // nothing good is within reach. Unless the bar is full, which is the same
            // position as below, the magic is better kept.
        }

        // Line up a combo outcome and then wait for something to stack it on.
        if (!full || now === 'combo' || now === 'always') return 'hold'
        if (magic - skip >= fate) return 'skip'
        // too few towers to pay for both. A useful outcome is worth taking as it
        // is; anything else is in the way.
        if (now === 'useful' && affordable) return 'fate'
        return magic >= skip ? 'skip' : 'hold'
    }

    return { seeded, failChance, predict, forecast, grade, plan }
})()
window.Alakazam.strategy.fate = api
