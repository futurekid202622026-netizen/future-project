import { SYSTEM_JOBS } from '@fk/shared'
import type { Job } from 'bullmq'

/**
 * Job handlers for the `system` queue. `ping` is used by
 * health checks and tests to prove the API → Redis → worker path works.
 * File inspection and account notifications run on their own queues.
 */
export async function processSystemJob(job: Job) {
  switch (job.name) {
    case SYSTEM_JOBS.ping:
      return { pong: true, receivedAt: new Date().toISOString() }
    default:
      throw new Error(`Unknown system job: ${job.name}`)
  }
}
