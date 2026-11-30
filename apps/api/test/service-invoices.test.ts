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
describe('service agreement invoices on the existing financial ledger', () => {
  it('issues one debt across concurrent retries, derives money and creates no nursery record or seat', async () => {
    const p = await prepared(),
      results = await Promise.all(
        Array.from({ length: 6 }, () => admin.post(issuePath, p.issueBody)),
      )
    expect(results.filter((r) => r.status === 201)).toHaveLength(1)
    expect(
      results.every((r) => [200, 201].includes(r.status)),
      JSON.stringify(results.map((r) => r.body)),
    ).toBe(true)
    expect(new Set(results.map((r) => r.body.issue.id)).size).toBe(1)
    const x = results[0]!.body.issue
    expect(x.invoices).toHaveLength(1)
    expect(x.totalMinor).toBe(10000)
    expect(x.outstandingMinor).toBe(10000)
    const d = (await admin.get(p.path)).body
    expect(d.invoiceIssue.id).toBe(x.id)
    expect(d.states).toEqual({ registration: 'draft', seat: 'unreserved', payment: 'unpaid' })
    expect(d.revision).toBe(p.d.revision)
    const facts = await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query(
        `SELECT (SELECT count(*)::integer FROM students WHERE id=$1) AS nursery,(SELECT count(*)::integer FROM audit_logs WHERE entity_id=$2 AND action='service_invoices.issue') AS audits`,
        [learner, x.id],
      ),
    )
    expect(facts.rows[0]).toEqual({ nursery: 0, audits: 1 })
    expect((await admin.post(issuePath, { ...p.issueBody, reason: 'نية مختلفة' })).status).toBe(409)
  })
  it('collects by a branch cashier and tracks partial/full/refund states without private identity access', async () => {
    const p = await prepared(),
      issued = await admin.post(issuePath, p.issueBody)
    expect(issued.status, JSON.stringify(issued.body)).toBe(201)
    const invoice = issued.body.issue.invoices[0],
      accountId = issued.body.issue.accountId
    const read = await cashier.get(`/finance/invoices/${invoice.id}`)
    expect(read.status).toBe(200)
    expect(read.body.studentId).toBeNull()
    expect(read.body.learnerId).toBe(learner)
    expect(read.body.serviceAccountId).toBe(accountId)
    const search = await cashier.get(`/finance/invoices?q=${encodeURIComponent('متعلم خطة')}`)
    expect(search.status).toBe(200)
    expect(search.body.items.some((i: { id: string }) => i.id === invoice.id)).toBe(true)
    const report = await cashier.get(`/reports/finance?from=${today}&to=${today}`)
    expect(report.status, JSON.stringify(report.body)).toBe(200)
    expect(report.body.topDebtors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          accountId,
          serviceAccountId: accountId,
          studentId: null,
          currency: 'EGP',
        }),
      ]),
    )
    expect(JSON.stringify(report.body)).not.toContain('شروط خطة خاصة')
    const key = crypto.randomUUID(),
      payments = await Promise.all(
        Array.from({ length: 3 }, () =>
          cashier
            .post(`/finance/invoices/${invoice.id}/collect`, collectBody(3000))
            .set('Idempotency-Key', key),
        ),
      )
    expect(
      payments.every((r) => [200, 201].includes(r.status)),
      JSON.stringify(payments.map((r) => r.body)),
    ).toBe(true)
    const first = payments[0]!.body
    expect((await admin.get(p.path)).body.states.payment).toBe('partial')
    const paymentId = first.payment?.id ?? first.paymentId ?? first.id
    const receipt = await cashier.get(`/finance/payments/${paymentId}/receipt`)
    expect(receipt.status, JSON.stringify(receipt.body)).toBe(200)
    expect(receipt.body.student).toBeNull()
    expect(receipt.body.learner.id).toBe(learner)
    expect(receipt.body.service.accountId).toBe(accountId)
    expect(JSON.stringify(receipt.body)).not.toContain('شروط خطة خاصة')
    expect((await cashier.get(`/learners/${learner}`)).status).toBe(403)
    const paid = await cashier
      .post(`/finance/invoices/${invoice.id}/collect`, collectBody(7000, 7000))
      .set('Idempotency-Key', crypto.randomUUID())
    expect(paid.status, JSON.stringify(paid.body)).toBe(201)
    expect((await admin.get(p.path)).body.states.payment).toBe('paid')
    const refund = await admin
      .post(`/finance/payments/${paymentId}/reverse`, {
        amountMinor: 1000,
        reason: 'تصحيح سداد الخدمة',
      })
      .set('Idempotency-Key', crypto.randomUUID())
    expect(refund.status, JSON.stringify(refund.body)).toBe(201)
    expect((await admin.get(p.path)).body.states.payment).toBe('partial')
    const account = await cashier.get(`/finance/ledger-accounts/${accountId}`)
    expect(
      account.body.invoices.find((i: { id: string }) => i.id === invoice.id).outstandingMinor,
    ).toBe(1000)
  })
  it('issues the full approved installment schedule atomically', async () => {
    const p = await prepared('installments'),
      r = await admin.post(issuePath, p.issueBody)
    expect(r.status, JSON.stringify(r.body)).toBe(201)
    expect(r.body.issue.invoices.map((i: { amountMinor: number }) => i.amountMinor)).toEqual([
      3000, 7000,
    ])
    expect(r.body.issue.invoices.every((i: { dueOn: string }) => i.dueOn === today)).toBe(true)
    expect(r.body.issue.totalMinor).toBe(10000)
    expect((await admin.post(issuePath, { ...p.issueBody, dueOn: today })).status).toBe(409)
  })
  it('freezes the billed agreement without altering financial totals', async () => {
    const p = await prepared(),
      r = await admin.post(issuePath, p.issueBody)
    expect(r.status).toBe(201)
    expect(
      (
        await admin.put(p.path, {
          ...p.body,
          expectedRevision: p.d.revision,
          reason: 'تغيير الاتفاق بعد الفاتورة',
        })
      ).status,
    ).toBe(409)
    expect((await admin.get(p.path)).body.revision).toBe(p.d.revision)
    expect((await admin.get(p.path)).body.invoiceIssue.totalMinor).toBe(10000)
  })
  it('rejects stale revisions, forged money, missing/past dates without partial issuance', async () => {
    const p = await prepared()
    for (const [extra, status] of [
      [{ expectedRevision: '1' }, 409],
      [{ amountMinor: 1 }, 400],
      [{ dueOn: null }, 409],
      [{ dueOn: '2000-01-01' }, 409],
    ] as const) {
      const r = await admin.post(issuePath, { ...p.issueBody, ...extra })
      expect(r.status, JSON.stringify(r.body)).toBe(status)
    }
    expect((await admin.get(p.path)).body.invoiceIssue).toBeNull()
  })
  it('refuses teachers, cashiers, other tenants and other branch financial reads', async () => {
    const p = await prepared()
    for (const a of [teacher, cashier])
      expect((await a.post(issuePath, p.issueBody)).status).toBe(403)
    expect((await foreign.post(issuePath, p.issueBody)).status).toBe(404)
    const r = await admin.post(issuePath, p.issueBody),
      otherCashier = await actor(app, fx.id.m2!)
    expect(r.status).toBe(201)
    expect(
      (await otherCashier.get(`/finance/invoices/${r.body.issue.invoices[0].id}`)).status,
    ).toBe(404)
    expect(
      (await otherCashier.get(`/finance/ledger-accounts/${r.body.issue.accountId}`)).status,
    ).toBe(404)
  })
  it('refuses monthly and zero-price plans without creating debt', async () => {
    for (const agreement of [
      {
        ...definition().agreement,
        billingModel: 'monthly',
        monthlyPeriod: 'calendar',
        partialMonthBilling: 'full',
        paymentMode: 'full',
        installments: [],
      },
      { ...definition().agreement, amountMinor: 0, paymentMode: 'full', installments: [] },
    ]) {
      const p = await prepared('full', { paymentOptions: 'full_only', agreement }),
        r = await admin.post(issuePath, p.issueBody)
      expect(r.status, JSON.stringify(r.body)).toBe(409)
      expect((await admin.get(p.path)).body.invoiceIssue).toBeNull()
    }
  })
  it('refuses ineligible ages and outdated installment dates without residual issues', async () => {
    for (const overrides of [
      { minAgeMonths: 1000 },
      {
        agreement: {
          ...definition().agreement,
          installments: [{ dueOn: '2000-01-01', amountMinor: 10000 }],
        },
      },
    ]) {
      const p = await prepared('installments', overrides),
        r = await admin.post(issuePath, p.issueBody)
      expect([409, 422], JSON.stringify(r.body)).toContain(r.status)
      expect((await admin.get(p.path)).body.invoiceIssue).toBeNull()
    }
  })
  it('credits an invoice without labelling the cancelled debt as a cash payment', async () => {
    const p = await prepared(),
      r = await admin.post(issuePath, p.issueBody),
      id = r.body.issue.invoices[0].id
    const credit = await admin.post(`/finance/invoices/${id}/credit-notes`, {
      amountMinor: 10000,
      reason: 'إلغاء مديونية الخدمة',
    })
    expect(credit.status, JSON.stringify(credit.body)).toBe(201)
    const d = (await admin.get(p.path)).body
    expect(d.states.payment).toBe('settled')
    expect(d.invoiceIssue.paidMinor).toBe(0)
    expect(d.invoiceIssue.totalMinor).toBe(0)
  })
})
