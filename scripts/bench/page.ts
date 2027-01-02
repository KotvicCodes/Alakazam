// Runs inside the benchmark page, before the game. It replaces the clock, the timers and
// the source of randomness, so a day of play takes minutes and a seed repeats exactly.
// Every tool in the comparison runs on this same clock.
;(function () {
    const options = (window as any).__benchOptions || {}
    const realNow = performance.now.bind(performance)
    const channel = new MessageChannel()
    const RealDate = Date

    //! Randomness
    // The game seeds Math.random itself and takes the entropy from crypto
    function generator(seed: number) {
        let a = seed >>> 0
        return () => {
            a = (a + 0x6d2b79f5) >>> 0
            let t = a
            t = Math.imul(t ^ (t >>> 15), t | 1)
            t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296
        }
    }
    const entropy = generator(options.seed || 1)
    Math.random = generator((options.seed || 1) ^ 0x5bd1e995)
    Object.defineProperty(crypto, 'getRandomValues', {
        value: (array: any) => {
            for (let i = 0; i < array.length; i++) array[i] = Math.floor(entropy() * 4294967296)
            return array
        }
    })

    //! Clock
    let now: number = options.start || RealDate.UTC(2026, 6, 1, 12)
    const origin = now
    class FakeDate extends RealDate {
        constructor(...args: any[]) {
            if (args.length === 0) super(Math.floor(now))
            else super(...(args as [any]))
        }
        static now() {
            return Math.floor(now)
        }
    }
    ;(window as any).Date = FakeDate
    performance.now = () => now - origin

    //! Timers
    // a binary heap ordered by due time, then by the order they were asked for
    type Timer = { at: number; id: number; fn: any; args: any[]; every: number }
    const heap: Timer[] = []
    const live = new Map<number, Timer>()
    let nextId = 1
    const before = (a: Timer, b: Timer) => a.at < b.at || (a.at === b.at && a.id < b.id)
    function push(timer: Timer) {
        let i = heap.push(timer) - 1
        while (i > 0) {
            const up = (i - 1) >> 1
            if (!before(heap[i], heap[up])) break
            ;[heap[i], heap[up]] = [heap[up], heap[i]]
            i = up
        }
    }
    function pop() {
        const top = heap[0]
        const last = heap.pop()
        if (heap.length && last) {
            heap[0] = last
            for (let i = 0; ;) {
                let least = i
                for (const c of [2 * i + 1, 2 * i + 2])
                    if (c < heap.length && before(heap[c], heap[least])) least = c
                if (least === i) break
                ;[heap[i], heap[least]] = [heap[least], heap[i]]
                i = least
            }
        }
        return top
    }
    function add(fn: any, delay: any, args: any[], repeat: boolean) {
        const ms = Math.max(1, Number(delay) || 0)
        const timer = { at: now + ms, id: nextId++, fn, args, every: repeat ? ms : 0 }
        live.set(timer.id, timer)
        push(timer)
        return timer.id
    }
    const w = window as any
    w.setTimeout = (fn: any, ms?: any, ...args: any[]) => add(fn, ms, args, false)
    w.setInterval = (fn: any, ms?: any, ...args: any[]) => add(fn, ms, args, true)
    w.clearTimeout = w.clearInterval = (id: number) => void live.delete(id)
    // the next frame of a 60 Hz screen
    const FRAME = 1000 / 60
    w.requestAnimationFrame = (fn: any) =>
        add(
            () => fn(now - origin),
            (Math.floor((now - origin) / FRAME + 1e-6) + 1) * FRAME - (now - origin),
            [],
            false
        )
    w.cancelAnimationFrame = w.clearTimeout

    //* breathe
    // let the browser do real work: load scripts, deliver events
    const waiting: any[] = []
    channel.port1.onmessage = () => waiting.shift()?.()
    const breathe = () =>
        new Promise<void>(resolve => {
            waiting.push(resolve)
            channel.port2.postMessage(0)
        })

    //* loading
    // The game adds its minigames as scripts and waits for its pictures before it starts. The
    // clock stands still for both, or a busy computer would start the game later.
    let pending = 0
    const append = Node.prototype.appendChild
    Node.prototype.appendChild = function (this: Node, node: any) {
        if (node instanceof HTMLScriptElement && node.src) {
            pending++
            const done = () => void pending--
            node.addEventListener('load', done)
            node.addEventListener('error', done)
        }
        return append.call(this, node) as any
    }

    const picture = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src')!
    Object.defineProperty(HTMLImageElement.prototype, 'src', {
        ...picture,
        set(this: HTMLImageElement, url) {
            picture.set!.call(this, url)
            if (this.complete) return
            pending++
            let open = true
            const done = () => {
                if (open) pending--
                open = false
            }
            this.addEventListener('load', done)
            this.addEventListener('error', done)
        }
    })

    //! Drawing
    // Nobody watches these runs. Canvases stay readable, because the wrinklers can only be
    // seen there, but on the processor, and places that do not move are measured once a second.
    const context = HTMLCanvasElement.prototype.getContext as any
    HTMLCanvasElement.prototype.getContext = function (this: any, kind: string, more: any) {
        return context.call(this, kind, { ...more, willReadFrequently: true })
    } as any
    const STILL = new Set(['game', 'bigCookie', 'sectionLeft', 'backgroundLeftCanvas'])
    const places = new Map<string, { at: number; rect: DOMRect }>()
    const measure = Element.prototype.getBoundingClientRect
    Element.prototype.getBoundingClientRect = function (this: Element) {
        if (!STILL.has(this.id)) return measure.call(this)
        const known = places.get(this.id)
        if (known && now - known.at < 1000) return known.rect
        const rect = measure.call(this)
        places.set(this.id, { at: now, rect })
        return rect
    }

    // Reading the text of a counter makes the browser lay the page out again. These hold
    // plain text and line breaks, so their text is known without that.
    const PLAIN = new Set(['price', 'owned', 'productName', 'title'])
    const PLAIN_IDS = new Set(['cookies', 'cookiesPerSecond', 'grimoireInfo'])
    const inner = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'innerText')!
    function plainText(node: Node): string {
        let text = ''
        for (const child of node.childNodes) {
            if (child instanceof Text) text += child.data
            else if ((child as Element).tagName === 'BR') text += '\n'
            else text += ((child as Element).tagName === 'DIV' ? '\n' : '') + plainText(child)
        }
        return text
    }
    Object.defineProperty(HTMLElement.prototype, 'innerText', {
        configurable: true,
        get(this: HTMLElement) {
            const plain =
                PLAIN_IDS.has(this.id) || (PLAIN.has(this.classList[0]) && !!this.closest('#products'))
            return plain ? plainText(this) : inner.get!.call(this)
        },
        set(text) {
            inner.set!.call(this, text)
        }
    })

    //* sameLuck
    // One Click frenzy can pay for hours of play. So that two players are compared on how
    // they play and not on who was luckier, golden cookies and stock prices draw from
    // sequences of their own: the same moment, the same golden cookie in a row or the same
    // minute of the market has the same luck whoever plays. Spells are like that already.
    function sameLuck(of: any, method: string, salt: number, turn: () => number) {
        const original = of[method]
        of[method] = function (this: any, ...args: any[]) {
            const random = Math.random
            Math.random = generator(Math.imul((options.seed || 1) * 31 + salt, 0x9e3779b1) ^ turn())
            try {
                return original.apply(this, args)
            } finally {
                Math.random = random
            }
        }
    }

    function shareLuck() {
        const { Game } = w
        let popped = 0
        sameLuck(Game.shimmerTypes.golden, 'popFunc', 1, () => popped++)
        sameLuck(Game, 'updateShimmers', 2, () => Math.round((now - origin) / 10))
        const update = Game.updateShimmers
        let market: any = null
        Game.updateShimmers = () => {
            const open = Game.Objects.Bank.minigame
            if (open?.tick && open !== market) {
                market = open
                sameLuck(market, 'tick', 3, () => Math.round((now - origin) / 60000))
            }
            return update()
        }
    }

    //* quiet
    // the game's own settings for a slow computer, and no sound
    function quiet() {
        const { prefs } = w.Game
        prefs.particles = prefs.fancy = prefs.numbers = prefs.animate = prefs.wobbly = 0
        // the big cookie and its wrinklers, painted only where there are any to be seen
        const paint = w.Game.DrawBackground
        let frame = 0
        w.Game.DrawBackground = () => {
            const wanted = w.Game.elderWrath > 0 || w.Game.OnAscend || w.Game.AscendTimer > 0
            if (!w.Game.Background || (wanted && frame++ % 6 === 0)) paint()
        }
        // where the tooltip floats; what it says is left alone
        w.Game.tooltip.update = () => {}
        const still = document.createElement('style')
        still.textContent =
            '*, *::before, *::after { animation: none !important; transition: none !important }'
        document.head.append(still)
        // floating numbers and crumbs
        w.Game.particleAdd = w.Game.particlesUpdate = w.Game.particlesDraw = () => {}
        w.Game.volume = 0
        w.PlaySound = w.PlayMusicSound = () => {}
        shareLuck()
    }

    const errors: string[] = []
    let ran = 0

    //* advance
    async function advance(ms: number) {
        const until = now + ms
        while (true) {
            if (pending || ran % 1024 === 0) {
                do await breathe()
                while (pending)
            }
            ran++
            const next = heap[0]
            if (!next || next.at > until) break
            pop()
            if (!live.has(next.id)) continue
            now = Math.max(now, next.at)
            if (next.every) {
                next.at = now + next.every
                push(next)
            } else live.delete(next.id)
            try {
                if (typeof next.fn === 'function') next.fn(...next.args)
                else (0, eval)(String(next.fn))
            } catch (error) {
                if (errors.length < 20)
                    errors.push(String((error as Error)?.stack || error).slice(0, 400))
            }
            // promises settled by that timer get to run before the clock moves on
            for (let i = 0; i < 8; i++) await undefined
        }
        now = until
    }

    //! Measuring
    let bakedAtStart: number | null = null
    const baked = () => w.Game.cookiesReset + w.Game.cookiesEarned

    //* watch
    // plays on for `ms` and notes when each milestone was passed
    async function watch(
        ms: number,
        step: number,
        milestones: Record<string, number>,
        known: Record<string, number>
    ) {
        const reached = { ...known }
        bakedAtStart ??= baked()
        for (let left = ms; left > 0; left -= step) {
            await advance(Math.min(step, left))
            for (const [name, cookies] of Object.entries(milestones))
                if (!(name in reached) && baked() >= cookies) reached[name] = now - origin
        }
        const { Game } = w
        return {
            baked: baked(),
            gained: baked() - bakedAtStart,
            bank: Game.cookies,
            cps: Game.unbuffedCps,
            prestige: Math.floor(Game.HowMuchPrestige(baked())),
            ascensions: Game.resets,
            achievements: Game.AchievementsOwned,
            upgrades: Game.UpgradesOwned,
            clicks: Game.cookieClicks,
            goldens: Game.goldenClicks,
            lumps: Game.lumpsTotal,
            buildings: Game.ObjectsById.map((o: any) => o.amount).join(),
            reached,
            errors
        }
    }

    w.__bench = { advance, watch, quiet, errors, now: () => now - origin, realNow, timers: () => ran }
})()
