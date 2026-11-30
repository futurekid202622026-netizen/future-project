import { FILE_JOBS, QUEUES } from '@fk/shared'
import type { FileScanJob } from '@fk/files'
import { Queue } from 'bullmq'
import { Redis } from 'ioredis'
import { unavailable } from '../auth/rateLimit'

/** Hands uploaded files to the worker for inspection. Tests substitute a recording version. */
export type FileQueue = {
  enqueueScan: (job: FileScanJob) => Promise<void>
  close: () => Promise<void>
}

export function createFileQueue(redisUrl: string, prefix: string): FileQueue {
  // Producers are on HTTP paths; only workers need unlimited Redis retries.
  const connection = new Redis(redisUrl, {
    maxRetriesPerRequest: 1,
    connectTimeout: 1_000,
    commandTimeout: 2_000,
    enableOfflineQueue: false,
    connectionName: 'fk-api-queue',
  })
  connection.on('error', () => undefined)
  const queue = new Queue(QUEUES.files, {
    connection,
    prefix: `${prefix}:bull`,
    defaultJobOptions: {
      attempts: 4,
      backoff: { type: 'exponential', delay: 2_000 },
      removeOnComplete: 1_000,
      removeOnFail: 5_000,
    },
  })
  queue.on('error', () => undefined)
  return {
    async enqueueScan(job) {
      // BullMQ can otherwise await initial readiness forever while Redis reconnects.
      if (connection.status !== 'ready') throw unavailable()
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        await Promise.race([
          queue.add(FILE_JOBS.scan, job, { jobId: `scan-${job.fileId}` }),
          new Promise<never>((_resolve, reject) => {
            timer = setTimeout(() => reject(unavailable()), 4_000)
            timer.unref()
          }),
        ])
      } catch {
        throw unavailable()
      } finally {
        clearTimeout(timer)
      }
    },
    async close() {
      connection.disconnect()
      await queue.close().catch(() => undefined)
    },
  }
}
