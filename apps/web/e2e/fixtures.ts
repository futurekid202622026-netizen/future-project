import { test as base } from '@playwright/test'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { parseEnv } from 'node:util'
import { requireTestTargets } from '../../../packages/db/src/test-target.mjs'

export { expect } from '@playwright/test'
export type { BrowserContext, Locator, Page, Request, Response, Route } from '@playwright/test'

type RedisClient = {
  del: (...keys: string[]) => Promise<number>
  quit: () => Promise<unknown>
  disconnect: () => void
}
type RedisConstructor = new (
  url: string,
  options: {
    lazyConnect: boolean
    maxRetriesPerRequest: number
    connectTimeout: number
    retryStrategy: () => null
  },
) => RedisClient

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]'])
const LOOPBACK_IPS = ['127.0.0.1', '::ffff:127.0.0.1', '::1']

/**
 * Independent browser journeys share one loopback IP. Their accumulated
 * auth/me+refresh traffic must not spend the next journey's router budget.
 * Reset only that router's three loopback counters before each test; login
 * failure, session, API and every within-test rate limit remain untouched.
 */
export const test = base.extend<{ authRouterLimitIsolation: void }>({
  authRouterLimitIsolation: [
    async ({ baseURL }, use, testInfo) => {
      if (testInfo.config.workers !== 1)
        throw new Error('Auth-router isolation requires one worker to preserve within-test limits.')
      const webURL = new URL(baseURL ?? '')
      if (!LOOPBACK.has(webURL.hostname) || webURL.port !== '3300')
        throw new Error('Auth-router isolation only supports the loopback E2E web server.')

      const api = path.resolve(import.meta.dirname, '../../api')
      const envFile = path.join(api, '.env.local')
      const env = {
        ...(existsSync(envFile) ? parseEnv(readFileSync(envFile, 'utf8')) : {}),
        ...process.env,
      }
      requireTestTargets(env, 'e2e')
      const runtime = JSON.parse(
        readFileSync(path.join(import.meta.dirname, '.auth/runtime.json'), 'utf8'),
      ) as { redisKeyPrefix?: unknown; apiPort?: unknown; webPort?: unknown }
      if (
        typeof runtime.redisKeyPrefix !== 'string' ||
        !/^fk-e2e-\d{13}$/.test(runtime.redisKeyPrefix) ||
        runtime.apiPort !== 4300 ||
        runtime.webPort !== 3300
      )
        throw new Error('Invalid disposable E2E runtime namespace.')

      let redisURL: URL
      try {
        redisURL = new URL(env.REDIS_URL ?? '')
      } catch {
        throw new Error('Auth-router isolation requires a valid loopback Redis URL.')
      }
      if (
        !['redis:', 'rediss:'].includes(redisURL.protocol) ||
        !LOOPBACK.has(redisURL.hostname) ||
        redisURL.search ||
        redisURL.hash
      )
        throw new Error('Auth-router isolation requires a loopback Redis URL without overrides.')

      const apiRequire = createRequire(path.join(api, 'package.json'))
      const Redis = apiRequire('ioredis') as RedisConstructor
      const redis = new Redis(redisURL.toString(), {
        lazyConnect: true,
        maxRetriesPerRequest: 1,
        connectTimeout: 5000,
        retryStrategy: () => null,
      })
      try {
        await redis.del(...LOOPBACK_IPS.map((ip) => `${runtime.redisKeyPrefix}:rl:auth:ip:${ip}`))
      } finally {
        await redis.quit().catch(() => undefined)
        redis.disconnect()
      }
      await use()
    },
    { auto: true },
  ],
})
