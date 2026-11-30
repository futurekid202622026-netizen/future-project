import { createHash, randomUUID } from 'node:crypto'
import { createServer, type Socket } from 'node:net'
import { createFieldCipher } from '@fk/db'
import { createLogger } from '@fk/node'
import { NOTIFICATION_JOBS, QUEUES } from '@fk/shared'
import { Queue, QueueEvents, UnrecoverableError } from 'bullmq'
import { Redis } from 'ioredis'
import { describe, expect, it, vi } from 'vitest'
import { loadConfig } from '../src/config'
import { createSmtpSender, processNotification } from '../src/notifications'
import { startWorkers } from '../src/worker'

const cipher = createFieldCipher({ currentVersion: 1, keys: { 1: Buffer.alloc(32, 8) } })
const message = {
  kind: 'activation',
  to: 'person@example.com',
  url: 'https://academy.example/activate?token=test-only-secret',
  expiresAt: new Date(Date.now() + 60_000).toISOString(),
}
function encrypted(overrides: Partial<typeof message> = {}) {
  const value = { ...message, ...overrides }
  const id = createHash('sha256').update(value.url).digest('hex')
  return { id, payload: cipher.encrypt(JSON.stringify(value), `notification:${id}`) }
}

describe('account email processor', () => {
  it('sends a valid one-time link and verifies its token before sending', async () => {
    const sender = { send: vi.fn().mockResolvedValue(undefined), close: vi.fn() }
    const isActive = vi.fn().mockResolvedValue(true)
    expect(await processNotification(encrypted(), { cipher, sender, isActive })).toEqual({
      status: 'accepted',
    })
    expect(isActive).toHaveBeenCalledWith(
      createHash('sha256').update('test-only-secret').digest('hex'),
      'activation',
    )
    expect(sender.send).toHaveBeenCalledWith(
      expect.objectContaining({ to: message.to, text: expect.stringContaining(message.url) }),
    )
  })

  it('skips expired and revoked links instead of sending them on retries', async () => {
    const sender = { send: vi.fn(), close: vi.fn() }
    const isActive = vi.fn().mockResolvedValue(false)
    expect(
      await processNotification(encrypted({ expiresAt: new Date(0).toISOString() }), {
        cipher,
        sender,
        isActive,
      }),
    ).toEqual({ status: 'skipped', reason: 'expired' })
    expect(isActive).not.toHaveBeenCalled()
    expect(await processNotification(encrypted(), { cipher, sender, isActive })).toEqual({
      status: 'skipped',
      reason: 'revoked',
    })
    expect(sender.send).not.toHaveBeenCalled()
  })

  it('does not retry tampered ciphertext or preserve SMTP recipient/server details in errors', async () => {
    const sender = {
      send: vi.fn().mockRejectedValue(new Error(`${message.to} ${message.url}`)),
      close: vi.fn(),
    }
    const deps = { cipher, sender, isActive: vi.fn().mockResolvedValue(true) }
    await expect(
      processNotification({ ...encrypted(), payload: 'invalid' }, deps),
    ).rejects.toBeInstanceOf(UnrecoverableError)
    await expect(processNotification(encrypted(), deps)).rejects.toThrow(
      'Account email delivery failed',
    )
    await expect(
      processNotification(encrypted(), {
        ...deps,
        isActive: vi.fn().mockRejectedValue(new Error('credential')),
      }),
    ).rejects.toThrow('Could not verify account email')
  })

  it('delivers a message through the real SMTP transport to an isolated local server', async () => {
    const messages: string[] = []
    const sockets = new Set<Socket>()
    const server = createServer((socket) => {
      sockets.add(socket)
      socket.on('close', () => sockets.delete(socket))
      socket.write('220 test SMTP\r\n')
      let buffer = ''
      let body = false
      socket.on('data', (chunk) => {
        buffer += chunk.toString()
        while (buffer.includes('\r\n')) {
          if (body) {
            const end = buffer.indexOf('\r\n.\r\n')
            if (end < 0) return
            messages.push(buffer.slice(0, end))
            buffer = buffer.slice(end + 5)
            body = false
            socket.write('250 accepted\r\n')
            continue
          }
          const end = buffer.indexOf('\r\n')
          const line = buffer.slice(0, end)
          buffer = buffer.slice(end + 2)
          if (/^(EHLO|HELO) /i.test(line)) socket.write('250 test\r\n')
          else if (/^DATA$/i.test(line)) {
            body = true
            socket.write('354 send data\r\n')
          } else if (/^QUIT$/i.test(line)) socket.end('221 goodbye\r\n')
          else socket.write('250 ok\r\n')
        }
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const sender = createSmtpSender(
      loadConfig({
        APP_ENV: 'test',
        DATABASE_URL: 'postgres://user:x@localhost/test',
        REDIS_URL: 'redis://localhost',
        EMAIL_DELIVERY: 'smtp',
        SMTP_HOST: '127.0.0.1',
        SMTP_PORT: String((server.address() as { port: number }).port),
        SMTP_FROM: 'accounts@example.com',
        SMTP_REQUIRE_TLS: 'false',
        DATA_ENCRYPTION_KEY: Buffer.alloc(32, 8).toString('base64'),
      }),
    )
    try {
      await sender.send({ to: message.to, subject: 'Test account link', text: message.url })
      expect(messages).toHaveLength(1)
      expect(messages[0]).toContain('To: person@example.com')
      expect(messages[0]).toContain(message.url)
    } finally {
      sender.close()
      for (const socket of sockets) socket.destroy()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })

  it('retries a temporary SMTP failure through the real BullMQ worker without exposing payload', async () => {
    const redisUrl = process.env.REDIS_URL
    if (!redisUrl) throw new Error('Set REDIS_URL for notification integration tests')
    const prefix = `fk-mail-test-${randomUUID()}`
    const producer = new Redis(redisUrl, { maxRetriesPerRequest: null })
    const queue = new Queue(QUEUES.notifications, { connection: producer, prefix })
    const events = new QueueEvents(QUEUES.notifications, { connection: { url: redisUrl }, prefix })
    const sender = {
      send: vi.fn().mockRejectedValueOnce(new Error('temporary')).mockResolvedValue(undefined),
      close: vi.fn(),
    }
    const runtime = startWorkers({
      redisUrl,
      prefix,
      concurrency: 1,
      logger: createLogger('silent', 'test'),
      notifications: { cipher, sender, isActive: vi.fn().mockResolvedValue(true) },
    })
    try {
      await events.waitUntilReady()
      const job = await queue.add(NOTIFICATION_JOBS.oneTimeLink, encrypted(), {
        attempts: 2,
        backoff: { type: 'exponential', delay: 20 },
      })
      expect(await job.waitUntilFinished(events, 10_000)).toEqual({ status: 'accepted' })
      expect(sender.send).toHaveBeenCalledTimes(2)
      expect(JSON.stringify((await queue.getJob(job.id!))?.data)).not.toContain(message.to)
    } finally {
      await runtime.close()
      await queue.obliterate({ force: true })
      await Promise.all([events.close(), queue.close()])
      producer.disconnect()
    }
  })
})
