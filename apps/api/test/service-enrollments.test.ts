import { beforeAll, beforeEach, afterAll, describe, it, expect } from 'vitest'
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
import { detail as readServiceRequestDetail } from '../src/modules/service-requests'
let app: ReturnType<typeof buildApp>,
  fx: Fixture,
  admin: Actor,
  teacher: Actor,
  cashier: Actor,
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
  ;[admin, teacher, foreign, cashier] = await Promise.all([
    actor(app, fx.id.admin!),
    actor(app, fx.id.t1!),
    actor(app, other.id.admin!),
    actor(app, fx.id.acc1!),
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

async function prepared(
  mode: 'full' | 'installments' = 'full',
  overrides: Record<string, unknown> = {},
) {
  const c = await create(),
    v = await approve(c.base, c.v, { definition: { ...definition(), ...overrides } })
  const r = await request(c.group, v)
  r.body.agreement = serviceOfferAgreement(v.definition, mode)
  const saved = await admin.put(r.path, r.body)
  expect(saved.status, JSON.stringify(saved.body)).toBe(200)
  const d = saved.body as ServiceRequestDetail
  return {
    ...c,
    ...r,
    d,
    issueBody: {
      requestId: d.request.id,
      expectedRevision: d.revision,
      dueOn: mode === 'full' ? today : null,
      reason: 'إصدار الاتفاق المحفوظ',
    },
  }
}
const issuePath = '/finance/service-invoices/from-request'
const collectBody = (amount = 10000, outstanding = 10000) => ({
  amountMinor: amount,
  expectedOutstandingMinor: outstanding,
  method: 'cash',
})

async function setRules(condition: 'before_payment' | 'after_payment', replace = false) {
  const old = replace ? (await admin.get(`/services/${service}/policies/${policy}`)).body : null
  const r = await admin.post(`/services/${service}/policies/quick-registration`, {
    policyId: old?.policy.id ?? crypto.randomUUID(),
    name: old?.policy.name ?? `قواعد تأكيد المقعد ${crypto.randomUUID()}`,
    branchId: null,
    expectedVersionId: old?.versions[0].id ?? null,
    expectedRevision: old?.versions[0].revision ?? null,
    content: 'قواعد التسجيل',
    registrationRules: {
      schemaVersion: 1,
      groupSelection: 'staff_assignment',
      seatConfirmation: condition,
      learnerAccess: 'family_only',
    },
  })
  expect(r.status, JSON.stringify(r.body)).toBe(replace ? 200 : 201)
  policy = r.body.policy.id
  policyVersion = r.body.version.id
}
async function newLearner() {
  const r = await admin
    .post('/learners', {
      name: `متعلم مقعد ${crypto.randomUUID()}`,
      dob: '2019-01-01',
      registrationBranchId: fx.id.a1,
    })
    .set('Idempotency-Key', crypto.randomUUID())
  expect(r.status, JSON.stringify(r.body)).toBe(201)
  learner = r.body.id
  return learner
}
beforeEach(async () => {
  await newLearner()
  await setRules('after_payment')
})
const confirm = (
  p: { path: string; d: ServiceRequestDetail },
  extra: Record<string, unknown> = {},
) =>
  admin.post(`${p.path}/confirm`, {
    expectedRevision: p.d.revision,
    reason: 'تأكيد التسجيل والمقعد',
    ...extra,
  })
async function issue(p: Awaited<ReturnType<typeof prepared>>) {
  const r = await admin.post(issuePath, p.issueBody)
  expect(r.status, JSON.stringify(r.body)).toBe(201)
  return r.body.issue as NonNullable<ServiceRequestDetail['invoiceIssue']>
}
async function pay(id: string, amount: number, outstanding: number) {
  const r = await cashier
    .post(`/finance/invoices/${id}/collect`, collectBody(amount, outstanding))
    .set('Idempotency-Key', crypto.randomUUID())
  expect(r.status, JSON.stringify(r.body)).toBe(201)
  return r.body
}
async function samePlan(p: Awaited<ReturnType<typeof prepared>>, anotherLearner = false) {
  if (anotherLearner) await newLearner()
  const v = (await admin.get(p.base)).body.effectiveVersion as ServiceOfferVersion,
    r = await request(p.group, v),
    saved = await admin.put(r.path, r.body)
  expect(saved.status, JSON.stringify(saved.body)).toBe(200)
  const d = saved.body as ServiceRequestDetail
  const result = {
    ...p,
    ...r,
    d,
    issueBody: {
      requestId: d.request.id,
      expectedRevision: d.revision,
      dueOn: today,
      reason: 'إصدار الاتفاق المحفوظ',
    },
  }
  await issue(result)
  return result
}
describe('atomic service registration and group seats', () => {
  it('confirms before payment only after issuance and replays one immutable seat with one audit', async () => {
    await setRules('before_payment')
    const p = await prepared('full', { capacity: 1 })
    expect((await confirm(p)).status).toBe(409)
    await issue(p)
    const r = await Promise.all(Array.from({ length: 5 }, () => confirm(p)))
    expect(r.filter((x) => x.status === 201)).toHaveLength(1)
    expect(
      r.every((x) => [200, 201].includes(x.status)),
      JSON.stringify(r.map((x) => x.body)),
    ).toBe(true)
    expect(new Set(r.map((x) => x.body.enrollment.id)).size).toBe(1)
    expect(r[0]!.body.states).toEqual({
      registration: 'confirmed',
      seat: 'reserved',
      payment: 'unpaid',
    })
    const count = await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query(
        `SELECT count(*)::integer AS n FROM audit_logs WHERE entity_id=$1 AND action='service_enrollment.confirm'`,
        [r[0]!.body.enrollment.id],
      ),
    )
    expect(count.rows[0]!.n).toBe(1)
    expect((await confirm(p, { reason: 'مختلف' })).status).toBe(409)
  })
  it('requires actual full payment of installment1 and preserves the seat with a follow-up after refund', async () => {
    const p = await prepared('installments'),
      x = await issue(p),
      first = x.invoices[0]!
    expect((await confirm(p)).status).toBe(409)
    await pay(x.invoices[1]!.id, 7000, 7000)
    expect((await confirm(p)).status).toBe(409)
    const payment = await pay(first.id, 2000, 3000)
    expect((await confirm(p)).status).toBe(409)
    await pay(first.id, 1000, 1000)
    const confirmed = await confirm(p)
    expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(201)
    expect(confirmed.body.enrollment.requiredMinor).toBe(3000)
    expect(confirmed.body.states.registration).toBe('confirmed')
    const refund = await admin.post(`/finance/payments/${payment.id}/reverse`, {
      amountMinor: 1000,
      reason: 'رد مبلغ من أول قسط',
    })
    expect(refund.status).toBe(201)
    const current = (await admin.get(p.path)).body
    expect(current.states).toEqual({
      registration: 'confirmed',
      seat: 'reserved',
      payment: 'partial',
    })
    expect(current.confirmation.paymentFollowup).toBe(true)
    expect(current.enrollment.id).toBe(confirmed.body.enrollment.id)
  })
  it('does not treat credits as payment and requires full original amount for a full-payment agreement', async () => {
    const p = await prepared(),
      x = await issue(p)
    await pay(x.invoices[0]!.id, 9000, 10000)
    expect((await confirm(p)).status).toBe(409)
    const credit = await admin.post(`/finance/invoices/${x.invoices[0]!.id}/credit-notes`, {
      amountMinor: 1000,
      reason: 'تسوية غير نقدية',
    })
    expect(credit.status).toBe(201)
    const d = (await admin.get(p.path)).body
    expect(d.states.payment).toBe('paid')
    expect(d.confirmation.paidMinor).toBe(9000)
    expect(d.confirmation.requiredMinor).toBe(10000)
    expect((await confirm(p)).status).toBe(409)
  })
  it('gives the last seat to only one competing learner, even with different request/offer references', async () => {
    await setRules('before_payment')
    const p = await prepared('full', { capacity: 1 })
    await issue(p)
    const q = await samePlan(p, true)
    const r = await Promise.all([confirm(p), confirm(q)])
    expect(r.filter((x) => x.status === 201)).toHaveLength(1)
    expect(r.filter((x) => [409, 422].includes(x.status))).toHaveLength(1)
    const d = (await admin.get(p.path)).body
    expect(d.confirmation.occupied).toBe(1)
    expect(d.confirmation.available).toBe(0)
  })
  it('prevents overlapping duplicate registrations of the learner within the same service', async () => {
    await setRules('before_payment')
    const p = await prepared()
    await issue(p)
    const q = await prepared()
    await issue(q)
    const r = await Promise.all([confirm(p), confirm(q)])
    expect(r.filter((x) => x.status === 201)).toHaveLength(1)
    expect(r.filter((x) => [409, 422].includes(x.status))).toHaveLength(1)
  })
  it('honors the billed agreement after prices/policies change and reads the current operational capacity', async () => {
    await setRules('before_payment')
    const p = await prepared('full', { capacity: 2 })
    await issue(p)
    await setRules('after_payment', true)
    const old = (await admin.get(p.base)).body.versions[0] as ServiceOfferVersion
    const next = await admin.post(`${p.base}/versions`, {
      expectedLatestVersion: old.versionNumber,
      reason: 'سعر وسعة جديدان',
    })
    expect(next.status).toBe(201)
    await approve(p.base, next.body, {
      definition: {
        ...definition(),
        capacity: 3,
        agreement: {
          ...definition().agreement,
          amountMinor: 20000,
          installments: [
            { dueOn: today, amountMinor: 5000 },
            { dueOn: today, amountMinor: 15000 },
          ],
        },
      },
    })
    const d = (await admin.get(p.path)).body
    expect(d.policyCurrent).toBe(false)
    expect(d.confirmation.capacity).toBe(3)
    expect(d.confirmation.seatCondition).toBe('before_payment')
    expect(d.confirmation.eligible).toBe(true)
    const r = await confirm(p)
    expect(r.status, JSON.stringify(r.body)).toBe(201)
    expect(r.body.invoiceIssue.totalMinor).toBe(10000)
    expect(r.body.enrollment.capacity).toBe(3)
  })
  it('rejects stale or forged confirmation facts, inactive groups and unauthorized actors', async () => {
    await setRules('before_payment')
    const p = await prepared()
    await issue(p)
    expect((await confirm(p, { expectedRevision: '1' })).status).toBe(409)
    expect((await confirm(p, { paidMinor: 10000 })).status).toBe(400)
    for (const a of [teacher, cashier]) {
      const denied = await a.post(`${p.path}/confirm`, {
        expectedRevision: p.d.revision,
        reason: 'غير مخول',
      })
      expect(denied.status, JSON.stringify(denied.body)).toBe(403)
    }
    expect(
      (
        await foreign.post(`${p.path}/confirm`, {
          expectedRevision: p.d.revision,
          reason: 'مؤسسة أخرى',
        })
      ).status,
    ).toBe(404)
    await withTenant(app.db, { ...adminCtx(fx.org), userId: fx.id.admin! }, (tx) =>
      tx.query(`UPDATE service_groups SET status='inactive',revision=revision+1 WHERE id=$1`, [
        p.group,
      ]),
    )
    expect((await confirm(p)).status).toBe(409)
    expect((await admin.get(p.path)).body.enrollment).toBeNull()
  })
  it('marks hidden financial data unavailable without inventing settlement or enabling edits/confirmation', async () => {
    const p = await prepared()
    await issue(p)
    // Current HTTP super administrators always resolve the full built-in grant.
    // Exercise the actual read model under an explicitly narrowed DB context.
    const result = await withTenant(
      app.db,
      {
        ...adminCtx(fx.org),
        userId: fx.id.admin!,
        permissions: ['learners', 'learners.read', 'learners.write', 'services', 'services.read'],
      },
      (tx) => readServiceRequestDetail(tx, p.d.request, null, 20, 'restricted-test'),
    )
    expect(result.financialAccess).toBe(false)
    expect(result.invoiceIssued).toBe(true)
    expect(result.invoiceIssue).toBeNull()
    expect(result.states.payment).toBe('unavailable')
    expect(result.confirmation.eligible).toBe(false)
    expect(result.confirmation.blockers).toContain('financial_access_required')
    expect(result.confirmation.paymentFollowup).toBe(false)
  })
})
