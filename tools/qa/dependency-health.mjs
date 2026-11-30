import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { requireTestTargets } from '../../packages/db/src/test-target.mjs'

const root = resolve(import.meta.dirname, '../..')
process.loadEnvFile(resolve(root, 'apps/api/.env.local'))
const urls = requireTestTargets(process.env)
const pg = createRequire(resolve(root, 'packages/db/package.json'))('pg')
const Redis = createRequire(resolve(root, 'apps/api/package.json'))('ioredis').default
const db = new pg.Client({ connectionString: urls.database, connectionTimeoutMillis: 2000 })
const redis = new Redis(process.env.REDIS_URL, {
  lazyConnect: true,
  connectTimeout: 2000,
  maxRetriesPerRequest: 1,
  retryStrategy: () => null,
})
redis.on('error', () => {})
try {
  await db.connect()
  await db.query('SELECT 1')
  process.stdout.write('postgres:ok\n')
} catch {
  process.stdout.write('postgres:fail\n')
  process.exitCode = 1
} finally {
  await db.end()
}
try {
  await redis.connect()
  if ((await redis.ping()) !== 'PONG') throw new Error('Redis ping failed')
  process.stdout.write('redis:ok\n')
} catch {
  process.stdout.write('redis:fail\n')
  process.exitCode = 1
} finally {
  redis.disconnect()
}
