// Plays whole games in the pinned test game on a fast clock and compares the players.
// See docs/BENCHMARK.md.
//
//   npm run bench -- --hours 6 --seeds 1,2,3 --players alakazam,clicker
import { chromium, type Browser } from '@playwright/test'
import { transformSync } from 'esbuild'
import { spawn } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { PLAYERS, type Player } from './players'
import { MILESTONES, report, type Result } from './report'
import { heavenly, MAKE, STAGES } from './saves'

const root = resolve(__dirname, '../..')
const { values: args } = parseArgs({
    options: {
        players: { type: 'string', default: 'alakazam,clicker' },
        seeds: { type: 'string', default: '1,2,3' },
        hours: { type: 'string', default: '6' },
        // games at once; each takes a processor core and half a gigabyte
        jobs: { type: 'string', default: '1' },
        // a built extension to play with in place of dist/, to compare two versions
        ext: { type: 'string', default: resolve(root, 'dist') },
        // a label for that build in the table
        name: { type: 'string', default: '' },
        // start from early, middle or late (see saves.ts), or from a file --keep wrote
        from: { type: 'string' },
        keep: { type: 'string' },
        out: { type: 'string' },
        port: { type: 'string', default: '4319' },
        // where the processor time went, to keep the benchmark itself fast
        profile: { type: 'boolean', default: false },
        verbose: { type: 'boolean', default: false }
    }
})
const hours = Number(args.hours)
const origin = `http://127.0.0.1:${args.port}`
const pageScript = transformSync(readFileSync(resolve(__dirname, 'page.ts'), 'utf8'), {
    loader: 'ts'
}).code

// a look at the game every ten seconds of its own time is as exact as a milestone needs
const LOOK_MS = 10000
const CHUNK_MS = 5 * 60000

interface Start {
    save: string
    at: number
}

//* open
// a page with the game on it, ready and standing still
async function open(browser: Browser, seed: number, start: Start | null) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const page = await context.newPage()
    await context.route('**/*', route =>
        route.request().url().startsWith(origin) ? route.continue() : route.abort()
    )
    await page.addInitScript({
        content: `window.__benchOptions = ${JSON.stringify({ seed, start: start?.at })}
            localStorage.setItem('CookieClickerLang', 'EN')
            ${start ? `localStorage.setItem('CookieClickerGame', ${JSON.stringify(start.save)})` : ''}
            ${pageScript}`
    })
    await page.goto(origin + '/')
    for (let i = 0; i < 40 && !(await page.evaluate('!!(window.Game && Game.ready)')); i++)
        await page.evaluate('__bench.advance(500)')
    await page.evaluate('__bench.quiet()')
    return { context, page }
}

async function startFrom(browser: Browser): Promise<Start | null> {
    if (!args.from) return null
    const stage = STAGES[args.from]
    if (!stage) return JSON.parse(readFileSync(args.from, 'utf8'))
    const { context, page } = await open(browser, 1, null)
    const made: any = await page.evaluate(
        `${MAKE}(${JSON.stringify(stage)}, ${JSON.stringify(heavenly(stage.prestige))})`
    )
    await context.close()
    if (args.verbose) console.log(args.from, 'CpS', made.cps, 'achievements', made.achievements)
    return made
}

async function play(
    browser: Browser,
    player: Player,
    seed: number,
    start: Start | null
): Promise<Result> {
    const began = Date.now()
    const { context, page } = await open(browser, seed, start)
    // Alakazam catches what goes wrong in a module and switches it off, which would look
    // like a worse strategy and not like a fault if nobody listened
    const caught = new Set<string>()
    page.on('pageerror', error => caught.add(String(error).slice(0, 400)))
    page.on('console', message => {
        const text = message.text()
        // every new game begins without a save
        if (!text.startsWith('Alakazam') || text.includes('(no save found)')) return
        if (['warning', 'error'].includes(message.type())) caught.add(text.slice(0, 400))
    })
    await player.load(page, args.ext!)

    const profiler = args.profile ? await context.newCDPSession(page) : null
    await profiler?.send('Profiler.enable')
    await profiler?.send('Profiler.start')
    const reached: Record<string, number> = {}
    let state: any = null
    for (let at = 0; at < hours * 3600000; at += CHUNK_MS) {
        const ms = Math.min(CHUNK_MS, hours * 3600000 - at)
        state = await page.evaluate(
            `__bench.watch(${ms}, ${LOOK_MS}, ${JSON.stringify(MILESTONES)}, ${JSON.stringify(reached)})`
        )
        Object.assign(reached, state.reached)
        if (args.verbose) {
            const { reached: _, ...line } = state
            console.log(player.name, seed, ((at + ms) / 60000).toFixed(0), JSON.stringify(line))
        }
    }
    if (profiler) console.log(busiest((await profiler.send('Profiler.stop')).profile))
    if (args.keep) {
        mkdirSync(args.keep, { recursive: true })
        writeFileSync(
            resolve(args.keep, `${player.name}-${seed}-${hours}h.json`),
            JSON.stringify(await page.evaluate('({ save: Game.WriteSave(1), at: Date.now() })'))
        )
    }
    await context.close()
    return {
        player: player.name + (args.name && player.name.startsWith('alakazam') ? `@${args.name}` : ''),
        seed,
        hours,
        from: args.from || '',
        took: Math.round((Date.now() - began) / 1000),
        ...state,
        reached,
        errors: [...state.errors, ...caught]
    }
}

//* busiest
function busiest({ nodes, samples, timeDeltas }: any) {
    const names = new Map(
        nodes.map(({ id, callFrame: f }: any) => [
            id,
            `${f.functionName || 'anonymous'} ${f.url.split('/').pop()}:${f.lineNumber + 1}`
        ])
    )
    // a browser function says little by itself, so it is shown with who called it
    const parents = new Map<number, number>()
    for (const { id, children } of nodes) for (const child of children || []) parents.set(child, id)
    const native = new Set(nodes.filter(({ callFrame: f }: any) => !f.url).map(({ id }: any) => id))
    const spent: Record<string, number> = {}
    samples.forEach((id: number, i: number) => {
        let name = names.get(id) as string
        for (let at = id, depth = 0; native.has(at) && parents.has(at) && depth < 3; depth++) {
            at = parents.get(at) as number
            name += ` < ${names.get(at)}`
        }
        spent[name] = (spent[name] || 0) + timeDeltas[i] / 1000
    })
    return Object.entries(spent)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 45)
        .map(([name, ms]) => `${ms.toFixed(0).padStart(7)} ms  ${name}`)
        .join('\n')
}

async function main() {
    const players = args.players!.split(',').map(name => {
        const player = PLAYERS(name)
        if (!player) throw new Error(`Unknown player: ${name}`)
        return player
    })
    if (!existsSync(resolve(args.ext!, 'manifest.json'))) throw new Error('Run npm run build first')
    const server = spawn(process.execPath, ['--import', 'tsx', 'tests/browser/server.ts'], {
        cwd: root,
        env: { ...process.env, ALAKAZAM_TEST_PORT: args.port },
        stdio: ['ignore', 'inherit', 'inherit']
    })
    let browser: Browser | null = null
    const results: Result[] = []
    try {
        const running = (browser = await chromium.launch({ channel: 'chromium' }))
        for (let i = 0; i < 50; i++) {
            if (
                await fetch(origin)
                    .then(r => r.ok)
                    .catch(() => false)
            )
                break
            await new Promise(r => setTimeout(r, 200))
        }
        const start = await startFrom(running)
        const queue = args
            .seeds!.split(',')
            .flatMap(seed => players.map(p => ({ p, seed: Number(seed) })))
        const worker = async () => {
            for (let next = queue.shift(); next; next = queue.shift()) {
                const result = await play(running, next.p, next.seed, start)
                results.push(result)
                if (args.out) {
                    mkdirSync(dirname(resolve(args.out)), { recursive: true })
                    appendFileSync(args.out, JSON.stringify(result) + '\n')
                }
            }
        }
        await Promise.all(Array.from({ length: Number(args.jobs) }, worker))
    } finally {
        server.kill()
        await browser?.close()
    }
    console.log(report(results))
}

main().catch(error => {
    console.error(error)
    process.exit(1)
})
