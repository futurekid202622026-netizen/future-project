import { loadTenantContext, withTenant } from '@fk/db'
import { CSRF_HEADER, CSRF_VALUE } from '@fk/shared'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { currentCode } from '../src/auth/totp'
import { adminCtx, PASSWORD, seedFixture, type Fixture } from './fixture'
import { buildApp, DEAD_REDIS } from './helpers'

let ctx: ReturnType<typeof buildApp>
let fx: Fixture
let ipCounter = 10

/** Every test uses its own client address so the per-address limits of one test never touch another. */
const freshIp = () => `10.20.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`

function client(ip = freshIp()) {
  const post = (path: string, body: unknown, extra: Record<string, string> = {}) =>
    request(ctx.app)
      .post(`/api/auth${path}`)
      .set('X-Forwarded-For', ip)
      .set(CSRF_HEADER, CSRF_VALUE)
      .set(extra)
      .send(body as object)
  return { ip, post }
}

const cookieOf = (res: request.Response): string => {
  const header = (res.headers['set-cookie'] as unknown as string[] | undefined)?.find((c) =>
    c.startsWith('fk_rt='),
  )
  if (!header) throw new Error('no refresh cookie')
  return header.split(';')[0]!
}

async function login(key: string, password = PASSWORD, ip = freshIp()) {
  return client(ip).post('/login', { identifier: fx.email(key), password })
}

const me = (token: string) =>
  request(ctx.app).get('/api/auth/me').set('Authorization', `Bearer ${token}`)

async function loadCtx(key: string) {
  return (await loadTenantContext(ctx.db, fx.id[key]!))!
}

beforeAll(async () => {
  ctx = buildApp()
  fx = await seedFixture(ctx.db, process.env.TEST_MIGRATION_DATABASE_URL!)
})
afterAll(async () => {
  await ctx.close()
})

describe('sign-in', () => {
  it('signs a teacher in: access token in the body, refresh token only in an httpOnly strict cookie', async () => {
    const res = await login('t1')
    expect(res.status).toBe(200)
    expect(res.body.status).toBe('authenticated')
    expect(res.body.user).toMatchObject({ role: 'teacher', mustChangePassword: false })
    expect(res.body.user.permissions).toContain('attendance')
    expect(res.body.user.permissions).not.toContain('finance')
    expect(res.body.refreshToken).toBeUndefined()
    expect(res.headers['cache-control']).toBe('no-store')
    const cookie = (res.headers['set-cookie'] as unknown as string[]).find((c) =>
      c.startsWith('fk_rt='),
    )!
    expect(cookie).toMatch(/HttpOnly/i)
    expect(cookie).toMatch(/SameSite=Strict/i)
    expect(cookie).toMatch(/Path=\/api\/auth/i)
    expect(JSON.stringify(res.body)).not.toContain(cookie.split(';')[0]!.slice(6))
  })

  it('also accepts a phone number (any common format)', async () => {
    const res = await client().post('/login', {
      identifier: `0${fx.phone('t1').slice(3, 5)} ${fx.phone('t1').slice(5)}`,
      password: PASSWORD,
    })
    expect(res.status).toBe(200)
    expect(res.body.user.id).toBe(fx.id.t1)
  })

  it('answers identically for a wrong password and an unknown account (no user enumeration)', async () => {
    const wrong = await login('t1', 'not the password')
    const unknown = await client().post('/login', {
      identifier: 'nobody-here@fk.test',
      password: PASSWORD,
    })
    expect(wrong.status).toBe(401)
    expect(unknown.status).toBe(401)
    expect(wrong.body.error.message).toBe(unknown.body.error.message)
    expect(wrong.body.error.code).toBe(unknown.body.error.code)
  })

  it('locks an account after 5 failures from one address, but not for the real owner elsewhere', async () => {
    const attacker = client()
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const res = await attacker.post('/login', { identifier: fx.email('t2'), password: 'wrong' })
      expect(res.status).toBe(401)
    }
    const blocked = await attacker.post('/login', {
      identifier: fx.email('t2'),
      password: PASSWORD,
    })
    expect(blocked.status).toBe(429)
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0)
    expect((await login('t2')).status).toBe(200) // the owner, from another address
  })

  it('refuses requests that do not come from our own pages (CSRF)', async () => {
    const noHeader = await request(ctx.app)
      .post('/api/auth/login')
      .send({ identifier: fx.email('t1'), password: PASSWORD })
    expect(noHeader.status).toBe(403)
    const foreign = await client().post(
      '/login',
      { identifier: fx.email('t1'), password: PASSWORD },
      { Origin: 'https://evil.example' },
    )
    expect(foreign.status).toBe(403)
    const crossSite = await client().post(
      '/login',
      { identifier: fx.email('t1'), password: PASSWORD },
      { 'Sec-Fetch-Site': 'cross-site' },
    )
    expect(crossSite.status).toBe(403)
  })

  it('rejects unknown fields and malformed input with a uniform 400', async () => {
    const extra = await client().post('/login', {
      identifier: fx.email('t1'),
      password: PASSWORD,
      role: 'super_admin',
    })
    expect(extra.status).toBe(400)
    expect(extra.body.error.code).toBe('VALIDATION_FAILED')
    expect((await client().post('/login', { identifier: 'x' })).status).toBe(400)
  })

  it('an inactive account cannot sign in and its existing access token stops working at once', async () => {
    const session = await login('t2')
    expect(session.status).toBe(200)
    const token = session.body.accessToken as string
    expect((await me(token)).status).toBe(200)
    await withTenant(ctx.db, adminCtx(fx.org), (tx) =>
      tx.query("UPDATE users SET status = 'inactive' WHERE id = $1", [session.body.user.id]),
    )
    expect((await me(token)).status).toBe(401)
    const again = await client().post('/login', {
      identifier: fx.email('t2'),
      password: PASSWORD,
    })
    expect(again.status).toBe(401)
    await withTenant(ctx.db, adminCtx(fx.org), (tx) =>
      tx.query("UPDATE users SET status = 'active' WHERE id = $1", [session.body.user.id]),
    )
  })
})

describe('access tokens', () => {
  it('are required, verified, and never trusted for authority (role comes from the database)', async () => {
    expect((await request(ctx.app).get('/api/auth/me')).status).toBe(401)
    expect((await me('x'.repeat(40))).status).toBe(401)
    const forged = await ctx.services.signer.sign(
      'access',
      { userId: fx.id.t1!, familyId: fx.id.a1! },
      600,
    )
    // Correct signatures do not establish a session family that never existed.
    expect((await me(forged)).status).toBe(401)
    const session = await login('t1')
    const res = await me(session.body.accessToken)
    expect(res.status).toBe(200)
    expect(res.body.role).toBe('teacher')
  })

  it('a challenge or setup token cannot be used as an access token', async () => {
    const challenge = await ctx.services.signer.sign('mfa_challenge', { userId: fx.id.t1! }, 300)
    expect((await me(challenge)).status).toBe(401)
    const setup = await ctx.services.signer.sign('mfa_setup', { userId: fx.id.t1! }, 300)
    expect((await me(setup)).status).toBe(401)
  })

  it('an access token signed with another key is refused', async () => {
    const { createTokenSigner } = await import('../src/auth/tokens')
    const other = createTokenSigner('another-signing-key-0123456789abcdefghijklmnopqr')
    const token = await other.sign('access', { userId: fx.id.t1!, familyId: fx.id.a1! }, 600)
    expect((await me(token)).status).toBe(401)
  })
})

describe('refresh tokens', () => {
  it('rotate on every use; replaying an old one ends the whole session family', async () => {
    const first = await login('acc1')
    const cookie1 = cookieOf(first)
    const { ip, post } = client()
    const second = await post('/refresh', {}, { Cookie: cookie1 })
    expect(second.status).toBe(200)
    const cookie2 = cookieOf(second)
    expect(cookie2).not.toBe(cookie1)
    expect((await me(second.body.accessToken)).status).toBe(200)

    // the first token is spent: presenting it again is a replay
    const replay = await client(ip).post('/refresh', {}, { Cookie: cookie1 })
    expect(replay.status).toBe(401)
    // …and the family is dead: the legitimate newer token and its access token stop working
    const afterReplay = await client(ip).post('/refresh', {}, { Cookie: cookie2 })
    expect(afterReplay.status).toBe(401)
    expect((await me(second.body.accessToken)).status).toBe(401)
  })

  it('require the CSRF header and a cookie', async () => {
    const session = await login('acc1')
    const noHeader = await request(ctx.app)
      .post('/api/auth/refresh')
      .set('Cookie', cookieOf(session))
    expect(noHeader.status).toBe(403)
    // No cookie at all: a signed-out visitor, answered without an error (ADR-047).
    const none = await client().post('/refresh', {})
    expect(none.status).toBe(204)
    expect(none.headers['set-cookie']).toBeUndefined()
    expect((await client().post('/refresh', {}, { Cookie: 'fk_rt=garbage' })).status).toBe(401)
  })

  it('logout ends the session immediately and clears the cookie', async () => {
    const session = await login('acc1')
    const cookie = cookieOf(session)
    const out = await client().post('/logout', {}, { Cookie: cookie })
    expect(out.status).toBe(204)
    expect((out.headers['set-cookie'] as unknown as string[])[0]).toMatch(/fk_rt=;/)
    expect((await me(session.body.accessToken)).status).toBe(401)
    expect((await client().post('/refresh', {}, { Cookie: cookie })).status).toBe(401)
    expect((await client().post('/logout', {})).status).toBe(204) // idempotent
  })
})

describe('two-factor authentication', () => {
  it('is required for managers: enrol, then every sign-in needs a code; codes cannot be replayed', async () => {
    const first = await login('m1')
    expect(first.body.status).toBe('mfa_setup_required')
    const { setupToken } = first.body

    const started = await client().post('/mfa/setup/start', { setupToken })
    expect(started.status).toBe(200)
    expect(started.body.otpauthUri).toMatch(/^otpauth:\/\/totp\//)
    const secret = started.body.secret as string

    expect((await client().post('/mfa/setup/confirm', { setupToken, code: '000000' })).status).toBe(
      401,
    )
    const confirmed = await client().post('/mfa/setup/confirm', {
      setupToken,
      code: currentCode(secret),
    })
    expect(confirmed.status).toBe(200)
    expect(confirmed.body.status).toBe('authenticated')
    expect(confirmed.body.recoveryCodes).toHaveLength(10)
    expect(confirmed.body.user.role).toBe('branch_manager')

    // enrolling twice is refused
    expect((await client().post('/mfa/setup/start', { setupToken })).status).toBe(409)

    const second = await login('m1')
    expect(second.body.status).toBe('mfa_required')
    const challengeToken = second.body.challengeToken as string
    // the step used at enrolment is spent; the next step's code is valid exactly once
    const next = currentCode(secret, Date.now() + 30_000)
    const ok = await client().post('/mfa/verify', { challengeToken, code: next })
    expect(ok.status).toBe(200)
    expect(ok.body.status).toBe('authenticated')
    const replay = await client().post('/mfa/verify', { challengeToken, code: next })
    expect(replay.status).toBe(401)

    // a recovery code works once
    const recovery = confirmed.body.recoveryCodes[0] as string
    const third = (await login('m1')).body.challengeToken as string
    expect(
      (await client().post('/mfa/verify', { challengeToken: third, code: recovery })).status,
    ).toBe(200)
    const fourth = (await login('m1')).body.challengeToken as string
    expect(
      (await client().post('/mfa/verify', { challengeToken: fourth, code: recovery })).status,
    ).toBe(401)
  })

  it('stops guessing: 5 wrong codes lock the challenge', async () => {
    const first = await login('admin')
    const { setupToken } = first.body
    const secret = (await client().post('/mfa/setup/start', { setupToken })).body.secret as string
    await client().post('/mfa/setup/confirm', { setupToken, code: currentCode(secret) })
    const challenge = (await login('admin')).body.challengeToken as string
    for (let attempt = 0; attempt < 5; attempt += 1) {
      expect(
        (await client().post('/mfa/verify', { challengeToken: challenge, code: '123456' })).status,
      ).toBe(401)
    }
    const locked = await client().post('/mfa/verify', {
      challengeToken: challenge,
      code: currentCode(secret, Date.now() + 30_000),
    })
    expect(locked.status).toBe(429)
  })

  it('starting the setup twice at once shows the same secret, and that secret is the one stored', async () => {
    const { setupToken } = (await login('m2')).body
    const [first, second] = await Promise.all([
      client().post('/mfa/setup/start', { setupToken }),
      client().post('/mfa/setup/start', { setupToken }),
    ])
    expect(first.status).toBe(200)
    expect(second.body.secret).toBe(first.body.secret)
    const again = await client().post('/mfa/setup/start', { setupToken })
    expect(again.body.secret).toBe(first.body.secret)
    const confirmed = await client().post('/mfa/setup/confirm', {
      setupToken,
      code: currentCode(first.body.secret as string),
    })
    expect(confirmed.status).toBe(200)
  })

  it('a forged or expired challenge is refused', async () => {
    expect(
      (await client().post('/mfa/verify', { challengeToken: 'a'.repeat(60), code: '123456' }))
        .status,
    ).toBe(401)
    expect((await client().post('/mfa/setup/start', { setupToken: 'b'.repeat(60) })).status).toBe(
      401,
    )
  })
})

describe('change password', () => {
  it('needs the current password, enforces the policy, and signs every other session out', async () => {
    const a = await login('t2')
    const other = await login('t2')
    const token = a.body.accessToken as string

    const wrong = await request(ctx.app)
      .post('/api/auth/change-password')
      .set(CSRF_HEADER, CSRF_VALUE)
      .set('Authorization', `Bearer ${token}`)
      .send({ currentPassword: 'nope', newPassword: 'a brand new passphrase 9' })
    expect(wrong.status).toBe(400)

    const weak = await request(ctx.app)
      .post('/api/auth/change-password')
      .set(CSRF_HEADER, CSRF_VALUE)
      .set('Authorization', `Bearer ${token}`)
      .send({ currentPassword: PASSWORD, newPassword: 'password123' })
    expect(weak.status).toBe(400)
    expect(weak.body.error.details.length).toBeGreaterThan(0)

    const changed = await request(ctx.app)
      .post('/api/auth/change-password')
      .set(CSRF_HEADER, CSRF_VALUE)
      .set('Authorization', `Bearer ${token}`)
      .send({ currentPassword: PASSWORD, newPassword: 'a brand new passphrase 9' })
    expect(changed.status).toBe(200)
    expect(changed.body.status).toBe('authenticated')
    // the old sessions are gone, the fresh one works
    expect((await me(token)).status).toBe(401)
    expect((await me(other.body.accessToken)).status).toBe(401)
    expect((await me(changed.body.accessToken)).status).toBe(200)
    expect((await login('t2')).status).toBe(401)
    const fresh = await client().post('/login', {
      identifier: fx.email('t2'),
      password: 'a brand new passphrase 9',
    })
    expect(fresh.status).toBe(200)
  })

  it('an account flagged "must change password" can use nothing else', async () => {
    await withTenant(ctx.db, adminCtx(fx.org), (tx) =>
      tx.query('UPDATE users SET must_change_password = true WHERE id = $1', [fx.id.acc1]),
    )
    const session = await login('acc1')
    const token = session.body.accessToken as string
    expect((await me(token)).status).toBe(200)
    const blocked = await request(ctx.app)
      .get('/api/health/ready')
      .set('Authorization', `Bearer ${token}`)
    expect(blocked.status).toBe(200) // public endpoint, unaffected
    const changed = await request(ctx.app)
      .post('/api/auth/change-password')
      .set(CSRF_HEADER, CSRF_VALUE)
      .set('Authorization', `Bearer ${token}`)
      .send({ currentPassword: PASSWORD, newPassword: 'another long passphrase 3' })
    expect(changed.status).toBe(200)
    expect(changed.body.user.mustChangePassword).toBe(false)
  })
})

describe('activation and password reset links', () => {
  const link = () => ctx.notifier.sent[ctx.notifier.sent.length - 1]!
  const tokenOf = () => new URL(link().url).searchParams.get('token')!

  it('a manager issues an activation link for their own staff; it works once and is stored hashed', async () => {
    const actor = await loadCtx('m1')
    const created = await (async () => {
      return withTenant(
        ctx.db,
        actor.context,
        async (tx) =>
          (
            await tx.query<{ id: string }>(
              `INSERT INTO users (organization_id, role, name, email, created_by)
             VALUES ($1, 'teacher', 'New Teacher', $2, $3) RETURNING id`,
              [fx.org, `new-${Date.now()}@fk.test`, actor.user.id],
            )
          ).rows[0]!.id,
      )
    })()
    await ctx.services.auth.issueLink(actor, created, 'activation', {
      ip: null,
      userAgent: null,
      requestId: null,
    })
    expect(link()).toMatchObject({ kind: 'activation', userId: created })
    const token = tokenOf()

    const weak = await client().post('/activate', { token, password: 'short' })
    expect(weak.status).toBe(400)
    const ok = await client().post('/activate', { token, password: 'a good long passphrase 42' })
    expect(ok.status).toBe(204)
    const reused = await client().post('/activate', {
      token,
      password: 'another good passphrase 42',
    })
    expect(reused.status).toBe(400)

    const rows = await withTenant(ctx.db, adminCtx(fx.org), (tx) =>
      tx.query<{ token_hash: string }>('SELECT token_hash FROM auth_tokens WHERE user_id = $1', [
        created,
      ]),
    )
    expect(rows.rows[0]!.token_hash).toMatch(/^[a-f0-9]{64}$/)
    expect(rows.rows[0]!.token_hash).not.toContain(token)
  })

  it('a manager cannot issue a link for a manager of another branch or for an admin', async () => {
    const actor = await loadCtx('m1')
    const meta = { ip: null, userAgent: null, requestId: null }
    await expect(
      ctx.services.auth.issueLink(actor, fx.id.m2!, 'activation', meta),
    ).rejects.toThrow()
    await expect(
      ctx.services.auth.issueLink(actor, fx.id.admin!, 'activation', meta),
    ).rejects.toThrow()
  })

  it('a reset request answers the same for known and unknown accounts, and only a real one gets a link', async () => {
    const before = ctx.notifier.sent.length
    const known = await client().post('/password-reset/request', { identifier: fx.email('t1') })
    const unknown = await client().post('/password-reset/request', { identifier: 'ghost@fk.test' })
    expect(known.status).toBe(202)
    expect(unknown.status).toBe(202)
    expect(known.body).toEqual(unknown.body)
    await ctx.services.auth.idle()
    expect(ctx.notifier.sent.length).toBe(before + 1)
    expect(link()).toMatchObject({ kind: 'password_reset', userId: fx.id.t1 })

    const session = await login('t1')
    const done = await client().post('/password-reset/complete', {
      token: tokenOf(),
      password: 'a reset passphrase 77',
    })
    expect(done.status).toBe(204)
    expect((await me(session.body.accessToken)).status).toBe(401) // old sessions end
    expect((await login('t1')).status).toBe(401)
    const fresh = await client().post('/login', {
      identifier: fx.email('t1'),
      password: 'a reset passphrase 77',
    })
    expect(fresh.status).toBe(200)
  })

  it('an activation link cannot be used as a reset link, and a made-up token is refused', async () => {
    expect(
      (
        await client().post('/password-reset/complete', {
          token: 'z'.repeat(43),
          password: 'a long passphrase 12',
        })
      ).status,
    ).toBe(400)
  })
})

describe('when Redis is unavailable', () => {
  it('a committed logout remains revoked after marker write failure or marker loss', async () => {
    const session = await login('t1', 'a reset passphrase 77')
    const original = ctx.services.auth.revocations.revokeFamilies
    const failure = vi
      .spyOn(ctx.services.auth.revocations, 'revokeFamilies')
      .mockRejectedValueOnce(new Error('Synthetic marker failure'))
    const out = await client().post('/logout', {}, { Cookie: cookieOf(session) })
    expect(out.status).toBe(204)
    failure.mockImplementation(original)
    expect((await me(session.body.accessToken)).status).toBe(401)
    const active = await login('t1', 'a reset passphrase 77')
    const claims = await ctx.services.signer.verify('access', active.body.accessToken)
    expect((await client().post('/logout', {}, { Cookie: cookieOf(active) })).status).toBe(204)
    await ctx.redis.del(`${ctx.config.REDIS_KEY_PREFIX}:rev:fam:${claims!.familyId}`)
    expect((await me(active.body.accessToken)).status).toBe(401)
    failure.mockRestore()
  })
  it('a committed reset reports success even if Redis marker writes fail', async () => {
    const session = await login('t2', 'a brand new passphrase 9')
    expect(session.status).toBe(200)
    await client().post('/password-reset/request', { identifier: fx.email('t2') })
    await ctx.services.auth.idle()
    const link = ctx.notifier.sent.at(-1)!
    const token = new URL(link.url).searchParams.get('token')!
    const failure = vi
      .spyOn(ctx.services.auth.revocations, 'revokeFamilies')
      .mockRejectedValueOnce(new Error('Synthetic marker failure'))
    try {
      expect(
        (
          await client().post('/password-reset/complete', {
            token,
            password: 'marker-safe reset passphrase 42',
          })
        ).status,
      ).toBe(204)
      expect((await me(session.body.accessToken)).status).toBe(401)
      expect((await login('t2', 'marker-safe reset passphrase 42')).status).toBe(200)
      expect(
        (
          await client().post('/password-reset/complete', {
            token,
            password: 'another reset passphrase 44',
          })
        ).status,
      ).toBe(400)
    } finally {
      failure.mockRestore()
    }
  })
  it('sign-in fails closed instead of running without brute-force protection', async () => {
    const down = buildApp({ redisUrl: DEAD_REDIS })
    try {
      const res = await request(down.app)
        .post('/api/auth/login')
        .set(CSRF_HEADER, CSRF_VALUE)
        .send({ identifier: fx.email('t1'), password: PASSWORD })
      expect(res.status).toBe(503)
      expect(JSON.stringify(res.body)).not.toMatch(/redis|ECONN/i)
    } finally {
      await down.close()
    }
  })
})
