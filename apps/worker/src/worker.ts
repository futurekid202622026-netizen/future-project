import { markScanFailed, processFileScan, type FileProcessingDeps } from '@fk/files'
import { FILE_JOBS, NOTIFICATION_JOBS, QUEUES } from '@fk/shared'
import { Queue, UnrecoverableError, Worker } from 'bullmq'
import { Redis } from 'ioredis'
import type { Logger } from 'pino'
import { processSystemJob } from './processors'
import { processNotification, type NotificationDeps } from './notifications'
import { dispatchPendingScans } from './file-dispatch'
import { dispatchInAppNotifications } from './in-app-notifications'

export type WorkerOptions = {
  redisUrl: string
  concurrency: number
  logger: Logger
  /** Key prefix; tests use a unique one so runs never share queues. */
  prefix?: string
  /** Storage, database and antivirus for file inspection; without it the files queue is not served. */
  files?: Omit<FileProcessingDeps, 'logger'>
  notifications?: NotificationDeps
  scanOrganizationIds?: readonly string[]
  inAppNotifications?: Parameters<typeof dispatchInAppNotifications>[0]
}

export function startWorkers(options: WorkerOptions) {
  // BullMQ needs blocking commands, so it gets its own connection with
  // unlimited retries (required by BullMQ workers).
  const connection = new Redis(options.redisUrl, {
    maxRetriesPerRequest: null,
    connectionName: 'fk-worker',
  })
  connection.on('error', (err) =>
    options.logger.warn({ err: err.message }, 'redis connection error'),
  )

  const system = new Worker(QUEUES.system, processSystemJob, {
    connection,
    concurrency: options.concurrency,
    prefix: options.prefix,
  })
  system.on('error', () => options.logger.error({ queue: QUEUES.system }, 'worker queue error'))
  system.on('failed', (job, err) =>
    options.logger.error(
      { queue: QUEUES.system, jobId: job?.id, job: job?.name, err },
      'job failed',
    ),
  )
  system.on('completed', (job) =>
    options.logger.debug({ queue: QUEUES.system, jobId: job.id, job: job.name }, 'job completed'),
  )

  const workers = [system]
  let dispatchTimer: ReturnType<typeof setInterval> | undefined
  let dispatcher: Queue | undefined
  let dispatchConnection: Redis | undefined
  let dispatching: Promise<void> | undefined
  let stopping = false
  if (options.notifications) {
    const notifications = options.notifications
    const mailer = new Worker(
      QUEUES.notifications,
      async (job) => {
        if (job.name !== NOTIFICATION_JOBS.oneTimeLink)
          throw new UnrecoverableError('Unknown notification job')
        return processNotification(job.data, notifications)
      },
      { connection, concurrency: options.concurrency, prefix: options.prefix },
    )
    mailer.on('error', () =>
      options.logger.error({ queue: QUEUES.notifications }, 'worker queue error'),
    )
    mailer.on('failed', (job, err) =>
      options.logger.error(
        {
          queue: QUEUES.notifications,
          jobId: job?.id,
          attempt: job?.attemptsMade,
          exhausted:
            err instanceof UnrecoverableError ||
            (job?.attemptsMade ?? 0) >= (job?.opts.attempts ?? 1),
        },
        'account email attempt failed',
      ),
    )
    mailer.on('completed', (job, result: { status: string }) =>
      options.logger.info(
        {
          queue: QUEUES.notifications,
          jobId: job.id,
          status: result.status,
        },
        'account email processed',
      ),
    )
    workers.push(mailer)
  }
  if (options.files) {
    const files = options.files
    const inspector = new Worker(
      QUEUES.files,
      async (job) => {
        if (job.name !== FILE_JOBS.scan) throw new Error(`Unknown files job: ${job.name}`)
        return processFileScan({ ...files, logger: options.logger }, job.data)
      },
      { connection, concurrency: options.concurrency, prefix: options.prefix },
    )
    inspector.on('error', () => options.logger.error({ queue: QUEUES.files }, 'worker queue error'))
    inspector.on('failed', (job, err) => {
      options.logger.error({ queue: QUEUES.files, jobId: job?.id, err }, 'job failed')
      // After the last retry the file is unusable: say so instead of leaving it pending.
      if (job && job.attemptsMade >= (job.opts.attempts ?? 1)) {
        void markScanFailed(files, job.data).catch((markError) =>
          options.logger.error({ err: markError }, 'could not mark file as failed'),
        )
      }
    })
    workers.push(inspector)
    if (options.scanOrganizationIds?.length) {
      dispatchConnection = new Redis(options.redisUrl, {
        maxRetriesPerRequest: 1,
        connectTimeout: 1000,
        commandTimeout: 2000,
        enableOfflineQueue: false,
        connectionName: 'fk-worker-file-dispatch',
      })
      dispatchConnection.on('error', () => undefined)
      dispatcher = new Queue(QUEUES.files, {
        connection: dispatchConnection,
        prefix: options.prefix,
      })
      dispatcher.on('error', () =>
        options.logger.error({ queue: QUEUES.files }, 'file dispatch queue unavailable'),
      )
      const dispatch = async () => {
        await dispatchPendingScans({
          db: files.db,
          orgIds: options.scanOrganizationIds ?? [],
          stopping: () => stopping,
          enqueue: async (job) => {
            if (dispatchConnection?.status !== 'ready')
              throw new Error('File dispatcher unavailable')
            await dispatcher!.add(FILE_JOBS.scan, job, {
              jobId: `scan-${job.fileId}`,
              attempts: 4,
              backoff: { type: 'exponential', delay: 2000 },
              removeOnComplete: 1000,
              removeOnFail: 5000,
            })
          },
        })
      }
      const tick = () => {
        if (dispatching || stopping) return
        dispatching = dispatch()
          .catch(() => options.logger.error('file scan dispatch reconciliation failed'))
          .finally(() => {
            dispatching = undefined
          })
      }
      dispatchTimer = setInterval(tick, 10_000)
      dispatchTimer.unref()
      tick()
    }
  }

  let inboxDispatch: Promise<unknown> | undefined
  const inboxTick = () => {
    if (stopping || inboxDispatch || !options.inAppNotifications?.orgIds.length) return
    inboxDispatch = dispatchInAppNotifications({
      ...options.inAppNotifications,
      stopping: () => stopping,
    })
      .catch(() =>
        options.logger.error('in-app notification reconciliation failed; durable events retained'),
      )
      .finally(() => {
        inboxDispatch = undefined
      })
  }
  const inboxTimer = setInterval(inboxTick, 10_000)
  inboxTimer.unref()
  inboxTick()
  return {
    workers,
    close: async () => {
      stopping = true
      clearInterval(inboxTimer)
      await inboxDispatch
      if (dispatchTimer) clearInterval(dispatchTimer)
      dispatchConnection?.disconnect()
      await dispatcher?.close().catch(() => undefined)
      await dispatching
      await Promise.all(workers.map((worker) => worker.close()))
      await connection.quit()
    },
  }
}
