import { createHash } from 'node:crypto'
import type { FieldCipher } from '@fk/db'
import { NOTIFICATION_JOBS, QUEUES, type NotificationJob } from '@fk/shared'
import { Queue } from 'bullmq'
import { Redis } from 'ioredis'
import type { Logger } from 'pino'

/**
 * Account links are delivered through the worker, or explicitly handed over by
 * an operator when no delivery channel or recipient address is configured.
 */
export type OneTimeLink = {
  kind: 'activation' | 'password_reset'
  userId: string
  organizationId: string
  email?: string | null
  /** Full link the person opens. Secret: never log it. */
  url: string
  expiresAt: Date
}

export type Notifier = {
  sendOneTimeLink: (link: OneTimeLink) => Promise<'queued' | 'manual'>
  close?: () => Promise<void>
}

/**
 * Manual notifier. Tests may capture links in memory; logs never contain links
 * or recipient identities in any environment.
 */
export function createLogNotifier(
  logger: Logger,
  revealLinks: boolean,
): Notifier & { sent: OneTimeLink[] } {
  const sent: OneTimeLink[] = []
  return {
    sent,
    async sendOneTimeLink(link) {
      if (revealLinks) {
        sent.push(link)
      }
      logger.warn({ kind: link.kind }, 'account link requires manual handover')
      return Promise.resolve('manual' as const)
    },
  }
}

export type NotificationQueue = {
  add: (data: NotificationJob) => Promise<void>
  close: () => Promise<void>
}

export function createNotificationQueue(redisUrl: string, prefix: string): NotificationQueue {
  // Request paths must fail promptly when Redis is unavailable, not hang until it recovers.
  const connection = new Redis(redisUrl, {
    maxRetriesPerRequest: 1,
    connectTimeout: 5_000,
    connectionName: 'fk-api-notifications',
  })
  connection.on('error', () => undefined)
  const queue = new Queue<NotificationJob>(QUEUES.notifications, {
    connection,
    prefix: `${prefix}:bull`,
    defaultJobOptions: {
      attempts: 5,
      backoff: { type: 'exponential', delay: 5_000 },
      removeOnComplete: true,
      // Retain failures briefly for operational inspection, with ciphertext only.
      removeOnFail: { age: 86_400, count: 1_000 },
    },
  })
  queue.on('error', () => undefined)
  return {
    async add(data) {
      await queue.add(NOTIFICATION_JOBS.oneTimeLink, data, { jobId: data.id })
    },
    async close() {
      await queue.close()
      connection.disconnect()
    },
  }
}

export function createQueuedNotifier(options: {
  queue: NotificationQueue
  cipher: FieldCipher
  logger: Logger
}): Notifier {
  return {
    async sendOneTimeLink(link) {
      // Local synthetic addresses are not real mailboxes. Phone-only parents use operator handover.
      if (!link.email || /\.(?:local|invalid)$/i.test(link.email.split('@')[1] ?? '')) {
        options.logger.warn({ kind: link.kind }, 'account link requires manual handover: no email')
        return 'manual'
      }
      const id = createHash('sha256').update(link.url).digest('hex')
      const payload = options.cipher.encrypt(
        JSON.stringify({
          kind: link.kind,
          to: link.email,
          url: link.url,
          expiresAt: link.expiresAt.toISOString(),
        }),
        `notification:${id}`,
      )
      let timeout: ReturnType<typeof setTimeout> | undefined
      try {
        await Promise.race([
          options.queue.add({ id, payload }),
          new Promise<never>((_resolve, reject) => {
            timeout = setTimeout(() => reject(new Error('Queue timeout')), 5_000)
            timeout.unref()
          }),
        ])
      } catch {
        // The account/token transaction already committed. Preserve it and give staff
        // an explicit manual handover result instead of a misleading creation failure.
        // Queue errors can contain credentials, so never log their original message.
        options.logger.error(
          { kind: link.kind },
          'account email could not be queued: manual handover required',
        )
        return 'manual'
      } finally {
        if (timeout) clearTimeout(timeout)
      }
      options.logger.info({ kind: link.kind, jobId: id }, 'account email queued')
      return 'queued'
    },
    close: () => options.queue.close(),
  }
}
