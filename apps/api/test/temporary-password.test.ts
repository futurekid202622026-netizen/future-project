import { randomUUID } from 'node:crypto'
import { Writable } from 'node:stream'
import { loadTenantContext, withTenant } from '@fk/db'
import { createLogger } from '@fk/node'
import { CSRF_HEADER, CSRF_VALUE } from '@fk/shared'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { adminCtx, PASSWORD, seedFixture, type Fixture } from './fixture'
import { buildApp } from './helpers'
import { currentCode } from '../src/auth/totp'
import { actor, type Actor } from './http'

let app: ReturnType<typeof buildApp>
let fx: Fixture
let other: Fixture
let admin: Actor
let manager: Actor
let teacher: Actor
let foreign: Actor
const TEMP = 'river stone cloud lantern 71'
const NEXT = 'sunset garden copper forest 82'
let counter = 0
const auth = (path: string, body: object, cookie?: string) => {
  const call = request(app.app).post(`/api/auth${path}`).set(CSRF_HEADER, CSRF_VALUE)
  if (cookie) call.set('Cookie', cookie)
  return call.send(body)
}
const login = (email: string, password = TEMP) => auth('/login', { identifier: email, password })
const me = (token: string) =>
  request(app.app).get('/api/auth/me').set('Authorization', `Bearer ${token}`)
const cookieOf = (res: request.Response) =>
  (res.headers['set-cookie'] as unknown as string[])
    .find((value) => value.startsWith('fk_rt='))!
    .split(';')[0]!
const staff = () => ({
  name: 'Temporary Staff',
  email: `${randomUUID()}@fk.test`,
  role: 'teacher',
  branchIds: [fx.id.a1],
})

beforeAll(async () => {
  app = buildApp()
  fx = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  other = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  admin = await actor(app, fx.id.admin!)
  manager = await actor(app, fx.id.m1!)
  teacher = await actor(app, fx.id.t1!)
  foreign = await actor(app, other.id.admin!)
})
afterAll(async () => app.close())

describe('temporary staff passwords', () => {
  it.each(['admin', 'manager'] as const)(
    '%s creates staff without an activation email and forces a real password change',
    async (by) => {
      const creator = by === 'admin' ? admin : manager
      const body = staff()
      const sent = app.notifier.sent.length
      const created = await creator.post('/users', { ...body, temporaryPassword: TEMP })
      expect(created.status).toBe(201)
      expect(created.body).toMatchObject({
        activated: true,
        mustChangePassword: true,
        delivery: 'temporary_password',
      })
      expect(created.headers['cache-control']).toContain('no-store')
      expect(JSON.stringify(created.body)).not.toContain(TEMP)
      expect(JSON.stringify(created.body)).not.toMatch(/password_?hash/i)
      expect(app.notifier.sent).toHaveLength(sent)
      const session = await login(body.email)
      expect(session.status).toBe(200)
      expect(session.body).toMatchObject({
        status: 'authenticated',
        user: { mustChangePassword: true },
      })
      expect((await me(session.body.accessToken)).status).toBe(200)
      expect(
        (
          await request(app.app)
            .get('/api/classes')
            .set('Authorization', `Bearer ${session.body.accessToken}`)
        ).status,
      ).toBe(403)
      const same = await request(app.app)
        .post('/api/auth/change-password')
        .set(CSRF_HEADER, CSRF_VALUE)
        .set('Authorization', `Bearer ${session.body.accessToken}`)
        .send({ currentPassword: TEMP, newPassword: TEMP })
      expect(same.status).toBe(400)
      const changed = await request(app.app)
        .post('/api/auth/change-password')
        .set(CSRF_HEADER, CSRF_VALUE)
        .set('Authorization', `Bearer ${session.body.accessToken}`)
        .send({ currentPassword: TEMP, newPassword: NEXT })
      expect(changed.status).toBe(200)
      expect(changed.body.user.mustChangePassword).toBe(false)
      expect(
        (
          await request(app.app)
            .get('/api/classes')
            .set('Authorization', `Bearer ${changed.body.accessToken}`)
        ).status,
      ).toBe(200)
      expect((await me(session.body.accessToken)).status).toBe(401)
      expect((await login(body.email)).status).toBe(401)
      expect((await login(body.email, NEXT)).status).toBe(200)
    },
  )

  it('rejects weak/account-derived credentials atomically and cannot opt out of the forced change', async () => {
    const body = staff()
    for (const password of ['password123', 'Temporary Staff 2026!']) {
      const bad = await admin.post('/users', { ...body, temporaryPassword: password })
      expect(bad.status).toBe(400)
      expect(bad.body.error.details).toEqual(
        expect.arrayContaining([expect.objectContaining({ path: 'temporaryPassword' })]),
      )
    }
    expect((await admin.get(`/users?q=${encodeURIComponent(body.email)}`)).body.items).toHaveLength(
      0,
    )
    expect(
      (await admin.post('/users', { ...body, temporaryPassword: TEMP, mustChangePassword: false }))
        .status,
    ).toBe(400)
  })

  it('keeps first-time administrator MFA enrollment before the mandatory password change', async () => {
    const body = { ...staff(), role: 'super_admin', branchIds: [] }
    const created = await admin.post('/users', { ...body, temporaryPassword: TEMP })
    expect(created.status).toBe(201)
    const first = await login(body.email)
    expect(first.body.status).toBe('mfa_setup_required')
    const setupToken = first.body.setupToken as string
    const setup = await auth('/mfa/setup/start', { setupToken })
    expect(setup.status).toBe(200)
    const confirmed = await auth('/mfa/setup/confirm', {
      setupToken,
      code: currentCode(setup.body.secret),
    })
    expect(confirmed.status).toBe(200)
    expect(confirmed.body.user.mustChangePassword).toBe(true)
    expect(
      (
        await request(app.app)
          .get('/api/users')
          .set('Authorization', `Bearer ${confirmed.body.accessToken}`)
      ).status,
    ).toBe(403)
    const changed = await request(app.app)
      .post('/api/auth/change-password')
      .set(CSRF_HEADER, CSRF_VALUE)
      .set('Authorization', `Bearer ${confirmed.body.accessToken}`)
      .send({ currentPassword: TEMP, newPassword: NEXT })
    expect(changed.status).toBe(200)
    expect(changed.body.user.mustChangePassword).toBe(false)
    expect(
      (
        await request(app.app)
          .get('/api/users')
          .set('Authorization', `Bearer ${changed.body.accessToken}`)
      ).status,
    ).toBe(200)
  })

  it('sets a password for a pending account, invalidates its activation link and records no secret', async () => {
    const body = staff()
    const created = await admin.post('/users', body)
    expect(created.status).toBe(201)
    const old = app.notifier.sent.at(-1)!
    const sent = app.notifier.sent.length
    const updated = await admin.put(`/users/${created.body.id}/temporary-password`, {
      temporaryPassword: TEMP,
    })
    expect(updated.status).toBe(200)
    expect(updated.body).toEqual({ id: created.body.id, activated: true, mustChangePassword: true })
    expect(app.notifier.sent).toHaveLength(sent)
    expect(
      (
        await auth('/activate', {
          token: new URL(old.url).searchParams.get('token'),
          password: NEXT,
        })
      ).status,
    ).toBe(400)
    expect((await login(body.email)).body.user.mustChangePassword).toBe(true)
    const evidence = await withTenant(app.db, adminCtx(fx.org), async (tx) => {
      const stored = (
        await tx.query<{ password_hash: string }>('SELECT password_hash FROM users WHERE id=$1', [
          created.body.id,
        ])
      ).rows[0]!
      const audits = (
        await tx.query('SELECT action,after_data FROM audit_logs WHERE entity_id=$1', [
          created.body.id,
        ])
      ).rows
      return { stored, audits }
    })
    expect(evidence.stored.password_hash).toMatch(/^\$argon2id\$/)
    expect(evidence.audits).toContainEqual({
      action: 'user.temporary_password_set',
      after_data: { forceChangeOnLogin: true },
    })
    expect(JSON.stringify(evidence.audits)).not.toContain(TEMP)
  })

  it('resets a forgotten password and revokes both access and refresh sessions plus prior reset links', async () => {
    const body = staff()
    const created = await admin.post('/users', { ...body, temporaryPassword: PASSWORD })
    const session = await login(body.email, PASSWORD)
    expect(session.status).toBe(200)
    await app.services.auth.issueLink(
      (await loadTenantContext(app.db, fx.id.admin!))!,
      created.body.id,
      'password_reset',
      { ip: null, userAgent: null, requestId: null },
    )
    const oldReset = app.notifier.sent.at(-1)!
    const response = await manager.put(`/users/${created.body.id}/temporary-password`, {
      temporaryPassword: TEMP,
    })
    expect(response.status).toBe(200)
    expect((await me(session.body.accessToken)).status).toBe(401)
    expect((await auth('/refresh', {}, cookieOf(session))).status).toBe(401)
    expect(
      (
        await auth('/password-reset/complete', {
          token: new URL(oldReset.url).searchParams.get('token'),
          password: NEXT,
        })
      ).status,
    ).toBe(400)
    expect((await login(body.email, PASSWORD)).status).toBe(401)
    expect((await login(body.email)).body.user.mustChangePassword).toBe(true)
  })

  it('also invalidates a custom-role staff family when a manager resets their own staff', async () => {
    const definition = await admin.post('/roles', {
      name: `Temporary role ${++counter}`,
      permissions: ['dashboard'],
      scopeMode: 'branches',
      requireMfa: false,
      status: 'active',
    })
    expect(definition.status).toBe(201)
    const body = { ...staff(), role: 'custom_staff', customRoleId: definition.body.id }
    const created = await manager.post('/users', { ...body, temporaryPassword: PASSWORD })
    expect(created.status).toBe(201)
    const session = await login(body.email, PASSWORD)
    expect(session.status).toBe(200)
    expect((await me(session.body.accessToken)).status).toBe(200)
    expect(
      (
        await manager.put(`/users/${created.body.id}/temporary-password`, {
          temporaryPassword: TEMP,
        })
      ).status,
    ).toBe(200)
    expect((await me(session.body.accessToken)).status).toBe(401)
    expect((await auth('/refresh', {}, cookieOf(session))).status).toBe(401)
    expect((await login(body.email)).body.user.mustChangePassword).toBe(true)
  })

  it('preserves existing two-factor enrollment when the password is reset', async () => {
    const secret = app.services.cipher.encrypt(
      'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP',
      `user_totp:${fx.id.m2}`,
    )
    const owner = (await loadTenantContext(app.db, fx.id.m2!))!
    await withTenant(app.db, owner.context, (tx) =>
      tx.query(
        'INSERT INTO user_totp (organization_id,user_id,secret_encrypted,confirmed_at) VALUES ($1,$2,$3,now())',
        [fx.org, fx.id.m2, secret],
      ),
    )
    expect(
      (await admin.put(`/users/${fx.id.m2}/temporary-password`, { temporaryPassword: TEMP }))
        .status,
    ).toBe(200)
    expect((await login(fx.email('m2'))).body.status).toBe('mfa_required')
    const stored = await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query('SELECT secret_encrypted,confirmed_at FROM user_totp WHERE user_id=$1', [fx.id.m2]),
    )
    expect(stored.rows[0]!.secret_encrypted).toBe(secret)
    expect(stored.rows[0]!.confirmed_at).not.toBeNull()
  })

  it('enforces manager branches, tenancy, self-reset and staff permissions without changing denied accounts', async () => {
    const body = { temporaryPassword: TEMP }
    for (const id of [fx.id.admin, fx.id.m2, fx.id.t2])
      expect((await manager.put(`/users/${id}/temporary-password`, body)).status).toBe(404)
    expect((await admin.put(`/users/${fx.id.admin}/temporary-password`, body)).status).toBe(403)
    expect((await teacher.put(`/users/${fx.id.t1}/temporary-password`, body)).status).toBe(403)
    expect((await foreign.put(`/users/${fx.id.t1}/temporary-password`, body)).status).toBe(404)
    expect((await login(fx.email('t1'), PASSWORD)).status).toBe(200)
    expect(
      (
        await admin.put(`/users/${fx.id.t1}/temporary-password`, {
          ...body,
          mustChangePassword: false,
        })
      ).status,
    ).toBe(400)
    expect(
      (
        await admin.put(`/users/${fx.id.t1}/temporary-password`, {
          temporaryPassword: 'password123',
        })
      ).status,
    ).toBe(400)
    expect((await login(fx.email('t1'), PASSWORD)).status).toBe(200)
  })

  it('redacts the temporary password from structured logs', () => {
    let output = ''
    const log = createLogger(
      'info',
      'temporary-password-test',
      new Writable({
        write(chunk, _encoding, callback) {
          output += String(chunk)
          callback()
        },
      }),
    )
    log.info(
      {
        temporaryPassword: TEMP,
        value: { temporaryPassword: TEMP },
        req: { body: { temporaryPassword: TEMP } },
      },
      'temporary handover',
    )
    expect(output).not.toContain(TEMP)
    expect(output).toContain('[redacted]')
  })
})
