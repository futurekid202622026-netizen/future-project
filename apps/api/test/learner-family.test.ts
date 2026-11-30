import { beforeAll, afterAll, describe, it, expect } from 'vitest'
import { withTenant } from '@fk/db'
import { seedFixture, adminCtx, type Fixture } from './fixture'
import { buildApp } from './helpers'
import { actor, type Actor } from './http'
let app: ReturnType<typeof buildApp>,
  fx: Fixture,
  other: Fixture,
  admin: Actor,
  parent: Actor,
  teacher: Actor,
  manager: Actor,
  foreign: Actor,
  service: string,
  today: string,
  tomorrow: string,
  guardian: string,
  external: string
beforeAll(async () => {
  app = buildApp()
  fx = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  other = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  ;[admin, teacher, manager, foreign] = await Promise.all([
    actor(app, fx.id.admin!),
    actor(app, fx.id.t1!),
    actor(app, fx.id.m1!),
    actor(app, other.id.admin!),
  ])
  service = (await admin.post('/services', { name: 'خدمة حقوق الأسرة' })).body.id
  ;({ today, tomorrow } = await withTenant(
    app.db,
    adminCtx(fx.org),
    async (tx) =>
      (
        await tx.query<{ today: string; tomorrow: string }>(
          'SELECT app.organization_today()::text AS today,(app.organization_today()+1)::text AS tomorrow',
        )
      ).rows[0]!,
  ))
  const learner = await admin
    .post('/learners', {
      name: 'متعلم مستقل للأسرة',
      dob: '2019-01-01',
      registrationBranchId: fx.id.a1,
    })
    .set('Idempotency-Key', crypto.randomUUID())
  expect(learner.status, JSON.stringify(learner.body)).toBe(201)
  external = learner.body.id
  const nursery = await admin.post('/students', {
    name: 'طفل الحضانة',
    dob: '2022-01-01',
    branchId: fx.id.a1,
    guardians: [
      { name: 'الوالدة المشتركة', phone: '01077889900', relation: 'mother', isPrimary: true },
    ],
    enrollment: { consent: true },
  })
  expect(nursery.status, JSON.stringify(nursery.body)).toBe(201)
  fx.id.s1 = nursery.body.id
  guardian = nursery.body.guardians[0].id
  const account = await admin.post(`/students/${fx.id.s1}/parent-account`, { guardianId: guardian })
  expect([200, 201]).toContain(account.status)
  const parentId = await withTenant(
    app.db,
    adminCtx(fx.org),
    async (tx) =>
      (await tx.query<{ user_id: string }>('SELECT user_id FROM guardians WHERE id=$1', [guardian]))
        .rows[0]!.user_id,
  )
  parent = await actor(app, parentId)
  other.id.g1 = (
    await foreign.post('/family/guardians', {
      name: 'ولي أمر مؤسسة أخرى',
      phone: '01077889900',
      email: null,
      reason: 'اختبار العزل',
    })
  ).body.id
})
afterAll(async () => app.close())
const base = (learner = external, g = guardian) => `/learners/${learner}/family/${g}`
const scope = () => ({
  serviceId: service,
  branchId: fx.id.a1,
  education: true,
  attendance: false,
  meetings: false,
  finance: false,
  health: false,
  submitWork: false,
  pickup: false,
})
const body = (revision = '0') => ({
  expectedRevision: revision,
  relation: 'mother',
  active: true,
  validFrom: today,
  validUntil: null,
  reason: 'تحقق إداري من العلاقة',
  scopes: [scope()],
})
describe('independent learner family API', () => {
  it('creates a contact without an account and refuses a duplicate phone instead of linking automatically', async () => {
    const payload = {
      name: 'ولي أمر مستقل',
      phone: '01011223344',
      email: null,
      reason: 'تسجيل جهة اتصال',
    }
    const response = await admin.post('/family/guardians', payload)
    expect(response.status).toBe(201)
    expect(response.body).toMatchObject({
      name: payload.name,
      phone: '+201011223344',
      hasAccount: false,
    })
    expect((await admin.post('/family/guardians', payload)).status).toBe(409)
    const found = await admin.get('/family/guardians').query({ q: payload.name })
    expect(found.status).toBe(200)
    expect(found.body.items.map((g: { id: string }) => g.id)).toContain(response.body.id)
    expect((await admin.get(`/learners/${external}/family`)).body.items).toEqual([])
  })
  it('creates a scoped link for an external learner without creating a nursery enrollment or widening the parent portal', async () => {
    const portalBefore = (await parent.get('/portal/children')).body
    const response = await admin.put(base(), body())
    expect(response.status, JSON.stringify(response.body)).toBe(200)
    expect(response.body).toMatchObject({
      revision: '1',
      linkInEffect: true,
      current: { relation: 'mother', scopes: [scope()] },
    })
    expect((await parent.get('/portal/children')).body).toEqual(portalBefore)
    expect((await admin.get(`/learners/${external}`)).body.nurseryEnrollment).toBeNull()
    expect((await admin.get(`/learners/${external}/family`)).body.items[0]).toMatchObject({
      id: guardian,
      revision: '1',
    })
  })
  it('replaces rights with future, expired, empty and revoked versions without reviving older grants', async () => {
    let response = await admin.put(base(), { ...body('1'), validFrom: tomorrow })
    expect(response.status).toBe(200)
    expect(response.body.linkInEffect).toBe(false)
    response = await admin.put(base(), {
      ...body('2'),
      validFrom: '2020-01-01',
      validUntil: '2020-01-02',
    })
    expect(response.body.linkInEffect).toBe(false)
    response = await admin.put(base(), { ...body('3'), scopes: [] })
    expect(response.body.current.scopes).toEqual([])
    response = await admin.put(base(), { ...body('4'), active: false, scopes: [] })
    expect(response.body).toMatchObject({
      revision: '5',
      linkInEffect: false,
      current: { active: false, scopes: [] },
    })
    expect(response.body.history).toHaveLength(5)
  })
  it('serializes concurrent saves and keeps append-only snapshots', async () => {
    const results = await Promise.all([
      admin.put(base(), body('5')),
      admin.put(base(), { ...body('5'), reason: 'طلب متزامن' }),
    ])
    expect(results.map((r) => r.status).sort()).toEqual([200, 409])
    const current = await admin.get(base())
    expect(current.body.revision).toBe('6')
    expect(current.body.history).toHaveLength(6)
  })
  it('denies all configuration endpoints to staff and parents and foreign identities stay hidden', async () => {
    for (const user of [teacher, manager, parent]) {
      expect((await user.get('/family/guardians')).status).toBe(403)
      expect((await user.get(base())).status).toBe(403)
      expect((await user.put(base(), body('6'))).status).toBe(403)
    }
    expect((await foreign.get(base())).status).toBe(404)
    expect((await admin.put(base(external, other.id.g1), body())).status).toBe(404)
  })
  it('rolls back the whole revision for an invalid scope and refuses unsupported rights', async () => {
    expect(
      (
        await admin.put(base(), {
          ...body('6'),
          scopes: [{ ...scope(), serviceId: other.id.admin }],
        })
      ).status,
    ).toBe(422)
    expect((await admin.get(base())).body.revision).toBe('6')
    expect(
      (await admin.put(base(), { ...body('6'), scopes: [{ ...scope(), finance: true }] })).status,
    ).toBe(400)
  })
  it('binds history cursors to the actor and pair and keeps contact details out of audit metadata', async () => {
    const response = await admin.get(base()).query({ limit: 2 })
    expect(response.body.history).toHaveLength(2)
    expect(response.body.nextCursor).toBeTruthy()
    expect(response.headers['cache-control']).toBe('private, no-store')
    const older = await admin.get(base()).query({ limit: 2, cursor: response.body.nextCursor })
    expect(older.body.history[0].revision).toBe('4')
    expect(
      (await admin.get(base(fx.id.s1!)).query({ cursor: response.body.nextCursor })).status,
    ).toBe(409)
    const audit = await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query(
        "SELECT after_data FROM audit_logs WHERE entity_id=$1 AND action='learner.family.configure'",
        [external],
      ),
    )
    expect(JSON.stringify(audit.rows)).not.toContain('phone')
    expect(JSON.stringify(audit.rows)).not.toContain('education')
  })
  it('rejects an out-of-range history revision before reaching PostgreSQL', async () => {
    const response = await admin.get(base()).query({ limit: 2 })
    const cursor = JSON.parse(Buffer.from(response.body.nextCursor, 'base64url').toString('utf8'))
    cursor.revision = '9223372036854775808'
    const invalid = Buffer.from(JSON.stringify(cursor)).toString('base64url')
    expect((await admin.get(base()).query({ cursor: invalid })).status).toBe(400)
  })
})
