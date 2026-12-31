// Expand test paths here so npm scripts work in both POSIX shells and cmd.exe.
import { readdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = fileURLToPath(new URL('../', import.meta.url))
const quick = process.argv.includes('--quick')
const files = ['app/test', 'server'].flatMap(dir =>
  readdirSync(path.join(root, dir))
    .filter(name => name.endsWith('.test.mjs') && !(quick && name === 'protagonist-boundary.test.mjs'))
    .sort().map(name => path.join(dir, name))
)
const args = quick ? ['--test'] : ['--test', '--test-concurrency=1']
const result = spawnSync(process.execPath, [...args, ...files], { cwd: root, stdio: 'inherit' })
if (result.error) throw result.error
process.exitCode = result.status ?? 1
