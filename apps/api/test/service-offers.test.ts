import { beforeAll, afterAll, describe, it, expect } from 'vitest'
import {
  blankServiceOffer,
  serviceOfferAgreement,
  type ServiceOfferVersion,
  type ServiceRequestDetail,
} from '@fk/shared'
import { seedFixture, adminCtx, type Fixture } from './fixture'
import { withTenant } from '@fk/db'
import { buildApp } from './helpers'
import { actor, type Actor } from './http'
let app: ReturnType<typeof buildApp>,
  fx: Fixture,
  admin: Actor,
  teacher: Actor,
  foreign: Actor,
  service: string,
  policy: string,
  policyVersion: string,
  today: string,
  learner: string
beforeAll(async () => {
  app = buildApp()
  fx = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  const other = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  ;[admin, teacher, foreign] = await Promise.all([
    actor(app, fx.id.admin!),
    actor(app, fx.id.t1!),
    actor(app, other.id.admin!),
  ])
  service = (await admin.post('/services', { name: 'خدمة خطط' })).body.id
  learner = (
    await admin
      .post('/learners', { name: 'متعلم خطة', dob: '2019-01-01', registrationBranchId: fx.id.a1 })
      .set('Idempotency-Key', crypto.randomUUID())
  ).body.id
  const p = await admin.post(`/services/${service}/policies`, {
    name: 'سياسة الخطط',
    category: 'registration',
    branchId: null,
    reason: 'تجهيز',
  })
  policy = p.body.policy.id
  policyVersion = p.body.version.id
  const path = `/services/${service}/policies/${policy}`
  today = (await admin.get(path)).body.today
  let v = (
    await admin.put(`${path}/versions/${policyVersion}`, {
      content: 'قواعد معتمدة',
      ownerUserId: fx.id.admin,
      effectiveFrom: today,
      registrationRules: {
        schemaVersion: 1,
        groupSelection: 'family_choice',
        seatConfirmation: 'after_payment',
        learnerAccess: 'family_only',
      },
      reason: 'اكتمال',
      expectedRevision: '1',
    })
  ).body
  for (const action of ['submit', 'approve']) {
    const r = await admin.post(`${path}/versions/${policyVersion}/actions`, {
      action,
      reason: 'مراجعة',
      expectedRevision: v.revision,
    })
    expect(r.status, JSON.stringify(r.body)).toBe(200)
    v = r.body
  }
})
afterAll(async () => app.close())
async function create() {
  const group = (
    await admin.post(`/services/${service}/groups`, {
      name: `مجموعة ${crypto.randomUUID()}`,
      branchId: fx.id.a1,
      deliveryMode: 'in_person',
    })
  ).body.id
  const base = `/services/${service}/groups/${group}/offer`,
    r = await admin.post(base, { name: 'خطة', reason: 'تجهيز' })
  expect(r.status, JSON.stringify(r.body)).toBe(201)
  return { base, group, v: r.body.version as ServiceOfferVersion }
}
const definition = () => ({
  ...blankServiceOffer(),
  levelName: 'تمهيدي',
  startsOn: today,
  endsOn: today,
  ageOn: today,
  minAgeMonths: 0,
  ageMaxMode: 'unbounded' as const,
  capacity: 5,
  paymentOptions: 'full_or_installments' as const,
  agreement: {
    ...blankServiceOffer().agreement,
    billingModel: 'fixed_total' as const,
    currency: 'EGP',
    amountMinor: 10000,
    paymentMode: 'installments' as const,
    installments: [
      { dueOn: today, amountMinor: 3000 },
      { dueOn: today, amountMinor: 7000 },
    ],
    terms: 'شروط خطة خاصة',
  },
})
const save = (base: string, v: ServiceOfferVersion, overrides: Record<string, unknown> = {}) =>
  admin.put(`${base}/versions/${v.id}`, {
    expectedRevision: v.revision,
    definition: definition(),
    policyId: policy,
    policyVersionId: policyVersion,
    effectiveFrom: today,
    reason: 'اكتمال الخطة',
    ...overrides,
  })
async function approve(
  base: string,
  v: ServiceOfferVersion,
  overrides: Record<string, unknown> = {},
) {
  let r = await save(base, v, overrides)
  expect(r.status, JSON.stringify(r.body)).toBe(200)
  for (const action of ['submit', 'approve']) {
    r = await admin.post(`${base}/versions/${v.id}/actions`, {
      action,
      reason: 'اعتماد',
      expectedRevision: r.body.revision,
    })
    expect(r.status, JSON.stringify(r.body)).toBe(200)
  }
  return r.body as ServiceOfferVersion
}
async function request(group: string, v: ServiceOfferVersion) {
  const r = await admin.post(`/learners/${learner}/service-requests`, {
    requestKey: crypto.randomUUID(),
    serviceId: service,
    branchId: fx.id.a1,
    reason: 'طلب خطة',
  })
  const body = {
    expectedRevision: r.body.revision,
    groupId: group,
    policyId: policy,
    policyVersionId: policyVersion,
    offerVersionId: v.id,
    levelName: v.definition.levelName,
    startsOn: today,
    endsOn: today,
    agreement: serviceOfferAgreement(v.definition, 'full'),
    reason: 'اختيار الخطة',
  }
  return { path: `/learners/${learner}/service-requests/${r.body.request.id}`, body }
}
describe('versioned group commercial plans', () => {
  it('exposes an empty group configuration without defaults and prevents duplicate plans', async () => {
    const { base, v } = await create()
    const d = await admin.get(base)
    expect(d.headers['cache-control']).toContain('no-store')
    expect(d.body.versions[0].definition).toEqual(blankServiceOffer())
    expect(d.body.effectiveVersion).toBeNull()
    expect((await admin.post(base, { name: 'مكرر', reason: 'تكرار' })).status).toBe(409)
    expect(
      (
        await admin.post(`${base}/versions/${v.id}/actions`, {
          action: 'submit',
          reason: 'ناقص',
          expectedRevision: v.revision,
        })
      ).status,
    ).toBe(422)
  })
  it('handles concurrent editors and does not let an action edit content or force approval', async () => {
    const { base, v } = await create(),
      results = await Promise.all([save(base, v), save(base, v)])
    expect(results.map((r) => r.status).sort()).toEqual([200, 409])
    const saved = results.find((r) => r.status === 200)!.body
    expect(
      (
        await admin.post(`${base}/versions/${v.id}/actions`, {
          action: 'approve',
          reason: 'تجاوز',
          expectedRevision: saved.revision,
        })
      ).status,
    ).toBe(409)
    expect(
      (
        await admin.post(`${base}/versions/${v.id}/actions`, {
          action: 'submit',
          reason: 'تعديل خفي',
          expectedRevision: saved.revision,
          definition: definition(),
        })
      ).status,
    ).toBe(400)
    const submitted = await admin.post(`${base}/versions/${v.id}/actions`, {
      action: 'submit',
      reason: 'إرسال',
      expectedRevision: saved.revision,
    })
    expect((await save(base, submitted.body)).status).toBe(409)
  })
  it('keeps current approval visible while a future approval exists and binds history cursors', async () => {
    const { base, v } = await create(),
      first = await approve(base, v)
    const next = (
      await admin.post(`${base}/versions`, { expectedLatestVersion: 1, reason: 'نسخة جديدة' })
    ).body as ServiceOfferVersion
    expect(next.effectiveFrom).toBeNull()
    const tomorrow = new Date(Date.parse(`${today}T12:00:00Z`) + 86400000)
      .toISOString()
      .slice(0, 10)
    await approve(base, next, { effectiveFrom: tomorrow })
    const d = await admin.get(`${base}?limit=1`)
    expect(d.body.effectiveVersion.id).toBe(first.id)
    expect(d.body.nextCursor).toBeTruthy()
    const older = await admin.get(`${base}?limit=1&cursor=${encodeURIComponent(d.body.nextCursor)}`)
    expect(older.body.versions[0].id).toBe(first.id)
    expect(older.body.effectiveVersion.id).toBe(first.id)
    const other = await create()
    expect(
      (await admin.get(`${other.base}?cursor=${encodeURIComponent(d.body.nextCursor)}`)).status,
    ).toBe(409)
  })
  it('denies staff and other tenants before returning financial configuration', async () => {
    const { base, v } = await create()
    expect((await teacher.get(base)).status).toBe(403)
    expect((await teacher.put(`${base}/versions/${v.id}`, {})).status).toBe(403)
    expect((await foreign.get(base)).status).toBe(404)
  })
  it('requires organization currency, complete payments and a matching registration policy', async () => {
    const { base, v } = await create()
    const bad = await save(base, v, {
      definition: { ...definition(), agreement: { ...definition().agreement, currency: 'USD' } },
    })
    expect(bad.status).toBe(200)
    expect(
      (
        await admin.post(`${base}/versions/${v.id}/actions`, {
          action: 'submit',
          expectedRevision: bad.body.revision,
          reason: 'عملة',
        })
      ).status,
    ).toBe(422)
    const incomplete = await save(base, bad.body, {
      definition: {
        ...definition(),
        agreement: { ...definition().agreement, installments: [{ dueOn: today, amountMinor: 1 }] },
      },
    })
    expect(incomplete.status).toBe(200)
    expect(
      (
        await admin.post(`${base}/versions/${v.id}/actions`, {
          action: 'submit',
          expectedRevision: incomplete.body.revision,
          reason: 'دفعات',
        })
      ).status,
    ).toBe(422)
  })
  it('pins approved prices and eligibility while keeping seat and payment independent', async () => {
    const { base, group, v } = await create(),
      approved = await approve(base, v),
      r = await request(group, approved)
    const saved = await admin.put(r.path, r.body)
    expect(saved.status, JSON.stringify(saved.body)).toBe(200)
    const d = saved.body as ServiceRequestDetail
    expect(d.current.offerSnapshot?.versionId).toBe(v.id)
    expect(d.offerEvaluation).toMatchObject({
      current: true,
      ageEligible: true,
      periodEligible: true,
      capacity: 5,
      capacityAllocated: false,
    })
    expect(d.states).toEqual({ registration: 'draft', seat: 'unreserved', payment: 'not_issued' })
    expect(
      (
        await admin.put(r.path, {
          ...r.body,
          expectedRevision: d.revision,
          agreement: { ...r.body.agreement, amountMinor: 1 },
        })
      ).status,
    ).toBe(422)
    const olderClient = { ...r.body, expectedRevision: d.revision }
    delete (olderClient as Partial<typeof olderClient>).offerVersionId
    const retained = await admin.put(r.path, olderClient)
    expect(retained.status).toBe(200)
    expect(retained.body.current.offerVersionId).toBe(v.id)
    const detached = await admin.put(r.path, {
      ...r.body,
      expectedRevision: retained.body.revision,
      offerVersionId: null,
      agreement: { ...r.body.agreement, amountMinor: 1 },
    })
    expect(detached.status).toBe(200)
    expect(detached.body.current.offerSnapshot).toBeNull()
    expect(detached.body.offerEvaluation).toBeNull()
  })
  it('reports age and period mismatches without pretending a draft is confirmed', async () => {
    const { base, group, v } = await create(),
      approved = await approve(base, v, { definition: { ...definition(), minAgeMonths: 1000 } }),
      r = await request(group, approved)
    const saved = await admin.put(r.path, { ...r.body, startsOn: null, endsOn: null })
    expect(saved.status).toBe(200)
    expect(saved.body.offerEvaluation).toMatchObject({
      ageEligible: false,
      periodEligible: false,
      capacityAllocated: false,
    })
    expect(saved.body.states.registration).toBe('draft')
    expect(
      (
        await admin.put(r.path, {
          ...r.body,
          expectedRevision: saved.body.revision,
          agreement: serviceOfferAgreement(approved.definition, 'installments'),
        })
      ).status,
    ).toBe(200)
  })
  it('keeps approved content and private terms out of mutable updates and audits', async () => {
    const { base, v } = await create(),
      approved = await approve(base, v)
    expect((await save(base, approved)).status).toBe(409)
    const d = (await admin.get(base)).body
    expect(d.versions[0].definition.agreement.terms).toBe('شروط خطة خاصة')
    const logs = await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query('SELECT after_data FROM audit_logs WHERE entity_id=$1', [d.offer.id]),
    )
    expect(JSON.stringify(logs.rows)).not.toContain('شروط خطة خاصة')
    expect(logs.rows.at(-1)!.after_data.definitionDigest).toMatch(/^[0-9a-f]{64}$/)
  })
  it('invalidates current eligibility after a policy replacement while preserving historical terms', async () => {
    const { base, group, v } = await create(),
      approved = await approve(base, v),
      r = await request(group, approved)
    const saved = await admin.put(r.path, r.body)
    expect(saved.status).toBe(200)
    const pb = `/services/${service}/policies/${policy}`
    const nv = (await admin.post(`${pb}/versions`, { expectedLatestVersion: 1, reason: 'استبدال' }))
      .body
    let next = (
      await admin.put(`${pb}/versions/${nv.id}`, {
        expectedRevision: nv.revision,
        content: 'وثيقة جديدة بلا قواعد',
        ownerUserId: fx.id.admin,
        effectiveFrom: today,
        registrationRules: null,
        reason: 'مراجعة',
      })
    ).body
    for (const action of ['submit', 'approve']) {
      const response = await admin.post(`${pb}/versions/${nv.id}/actions`, {
        action,
        expectedRevision: next.revision,
        reason: 'اعتماد',
      })
      expect(response.status).toBe(200)
      next = response.body
    }
    expect((await admin.get(base)).body.effectiveVersion).toBeNull()
    const detail = (await admin.get(r.path)).body as ServiceRequestDetail
    expect(detail.offerEvaluation?.current).toBe(false)
    expect(detail.current.offerSnapshot).toEqual(saved.body.current.offerSnapshot)
    expect(detail.states.seat).toBe('unreserved')
  })
})
