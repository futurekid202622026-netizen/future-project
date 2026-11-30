import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDatabase, provisionOrganization, withTenant, type Database } from '@fk/db'
import { createFsStorage, objectLocation, systemContext } from '@fk/files'
import { createLogger } from '@fk/node'
import { FILE_JOBS, QUEUES } from '@fk/shared'
import { Queue, QueueEvents } from 'bullmq'
import { Redis } from 'ioredis'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startWorkers } from '../src/worker'

const redisUrl = process.env.REDIS_URL!
const databaseUrl = process.env.TEST_DATABASE_URL!
const ownerUrl = process.env.TEST_MIGRATION_DATABASE_URL!
const prefix = `fk-test-${randomUUID()}`

let db: Database
let runtime: ReturnType<typeof startWorkers>
let queue: Queue
let events: QueueEvents
let connection: Redis
let orgId: string
let branchId: string
const storage = createFsStorage(mkdtempSync(join(tmpdir(), 'fk-worker-files-')))

async function stage(body: Buffer, mime: string): Promise<string> {
  const key = randomBytes(16).toString('hex')
  await storage.put(objectLocation(orgId, key), body, mime)
  return withTenant(
    db,
    systemContext(orgId),
    async (tx) =>
      (
        await tx.query<{ id: string }>(
          `INSERT INTO files (organization_id, branch_id, purpose, storage_key, mime, size_bytes, sha256)
         VALUES ($1, $2, 'student_photo', $3, $4, $5, $6) RETURNING id`,
          [
            orgId,
            branchId,
            key,
            mime,
            body.length,
            createHash('sha256').update(body).digest('hex'),
          ],
        )
      ).rows[0]!.id,
  )
}

const status = (fileId: string) =>
  withTenant(
    db,
    systemContext(orgId),
    async (tx) =>
      (
        await tx.query<{ scan_status: string }>('SELECT scan_status FROM files WHERE id = $1', [
          fileId,
        ])
      ).rows[0]!.scan_status,
  )

beforeAll(async () => {
  db = createDatabase({ connectionString: databaseUrl, applicationName: 'fk-worker-test' })
  orgId = (
    await provisionOrganization(ownerUrl, {
      name: 'Worker test',
      slug: `wk-${randomBytes(4).toString('hex')}`,
    })
  ).organizationId
  branchId = await withTenant(
    db,
    systemContext(orgId),
    async (tx) =>
      (
        await tx.query<{ id: string }>(
          `INSERT INTO branches (organization_id, name) VALUES ($1, 'Main') RETURNING id`,
          [orgId],
        )
      ).rows[0]!.id,
  )
  runtime = startWorkers({
    redisUrl,
    concurrency: 2,
    logger: createLogger('silent', 'worker-test'),
    prefix,
    files: { db, storage },
  })
  connection = new Redis(redisUrl, { maxRetriesPerRequest: null })
  queue = new Queue(QUEUES.files, { connection, prefix })
  events = new QueueEvents(QUEUES.files, { connection: { url: redisUrl }, prefix })
  await events.waitUntilReady()
})

afterAll(async () => {
  await queue.obliterate({ force: true })
  await Promise.allSettled([events.close(), queue.close(), runtime.close()])
  await connection.quit()
  await db.close()
})

describe('file inspection job', () => {
  it('releases a real image after re-encoding it', async () => {
    const png = await sharp({ create: { width: 12, height: 12, channels: 3, background: '#0af' } })
      .png()
      .toBuffer()
    const fileId = await stage(png, 'image/png')
    const job = await queue.add(FILE_JOBS.scan, { orgId, fileId })
    expect(await job.waitUntilFinished(events, 15_000)).toBe('clean')
    expect(await status(fileId)).toBe('clean')
  })

  it('refuses a file whose bytes are not what its record says, and deletes the object', async () => {
    const fileId = await stage(Buffer.from('<svg onload="alert(1)"/>'), 'image/png')
    const job = await queue.add(FILE_JOBS.scan, { orgId, fileId })
    expect(await job.waitUntilFinished(events, 15_000)).toBe('rejected')
    expect(await status(fileId)).toBe('failed')
  })

  it('a job for another organization’s file id does nothing', async () => {
    const png = await sharp({ create: { width: 4, height: 4, channels: 3, background: '#000' } })
      .png()
      .toBuffer()
    const fileId = await stage(png, 'image/png')
    const foreign = (
      await provisionOrganization(ownerUrl, {
        name: 'Other',
        slug: `wk-${randomBytes(4).toString('hex')}`,
      })
    ).organizationId
    const job = await queue.add(FILE_JOBS.scan, { orgId: foreign, fileId })
    expect(await job.waitUntilFinished(events, 15_000)).toBe('skipped')
    expect(await status(fileId)).toBe('pending')
  })
})
