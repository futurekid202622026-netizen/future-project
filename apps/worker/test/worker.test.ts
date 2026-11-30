import { randomUUID } from 'node:crypto'
import { createDatabase, requireTestTargets } from '@fk/db'
import { createLogger, createRedis } from '@fk/node'
import { QUEUES, SYSTEM_JOBS } from '@fk/shared'
import { Queue, QueueEvents } from 'bullmq'
import { Redis } from 'ioredis'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startHealthServer } from '../src/health'
import { startWorkers } from '../src/worker'

const redisUrl = process.env.REDIS_URL
const { database: databaseUrl } = requireTestTargets(process.env)
if (!redisUrl || !databaseUrl)
  throw new Error('Set REDIS_URL and TEST_DATABASE_URL (pnpm setup:local)')

const prefix = `fk-test-${randomUUID()}`
const logger = createLogger('silent', 'worker-test')
let runtime: ReturnType<typeof startWorkers>
let queue: Queue
let events: QueueEvents
let producerConnection: Redis

beforeAll(async () => {
  runtime = startWorkers({ redisUrl, concurrency: 2, logger, prefix })
  producerConnection = new Redis(redisUrl, { maxRetriesPerRequest: null })
  queue = new Queue(QUEUES.system, { connection: producerConnection, prefix })
  events = new QueueEvents(QUEUES.system, { connection: { url: redisUrl }, prefix })
  await events.waitUntilReady()
})

afterAll(async () => {
  await queue.obliterate({ force: true })
  await Promise.allSettled([events.close(), queue.close(), runtime.close()])
  await producerConnection.quit()
})

describe('worker', () => {
  it('processes a ping job end-to-end through Redis', async () => {
    const job = await queue.add(SYSTEM_JOBS.ping, {})
    const result = await job.waitUntilFinished(events, 15_000)
    expect(result).toMatchObject({ pong: true })
  })

  it('fails unknown job names instead of silently succeeding', async () => {
    const job = await queue.add('does-not-exist', {}, { attempts: 1 })
    await expect(job.waitUntilFinished(events, 15_000)).rejects.toThrow(/Unknown system job/)
  })
})

describe('worker health server', () => {
  it('reports ready when PostgreSQL and Redis are reachable, and 503 otherwise', async () => {
    const db = createDatabase({ connectionString: databaseUrl, applicationName: 'fk-worker-test' })
    const redis = createRedis(redisUrl, 'fk-worker-test')
    const deadRedis = createRedis('redis://127.0.0.1:1', 'fk-worker-test-dead')
    const up = startHealthServer(0, { db, redis })
    const down = startHealthServer(0, { db, redis: deadRedis })
    try {
      const port = (s: typeof up) => (s.address() as { port: number }).port
      await new Promise((resolve) => up.once('listening', resolve))
      if (!down.listening) await new Promise((resolve) => down.once('listening', resolve))
      const ok = await fetch(`http://127.0.0.1:${port(up)}/health/ready`)
      expect(ok.status).toBe(200)
      const fail = await fetch(`http://127.0.0.1:${port(down)}/health/ready`)
      expect(fail.status).toBe(503)
      expect(await fail.json()).toEqual({
        status: 'fail',
        checks: { database: 'ok', redis: 'fail' },
      })
    } finally {
      up.close()
      down.close()
      deadRedis.disconnect()
      await Promise.allSettled([db.close(), redis.quit()])
    }
  })
})
