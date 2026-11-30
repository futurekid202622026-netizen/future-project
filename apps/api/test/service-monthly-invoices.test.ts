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

type MonthlyOptions = {
  period?: 'calendar' | 'subscription_date'
  partial?: 'full' | 'prorated' | null
  amount?: number
  startsOn?: string
  endsOn?: string | null
  capacity?: number
  minAgeMonths?: number
  planEndsOn?: string | null
}
async function rules(
  condition: 'before_payment' | 'after_payment' = 'after_payment',
  replace = false,
) {
  const old = replace ? (await admin.get(`/services/${service}/policies/${policy}`)).body : null
  const r = await admin.post(`/services/${service}/policies/quick-registration`, {
    policyId: old?.policy.id ?? crypto.randomUUID(),
    name: old?.policy.name ?? `قواعد شهرية ${crypto.randomUUID()}`,
    branchId: null,
    expectedVersionId: old?.versions[0].id ?? null,
    expectedRevision: old?.versions[0].revision ?? null,
    content: 'قواعد شهرية محفوظة',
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
beforeEach(async () => {
  const r = await admin
    .post('/learners', {
      name: `متعلم شهري ${crypto.randomUUID()}`,
      dob: '2019-01-01',
      registrationBranchId: fx.id.a1,
    })
    .set('Idempotency-Key', crypto.randomUUID())
  expect(r.status).toBe(201)
  learner = r.body.id
  await rules()
})
function monthlyDefinition(o: MonthlyOptions = {}) {
  return {
    ...definition(),
    startsOn: '2027-01-01',
    endsOn: o.planEndsOn ?? null,
    minAgeMonths: o.minAgeMonths ?? 0,
    capacity: o.capacity ?? 5,
    paymentOptions: 'full_only' as const,
    agreement: {
      ...blankServiceOffer().agreement,
      billingModel: 'monthly' as const,
      currency: 'EGP',
      amountMinor: o.amount ?? 3100,
      paymentMode: 'full' as const,
      monthlyPeriod: o.period ?? 'calendar',
      partialMonthBilling: o.partial === undefined ? ('prorated' as const) : o.partial,
      terms: 'شروط شهرية خاصة لا تظهر للمحاسب',
    },
  }
}
async function preparedMonthly(o: MonthlyOptions = {}) {
  const c = await create(),
    v = await approve(c.base, c.v, { definition: monthlyDefinition(o) }),
    r = await request(c.group, v)
  const body = {
    ...r.body,
    startsOn: o.startsOn ?? '2028-01-15',
    endsOn: o.endsOn ?? null,
    agreement: serviceOfferAgreement(v.definition, 'full'),
  }
  const saved = await admin.put(r.path, body)
  expect(saved.status, JSON.stringify(saved.body)).toBe(200)
  return { ...c, path: r.path, d: saved.body as ServiceRequestDetail, body, version: v }
}
const monthlyPath = '/finance/service-monthly-invoices'
const dueOn = '2030-01-01'
const intent = (p: Awaited<ReturnType<typeof preparedMonthly>>, index = 0) => ({
  requestId: p.d.request.id,
  expectedRevision: p.d.revision,
  periodIndex: index,
  dueOn,
  reason: 'إصدار الشهر المحفوظ',
})
const issue = (p: Awaited<ReturnType<typeof preparedMonthly>>, index = 0) =>
  admin.post(`${monthlyPath}/from-request`, intent(p, index))
const preview = (p: Awaited<ReturnType<typeof preparedMonthly>>, index = 0) =>
  admin.get(
    `${monthlyPath}/preview?${new URLSearchParams({ requestId: p.d.request.id, expectedRevision: p.d.revision, periodIndex: String(index) })}`,
  )
const confirm = (p: Awaited<ReturnType<typeof preparedMonthly>>) =>
  admin.post(`${p.path}/confirm`, {
    expectedRevision: p.d.revision,
    reason: 'تأكيد الاشتراك الشهري',
  })
async function collect(invoiceId: string, amount: number, outstanding = amount) {
  const r = await cashier
    .post(`/finance/invoices/${invoiceId}/collect`, {
      amountMinor: amount,
      expectedOutstandingMinor: outstanding,
      method: 'cash',
    })
    .set('Idempotency-Key', crypto.randomUUID())
  expect(r.status, JSON.stringify(r.body)).toBe(201)
  return r.body
}
describe('versioned monthly service agreement invoices over the existing money ledger', () => {
  it('previews calendar proration then atomically activates one invoice across concurrent exact retries', async () => {
    const p = await preparedMonthly(),
      pr = await preview(p)
    expect(pr.status, JSON.stringify(pr.body)).toBe(200)
    expect(pr.headers['cache-control']).toContain('no-store')
    expect(pr.body.period).toEqual({
      canonicalStart: '2028-01-01',
      canonicalEnd: '2028-01-31',
      startsOn: '2028-01-15',
      endsOn: '2028-01-31',
      fullDays: 31,
      coveredDays: 17,
      amountMinor: 1700,
      isPartial: true,
    })
    const r = await Promise.all(Array.from({ length: 6 }, () => issue(p)))
    expect(r.filter((x) => x.status === 201)).toHaveLength(1)
    expect(
      r.every((x) => [200, 201].includes(x.status)),
      JSON.stringify(r.map((x) => x.body)),
    ).toBe(true)
    expect(new Set(r.map((x) => x.body.billing.agreementId)).size).toBe(1)
    const b = r[0]!.body.billing
    expect(b.periodCount).toBe(1)
    expect(b.totalMinor).toBe(1700)
    expect(b.periods).toHaveLength(1)
    const current = (await admin.get(p.path)).body
    expect(current.invoiceIssue).toBeNull()
    expect(current.invoiceIssued).toBe(true)
    expect(current.monthlyBilling.agreementId).toBe(b.agreementId)
    expect(current.revision).toBe(p.d.revision)
    expect(current.states).toEqual({ registration: 'draft', seat: 'unreserved', payment: 'unpaid' })
    const facts = await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query(
        `SELECT (SELECT count(*)::integer FROM students WHERE id=$1) AS nursery,(SELECT count(*)::integer FROM audit_logs WHERE entity_id=$2 AND action='service_monthly_invoice.issue') AS audits`,
        [p.d.request.learnerId, b.periods[0].id],
      ),
    )
    expect(facts.rows[0]).toEqual({ nursery: 0, audits: 1 })
  })
  it('enforces sequential periods, immutable intent, current revision, explicit due dates and derived money', async () => {
    const p = await preparedMonthly()
    expect((await issue(p, 1)).status).toBe(409)
    expect(
      (await admin.post(`${monthlyPath}/from-request`, { ...intent(p), expectedRevision: '1' }))
        .status,
    ).toBe(409)
    expect(
      (await admin.post(`${monthlyPath}/from-request`, { ...intent(p), amountMinor: 1 })).status,
    ).toBe(400)
    expect(
      (await admin.post(`${monthlyPath}/from-request`, { ...intent(p), dueOn: '2000-01-01' }))
        .status,
    ).toBe(409)
    expect((await admin.get(p.path)).body.monthlyBilling).toBeNull()
    expect((await issue(p)).status).toBe(201)
    expect(
      (await admin.post(`${monthlyPath}/from-request`, { ...intent(p), reason: 'نية مختلفة' }))
        .status,
    ).toBe(409)
    expect((await issue(p, 2)).status).toBe(409)
    const next = await issue(p, 1)
    expect(next.status, JSON.stringify(next.body)).toBe(201)
    expect(next.body.billing.periodCount).toBe(2)
    expect(next.body.billing.totalMinor).toBe(4800)
  })
  it('keeps original-day anniversary boundaries across leap February without drifting to the clamped day', async () => {
    const p = await preparedMonthly({ period: 'subscription_date', startsOn: '2028-01-31' })
    const expected = [
      ['2028-01-31', '2028-02-28'],
      ['2028-02-29', '2028-03-30'],
      ['2028-03-31', '2028-04-29'],
    ]
    for (const [index, dates] of expected.entries()) {
      const pr = await preview(p, index)
      expect(pr.status, JSON.stringify(pr.body)).toBe(200)
      expect([pr.body.period.canonicalStart, pr.body.period.canonicalEnd]).toEqual(dates)
      expect(pr.body.period.amountMinor).toBe(3100)
      expect((await issue(p, index)).status).toBe(201)
    }
  })
  it('applies the explicitly chosen full or prorated rule to both partial first and final periods', async () => {
    for (const partial of ['full', 'prorated'] as const) {
      const p = await preparedMonthly({ partial, endsOn: '2028-02-10' }),
        first = await issue(p),
        last = await issue(p, 1)
      expect(first.status, JSON.stringify(first.body)).toBe(201)
      expect(last.status, JSON.stringify(last.body)).toBe(201)
      expect(first.body.billing.periods[0].amountMinor).toBe(partial === 'full' ? 3100 : 1700)
      const final = last.body.billing.periods.find(
        (x: { periodIndex: number }) => x.periodIndex === 1,
      )
      expect(final.startsOn).toBe('2028-02-01')
      expect(final.endsOn).toBe('2028-02-10')
      expect(final.amountMinor).toBe(partial === 'full' ? 3100 : 1069)
      const out = await preview(p, 2)
      expect([409, 422], JSON.stringify(out.body)).toContain(out.status)
      expect((await issue(p, 2)).status).toBe(422)
    }
  })
  it('freezes the activated agreement and renews its original price after newer prices and rules are approved', async () => {
    const p = await preparedMonthly()
    expect((await issue(p)).status).toBe(201)
    expect(
      (
        await admin.put(p.path, {
          ...p.body,
          expectedRevision: p.d.revision,
          reason: 'تغيير بعد التفعيل',
        })
      ).status,
    ).toBe(409)
    await rules('before_payment', true)
    const next = await admin.post(`${p.base}/versions`, {
      expectedLatestVersion: p.version.versionNumber,
      reason: 'سعر جديد',
    })
    expect(next.status).toBe(201)
    await approve(p.base, next.body, { definition: monthlyDefinition({ amount: 6200 }) })
    const d = (await admin.get(p.path)).body
    expect(d.policyCurrent).toBe(false)
    const renewed = await issue(p, 1)
    expect(renewed.status, JSON.stringify(renewed.body)).toBe(201)
    expect(renewed.body.billing.periods[0].amountMinor).toBe(3100)
    expect(renewed.body.billing.totalMinor).toBe(4800)
  })
  it('confirms an ongoing monthly seat after the first invoice cash payment and keeps later debt independent', async () => {
    const p = await preparedMonthly(),
      r = await issue(p)
    expect(r.status, JSON.stringify(r.body)).toBe(201)
    const invoice = r.body.billing.periods[0]
    expect((await confirm(p)).status).toBe(409)
    await collect(invoice.invoiceId, 1600, 1700)
    expect((await confirm(p)).status).toBe(409)
    const finalCash = await collect(invoice.invoiceId, 100, 100),
      confirmed = await confirm(p)
    expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(201)
    expect(confirmed.body.enrollment.invoiceIssueId).toBeNull()
    expect(confirmed.body.enrollment.monthlyAgreementId).toBe(r.body.billing.agreementId)
    expect(confirmed.body.enrollment.endsOn).toBeNull()
    expect(confirmed.body.enrollment.requiredMinor).toBe(1700)
    expect(confirmed.body.states).toEqual({
      registration: 'confirmed',
      seat: 'reserved',
      payment: 'paid',
    })
    expect((await issue(p, 1)).status).toBe(201)
    const renewed = (await admin.get(p.path)).body
    expect(renewed.states.payment).toBe('partial')
    expect(renewed.confirmation.paymentFollowup).toBe(false)
    const refunded = await admin.post(`/finance/payments/${finalCash.id}/reverse`, {
      amountMinor: 100,
      reason: 'رد من الشهر الأول',
    })
    expect(refunded.status).toBe(201)
    const d = (await admin.get(p.path)).body
    expect(d.states.registration).toBe('confirmed')
    expect(d.states.seat).toBe('reserved')
    expect(d.confirmation.paymentFollowup).toBe(true)
  })
  it('allows before-payment monthly registration and does not create a nursery identity', async () => {
    await rules('before_payment')
    const p = await preparedMonthly()
    await issue(p)
    const c = await confirm(p)
    expect(c.status, JSON.stringify(c.body)).toBe(201)
    expect(c.body.states).toEqual({
      registration: 'confirmed',
      seat: 'reserved',
      payment: 'unpaid',
    })
    expect(
      (await admin.get(`/learners/${p.d.request.learnerId}`)).body.nurseryEnrollment,
    ).toBeNull()
  })
  it('preserves monthly context on credit notes and does not treat noncash settlement as the first payment', async () => {
    const p = await preparedMonthly(),
      r = await issue(p),
      invoice = r.body.billing.periods[0]
    const credit = await admin.post(`/finance/invoices/${invoice.invoiceId}/credit-notes`, {
      amountMinor: 1700,
      reason: 'تسوية الشهر',
    })
    expect(credit.status, JSON.stringify(credit.body)).toBe(201)
    const d = (await admin.get(p.path)).body
    expect(d.monthlyBilling.totalMinor).toBe(0)
    expect(d.states.payment).toBe('settled')
    expect(d.confirmation.requiredMinor).toBe(1700)
    expect(d.confirmation.paidMinor).toBe(0)
    expect((await confirm(p)).status).toBe(409)
    const links = await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query(`SELECT service_monthly_period_id FROM invoices WHERE reverses_invoice_id=$1`, [
        invoice.invoiceId,
      ]),
    )
    expect(links.rows[0]!.service_monthly_period_id).toBe(invoice.id)
  })
  it('keeps cashier reads and receipts financial-only while rejecting unrelated branches, roles and tenants', async () => {
    const p = await preparedMonthly()
    for (const a of [cashier, teacher]) {
      expect((await a.post(`${monthlyPath}/from-request`, intent(p))).status).toBe(403)
      expect(
        (
          await a.get(
            `${monthlyPath}/preview?${new URLSearchParams({ requestId: p.d.request.id, expectedRevision: p.d.revision, periodIndex: '0' })}`,
          )
        ).status,
      ).toBe(403)
    }
    expect((await foreign.post(`${monthlyPath}/from-request`, intent(p))).status).toBe(404)
    const r = await issue(p),
      invoice = r.body.billing.periods[0],
      cash = await collect(invoice.invoiceId, 1700)
    const receipt = await cashier.get(`/finance/payments/${cash.id}/receipt`)
    expect(receipt.status).toBe(200)
    expect(receipt.body.student).toBeNull()
    expect(receipt.body.learner.id).toBe(p.d.request.learnerId)
    expect(receipt.body.service.accountId).toBe(r.body.billing.accountId)
    expect(JSON.stringify(receipt.body)).not.toContain('شروط شهرية خاصة')
    expect((await cashier.get(`/learners/${p.d.request.learnerId}`)).status).toBe(403)
    const other = await actor(app, fx.id.m2!)
    expect((await other.get(`/finance/invoices/${invoice.invoiceId}`)).status).toBe(404)
  })
  it('rejects new billing for an inactive group without removing its existing invoice or agreement', async () => {
    const p = await preparedMonthly()
    await issue(p)
    await withTenant(app.db, { ...adminCtx(fx.org), userId: fx.id.admin! }, (tx) =>
      tx.query(`UPDATE service_groups SET status='inactive',revision=revision+1 WHERE id=$1`, [
        p.group,
      ]),
    )
    expect((await issue(p, 1)).status).toBe(409)
    expect((await admin.get(p.path)).body.monthlyBilling.periodCount).toBe(1)
    expect((await issue(p)).status).toBe(200)
  })
  it('rejects rounded zero periods and incomplete partial-period policy without manufacturing one minor unit', async () => {
    const p = await preparedMonthly({ amount: 1, startsOn: '2028-01-31' }),
      pr = await preview(p)
    expect(pr.status, JSON.stringify(pr.body)).toBe(422)
    expect((await issue(p)).status).toBe(422)
    expect((await admin.get(p.path)).body.monthlyBilling).toBeNull()
    const c = await create(),
      saved = await save(c.base, c.v, { definition: monthlyDefinition({ partial: null }) })
    expect(saved.status).toBe(200)
    const submitted = await admin.post(`${c.base}/versions/${c.v.id}/actions`, {
      action: 'submit',
      expectedRevision: saved.body.revision,
      reason: 'قواعد ناقصة',
    })
    expect(submitted.status, JSON.stringify(submitted.body)).toBe(422)
  })
  it('bounds visible period history while keeping totals and first-invoice confirmation over the entire agreement', async () => {
    const p = await preparedMonthly()
    let result
    for (let index = 0; index < 13; index++) {
      result = await issue(p, index)
      expect(result.status, JSON.stringify(result.body)).toBe(201)
    }
    const b = result!.body.billing
    expect(b.periodCount).toBe(13)
    expect(b.nextPeriodIndex).toBe(13)
    expect(b.periods).toHaveLength(12)
    expect(b.totalMinor).toBe(38900)
    expect(b.firstInvoiceId).toBeTruthy()
    expect(b.periods.some((x: { periodIndex: number }) => x.periodIndex === 0)).toBe(false)
    const d = (await admin.get(p.path)).body
    expect(d.confirmation.requiredMinor).toBe(1700)
  })
  it('blocks activation preview for an ineligible age or an ongoing request outside a finite approved plan', async () => {
    for (const options of [{ minAgeMonths: 1000 }, { planEndsOn: '2028-12-31' }]) {
      const p = await preparedMonthly(options),
        pr = await preview(p)
      expect(pr.status, JSON.stringify(pr.body)).toBe(409)
      expect((await issue(p)).status).toBe(409)
      const d = (await admin.get(p.path)).body
      expect(d.monthlyBilling).toBeNull()
      expect(d.invoiceIssued).toBe(false)
      if (options.planEndsOn) expect(d.offerEvaluation.periodEligible).toBe(false)
    }
  })
})
