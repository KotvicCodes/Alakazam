// Discover explicitly: Node 22 does not expand a directory passed to --test.
import { readdirSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { availableParallelism } from 'node:os'

const root = resolve(__dirname, '..')
function discover(directory: string): string[] {
    return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
        const file = join(directory, entry.name)
        return entry.isDirectory() ? discover(file) : entry.name.endsWith('.test.ts') ? [file] : []
    })
}
const files = discover(join(root, 'tests')).sort()
if (!files.length) throw new Error('No unit tests discovered')
// Most of a test file's time is spent waiting on the extension's own redraw and
// scheduler timers, not on the processor. Node's default of one worker per spare
// core leaves a small machine idle, so keep a floor under it.
const args = process.argv.slice(2)
if (!args.some(arg => arg.startsWith('--test-concurrency'))) {
    args.unshift(`--test-concurrency=${Math.max(5, availableParallelism() - 1)}`)
}
const result = spawnSync(
    process.execPath,
    ['--import', 'tsx', '--test', '--test-timeout=120000', ...args, ...files],
    { cwd: root, stdio: 'inherit' }
)
if (result.error) throw result.error
process.exitCode = result.status ?? 1
