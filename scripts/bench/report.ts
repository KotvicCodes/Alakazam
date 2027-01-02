// what is measured, and the table it ends up in

// cookies baked over the whole save, and the prestige they are worth
export const MILESTONES = {
    '1 million': 1e6,
    '1 billion': 1e9,
    '1 trillion': 1e12,
    '365 prestige': 1e12 * 365 ** 3
}

export interface Result {
    player: string
    seed: number
    hours: number
    from: string
    took: number
    // cookies baked over the whole save, and since the benchmark began
    baked: number
    gained: number
    cps: number
    prestige: number
    ascensions: number
    achievements: number
    reached: Record<string, number>
    errors: string[]
    [key: string]: any
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length
const big = (n: number) => (n < 1e6 ? n.toFixed(0) : n.toExponential(2))

//* spread
// the middle of several seeds with the lowest and highest next to it. Cookies grow
// exponentially, so theirs is the geometric mean, which is nothing as soon as one of them is.
function spread(xs: number[], show: (n: number) => string, log = false) {
    if (!xs.length) return 'never'
    const middle =
        log && Math.max(...xs) > 0 ? Math.exp(mean(xs.map(x => Math.log(Math.max(1, x))))) : mean(xs)
    if (xs.length === 1) return show(middle)
    return `${show(middle)} (${show(Math.min(...xs))} to ${show(Math.max(...xs))})`
}

export function report(results: Result[]) {
    const names = [...new Set(results.map(r => r.player))]
    const minutes = (ms: number) => (ms / 60000).toFixed(1)
    // a later stage is past most of them before it begins
    const milestones = results.some(r => r.from) ? [] : Object.keys(MILESTONES)
    const head = [
        'Player',
        'Seeds',
        ...milestones.map(m => `${m}, min`),
        'Baked since the start',
        'CpS',
        'Achievements',
        'Ascensions'
    ]
    const rows = names.map(name => {
        const mine = results.filter(r => r.player === name)
        return [
            name,
            String(mine.length),
            ...milestones.map(m => {
                const times = mine.map(r => r.reached[m]).filter(Number.isFinite)
                const missed = mine.length - times.length
                return spread(times, minutes) + (missed && times.length ? `, ${missed} never` : '')
            }),
            spread(
                mine.map(r => r.gained),
                big,
                true
            ),
            spread(
                mine.map(r => r.cps),
                big,
                true
            ),
            spread(
                mine.map(r => r.achievements),
                n => n.toFixed(0)
            ),
            spread(
                mine.map(r => r.ascensions),
                n => n.toFixed(0)
            )
        ]
    })
    const table = [head, head.map(() => '---'), ...rows].map(row => `| ${row.join(' | ')} |`)
    const broken = results.filter(r => r.errors.length)
    const said = [...new Set(broken.flatMap(r => r.errors))]
    if (broken.length)
        table.push(
            '',
            `${broken.length} of ${results.length} games had errors or warnings:`,
            ...said.slice(0, 10).map(line => `- ${line.split('\n')[0]}`)
        )
    return table.join('\n')
}
