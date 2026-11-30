import { createFieldCipher } from '@fk/db'
import { createLogger } from '@fk/node'
import { describe, expect, it, vi } from 'vitest'
import { createLogNotifier, createQueuedNotifier, type OneTimeLink } from '../src/notify'

const cipher = createFieldCipher({ currentVersion: 1, keys: { 1: Buffer.alloc(32, 8) } })
const link: OneTimeLink = {
  kind: 'activation',
  userId: 'test-user',
  organizationId: 'test-org',
  email: 'person@example.com',
  url: 'https://academy.example/activate?token=test-only-secret',
  expiresAt: new Date(Date.now() + 60_000),
}

describe('account notification producer', () => {
  it('encrypts recipient and token before queuing and logs no secret or PII', async () => {
    const logs: string[] = []
    const logger = createLogger('info', 'notification-test', {
      write: (line) => logs.push(String(line)),
    })
    const queue = {
      add: vi.fn().mockResolvedValue(undefined),
      close: vi.fn().mockResolvedValue(undefined),
    }
    const notifier = createQueuedNotifier({ cipher, queue, logger })
    expect(await notifier.sendOneTimeLink(link)).toBe('queued')
    const [job] = queue.add.mock.calls[0]!
    expect(JSON.stringify(job)).not.toContain('test-only-secret')
    expect(JSON.stringify(job)).not.toContain(link.email)
    expect(JSON.parse(cipher.decrypt(job.payload, `notification:${job.id}`))).toMatchObject({
      to: link.email,
      url: link.url,
      kind: 'activation',
    })
    expect(logs.join('')).not.toContain(link.url)
    expect(logs.join('')).not.toContain(link.email)
    expect(logs.join('')).not.toContain(link.userId)
    await notifier.close?.()
    expect(queue.close).toHaveBeenCalledOnce()
  })

  it('reports manual handover when no usable mailbox exists', async () => {
    const queue = { add: vi.fn(), close: vi.fn() }
    const notifier = createQueuedNotifier({ cipher, queue, logger: createLogger('silent', 'test') })
    expect(await notifier.sendOneTimeLink({ ...link, email: null })).toBe('manual')
    expect(
      await notifier.sendOneTimeLink({ ...link, email: 'parent@parents.futurekid.local' }),
    ).toBe('manual')
    expect(queue.add).not.toHaveBeenCalled()
  })

  it('fails without claiming delivery when the queue fails and sanitizes the connection error', async () => {
    const logs: string[] = []
    const queue = {
      add: vi.fn().mockRejectedValue(new Error('redis://user:credential@host')),
      close: vi.fn(),
    }
    const notifier = createQueuedNotifier({
      cipher,
      queue,
      logger: createLogger('error', 'test', { write: (line) => logs.push(String(line)) }),
    })
    expect(await notifier.sendOneTimeLink(link)).toBe('manual')
    expect(logs.join('')).toContain('manual handover required')
    expect(logs.join('')).not.toContain('credential')
  })

  it('bounds enqueue waiting when Redis never responds', async () => {
    vi.useFakeTimers()
    try {
      const queue = { add: vi.fn(() => new Promise<void>(() => undefined)), close: vi.fn() }
      const notifier = createQueuedNotifier({
        cipher,
        queue,
        logger: createLogger('silent', 'test'),
      })
      const pending = notifier.sendOneTimeLink(link)
      await vi.advanceTimersByTimeAsync(5_000)
      expect(await pending).toBe('manual')
    } finally {
      vi.useRealTimers()
    }
  })

  it('manual mode records test links in memory without logging token URLs', async () => {
    const logs: string[] = []
    const logger = createLogger('info', 'notification-test', {
      write: (line) => logs.push(String(line)),
    })
    const notifier = createLogNotifier(logger, true)
    expect(await notifier.sendOneTimeLink(link)).toBe('manual')
    expect(notifier.sent).toEqual([link])
    expect(logs.join('')).not.toContain(link.url)
    expect(logs.join('')).not.toContain(link.email)
  })
})
