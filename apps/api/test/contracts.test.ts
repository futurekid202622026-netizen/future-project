import { withTenant } from '@fk/db'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { adminCtx, seedFixture, type Fixture } from './fixture'
import { buildApp } from './helpers'
import { actor, type Actor } from './http'

let app: ReturnType<typeof buildApp>
let fx: Fixture
let other: Fixture
let admin: Actor
let manager: Actor
let manager2: Actor
let teacher: Actor
let accountant: Actor
let foreignAdmin: Actor
let studentId: string

let seq = 0
const phone = () => `010${String(6_000_000 + Math.floor(Math.random() * 3_000_000))}${seq++ % 10}`

async function newChild(name: string) {
  const res = await admin.post('/students', {
    branchId: fx.id.a1,
    name,
    dob: '2022-05-01',
    address: 'شارع النيل، المعادي',
    guardians: [
      {
        name: 'محمد أحمد',
        phone: phone(),
        relation: 'father',
        job: 'مهندس',
        nationalId: '29001011234567',
      },
      { name: 'منى السيد', phone: phone(), relation: 'mother' },
    ],
    health: { diseases: 'ربو', allergies: 'فول سوداني', notes: '' },
    enrollment: { consent: true, feeCycle: 'monthly', shift: 'morning', monthlyFeeMinor: 150_000 },
    pickups: [{ name: 'العم سامي', relation: 'عم' }],
  })
  expect(res.status, JSON.stringify(res.body)).toBe(201)
  return res.body.id as string
}

const tokenOf = (url: string) => url.split('/').pop()!
const publicPath = (url: string) => new URL(url).pathname

beforeAll(async () => {
  app = buildApp()
  const owner = process.env.TEST_MIGRATION_DATABASE_URL!
  fx = await seedFixture(app.db, owner)
  other = await seedFixture(app.db, owner)
  admin = await actor(app, fx.id.admin!)
  manager = await actor(app, fx.id.m1!)
  manager2 = await actor(app, fx.id.m2!)
  teacher = await actor(app, fx.id.t1!)
  accountant = await actor(app, fx.id.acc1!)
  foreignAdmin = await actor(app, other.id.admin!)
  studentId = await newChild('ليلى أحمد')
})
afterAll(async () => {
  await app.close()
})

describe('the enrollment contract', () => {
  it('managers download it as a PDF; the download is audited', async () => {
    const res = await manager
      .get(`/students/${studentId}/application.pdf`)
      .buffer(true)
      .parse(binary)
    expect(res.status).toBe(200)
    expect(res.headers['content-type']).toBe('application/pdf')
    expect(res.headers['cache-control']).toBe('private, no-store')
    expect(res.body.subarray(0, 5).toString()).toBe('%PDF-')
    expect(res.body.length).toBeGreaterThan(5_000) // Arabic font embedded
    const logged = await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query(
        "SELECT 1 FROM audit_logs WHERE action = 'student.contract_download' AND entity_id = $1",
        [studentId],
      ),
    )
    expect(logged.rowCount).toBe(1)
  })

  it('is closed to teachers, accountants, other branches and other organizations', async () => {
    expect((await teacher.get(`/students/${studentId}/application.pdf`)).status).toBe(403)
    expect((await accountant.get(`/students/${studentId}/application.pdf`)).status).toBe(403)
    expect((await manager2.get(`/students/${studentId}/application.pdf`)).status).toBe(404)
    expect((await foreignAdmin.get(`/students/${studentId}/application.pdf`)).status).toBe(404)
  })
})

describe('share links (finding H2)', () => {
  it('open one contract without an account, and only that', async () => {
    const created = await manager.post(`/students/${studentId}/share-links`, { ttlDays: 3 })
    expect(created.status, JSON.stringify(created.body)).toBe(201)
    expect(created.headers['cache-control']).toBe('no-store')
    expect(created.body.url).toMatch(/\/api\/public\/contracts\/[A-Za-z0-9_-]{43}$/)
    const expiresIn = new Date(created.body.expiresAt).getTime() - Date.now()
    expect(expiresIn).toBeGreaterThan(2.9 * 86_400_000)
    expect(expiresIn).toBeLessThan(3.1 * 86_400_000)

    const open = await request(app.app).get(publicPath(created.body.url)).buffer(true).parse(binary)
    expect(open.status).toBe(200)
    expect(open.headers['content-type']).toBe('application/pdf')
    expect(open.headers['x-robots-tag']).toContain('noindex')
    expect(open.headers['set-cookie']).toBeUndefined()
    expect(open.body.subarray(0, 5).toString()).toBe('%PDF-')

    const listed = await manager.get(`/students/${studentId}/share-links`)
    expect(listed.body.items[0]).toMatchObject({
      id: created.body.id,
      accessCount: 1,
      revokedAt: null,
    })
    expect(JSON.stringify(listed.body)).not.toContain(tokenOf(created.body.url))
  })

  it('are stored only as hashes', async () => {
    const created = await manager.post(`/students/${studentId}/share-links`, {})
    const token = tokenOf(created.body.url)
    const rows = await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query<{ token_hash: string }>('SELECT token_hash FROM share_links WHERE id = $1', [
        created.body.id,
      ]),
    )
    expect(rows.rows[0]!.token_hash).toMatch(/^[a-f0-9]{64}$/)
    expect(rows.rows[0]!.token_hash).not.toContain(token)
  })

  it('answer 404 for anything that is not a live link: unknown, malformed, expired, revoked', async () => {
    const created = await manager.post(`/students/${studentId}/share-links`, {})
    const path = publicPath(created.body.url)
    expect((await request(app.app).get('/api/public/contracts/' + 'A'.repeat(43))).status).toBe(404)
    expect((await request(app.app).get('/api/public/contracts/short')).status).toBe(404)
    expect((await request(app.app).get(`/api/public/contracts/${studentId}`)).status).toBe(404) // a student id is not a key
    expect((await request(app.app).get(path)).status).toBe(200)

    await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query(
        "UPDATE share_links SET expires_at = now() - interval '1 minute', created_at = created_at - interval '2 days' WHERE id = $1",
        [created.body.id],
      ),
    )
    expect((await request(app.app).get(path)).status).toBe(404)

    const second = await manager.post(`/students/${studentId}/share-links`, {})
    expect((await request(app.app).get(publicPath(second.body.url))).status).toBe(200)
    expect((await manager.delete(`/share-links/${second.body.id}`)).status).toBe(204)
    expect((await request(app.app).get(publicPath(second.body.url))).status).toBe(404)
    expect((await manager.delete(`/share-links/${second.body.id}`)).status).toBe(404)
  })

  it('are revoked automatically when the child withdraws, and cannot be made for a withdrawn child', async () => {
    const child = await newChild('Soon leaving')
    const link = await manager.post(`/students/${child}/share-links`, {})
    expect((await request(app.app).get(publicPath(link.body.url))).status).toBe(200)
    await manager.post(`/students/${child}/status`, { status: 'withdrawn', reason: 'moved' })
    expect((await request(app.app).get(publicPath(link.body.url))).status).toBe(404)
    const listed = await manager.get(`/students/${child}/share-links`)
    expect(listed.body.items[0].revokedReason).toBe('student withdrawn')
    expect((await manager.post(`/students/${child}/share-links`, {})).status).toBe(409)
  })

  it('can only be made and revoked by the managers of that child', async () => {
    expect((await teacher.post(`/students/${studentId}/share-links`, {})).status).toBe(403)
    expect((await accountant.post(`/students/${studentId}/share-links`, {})).status).toBe(403)
    expect((await manager2.post(`/students/${studentId}/share-links`, {})).status).toBe(404)
    expect((await foreignAdmin.post(`/students/${studentId}/share-links`, {})).status).toBe(404)
    const link = await manager.post(`/students/${studentId}/share-links`, {})
    expect((await manager2.delete(`/share-links/${link.body.id}`)).status).toBe(404)
    expect((await teacher.delete(`/share-links/${link.body.id}`)).status).toBe(403)
    expect((await manager.post(`/students/${studentId}/share-links`, { ttlDays: 90 })).status).toBe(
      400,
    )
    expect((await manager.post(`/students/${studentId}/share-links`, { ttlDays: 0 })).status).toBe(
      400,
    )
    expect((await manager2.get(`/students/${studentId}/share-links`)).status).toBe(404)
  })

  it('every use is audited with the address it came from, and guessing is rate limited', async () => {
    const link = await manager.post(`/students/${studentId}/share-links`, {})
    await request(app.app).get(publicPath(link.body.url)).set('X-Forwarded-For', '203.0.113.9')
    const logged = await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query<{ ip: string }>(
        "SELECT host(ip) AS ip FROM audit_logs WHERE action = 'share_link.access' ORDER BY at DESC LIMIT 1",
      ),
    )
    expect(logged.rows[0]!.ip).toBe('203.0.113.9')

    let last = 0
    for (let attempt = 0; attempt < 32; attempt += 1) {
      last = (
        await request(app.app)
          .get('/api/public/contracts/' + 'B'.repeat(43))
          .set('X-Forwarded-For', '203.0.113.77')
      ).status
    }
    expect(last).toBe(429)
  })
})

function binary(res: request.Response, callback: (err: Error | null, body: Buffer) => void) {
  const chunks: Buffer[] = []
  res.on('data', (chunk: Buffer) => chunks.push(chunk))
  res.on('end', () => callback(null, Buffer.concat(chunks)))
}
