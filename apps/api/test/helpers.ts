import { createDatabase, requireTestTargets, type Database } from '@fk/db'
import type { Router } from 'express'
import type { Redis } from 'ioredis'
import type { Logger } from 'pino'
import { randomBytes } from 'node:crypto'
import { createFsStorage, processFileScan, type FileScanJob } from '@fk/files'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApp, createServices, type Services } from '../src/app'
import { createLogNotifier } from '../src/notify'
import { loadConfig } from '../src/config'
import { createLogger, createRedis } from '@fk/node'

export function testUrls() {
  const { database } = requireTestTargets(process.env)
  const redis = process.env.REDIS_URL
  if (!database || !redis) {
    throw new Error('Set TEST_DATABASE_URL and REDIS_URL (run `pnpm setup:local`).')
  }
  return { database, redis }
}

/** Test-only secrets (never used outside the test environment). */
export const TEST_SECRETS = {
  JWT_ACCESS_SECRET: 'vitest-only-signing-key-0123456789abcdefghijklmnop',
  DATA_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
}

/** An unroutable address: connections fail immediately. */
export const DEAD_POSTGRES = 'postgres://nobody:nothing@127.0.0.1:1/none'
export const DEAD_REDIS = 'redis://127.0.0.1:1'

export function buildApp(
  overrides: {
    databaseUrl?: string
    redisUrl?: string
    mount?: (api: Router, services: Services) => void
    env?: Record<string, string>
    /** Capture logs (default: silent). */
    logger?: Logger
  } = {},
) {
  const urls = testUrls()
  const config = loadConfig({
    APP_ENV: 'test',
    DATABASE_URL: overrides.databaseUrl ?? urls.database,
    REDIS_URL: overrides.redisUrl ?? urls.redis,
    LOG_LEVEL: 'silent',
    // Cheap hashing and an isolated key space keep the suites fast and independent.
    ARGON2_MEMORY_KIB: '8192',
    ARGON2_TIME_COST: '1',
    REDIS_KEY_PREFIX: `t${randomBytes(4).toString('hex')}`,
    ...TEST_SECRETS,
    ...overrides.env,
  })
  // Only the fixed unreachable readiness-test sentinel may bypass the real target barrier.
  if (config.DATABASE_URL !== DEAD_POSTGRES) {
    requireTestTargets({ ...process.env, TEST_DATABASE_URL: config.DATABASE_URL })
  }
  const logger = overrides.logger ?? createLogger('silent', 'api-test')
  const db: Database = createDatabase({
    connectionString: config.DATABASE_URL,
    applicationName: 'fk-api-test',
  })
  const redis: Redis = createRedis(config.REDIS_URL, 'fk-api-test')
  const notifier = createLogNotifier(logger, true)
  // Files go to a private temp directory and the scan queue just remembers its jobs.
  const storage = createFsStorage(mkdtempSync(join(tmpdir(), 'fk-test-files-')))
  const scans: FileScanJob[] = []
  const fileQueue = {
    enqueueScan: (job: FileScanJob) => {
      scans.push(job)
      return Promise.resolve()
    },
    close: () => Promise.resolve(),
  }
  const services = createServices({ config, logger, db, redis, notifier, storage, fileQueue })
  const app = createApp(
    { config, logger, db, redis, notifier },
    { services, mount: overrides.mount },
  )
  /** Plays the part of the worker: inspects every file uploaded so far. */
  const runScans = async () => {
    for (const job of scans.splice(0)) await processFileScan({ db, storage, logger }, job)
  }
  return {
    app,
    config,
    db,
    redis,
    notifier,
    services,
    storage,
    scans,
    runScans,
    close: async () => {
      await services.auth.idle()
      await Promise.allSettled([db.close(), redis.quit()])
      redis.disconnect()
    },
  }
}
