/**
 * Phase 0 regression suite: each test reproduces an exploit from the
 * 28 Sep 2026 audit against the running API and asserts it no longer works.
 */
import fs from 'node:fs'
import path from 'node:path'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  PASSWORD,
  PNG_1X1,
  bearer,
  login,
  makeUser,
  seedTwoBranches,
  startApp,
  stopApp,
  type TestContext,
} from './helpers.js'

let ctx: TestContext
let seed: Awaited<ReturnType<typeof seedTwoBranches>>

beforeAll(async () => {
  ctx = await startApp()
})

/** Fresh fixtures per group so a regression in one group cannot mask another. */
function freshSeed() {
  beforeAll(async () => {
    seed = await seedTwoBranches()
  })
}

afterAll(async () => {
  await stopApp(ctx)
})

async function tokenFor(user: { email: string }) {
  return (await login(ctx.app, user.email)).accessToken
}

describe('C1 — no default super admin or demo credentials', () => {
  freshSeed()

  it('CLI-created super admin must change the one-time password before using the API', async () => {
    const { createSuperAdmin } = await import('../src/modules/auth/auth.service.js')
    const { email, oneTimePassword } = await createSuperAdmin('owner@example.test', 'Owner')
    const session = await login(ctx.app, email, oneTimePassword)

    const blocked = await request(ctx.app).get('/api/branches').set(bearer(session.accessToken))
    expect(blocked.status).toBe(403)
    expect(blocked.body.code).toBe('PASSWORD_CHANGE_REQUIRED')

    const changed = await request(ctx.app)
      .post('/api/auth/change-password')
      .set(bearer(session.accessToken))
      .send({ currentPassword: oneTimePassword, newPassword: 'A-new-strong-pass-1' })
    expect(changed.status).toBe(200)

    const fresh = await login(ctx.app, email, 'A-new-strong-pass-1')
    const allowed = await request(ctx.app).get('/api/branches').set(bearer(fresh.accessToken))
    expect(allowed.status).toBe(200)
  })

  it('demo credentials are gone from docs, env example, seed code and login UI', () => {
    const root = path.resolve(__dirname, '../..')
    const files = [
      'README.md',
      'backend/.env.example',
      'dashboard/.env.example',
      'backend/src/seed/demoSeed.ts',
      'dashboard/src/pages/LoginPage.tsx',
    ]
    for (const file of files) {
      const text = fs.readFileSync(path.join(root, file), 'utf8')
      for (const secret of ['Admin123!', 'Manager123!', 'Teacher123!', 'Accountant123!', 'Parent123!']) {
        expect(text, `${file} contains ${secret}`).not.toContain(secret)
      }
    }
    const login = fs.readFileSync(path.join(root, 'dashboard/src/pages/LoginPage.tsx'), 'utf8')
    expect(login).not.toContain('admin@futurekid.local')
    expect(fs.existsSync(path.join(root, 'حسابات-تجربة-فيوتشر-كيد.pdf'))).toBe(false)
  })
})

describe('C2 — branch manager cannot take over or move accounts', () => {
  freshSeed()

  it('cannot detach a teacher from the branch with branchId: null', async () => {
    const { User } = await import('../src/modules/users/user.model.js')
    const token = await tokenFor(seed.a.manager)
    const res = await request(ctx.app)
      .patch(`/api/users/${seed.a.teacher._id}`)
      .set(bearer(token))
      .send({ branchId: null })
    expect(res.status).toBe(403)
    const teacher = await User.findById(seed.a.teacher._id)
    expect(teacher?.branchId?.toString()).toBe(seed.a.branch._id.toString())
  })

  it('cannot reset the password of another branch manager in the same branch', async () => {
    const peer = await makeUser('branch_manager', seed.a.branch._id)
    const token = await tokenFor(seed.a.manager)
    const res = await request(ctx.app)
      .patch(`/api/users/${peer._id}`)
      .set(bearer(token))
      .send({ password: 'Attacker-Controlled-1' })
    expect(res.status).toBe(403)
    await expect(login(ctx.app, peer.email, 'Attacker-Controlled-1')).rejects.toThrow()
  })

  it('cannot edit a super admin or a user of another branch', async () => {
    const token = await tokenFor(seed.a.manager)
    for (const target of [seed.admin, seed.b.teacher]) {
      const res = await request(ctx.app)
        .patch(`/api/users/${target._id}`)
        .set(bearer(token))
        .send({ password: 'Attacker-Controlled-1', email: 'x@evil.test' })
      expect(res.status).toBe(403)
    }
  })

  it('can still manage a teacher of their own branch', async () => {
    const token = await tokenFor(seed.a.manager)
    const res = await request(ctx.app)
      .patch(`/api/users/${seed.a.teacher._id}`)
      .set(bearer(token))
      .send({ name: 'Renamed Teacher' })
    expect(res.status).toBe(200)
    expect(res.body.user.name).toBe('Renamed Teacher')
  })
})

describe('C3 — uploaded files are private and type-checked', () => {
  freshSeed()

  it('GET /uploads/:file requires authentication', async () => {
    const token = await tokenFor(seed.a.manager)
    const up = await request(ctx.app)
      .post('/api/uploads')
      .set(bearer(token))
      .attach('file', PNG_1X1, { filename: 'photo.png', contentType: 'image/png' })
    expect(up.status).toBe(201)
    const anonymous = await request(ctx.app).get(up.body.url)
    expect(anonymous.status).toBe(401)
  })

  it('rejects HTML disguised as an image (stored XSS) and ignores the client MIME/extension', async () => {
    const token = await tokenFor(seed.a.manager)
    const html = Buffer.from('<html><script>alert(document.cookie)</script></html>')
    const res = await request(ctx.app)
      .post('/api/uploads')
      .set(bearer(token))
      .attach('file', html, { filename: 'x.png', contentType: 'image/png' })
    expect(res.status).toBe(400)
  })

  it('stores accepted files under an unguessable 128-bit name and serves them safely', async () => {
    const token = await tokenFor(seed.a.manager)
    const up = await request(ctx.app)
      .post('/api/uploads')
      .set(bearer(token))
      .attach('file', PNG_1X1, { filename: 'evil.html', contentType: 'text/html' })
    expect(up.status).toBe(201)
    expect(up.body.url).toMatch(/^\/uploads\/[a-f0-9]{32}\.png$/)

    const res = await request(ctx.app).get(up.body.url).set(bearer(token))
    expect(res.status).toBe(200)
    expect(res.headers['content-type']).toBe('image/png')
    expect(res.headers['x-content-type-options']).toBe('nosniff')
    expect(res.headers['content-security-policy']).toContain('sandbox')
  })

  it('never serves legacy files whose bytes do not match an allowed type', async () => {
    const token = await tokenFor(seed.a.manager)
    fs.writeFileSync(path.join(ctx.uploadsDir, '1727000000000-abcd1234.png'), '<script>alert(1)</script>')
    fs.writeFileSync(path.join(ctx.uploadsDir, '1727000000000-abcd1234.html'), '<script>alert(1)</script>')
    for (const name of ['1727000000000-abcd1234.png', '1727000000000-abcd1234.html']) {
      const res = await request(ctx.app).get(`/uploads/${name}`).set(bearer(token))
      expect(res.status).toBe(404)
    }
  })

  it('parents cannot upload files', async () => {
    const parent = await makeUser('parent', seed.a.branch._id)
    const token = await tokenFor(parent)
    const res = await request(ctx.app)
      .post('/api/uploads')
      .set(bearer(token))
      .attach('file', PNG_1X1, { filename: 'p.png', contentType: 'image/png' })
    expect(res.status).toBe(403)
  })
})

describe('C4 — superseded refresh tokens are rejected', () => {
  freshSeed()

  it('an older refresh token stops working after re-login', async () => {
    const first = await login(ctx.app, seed.b.accountant.email)
    const second = await login(ctx.app, seed.b.accountant.email)
    const old = await request(ctx.app).post('/api/auth/refresh').send({ refreshToken: first.refreshToken })
    expect(old.status).toBe(401)
    // Presenting a superseded token revokes the session (reuse detection).
    const current = await request(ctx.app).post('/api/auth/refresh').send({ refreshToken: second.refreshToken })
    expect(current.status).toBe(401)
  })

  it('a rotated refresh token cannot be replayed and stored hashes are SHA-256', async () => {
    const { User } = await import('../src/modules/users/user.model.js')
    const session = await login(ctx.app, seed.b.teacher.email)
    const rotated = await request(ctx.app).post('/api/auth/refresh').send({ refreshToken: session.refreshToken })
    expect(rotated.status).toBe(200)
    const replay = await request(ctx.app).post('/api/auth/refresh').send({ refreshToken: session.refreshToken })
    expect(replay.status).toBe(401)
    const stored = await User.findById(seed.b.teacher._id).select('+refreshTokenHash')
    expect(stored?.refreshTokenHash ?? '').not.toMatch(/^\$2[aby]\$/)
  })

  it('refresh tokens are unique even when issued in the same second', async () => {
    const { signRefreshToken } = await import('../src/modules/auth/auth.tokens.js')
    const a = signRefreshToken(seed.admin._id.toString())
    const b = signRefreshToken(seed.admin._id.toString())
    expect(a).not.toBe(b)
  })
})

describe('H4 — payments cannot be moved to another branch', () => {
  freshSeed()

  it('rejects branchId in a payment update and keeps the original branch', async () => {
    const { Payment } = await import('../src/modules/payments/payment.model.js')
    const payment = await Payment.create({
      studentId: seed.a.student._id,
      branchId: seed.a.branch._id,
      amount: 1500,
      dueDate: new Date(),
      note: 'September tuition',
      method: 'transfer',
    })
    const token = await tokenFor(seed.a.accountant)
    const res = await request(ctx.app)
      .patch(`/api/payments/${payment._id}`)
      .set(bearer(token))
      .send({ branchId: seed.b.branch._id.toString(), amount: 1 })
    expect(res.status).toBe(400)
    const after = await Payment.findById(payment._id)
    expect(after?.branchId.toString()).toBe(seed.a.branch._id.toString())
    expect(after?.amount).toBe(1500)
  })

  it('a partial update does not reset fields that were not sent', async () => {
    const { Payment } = await import('../src/modules/payments/payment.model.js')
    const payment = await Payment.create({
      studentId: seed.a.student._id,
      branchId: seed.a.branch._id,
      feeType: 'كتب',
      amount: 300,
      dueDate: new Date(),
      note: 'keep me',
      method: 'transfer',
    })
    const token = await tokenFor(seed.a.accountant)
    const res = await request(ctx.app)
      .patch(`/api/payments/${payment._id}`)
      .set(bearer(token))
      .send({ amount: 350 })
    expect(res.status).toBe(200)
    expect(res.body.payment).toMatchObject({ amount: 350, note: 'keep me', method: 'transfer', feeType: 'كتب' })
  })
})

describe('M1 — teachers only see their own classes in reports', () => {
  freshSeed()

  it('rejects classId of another class in the students report (no guardian phones leak)', async () => {
    const token = await tokenFor(seed.a.teacher)
    const res = await request(ctx.app)
      .get(`/api/reports/students?classId=${seed.b.cls._id}`)
      .set(bearer(token))
    expect(res.status).toBe(403)
    expect(JSON.stringify(res.body)).not.toContain(seed.b.student.guardianPhone)
  })

  it('rejects classId of another class in the attendance report', async () => {
    const token = await tokenFor(seed.a.teacher)
    const res = await request(ctx.app)
      .get(`/api/reports/attendance?classId=${seed.b.cls._id}`)
      .set(bearer(token))
    expect(res.status).toBe(403)
  })

  it('still returns the teacher’s own class', async () => {
    const token = await tokenFor(seed.a.teacher)
    const res = await request(ctx.app)
      .get(`/api/reports/students?classId=${seed.a.cls._id}`)
      .set(bearer(token))
    expect(res.status).toBe(200)
    expect(res.body.rows.map((r: { id: string }) => r.id)).toEqual([seed.a.student._id.toString()])
  })
})

describe('Additional hardening covered in Phase 0', () => {
  freshSeed()

  it('H2 — share links use PUBLIC_BASE_URL, not X-Forwarded-Host', async () => {
    const token = await tokenFor(seed.a.manager)
    const res = await request(ctx.app)
      .get(`/api/students/${seed.a.student._id}/application-share`)
      .set(bearer(token))
      .set('X-Forwarded-Host', 'evil.example')
    expect(res.status).toBe(200)
    expect(res.body.url.startsWith('https://api.futurekid.test/api/public/contracts/')).toBe(true)
  })

  it('H2 — expired, legacy-format and withdrawn-student share links are rejected', async () => {
    const { signContractShareToken, SHARE_LINK_TTL_SECONDS } = await import('../src/lib/shareLinks.js')
    const { createHmac } = await import('node:crypto')
    const id = seed.b.student._id.toString()

    const expired = signContractShareToken(id, Date.now() - (SHARE_LINK_TTL_SECONDS + 60) * 1000)
    expect((await request(ctx.app).get(`/api/public/contracts/${expired}`)).status).toBe(404)

    const legacy = `${id}.${createHmac('sha256', process.env.JWT_ACCESS_SECRET!).update(`enrollment-contract:${id}`).digest('base64url')}`
    expect((await request(ctx.app).get(`/api/public/contracts/${legacy}`)).status).toBe(404)

    const valid = signContractShareToken(id)
    const ok = await request(ctx.app).get(`/api/public/contracts/${valid}`)
    expect(ok.status).toBe(200)
    expect(ok.headers['content-type']).toContain('application/pdf')

    const { Student } = await import('../src/modules/students/student.model.js')
    await Student.updateOne({ _id: id }, { status: 'withdrawn' })
    expect((await request(ctx.app).get(`/api/public/contracts/${valid}`)).status).toBe(404)
    await Student.updateOne({ _id: id }, { status: 'active' })
  })

  it('ReDoS — hostile text in a student record cannot stall PDF generation', async () => {
    const { Student } = await import('../src/modules/students/student.model.js')
    const { signContractShareToken } = await import('../src/lib/shareLinks.js')
    const student = await Student.create({
      name: 'Slow PDF',
      dob: new Date('2021-01-01'),
      branchId: seed.a.branch._id,
      classId: seed.a.cls._id,
      guardianName: 'Guardian',
      address: '%'.repeat(200_000), // rendered in the contract PDF
      guardianPhone: '01000000077',
    })
    const started = Date.now()
    const res = await request(ctx.app).get(
      `/api/public/contracts/${signContractShareToken(student._id.toString())}`,
    )
    expect(res.status).toBe(200)
    expect(Date.now() - started).toBeLessThan(5_000)
  })

  it('H3 — CORS no longer trusts arbitrary *.vercel.app origins', async () => {
    const evil = await request(ctx.app).get('/api/health').set('Origin', 'https://attacker.vercel.app')
    expect(evil.headers['access-control-allow-origin']).toBeUndefined()
    const good = await request(ctx.app).get('/api/health').set('Origin', 'https://dashboard.futurekid.test')
    expect(good.headers['access-control-allow-origin']).toBe('https://dashboard.futurekid.test')
  })

  it('M2 — inactive, unknown and wrong-password logins are indistinguishable', async () => {
    const inactive = await makeUser('teacher', seed.a.branch._id, { status: 'inactive' })
    const responses = await Promise.all([
      request(ctx.app).post('/api/auth/login').send({ identifier: inactive.email, password: PASSWORD }),
      request(ctx.app).post('/api/auth/login').send({ identifier: 'nobody@example.test', password: PASSWORD }),
      request(ctx.app).post('/api/auth/login').send({ identifier: seed.a.teacher.email, password: 'wrong-pass' }),
    ])
    for (const res of responses) {
      expect(res.status).toBe(401)
      expect(res.body).toEqual({ message: 'Invalid credentials' })
    }
  })

  it('M2 — a phone shared by two accounts does not log into an arbitrary one', async () => {
    const shared = '01099999999'
    const one = await makeUser('parent', seed.a.branch._id, { phone: shared })
    await makeUser('parent', seed.b.branch._id, { phone: shared })
    const res = await request(ctx.app).post('/api/auth/login').send({ identifier: shared, password: PASSWORD })
    expect(res.status).toBe(401)
    expect((await login(ctx.app, one.email)).user.id).toBe(one._id.toString())
  })

  it('M4 — staff cannot change their own password via PATCH /users/:id without the current one', async () => {
    const token = await tokenFor(seed.b.accountant)
    const res = await request(ctx.app)
      .patch(`/api/users/${seed.b.accountant._id}`)
      .set(bearer(token))
      .send({ password: 'Stolen-Session-Pass-1' })
    expect(res.status).toBe(400)
    await expect(login(ctx.app, seed.b.accountant.email, 'Stolen-Session-Pass-1')).rejects.toThrow()
  })

  it('F1 — student, attendance and financial reports export as XLSX and PDF', async () => {
    const token = await tokenFor(seed.admin)
    for (const kind of ['students', 'attendance', 'financial']) {
      const xlsx = await request(ctx.app).get(`/api/reports/${kind}/export.xlsx`).set(bearer(token))
      expect(xlsx.status, `${kind}.xlsx`).toBe(200)
      expect(xlsx.headers['content-type']).toContain('spreadsheetml')
      const pdf = await request(ctx.app).get(`/api/reports/${kind}/export.pdf`).set(bearer(token))
      expect(pdf.status, `${kind}.pdf`).toBe(200)
      expect(pdf.headers['content-type']).toContain('application/pdf')
    }
  })

  it('F2 — malformed ids return a uniform 400', async () => {
    const token = await tokenFor(seed.admin)
    for (const url of ['/api/users/not-an-id', '/api/students/zzz', '/api/users/%27%3B--']) {
      const res = await request(ctx.app).get(url).set(bearer(token))
      expect(res.status, url).toBe(400)
    }
    const pay = await request(ctx.app).post('/api/payments/abc/pay').set(bearer(token))
    expect(pay.status).toBe(400)
  })

  it('M6 — database errors are not echoed to the client', async () => {
    const { errorHandler } = await import('../src/middleware/errorHandler.js')
    const err = Object.assign(new Error('E11000 duplicate key error collection: future-kid.users'), {
      name: 'MongoServerError',
      code: 11000,
    })
    let status = 0
    let body: Record<string, unknown> = {}
    const res = {
      status(code: number) {
        status = code
        return this
      },
      json(payload: Record<string, unknown>) {
        body = payload
      },
    }
    errorHandler(err, {} as never, res as never, () => undefined)
    expect(status).toBe(500)
    expect(body.message).toBe('Internal server error')
    expect(JSON.stringify(body)).not.toContain('E11000')
    expect(body.correlationId).toBeTypeOf('string')
  })
})
