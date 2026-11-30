import dotenvImport from 'dotenv'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { unwrapModule } from '../lib/cjsCallable.js'
import { applyNodeDnsFallback } from './nodeDns.js'

applyNodeDnsFallback()

const __dirname = path.dirname(fileURLToPath(import.meta.url))
if (process.env.SKIP_DOTENV !== '1') {
  try {
    const dotenv = unwrapModule<{ config?: (options?: { path?: string }) => void }>(
      dotenvImport,
    )
    dotenv.config?.({ path: path.resolve(__dirname, '../../.env') })
  } catch (err) {
    console.warn('[env] dotenv load skipped', err)
  }
}

export const APP_ENVS = ['local', 'test', 'staging', 'production'] as const
export type AppEnv = (typeof APP_ENVS)[number]

/**
 * APP_ENV is explicit. Anything missing or unknown is treated as production so a
 * misconfigured deployment fails closed instead of enabling dev behaviour.
 */
function readAppEnv(): AppEnv {
  const raw = process.env.APP_ENV?.trim()
  return (APP_ENVS as readonly string[]).includes(raw ?? '') ? (raw as AppEnv) : 'production'
}

const appEnv = readAppEnv()

export const env = {
  appEnv,
  nodeEnv: process.env.NODE_ENV ?? 'production',
  port: Number(process.env.PORT ?? 5000),
  mongodbUri: process.env.MONGODB_URI ?? '',
  corsOrigin: process.env.CORS_ORIGIN ?? '',
  jwtAccessSecret: process.env.JWT_ACCESS_SECRET ?? '',
  jwtRefreshSecret: process.env.JWT_REFRESH_SECRET ?? '',
  shareLinkSecret: process.env.SHARE_LINK_SECRET ?? '',
  publicBaseUrl: process.env.PUBLIC_BASE_URL ?? '',
  /** Dev-only behaviours (demo seed, verbose errors) are enabled only for APP_ENV=local. */
  isDev: appEnv === 'local',
  isTest: appEnv === 'test',
  trustProxy: process.env.TRUST_PROXY === 'true' || Boolean(process.env.VERCEL),
  seedDemo: appEnv === 'local' && process.env.SEED_DEMO === 'true',
} as const

const MIN_SECRET_LENGTH = 32
const KNOWN_WEAK_SECRETS = [
  'dev-access-secret',
  'dev-refresh-secret',
  'change-me',
  'changeme',
  'secret',
  'password',
]

export function secretProblem(name: string, value: string): string | null {
  if (!value) return `${name} is not set`
  if (Buffer.byteLength(value, 'utf8') < MIN_SECRET_LENGTH) {
    return `${name} must be at least ${MIN_SECRET_LENGTH} bytes`
  }
  const lower = value.toLowerCase()
  if (KNOWN_WEAK_SECRETS.some((weak) => lower.includes(weak))) {
    return `${name} looks like a placeholder value`
  }
  return null
}

/** Collects every configuration problem; the app refuses to boot if any exist. */
export function configProblems(): string[] {
  const problems: string[] = []
  if (!env.mongodbUri) problems.push('MONGODB_URI is not set')
  for (const [name, value] of [
    ['JWT_ACCESS_SECRET', env.jwtAccessSecret],
    ['JWT_REFRESH_SECRET', env.jwtRefreshSecret],
    ['SHARE_LINK_SECRET', env.shareLinkSecret],
  ] as const) {
    const problem = secretProblem(name, value)
    if (problem) problems.push(problem)
  }
  const secrets = [env.jwtAccessSecret, env.jwtRefreshSecret, env.shareLinkSecret].filter(Boolean)
  if (new Set(secrets).size !== secrets.length) {
    problems.push('JWT_ACCESS_SECRET, JWT_REFRESH_SECRET and SHARE_LINK_SECRET must all differ')
  }
  if (!env.isDev && !env.isTest) {
    if (!env.corsOrigin) problems.push('CORS_ORIGIN is not set')
    if (!env.publicBaseUrl) problems.push('PUBLIC_BASE_URL is not set')
  }
  return problems
}

export function assertEnv(): void {
  const problems = configProblems()
  if (problems.length > 0) {
    const message = `[env] Invalid configuration: ${problems.join('; ')}`
    console.error(message)
    throw new Error(message)
  }
}
