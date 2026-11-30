import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '../..')
const runner = process.env.npm_execpath
if (!runner) throw new Error('Run this command with pnpm test:coverage.')
const packages = [
  ['@fk/db', 'packages/db'], // Schema reset happens before dependent API/worker suites.
  ['@fk/shared', 'packages/shared'],
  ['@fk/files', 'packages/files'],
  ['@fk/api', 'apps/api'],
  ['@fk/worker', 'apps/worker'],
]
const measured = {}
for (const [name, directory] of packages) {
  const result = spawnSync(process.execPath, [runner, '--filter', name, 'test', '--coverage'], {
    cwd: root,
    stdio: 'inherit',
    env: process.env,
  })
  if (result.status !== 0) process.exit(result.status ?? 1)
  measured[name] = JSON.parse(
    readFileSync(resolve(root, directory, 'coverage/coverage-summary.json'), 'utf8'),
  ).total
}
for (const name of ['@fk/web', '@fk/dev-setup']) {
  const result = spawnSync(process.execPath, [runner, '--filter', name, 'test'], {
    cwd: root,
    stdio: 'inherit',
  })
  if (result.status !== 0) process.exit(result.status ?? 1)
}
mkdirSync(resolve(root, '.data/qa'), { recursive: true })
writeFileSync(
  resolve(root, '.data/qa/coverage-current.json'),
  JSON.stringify(measured, null, 2) + '\n',
)
const baselinePath = resolve(root, 'docs/audit-coverage-baseline.json')
if (existsSync(baselinePath)) {
  const baseline = JSON.parse(readFileSync(baselinePath, 'utf8'))
  for (const [name, previous] of Object.entries(baseline)) {
    for (const metric of ['lines', 'branches', 'functions', 'statements']) {
      if (measured[name][metric].pct + 0.1 < previous[metric].pct) {
        throw new Error(`${name} ${metric} coverage fell below its measured baseline.`)
      }
    }
  }
}
