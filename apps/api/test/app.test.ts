import { apiErrorSchema, idParamsSchema } from '@fk/shared'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { AppError } from '../src/http/errors'
import { validate } from '../src/http/validate'
import { buildApp, DEAD_POSTGRES, DEAD_REDIS } from './helpers'

let ctx: ReturnType<typeof buildApp>

beforeAll(() => {
  ctx = buildApp({
    mount: (api) => {
      api.get('/_test/boom', () => {
        throw new Error('duplicate key value violates unique constraint "users_email_key"')
      })
      api.get('/_test/forbidden', () => {
        throw new AppError(403, 'FORBIDDEN', 'Not allowed')
      })
      api.get('/_test/items/:id', validate({ params: idParamsSchema }), (_req, res) => {
        res.json({ id: (res.locals.input as { params: { id: string } }).params.id })
      })
      api.post('/_test/echo', (req, res) => {
        res.json(req.body)
      })
    },
  })
})

afterAll(async () => {
  await ctx.close()
})

describe('health', () => {
  it('live returns ok without touching dependencies', async () => {
    const res = await request(ctx.app).get('/api/health/live')
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ status: 'ok' })
    expect(res.headers['cache-control']).toBe('no-store')
  })

  it('ready checks PostgreSQL and Redis', async () => {
    const res = await request(ctx.app).get('/api/health/ready')
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ status: 'ok', checks: { database: 'ok', redis: 'ok' } })
  })

  it('ready is 503 when Redis is down, without leaking error details', async () => {
    const down = buildApp({ redisUrl: DEAD_REDIS })
    try {
      const res = await request(down.app).get('/api/health/ready')
      expect(res.status).toBe(503)
      expect(res.body).toEqual({ status: 'fail', checks: { database: 'ok', redis: 'fail' } })
    } finally {
      await down.close()
    }
  })

  it('ready is 503 when PostgreSQL is down', async () => {
    const down = buildApp({ databaseUrl: DEAD_POSTGRES })
    try {
      const res = await request(down.app).get('/api/health/ready')
      expect(res.status).toBe(503)
      expect(res.body.checks).toEqual({ database: 'fail', redis: 'ok' })
    } finally {
      await down.close()
    }
  })
})

describe('request ids', () => {
  it('generates a request id when none is given', async () => {
    const res = await request(ctx.app).get('/api/health/live')
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/)
  })

  it('reuses a well-formed incoming id and replaces a malicious one', async () => {
    const good = await request(ctx.app)
      .get('/api/health/live')
      .set('X-Request-Id', 'caddy-abc12345')
    expect(good.headers['x-request-id']).toBe('caddy-abc12345')
    const bad = await request(ctx.app)
      .get('/api/health/live')
      .set('X-Request-Id', 'x" injected=log <script>')
    expect(bad.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/)
  })
})

describe('security headers', () => {
  it('sets a locked-down CSP, HSTS and friends, and hides the framework', async () => {
    const res = await request(ctx.app).get('/api/health/live')
    expect(res.headers['content-security-policy']).toBe(
      "default-src 'none';frame-ancestors 'none';base-uri 'none'",
    )
    expect(res.headers['strict-transport-security']).toContain('max-age=31536000')
    expect(res.headers['x-content-type-options']).toBe('nosniff')
    expect(res.headers['referrer-policy']).toBe('no-referrer')
    expect(res.headers['permissions-policy']).toContain('camera=()')
    expect(res.headers['x-powered-by']).toBeUndefined()
  })
})

describe('errors', () => {
  it('unknown routes return the standard JSON error with the request id', async () => {
    const res = await request(ctx.app).get('/api/nope')
    expect(res.status).toBe(404)
    const body = apiErrorSchema.parse(res.body)
    expect(body.error.code).toBe('NOT_FOUND')
    expect(body.error.requestId).toBe(res.headers['x-request-id'])
  })

  it('unexpected errors are generic 500s — database messages never reach the client', async () => {
    const res = await request(ctx.app).get('/api/_test/boom')
    expect(res.status).toBe(500)
    expect(res.body.error).toMatchObject({ code: 'INTERNAL', message: 'Internal server error' })
    expect(JSON.stringify(res.body)).not.toContain('duplicate key')
  })

  it('intentional AppErrors keep their status, code and message', async () => {
    const res = await request(ctx.app).get('/api/_test/forbidden')
    expect(res.status).toBe(403)
    expect(res.body.error).toMatchObject({ code: 'FORBIDDEN', message: 'Not allowed' })
  })

  it('malformed UUIDs are rejected with a uniform 400 (F2)', async () => {
    const bad = await request(ctx.app).get('/api/_test/items/not-a-uuid')
    expect(bad.status).toBe(400)
    expect(bad.body.error.code).toBe('VALIDATION_FAILED')
    const ok = await request(ctx.app).get('/api/_test/items/0192f1c2-7b3a-7c4d-8e5f-0a1b2c3d4e5f')
    expect(ok.status).toBe(200)
  })

  it('malformed JSON and oversized bodies are 400/413, not 500', async () => {
    const malformed = await request(ctx.app)
      .post('/api/_test/echo')
      .set('Content-Type', 'application/json')
      .send('{"a":')
    expect(malformed.status).toBe(400)
    const huge = await request(ctx.app)
      .post('/api/_test/echo')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ a: 'x'.repeat(1_100_000) }))
    expect(huge.status).toBe(413)
  })
})
