import { beforeAll, afterAll, describe, it, expect } from 'vitest'
import { withTenant } from '@fk/db'
import { blankServiceAgreement, type ServiceRequestDetail } from '@fk/shared'
import { seedFixture, adminCtx, type Fixture } from './fixture'
import { buildApp } from './helpers'
import { actor, type Actor } from './http'
let app: ReturnType<typeof buildApp>,
  fx: Fixture,
  other: Fixture,
  admin: Actor,
  teacher: Actor,
  manager: Actor,
  foreign: Actor,
  external: string,
  service: string,
  group: string,
  policy: string,
  policyVersion: string,
  today: string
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
  const learner = await admin
    .post('/learners', {
      name: 'متعلم طلب خدمة',
      dob: '2019-01-01',
      registrationBranchId: fx.id.a1,
    })
    .set('Idempotency-Key', crypto.randomUUID())
  expect(learner.status, JSON.stringify(learner.body)).toBe(201)
  external = learner.body.id
  service = (await admin.post('/services', { name: 'خدمة الطلبات' })).body.id
  group = (
    await admin.post(`/services/${service}/groups`, {
      name: 'مجموعة الطلب',
      branchId: fx.id.a1,
      deliveryMode: 'in_person',
    })
  ).body.id
  today = (
    await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query('SELECT app.organization_today()::text AS today'),
    )
  ).rows[0]!.today
  const created = await admin.post(`/services/${service}/policies`, {
    name: 'سياسة الطلب',
    category: 'registration',
    branchId: null,
    reason: 'تجهيز',
  })
  policy = created.body.policy.id
  const saved = await admin.put(
    `/services/${service}/policies/${policy}/versions/${created.body.version.id}`,
    {
      expectedRevision: created.body.version.revision,
      content: 'سياسة معتمدة للطلب',
      ownerUserId: fx.id.admin,
      effectiveFrom: today,
      reason: 'اكتمال',
      registrationRules: {
        schemaVersion: 1,
        groupSelection: 'family_choice',
        seatConfirmation: 'after_payment',
        learnerAccess: 'family_only',
      },
    },
  )
  const submitted = await admin.post(
    `/services/${service}/policies/${policy}/versions/${saved.body.id}/actions`,
    { action: 'submit', expectedRevision: saved.body.revision, reason: 'إرسال' },
  )
  const approved = await admin.post(
    `/services/${service}/policies/${policy}/versions/${saved.body.id}/actions`,
    { action: 'approve', expectedRevision: submitted.body.revision, reason: 'اعتماد' },
  )
  expect(approved.status, JSON.stringify(approved.body)).toBe(200)
  policyVersion = approved.body.id
})
afterAll(async () => app.close())
const base = () => `/learners/${external}/service-requests`
const create = (requestKey = crypto.randomUUID()) =>
  admin.post(base(), { requestKey, serviceId: service, branchId: fx.id.a1, reason: 'طلب خدمة' })
const draft = (d: ServiceRequestDetail) => ({
  expectedRevision: d.revision,
  groupId: group,
  policyId: policy,
  policyVersionId: policyVersion,
  levelName: 'المستوى الأول',
  startsOn: today,
  endsOn: null,
  agreement: {
    ...blankServiceAgreement(),
    billingModel: 'fixed_total',
    currency: 'EGP',
    amountMinor: 10000,
    paymentMode: 'full',
    terms: 'شروط مقترحة خاصة',
  },
  reason: 'حفظ اتفاق مقترح',
})
describe('independent service request drafts', () => {
  it('creates an external draft without nursery enrollment, invoice, payment or a claimed seat', async () => {
    const response = await create()
    expect(response.status, JSON.stringify(response.body)).toBe(201)
    expect(response.body.states).toEqual({
      registration: 'draft',
      seat: 'unreserved',
      payment: 'not_issued',
    })
    expect(response.body.current.agreement).toEqual(blankServiceAgreement())
    const rows = await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query(
        `SELECT (SELECT count(*) FROM students WHERE id=$1)::integer AS nursery,(SELECT count(*) FROM nursery_enrollments WHERE learner_id=$1)::integer AS enrollments,(SELECT count(*) FROM invoices WHERE student_id=$1)::integer AS invoices,(SELECT count(*) FROM payments WHERE student_id=$1)::integer AS payments`,
        [external],
      ),
    )
    expect(rows.rows[0]).toEqual({ nursery: 0, enrollments: 0, invoices: 0, payments: 0 })
  })
  it('replays the same creation key atomically and rejects changed payloads', async () => {
    const key = crypto.randomUUID(),
      results = await Promise.all([create(key), create(key)])
    expect(results.map((r) => r.status).sort()).toEqual([200, 201])
    expect(results[0]!.body.request.id).toBe(results[1]!.body.request.id)
    expect(
      (
        await admin.post(base(), {
          requestKey: key,
          serviceId: service,
          branchId: fx.id.a2,
          reason: 'طلب خدمة',
        })
      ).status,
    ).toBe(409)
  })
  it('captures a versioned price proposal and a trusted policy snapshot without confirming anything', async () => {
    const created = await create(),
      path = `${base()}/${created.body.request.id}`,
      saved = await admin.put(path, draft(created.body))
    expect(saved.status, JSON.stringify(saved.body)).toBe(200)
    expect(saved.body.revision).toBe('2')
    expect(saved.body.policyCurrent).toBe(true)
    expect(saved.body.agreementGaps).toEqual([])
    expect(saved.body.current.policySnapshot.content).toBe('سياسة معتمدة للطلب')
    const edited = await admin.put(path, {
      ...draft(saved.body),
      agreement: { ...draft(saved.body).agreement, amountMinor: 20000 },
    })
    expect(edited.status).toBe(200)
    expect(edited.body.history.find((v: { revision: string }) => v.revision === '2')).toEqual(
      saved.body.current,
    )
    expect(edited.body.states).toEqual(created.body.states)
  })
  it('keeps both concurrent editors safe and binds historical cursors to the request and actor', async () => {
    const created = await create(),
      path = `${base()}/${created.body.request.id}`
    const results = await Promise.all([
      admin.put(path, draft(created.body)),
      admin.put(path, { ...draft(created.body), levelName: 'مسودة أخرى' }),
    ])
    expect(results.map((r) => r.status).sort()).toEqual([200, 409])
    const page = await admin.get(`${path}?limit=1`)
    expect(page.body.history).toHaveLength(1)
    expect(page.body.nextCursor).toBeTruthy()
    const old = await admin.get(
      `${path}?limit=1&cursor=${encodeURIComponent(page.body.nextCursor)}`,
    )
    expect(old.body.history[0].revision).toBe('1')
    expect(old.body.current.revision).toBe('2')
    const second = await create()
    expect(
      (
        await admin.get(
          `${base()}/${second.body.request.id}?cursor=${encodeURIComponent(page.body.nextCursor)}`,
        )
      ).status,
    ).toBe(409)
  })
  it('rolls back groups or policies from a different branch and service', async () => {
    const created = await create(),
      path = `${base()}/${created.body.request.id}`
    const wrongGroup = (
      await admin.post(`/services/${service}/groups`, {
        name: 'فرع آخر',
        branchId: fx.id.a2,
        deliveryMode: 'online',
      })
    ).body.id
    expect((await admin.put(path, { ...draft(created.body), groupId: wrongGroup })).status).toBe(
      422,
    )
    const otherService = (await admin.post('/services', { name: 'خدمة مختلفة' })).body.id
    const otherPolicy = await admin.post(`/services/${otherService}/policies`, {
      name: 'سياسة أخرى',
      category: 'registration',
      branchId: null,
      reason: 'تجهيز',
    })
    expect(
      (
        await admin.put(path, {
          ...draft(created.body),
          policyId: otherPolicy.body.policy.id,
          policyVersionId: otherPolicy.body.version.id,
        })
      ).status,
    ).toBe(422)
    expect((await admin.get(path)).body.revision).toBe('1')
  })
  it('denies unauthorized roles and other tenants even with known learner and request IDs', async () => {
    const created = await create(),
      path = `${base()}/${created.body.request.id}`
    for (const user of [teacher, manager]) {
      expect((await user.get(base())).status).toBe(403)
      expect((await user.get(path)).status).toBe(403)
      expect((await user.put(path, draft(created.body))).status).toBe(403)
    }
    expect((await foreign.get(path)).status).toBe(404)
  })
  it('accepts incomplete installment proposals but rejects forged payment or approval fields', async () => {
    const created = await create(),
      path = `${base()}/${created.body.request.id}`
    expect(
      (await admin.put(path, { ...draft(created.body), states: { payment: 'paid' } })).status,
    ).toBe(400)
    const saved = await admin.put(path, {
      ...draft(created.body),
      agreement: {
        ...draft(created.body).agreement,
        paymentMode: 'installments',
        installments: [{ dueOn: today, amountMinor: 5000 }],
      },
    })
    expect(saved.status).toBe(200)
    expect(saved.body.agreementGaps).toContain('installmentTotal')
    expect(saved.body.states.payment).toBe('not_issued')
    expect(
      (
        await admin.put(path, {
          ...draft(saved.body),
          agreement: { ...blankServiceAgreement(), amountMinor: -1 },
        })
      ).status,
    ).toBe(400)
  })
  it('keeps private proposals out of the audit payload and rejects incomplete confirmation', async () => {
    const created = await create(),
      path = `${base()}/${created.body.request.id}`,
      saved = await admin.put(path, draft(created.body))
    expect(saved.status).toBe(200)
    const audits = await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query(
        "SELECT after_data FROM audit_logs WHERE entity_id=$1 AND action='service_request.draft_saved'",
        [created.body.request.id],
      ),
    )
    expect(JSON.stringify(audits.rows)).not.toContain('شروط مقترحة خاصة')
    expect(audits.rows[0]!.after_data.draftDigest).toMatch(/^[0-9a-f]{64}$/)
    expect((await admin.post(`${path}/confirm`, {})).status).toBe(400)
    expect(
      (
        await admin.post(`${path}/confirm`, {
          expectedRevision: saved.body.revision,
          reason: 'طلب غير جاهز',
        })
      ).status,
    ).toBe(409)
  })
})
