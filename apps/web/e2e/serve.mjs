/* eslint-disable no-console -- command-line tool */
// Starts the API and a production build of the web app for browser tests
// (Playwright) and Lighthouse, on their own ports and the E2E database, so they
// never clash with `pnpm dev` or touch local demo data.
//
//   node e2e/serve.mjs              start (expects an existing .next-e2e build)
//   node e2e/serve.mjs --build      build first, then start
//   node e2e/serve.mjs --build-only build and exit
//
// Prints "fk-e2e-ready" once both answer. Database: run `pnpm --filter @fk/api e2e:prepare` first.
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { parseEnv } from 'node:util'
import { requireTestTargets } from '../../../packages/db/src/test-target.mjs'

export const WEB_PORT = 3300
export const API_PORT = 4300

const web = path.resolve(import.meta.dirname, '..')
const root = path.resolve(web, '../..')
const api = path.join(root, 'apps/api')

function readEnvFile(file) {
  return existsSync(file) ? parseEnv(readFileSync(file, 'utf8')) : {}
}

const env = { ...readEnvFile(path.join(api, '.env.local')), ...process.env }
requireTestTargets(env, 'e2e')
const fixturePath = path.join(web, 'e2e/.auth/accounts.json')
const fixture = existsSync(fixturePath) ? JSON.parse(readFileSync(fixturePath, 'utf8')) : {}
if (!env.E2E_DATABASE_URL) {
  console.error('E2E_DATABASE_URL is not set (run `pnpm setup:local`).')
  process.exit(2)
}

const webEnv = {
  ...process.env,
  NEXT_DIST_DIR: '.next-e2e',
  API_INTERNAL_URL: `http://127.0.0.1:${API_PORT}`,
  PUBLIC_BASE_URL: `http://localhost:${WEB_PORT}`,
  NEXT_TELEMETRY_DISABLED: '1',
}
const nextBin = createRequire(path.join(web, 'package.json')).resolve('next/dist/bin/next')

const args = new Set(process.argv.slice(2))
if (args.has('--build') || args.has('--build-only')) {
  const build = spawnSync(process.execPath, [nextBin, 'build'], {
    cwd: web,
    env: webEnv,
    stdio: 'inherit',
  })
  if (build.status !== 0) process.exit(build.status ?? 1)
  if (args.has('--build-only')) process.exit(0)
}

const children = []
function start(name, cwd, argv, childEnv) {
  const child = spawn(process.execPath, argv, { cwd, env: childEnv, stdio: 'inherit' })
  child.on('exit', (code) => {
    console.error(`${name} exited (${code})`)
    stop(1)
  })
  children.push(child)
}

function stop(code = 0) {
  for (const child of children) {
    child.removeAllListeners('exit')
    child.kill()
  }
  process.exit(code)
}
process.on('SIGINT', () => stop())
process.on('SIGTERM', () => stop())

const redisKeyPrefix = `fk-e2e-${Date.now()}`
start('api', api, ['--import', 'tsx', 'src/server.ts'], {
  ...env,
  APP_ENV: 'test',
  PORT: String(API_PORT),
  DATABASE_URL: env.E2E_DATABASE_URL,
  PUBLIC_BASE_URL: `http://localhost:${WEB_PORT}`,
  PUBLIC_ORGANIZATION_ID: fixture.organizationId,
  REDIS_KEY_PREFIX: redisKeyPrefix,
  LOG_LEVEL: 'error',
  FILE_STORAGE_DIR: path.join(api, '.data/e2e-files'),
})

async function waitFor(url) {
  for (let attempt = 0; attempt < 240; attempt++) {
    try {
      if ((await fetch(url)).ok) return
    } catch {
      // not up yet
    }
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  console.error(`Timed out waiting for ${url}`)
  stop(1)
}

await waitFor(`http://127.0.0.1:${API_PORT}/api/health/ready`)
// Public run metadata, not credentials: test isolation must target this server's
// disposable namespace before Playwright considers the web server ready.
mkdirSync(path.join(web, 'e2e/.auth'), { recursive: true })
writeFileSync(
  path.join(web, 'e2e/.auth/runtime.json'),
  JSON.stringify({ redisKeyPrefix, apiPort: API_PORT, webPort: WEB_PORT }),
)
start('web', web, [nextBin, 'start', '--port', String(WEB_PORT)], webEnv)
await waitFor(`http://localhost:${WEB_PORT}/login`)
console.log('fk-e2e-ready')
