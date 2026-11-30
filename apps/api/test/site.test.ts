import { withTenant } from '@fk/db'
import { CSRF_HEADER, CSRF_VALUE, DEFAULT_SITE_SETTINGS } from '@fk/shared'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { adminCtx, seedFixture, type Fixture } from './fixture'
import { buildApp } from './helpers'
import { actor, type Actor } from './http'

let app: ReturnType<typeof buildApp>
let fx: Fixture
let other: Fixture
let admin: Actor
let foreign: Actor
let staff: Actor[]
let requestNumber = 0
const content = {
  kind: 'article',
  slug: 'reading-together',
  ar: { title: 'القراءة', summary: 'وقت القصة', body: 'اقرأ مع طفلك.' },
  en: { title: 'Reading', summary: 'Story time', body: 'Read with your child.' },
  published: false,
}
const submit = (body: unknown, ip = `198.51.100.${++requestNumber}`) =>
  request(app.app)
    .post('/api/public/enquiries')
    .set(CSRF_HEADER, CSRF_VALUE)
    .set('X-Forwarded-For', ip)
    .send(body as object)

beforeAll(async () => {
  app = buildApp()
  const owner = process.env.TEST_MIGRATION_DATABASE_URL!
  fx = await seedFixture(app.db, owner)
  other = await seedFixture(app.db, owner)
  app.config.PUBLIC_ORGANIZATION_ID = fx.org
  admin = await actor(app, fx.id.admin!)
  foreign = await actor(app, other.id.admin!)
  staff = await Promise.all(['m1', 't1', 'acc1'].map((key) => actor(app, fx.id[key]!)))
  const parent = await withTenant(
    app.db,
    adminCtx(fx.org),
    async (tx) =>
      (
        await tx.query<{ id: string }>(
          "INSERT INTO users (organization_id,role,name,email) VALUES ($1,'parent','Parent',$2) RETURNING id",
          [fx.org, fx.email('parent')],
        )
      ).rows[0]!.id,
  )
  staff.push(await actor(app, parent))
})
afterAll(async () => {
  await app.close()
})

describe('public website and administrator CMS', () => {
  it('publishes both languages, hides drafts and foreign content, and supports edits and removal', async () => {
    const created = await admin.post('/cms/content', content)
    expect(created.status, JSON.stringify(created.body)).toBe(201)
    const id = created.body.id
    expect((await request(app.app).get('/api/public/site')).body.content).toHaveLength(0)
    expect(
      (await request(app.app).get('/api/public/content/article/reading-together')).status,
    ).toBe(404)
    await foreign.post('/cms/content', { ...content, slug: 'foreign', published: true })
    const published = await admin.put(`/cms/content/${id}`, {
      ...content,
      published: true,
      imageUrl: '/media/hero.png',
    })
    expect(published.status).toBe(200)
    const site = await request(app.app).get('/api/public/site')
    expect(site.body.content).toHaveLength(1)
    expect(site.body.content[0]).toMatchObject({ id, ar: content.ar, en: content.en })
    expect(site.body.content[0]).not.toHaveProperty('organizationId')
    expect(
      (await request(app.app).get('/api/public/content/article/reading-together')).body.id,
    ).toBe(id)
    expect((await foreign.put(`/cms/content/${id}`, content)).status).toBe(404)
    expect(
      (await admin.post('/cms/content', { ...content, imageUrl: '/api/files/raw?t=secret' }))
        .status,
    ).toBe(400)
    expect((await admin.post('/cms/content', content)).status).toBe(409)
    expect((await admin.delete(`/cms/content/${id}`)).status).toBe(204)
    expect(
      (await request(app.app).get('/api/public/content/article/reading-together')).status,
    ).toBe(404)
  })

  it('limits content, settings and enquiries administration to super administrators', async () => {
    expect((await request(app.app).get('/api/cms/site')).status).toBe(401)
    for (const who of staff) {
      expect((await who.get('/cms/site')).status).toBe(403)
      expect((await who.post('/cms/content', content)).status).toBe(403)
      expect((await who.put('/cms/settings', DEFAULT_SITE_SETTINGS)).status).toBe(403)
      expect((await who.get('/cms/enquiries')).status).toBe(403)
    }
    const updated = await admin.put('/cms/settings', {
      ...DEFAULT_SITE_SETTINGS,
      email: 'office@school.test',
    })
    expect(updated.status).toBe(200)
    expect((await request(app.app).get('/api/public/site')).body.settings.email).toBe(
      'office@school.test',
    )
    expect((await foreign.get('/cms/site')).body.settings.email).toBeNull()
  })

  it('requires consent, persists requests and newsletter subscriptions, and never logs contact details in audits', async () => {
    const valid = {
      kind: 'contact',
      locale: 'en',
      name: 'Parent Example',
      email: 'parent@example.test',
      phone: '0106 284 7200',
      message: 'A visit please',
      consent: true,
    }
    expect((await submit({ ...valid, consent: false })).status).toBe(400)
    expect((await submit({ ...valid, branchId: other.id.a1 })).status).toBe(400)
    expect((await submit({ ...valid, organizationId: other.org })).status).toBe(400)
    expect((await submit(valid)).status).toBe(202)
    expect(
      (await submit({ kind: 'visit', name: 'Visit parent', phone: '01062847200', consent: true }))
        .status,
    ).toBe(202)
    for (let i = 0; i < 2; i++)
      expect(
        (await submit({ kind: 'newsletter', email: 'READER@example.test', consent: true })).status,
      ).toBe(202)
    const list = await admin.get('/cms/enquiries')
    expect(list.body.items).toHaveLength(3)
    const saved = list.body.items.find((row: { kind: string }) => row.kind === 'contact')
    expect(saved).toMatchObject({
      name: valid.name,
      phone: '+201062847200',
      status: 'new',
      locale: 'en',
    })
    expect(saved.consentAt).toBeTruthy()
    const changed = await admin.patch(`/cms/enquiries/${saved.id}`, { status: 'contacted' })
    expect(changed.body.status).toBe('contacted')
    expect((await foreign.patch(`/cms/enquiries/${saved.id}`, { status: 'closed' })).status).toBe(
      404,
    )
    expect((await foreign.get('/cms/enquiries')).body.items).toHaveLength(0)
    expect((await admin.get('/cms/enquiries?status=contacted')).body.items).toHaveLength(1)
    const first = await admin.get('/cms/enquiries?limit=1')
    const next = await admin.get(`/cms/enquiries?limit=1&cursor=${first.body.nextCursor}`)
    expect(next.body.items[0].id).not.toBe(first.body.items[0].id)
    const audits = await withTenant(
      app.db,
      adminCtx(fx.org),
      async (tx) => (await tx.query('SELECT before_data,after_data FROM audit_logs')).rows,
    )
    expect(JSON.stringify(audits)).not.toContain(valid.email)
    expect(JSON.stringify(audits)).not.toContain(valid.message)
  })

  it('acknowledges honeypot submissions without storing them; refuses cross-site forms', async () => {
    const before = (await admin.get('/cms/enquiries')).body.items.length
    expect((await submit({ kind: 'newsletter', consent: true, website: 'spam.test' })).status).toBe(
      202,
    )
    expect((await admin.get('/cms/enquiries')).body.items).toHaveLength(before)
    expect(
      (
        await request(app.app)
          .post('/api/public/enquiries')
          .send({ kind: 'newsletter', email: 'x@y.test', consent: true })
      ).status,
    ).toBe(403)
    expect(
      (
        await request(app.app)
          .post('/api/public/enquiries')
          .set(CSRF_HEADER, CSRF_VALUE)
          .set('Origin', 'https://foreign.test')
          .send({ kind: 'newsletter', email: 'x@y.test', consent: true })
      ).status,
    ).toBe(403)
  })

  it('limits anonymous submissions per address and fails closed when Redis is unavailable', async () => {
    for (let i = 0; i < 10; i++)
      expect(
        (
          await submit(
            { kind: 'newsletter', email: 'limited@example.test', consent: true },
            '203.0.113.90',
          )
        ).status,
      ).toBe(202)
    const limited = await submit(
      { kind: 'newsletter', email: 'limited@example.test', consent: true },
      '203.0.113.90',
    )
    expect(limited.status).toBe(429)
    expect(limited.headers['retry-after']).toBeTruthy()
    const failure = vi.spyOn(app.redis, 'eval').mockRejectedValueOnce(new Error('offline'))
    try {
      expect(
        (await submit({ kind: 'newsletter', email: 'unavailable@example.test', consent: true }))
          .status,
      ).toBe(503)
    } finally {
      failure.mockRestore()
    }
    expect(
      (await admin.get('/cms/enquiries?kind=newsletter')).body.items.some(
        (row: { email: string }) => row.email === 'unavailable@example.test',
      ),
    ).toBe(false)
  })

  it('keeps consent policy pages available and prevents custom pages shadowing application routes', async () => {
    const policy = { ...content, kind: 'page', slug: 'privacy', published: true }
    const created = await admin.post('/cms/content', policy)
    expect(created.status).toBe(201)
    expect(
      (await admin.put(`/cms/content/${created.body.id}`, { ...policy, published: false })).status,
    ).toBe(409)
    expect(
      (await admin.put(`/cms/content/${created.body.id}`, { ...policy, slug: 'new-privacy' }))
        .status,
    ).toBe(409)
    expect((await admin.delete(`/cms/content/${created.body.id}`)).status).toBe(409)
    expect((await admin.post('/cms/content', { ...policy, slug: 'login' })).status).toBe(400)
    expect((await request(app.app).get('/api/public/content/page/privacy')).status).toBe(200)
  })
})
