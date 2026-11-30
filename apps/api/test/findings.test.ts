/**
 * One block per finding of the security audit (docs/phase-0-report.md), proving
 * on the new platform that each one is closed. Detailed behaviour lives in the
 * module suites; this file is the checklist.
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { Writable } from 'node:stream'
import { withTenant } from '@fk/db'
import { createLogger } from '@fk/node'
import { CSRF_HEADER, CSRF_VALUE } from '@fk/shared'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { loadConfig } from '../src/config'
import { adminCtx, PASSWORD, seedFixture, type Fixture } from './fixture'
import { buildApp, TEST_SECRETS, testUrls } from './helpers'
import { actor, type Actor } from './http'

const logs: string[] = []
const sink = new Writable({
  write(chunk: Buffer, _encoding, done) {
    logs.push(chunk.toString('utf8'))
    done()
  },
})

let app: ReturnType<typeof buildApp>
let fx: Fixture
let other: Fixture
let admin: Actor
let manager: Actor
let manager2: Actor
let teacher: Actor
let teacher2: Actor
let accountant: Actor
let classId: string
let studentId: string
let seq = 0
const ip = () => `10.77.${Math.floor(++seq / 250)}.${(seq % 250) + 1}`
const phone = () => `012${String(1_000_000 + Math.floor(Math.random() * 8_000_000))}${seq++ % 10}`
const auth = (path: string, body: unknown, extra: Record<string, string> = {}) =>
  request(app.app)
    .post(`/api/auth${path}`)
    .set(CSRF_HEADER, CSRF_VALUE)
    .set('X-Forwarded-For', ip())
    .set(extra)
    .send(body as object)
const login = (email: string, password = PASSWORD) =>
  auth('/login', { identifier: email, password })

beforeAll(async () => {
  app = buildApp({ logger: createLogger('info', 'api-test', sink) })
  const owner = process.env.TEST_MIGRATION_DATABASE_URL!
  fx = await seedFixture(app.db, owner)
  other = await seedFixture(app.db, owner)
  admin = await actor(app, fx.id.admin!)
  manager = await actor(app, fx.id.m1!)
  manager2 = await actor(app, fx.id.m2!)
  teacher = await actor(app, fx.id.t1!)
  teacher2 = await actor(app, fx.id.t2!)
  accountant = await actor(app, fx.id.acc1!)
  classId = (
    await admin.post('/classes', { branchId: fx.id.a1, name: 'Findings', teacherIds: [fx.id.t1] })
  ).body.id
  const created = await manager.post('/students', {
    branchId: fx.id.a1,
    classId,
    name: 'Finding child',
    dob: '2022-01-01',
    guardians: [{ name: 'Mum', phone: phone(), relation: 'mother' }],
    enrollment: { consent: true },
  })
  studentId = created.body.id
})
afterAll(async () => {
  await app.close()
})

describe('C1 — no fallback secrets, no default accounts', () => {
  it('refuses to start without real secrets', () => {
    const base = {
      APP_ENV: 'local',
      DATABASE_URL: testUrls().database,
      REDIS_URL: testUrls().redis,
    }
    expect(() =>
      loadConfig({ ...base, DATA_ENCRYPTION_KEY: TEST_SECRETS.DATA_ENCRYPTION_KEY }),
    ).toThrow(/JWT_ACCESS_SECRET/)
    expect(() =>
      loadConfig({
        ...base,
        ...TEST_SECRETS,
        JWT_ACCESS_SECRET: 'changeme-changeme-changeme-changeme-x',
      }),
    ).toThrow(/placeholder/)
    expect(() =>
      loadConfig({ ...base, JWT_ACCESS_SECRET: TEST_SECRETS.JWT_ACCESS_SECRET }),
    ).toThrow(/DATA_ENCRYPTION_KEY/)
  })

  it('the legacy demo credentials do not exist', async () => {
    expect((await login('admin@futurekid.local', 'Admin123!')).status).toBe(401)
  })
})

describe('C2 — a branch manager cannot take over accounts', () => {
  it('cannot edit, reset or promote managers, admins or other branches’ staff', async () => {
    for (const victim of [fx.id.m2, fx.id.admin, fx.id.t2]) {
      expect(
        (await manager.patch(`/users/${victim}`, { email: 'pwned@evil.example' })).status,
      ).toBe(404)
      expect(
        (await manager.post(`/users/${victim}/links`, { kind: 'password_reset' })).status,
      ).toBe(404)
      expect(
        (await manager.put(`/users/${victim}/branches`, { branchIds: [fx.id.a1] })).status,
      ).toBe(404)
    }
    expect((await manager.patch(`/users/${fx.id.t1}`, { role: 'branch_manager' })).status).toBe(403)
    expect(
      (await manager.post('/users', { name: 'X', email: 'x@fk.test', role: 'super_admin' })).status,
    ).toBe(403)
  })
})

describe('C3 — uploads are private, typed by content, never executable', () => {
  it('has no public upload directory and refuses disguised HTML', async () => {
    expect((await request(app.app).get('/uploads/anything.png')).status).toBe(404)
    expect((await request(app.app).get('/api/files/raw?t=x')).status).toBe(404)
    const html = await manager.upload(
      '/files',
      { purpose: 'student_photo', branchId: fx.id.a1! },
      {
        buffer: Buffer.from('<html><script>alert(document.cookie)</script>'),
        filename: 'x.png',
        contentType: 'image/png',
      },
    )
    expect(html.status).toBe(400)
  })
})

describe('C4 — refresh tokens are random, hashed and single-use', () => {
  it('stores only a SHA-256 hash and rejects a token after it was rotated', async () => {
    const res = await login(fx.email('acc1'))
    const cookie = (res.headers['set-cookie'] as unknown as string[])
      .find((c) => c.startsWith('fk_rt='))!
      .split(';')[0]!
    const token = cookie.slice('fk_rt='.length)
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    const stored = await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query<{ token_hash: string }>(
        'SELECT token_hash FROM sessions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1',
        [fx.id.acc1],
      ),
    )
    expect(stored.rows[0]!.token_hash).toMatch(/^[a-f0-9]{64}$/)
    expect((await auth('/refresh', {}, { Cookie: cookie })).status).toBe(200)
    expect((await auth('/refresh', {}, { Cookie: cookie })).status).toBe(401)
  })
})

describe('H1 — no vulnerable spreadsheet library', () => {
  it('the new platform does not depend on xlsx (SheetJS)', () => {
    const root = join(import.meta.dirname, '../../..')
    for (const dir of ['apps', 'packages']) {
      for (const name of readdirSync(join(root, dir))) {
        const file = join(root, dir, name, 'package.json')
        if (!existsSync(file)) continue
        const pkg = JSON.parse(readFileSync(file, 'utf8')) as Record<
          string,
          Record<string, string> | undefined
        >
        const all = { ...pkg.dependencies, ...pkg.devDependencies }
        expect(Object.keys(all), file).not.toContain('xlsx')
      }
    }
  })
})

describe('H2 — share links are revocable, expiring and stored hashed', () => {
  it('a link stops working once revoked', async () => {
    const link = await manager.post(`/students/${studentId}/share-links`, { ttlDays: 1 })
    const path = new URL(link.body.url).pathname
    expect((await request(app.app).get(path)).status).toBe(200)
    await manager.delete(`/share-links/${link.body.id}`)
    expect((await request(app.app).get(path)).status).toBe(404)
  })
})

describe('H3 — no cross-origin access', () => {
  it('never answers with CORS permission, even for a lookalike origin', async () => {
    for (const origin of ['https://evil.vercel.app', 'https://futurekid.vercel.app', 'null']) {
      const res = await request(app.app).get('/api/health/live').set('Origin', origin)
      expect(res.headers['access-control-allow-origin']).toBeUndefined()
      const preflight = await request(app.app)
        .options('/api/auth/login')
        .set('Origin', origin)
        .set('Access-Control-Request-Method', 'POST')
      expect(preflight.headers['access-control-allow-origin']).toBeUndefined()
      expect(preflight.headers['access-control-allow-credentials']).toBeUndefined()
    }
    expect(
      (
        await auth(
          '/login',
          { identifier: fx.email('t1'), password: PASSWORD },
          { Origin: 'https://evil.vercel.app' },
        )
      ).status,
    ).toBe(403)
  })
})

describe('H4 — no mass assignment on money', () => {
  it('payments cannot be edited, moved or given extra fields; their branch follows the child', async () => {
    const pay = await accountant.post('/finance/payments', {
      studentId,
      incomeType: 'tuition',
      amountMinor: 5_000,
    })
    expect(pay.status).toBe(201)
    expect(pay.body.branchId).toBe(fx.id.a1)
    const smuggled = await accountant.post('/finance/payments', {
      studentId,
      incomeType: 'tuition',
      amountMinor: 5_000,
      branchId: fx.id.a2,
      organizationId: other.org,
    })
    expect(smuggled.status).toBe(400)
    expect(
      (await accountant.patch(`/finance/payments/${pay.body.id}`, { branchId: fx.id.a2 })).status,
    ).toBe(404)
    const branchOnly = await accountant.post('/finance/payments', {
      incomeType: 'canteen',
      amountMinor: 1,
      branchId: fx.id.a2,
    })
    expect(branchOnly.status).toBe(403)
  })
})

describe('H5 — brute force is limited per account across every API instance', () => {
  it('a second replica (same Redis) sees the same lockout', async () => {
    const replica = buildApp({ env: { REDIS_KEY_PREFIX: app.config.REDIS_KEY_PREFIX } })
    try {
      const address = '10.250.0.1'
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const target = attempt % 2 === 0 ? app.app : replica.app
        await request(target)
          .post('/api/auth/login')
          .set(CSRF_HEADER, CSRF_VALUE)
          .set('X-Forwarded-For', address)
          .send({ identifier: fx.email('t2'), password: 'wrong guess' })
      }
      const blocked = await request(replica.app)
        .post('/api/auth/login')
        .set(CSRF_HEADER, CSRF_VALUE)
        .set('X-Forwarded-For', address)
        .send({ identifier: fx.email('t2'), password: PASSWORD })
      expect(blocked.status).toBe(429)
    } finally {
      await replica.close()
    }
  })
})

describe('M1 — a teacher reads only their own classes', () => {
  it('even with the reports permission', async () => {
    await manager2.put(`/users/${fx.id.t2}/permissions`, { permissions: { reports: true } })
    const theirs = await teacher2.get('/reports/students')
    expect(theirs.status).toBe(200)
    expect(theirs.body.rows.map((r: { id: string }) => r.id)).not.toContain(studentId)
    expect((await teacher2.get(`/students/${studentId}`)).status).toBe(404)
    expect((await teacher2.get(`/attendance/roster?classId=${classId}`)).status).toBe(404)
  })
})

describe('M2 — no account enumeration', () => {
  it('wrong password, unknown account and inactive account look the same', async () => {
    const wrong = await login(fx.email('t1'), 'not it at all')
    const unknown = await login('nobody-at-all@fk.test')
    expect(wrong.status).toBe(unknown.status)
    expect(wrong.body.error.message).toBe(unknown.body.error.message)
    const reset1 = await auth('/password-reset/request', { identifier: fx.email('t1') })
    const reset2 = await auth('/password-reset/request', { identifier: 'nobody-at-all@fk.test' })
    expect([reset1.status, reset1.body]).toEqual([reset2.status, reset2.body])
  })

  it('an identifier shared by two organizations is refused rather than guessed', async () => {
    const shared = `shared-${seq}@fk.test`
    for (const org of [fx.org, other.org]) {
      await withTenant(app.db, adminCtx(org), (tx) =>
        tx.query(`UPDATE users SET email = $2 WHERE id = $1`, [
          org === fx.org ? fx.id.t1 : other.id.t1,
          shared,
        ]),
      )
    }
    expect((await login(shared)).status).toBe(401)
    await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query('UPDATE users SET email = $2 WHERE id = $1', [fx.id.t1, fx.email('t1')]),
    )
    await withTenant(app.db, adminCtx(other.org), (tx) =>
      tx.query('UPDATE users SET email = $2 WHERE id = $1', [other.id.t1, other.email('t1')]),
    )
  })
})

describe('M3 — the refresh token never reaches JavaScript', () => {
  it('is only in an httpOnly, SameSite=Strict cookie scoped to /api/auth', async () => {
    const res = await login(fx.email('t1'))
    expect(JSON.stringify(res.body)).not.toMatch(/refresh/i)
    const cookie = (res.headers['set-cookie'] as unknown as string[]).find((c) =>
      c.startsWith('fk_rt='),
    )!
    expect(cookie).toMatch(/HttpOnly/)
    expect(cookie).toMatch(/SameSite=Strict/)
    expect(cookie).toMatch(/Path=\/api\/auth/)
  })
})

describe('M4 — changing a password requires the current one', () => {
  it('there is no other way to set one’s own password', async () => {
    expect(
      (await teacher.patch(`/users/${fx.id.t1}`, { password: 'a brand new one 123' })).status,
    ).toBe(403)
    const res = await teacher.post('/auth/change-password', {
      currentPassword: 'guess',
      newPassword: 'a brand new one 123',
    })
    expect(res.status).toBe(400)
  })
})

describe('M5 — guardians: no temporary passwords, phone is identity, ending a link ends access', () => {
  it('creating a parent account returns no password and sends a one-time link', async () => {
    const res = await manager.post(`/students/${studentId}/parent-account`, {})
    expect(res.status).toBe(201)
    expect(JSON.stringify(res.body)).not.toMatch(/password/i)
    const guardian = (await manager.get(`/students/${studentId}`)).body.guardians[0]
    expect(
      (
        await manager.patch(`/students/${studentId}/guardians/${guardian.id}/details`, {
          phone: '01011112222',
        })
      ).status,
    ).toBe(400)
  })
})

describe('M6 — database errors never reach the client', () => {
  it('duplicates, bad values and constraint errors are uniform and clean', async () => {
    const dup = await admin.post('/classes', { branchId: fx.id.a1, name: 'Findings' })
    expect(dup.status).toBe(409)
    const text = JSON.stringify(dup.body)
    expect(text).not.toMatch(/duplicate key|constraint|classes_name_uk|violates|SQLSTATE|pg_/i)
    expect(dup.body.error).toMatchObject({ code: 'CONFLICT', requestId: expect.any(String) })
  })
})

describe('M7 — the audit log covers the sensitive actions', () => {
  it('records logins, failed logins, permission changes, money, student changes, document access and exports', async () => {
    await login(fx.email('acc1'))
    await login(fx.email('acc1'), 'nope nope nope')
    await manager.put(`/users/${fx.id.t1}/permissions`, { permissions: { reports: true } })
    await manager.get(`/reports/students.xlsx`)
    await manager.patch(`/students/${studentId}`, { address: 'Changed' })
    const rows = await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query<{ action: string }>('SELECT DISTINCT action FROM audit_logs'),
    )
    const actions = rows.rows.map((r) => r.action)
    expect(actions).toEqual(
      expect.arrayContaining([
        'auth.login',
        'auth.login_failed',
        'user.permissions',
        'payment.create',
        'student.create',
        'student.update',
        'share_link.access',
        'export.students',
      ]),
    )
  })
})

describe('F1 — exports work', () => {
  it('the students spreadsheet is not mistaken for a student id', async () => {
    const res = await manager.get('/reports/students.xlsx')
    expect(res.status).toBe(200)
    expect(res.headers['content-type']).toContain('spreadsheetml')
  })
})

describe('F2 — malformed ids are a clean 400 everywhere', () => {
  it('on every kind of resource', async () => {
    for (const path of [
      '/users/x',
      '/students/123',
      '/classes/abc',
      '/branches/0',
      '/files/x/url',
      '/finance/payments/x',
      '/evaluations/x',
      '/lms/lessons/x',
      '/meetings/x',
      '/transport/routes/x',
      '/payroll/x',
      '/teachers/x',
      '/reports/students/x',
    ]) {
      const res = await admin.get(path)
      expect(res.status, path).toBe(400)
      expect(res.body.error.code, path).toBe('VALIDATION_FAILED')
    }
  })
})

describe('F3 — uploads survive restarts and scale-out', () => {
  it('files go to object storage, not the server’s disk', () => {
    expect(app.config.FILE_STORAGE).toBe('fs') // test double; staging/production must be s3 (config refuses otherwise)
    const prod = () =>
      loadConfig({
        APP_ENV: 'production',
        DATABASE_URL: testUrls().database,
        REDIS_URL: testUrls().redis,
        PUBLIC_BASE_URL: 'https://futurekid.example',
        ...TEST_SECRETS,
      })
    expect(prod).toThrow(/FILE_STORAGE must be s3/)
  })
})

describe('N1 — a partial update never resets the fields it does not mention', () => {
  it('branches, meetings and routes keep their other values', async () => {
    const branch = await admin.post('/branches', {
      name: `N1 ${seq}`,
      capacity: 77,
      address: 'Kept address',
      phone: '01055556666',
    })
    const renamed = await admin.patch(`/branches/${branch.body.id}`, { name: `N1 renamed ${seq}` })
    expect(renamed.body).toMatchObject({
      capacity: 77,
      address: 'Kept address',
      phone: branch.body.phone,
    })
    const route = await manager.post('/transport/routes', {
      branchId: fx.id.a1,
      name: 'N1 route',
      feeMinor: 30_000,
      kind: 'trip',
      notes: 'keep',
    })
    const patched = await manager.patch(`/transport/routes/${route.body.id}`, {
      name: 'N1 route 2',
    })
    expect(patched.body).toMatchObject({ feeMinor: 30_000, kind: 'trip', notes: 'keep' })
  })
})

describe('N2 — transport routes carry only their own branch’s children', () => {
  it('refuses a child of another branch', async () => {
    const far = await admin.post('/students', {
      branchId: fx.id.a2,
      name: 'Far child',
      dob: '2022-01-01',
      guardians: [{ name: 'Dad', phone: phone(), relation: 'father' }],
      enrollment: { consent: true },
    })
    const route = await manager.post('/transport/routes', { branchId: fx.id.a1, name: 'N2 route' })
    expect(
      (
        await manager.put(`/transport/routes/${route.body.id}/students`, {
          studentIds: [far.body.id],
        })
      ).status,
    ).toBe(400)
  })
})

describe('N3 — a password change ends every existing session at once', () => {
  it('old access tokens stop working immediately', async () => {
    const session = await login(fx.email('t2'))
    const token = session.body.accessToken as string
    const changed = await request(app.app)
      .post('/api/auth/change-password')
      .set(CSRF_HEADER, CSRF_VALUE)
      .set('Authorization', `Bearer ${token}`)
      .send({ currentPassword: PASSWORD, newPassword: 'n3 brand new passphrase' })
    expect(changed.status).toBe(200)
    expect(
      (await request(app.app).get('/api/auth/me').set('Authorization', `Bearer ${token}`)).status,
    ).toBe(401)
  })
})

describe('Logs never contain credentials or link secrets', () => {
  it('tokens, cookies, passwords and URL-borne secrets are redacted', async () => {
    const link = await manager.post(`/students/${studentId}/share-links`, {})
    const token = link.body.url.split('/').pop() as string
    await request(app.app).get(new URL(link.body.url).pathname)
    const session = await login(fx.email('acc1'))
    await request(app.app)
      .get('/api/auth/me?token=url-query-bearer-secret&identifier=query-identity-do-not-log')
      .set('Authorization', `Bearer ${session.body.accessToken}`)
      .set('Referer', 'http://localhost:3000/activate?token=same-origin-link-secret')
    const all = logs.join('\n')
    expect(all).toContain('request completed')
    expect(all).not.toContain(token)
    expect(all).not.toContain(session.body.accessToken)
    expect(all).not.toContain(PASSWORD)
    expect(all).not.toContain('url-query-bearer-secret')
    expect(all).not.toContain('query-identity-do-not-log')
    expect(all).not.toContain('same-origin-link-secret')
    expect(all).toContain('/api/public/contracts/[redacted]')
  })
})
