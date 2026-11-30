import { afterEach, describe, expect, it, vi } from 'vitest'
import { createFieldCipher, fieldCipherOptionsFromEnv } from '@fk/db'
import { sanitizeTelemetry } from '@fk/node'
import { canonicalPayload } from '../src/http/idempotency'
import { loadConfig } from '../src/config'
import { createPasswordHasher } from '../src/auth/password'
import { createRevocations } from '../src/auth/revocation'
import type { Redis } from 'ioredis'
import type { Request, Response, NextFunction } from 'express'
import { uploadAdmission } from '../src/files/admission'
import { createFileQueue } from '../src/files/queue'

afterEach(() => vi.restoreAllMocks())
describe('versioned runtime encryption configuration', () => {
  it('v2 writes retain v1 reads for health, TOTP and queued account messages', () => {
    const key1 = Buffer.alloc(32, 1).toString('base64')
    const key2 = Buffer.alloc(32, 2).toString('base64')
    const old = createFieldCipher(fieldCipherOptionsFromEnv({ DATA_ENCRYPTION_KEY: key1 }))
    const next = createFieldCipher(
      fieldCipherOptionsFromEnv({
        DATA_ENCRYPTION_KEYS: JSON.stringify({ 1: key1, 2: key2 }),
        DATA_ENCRYPTION_CURRENT_VERSION: 2,
      }),
    )
    for (const aad of ['student_health.notes:child', 'user_totp:staff', 'notification:job']) {
      expect(next.decrypt(old.encrypt('protected content', aad), aad)).toBe('protected content')
      expect(next.encrypt('new content', aad)).toMatch(/^v2:/)
    }
    expect(() =>
      fieldCipherOptionsFromEnv({ DATA_ENCRYPTION_KEY: key2, DATA_ENCRYPTION_CURRENT_VERSION: 2 }),
    ).toThrow(/KEYS/)
    expect(() =>
      fieldCipherOptionsFromEnv({
        DATA_ENCRYPTION_KEYS: JSON.stringify({ 1: key1 }),
        DATA_ENCRYPTION_CURRENT_VERSION: 2,
      }),
    ).toThrow(/missing/)
  })
  it('API accepts keyring-only deployment and rejects missing versions at boot', () => {
    const env = {
      APP_ENV: 'test',
      DATABASE_URL: 'postgres://app_user:p@localhost/futurekid_test',
      REDIS_URL: 'redis://localhost',
      JWT_ACCESS_SECRET: 'unit-test-signing-key-0123456789abcdefghijklmnop',
      DATA_ENCRYPTION_KEYS: JSON.stringify({
        1: Buffer.alloc(32, 1).toString('base64'),
        2: Buffer.alloc(32, 2).toString('base64'),
      }),
      DATA_ENCRYPTION_CURRENT_VERSION: '2',
    }
    expect(loadConfig(env).DATA_ENCRYPTION_CURRENT_VERSION).toBe(2)
    expect(() => loadConfig({ ...env, DATA_ENCRYPTION_CURRENT_VERSION: '3' })).toThrow(/missing/)
  })
})

describe('retry and telemetry safety', () => {
  it('payload hashes ignore object key order but retain meaningful array order and values', () => {
    expect(canonicalPayload({ b: { d: 2, c: 1 }, a: 3 })).toBe(
      canonicalPayload({ a: 3, b: { c: 1, d: 2 } }),
    )
    expect(canonicalPayload({ allocations: [1, 2] })).not.toBe(
      canonicalPayload({ allocations: [2, 1] }),
    )
    expect(canonicalPayload({ amountMinor: 100 })).not.toBe(canonicalPayload({ amountMinor: 101 }))
  })
  it('no share token survives serialized request, breadcrumb, span or exception fields', () => {
    const token = 'SYNTHETIC_SHARE_BEARER_0123456789'
    const url = `https://academy.invalid/api/public/contracts/${token}?contact=synthetic`
    const envelope = sanitizeTelemetry({
      request: { url },
      breadcrumbs: [{ data: { url } }],
      spans: [{ description: `GET ${url}` }],
      exception: { values: [{ value: `Failed request ${url}` }] },
      extra: { copied: token, token },
      tags: { requestId: 'a-safe-request-id' },
    })
    expect(JSON.stringify(envelope)).not.toContain(token)
    expect(JSON.stringify(envelope)).not.toContain('contact=synthetic')
    expect(envelope.tags.requestId).toBe('a-safe-request-id')
  })
  it('individual Redis transaction errors never report successful revocation markers', async () => {
    const pipeline = {
      set: vi.fn(),
      exec: vi.fn().mockResolvedValue([[new Error('Synthetic failure'), null]]),
    }
    const redis = { multi: () => pipeline } as unknown as Redis
    await expect(
      createRevocations(redis, 'isolated', 600).revokeFamilies(['family']),
    ).rejects.toMatchObject({ status: 503 })
  })
  it('password hashing rejects a full waiting queue and releases its permit', async () => {
    const hasher = createPasswordHasher({
      memoryKib: 8192,
      timeCost: 1,
      concurrency: 1,
      maxWaiting: 0,
    })
    const first = hasher.hash('synthetic passphrase 001')
    await expect(hasher.hash('synthetic passphrase 002')).rejects.toMatchObject({ status: 503 })
    const hash = await first
    expect(await hasher.verify(hash, 'synthetic passphrase 001')).toBe(true)
  })
  it('upload admission rejects saturation before buffering and releases each permit once', () => {
    const admission = uploadAdmission(2, 1)
    const response = (id: string) =>
      ({ locals: { auth: { user: { id }, context: { orgId: 'org' } } } }) as unknown as Response
    const next = vi.fn() as NextFunction
    const first = response('first')
    admission({} as Request, first, next)
    expect(next).toHaveBeenLastCalledWith()
    admission({} as Request, response('first'), next)
    expect(next).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: 503, retryAfterSeconds: 2 }),
    )
    const second = response('second')
    admission({} as Request, second, next)
    admission({} as Request, response('third'), next)
    expect(next).toHaveBeenLastCalledWith(expect.objectContaining({ status: 503 }))
    first.locals.releaseUpload()
    first.locals.releaseUpload()
    const third = response('third')
    admission({} as Request, third, next)
    expect(next).toHaveBeenLastCalledWith()
    admission({} as Request, response('fourth'), next)
    expect(next).toHaveBeenLastCalledWith(expect.objectContaining({ status: 503 }))
    second.locals.releaseUpload()
    third.locals.releaseUpload()
  })
  it('an unavailable scan producer rejects before BullMQ readiness can retain a request', async () => {
    const queue = createFileQueue('redis://127.0.0.1:1', 'synthetic-dead-producer')
    const started = Date.now()
    try {
      await expect(
        queue.enqueueScan({ orgId: 'synthetic-org', fileId: 'synthetic-file' }),
      ).rejects.toMatchObject({ status: 503 })
      expect(Date.now() - started).toBeLessThan(5000)
    } finally {
      await queue.close()
    }
  })
})
