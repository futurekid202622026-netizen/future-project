import { beforeAll, afterAll, describe, it, expect } from 'vitest'
import { blankServiceOffer, serviceOfferAgreement, type ServiceRequestDetail } from '@fk/shared'
import { withTenant } from '@fk/db'
import { seedFixture, adminCtx, type Fixture } from './fixture'
import { buildApp } from './helpers'
import { actor, type Actor } from './http'
let app: ReturnType<typeof buildApp>,
  fx: Fixture,
  admin: Actor,
  cashier: Actor,
  teacher: Actor,
  foreign: Actor,
  service: string,
  group: string,
  learner: string,
  policy: string,
  policyVersion: string,
  offerVersion: string,
  today: string
beforeAll(async () => {
  app = buildApp()
  fx = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  const other = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  ;[admin, cashier, teacher, foreign] = await Promise.all([
    actor(app, fx.id.admin!),
    actor(app, fx.id.acc1!),
    actor(app, fx.id.t1!),
    actor(app, other.id.admin!),
  ])
  await withTenant(app.db, adminCtx(fx.org), async (tx) => {
    for (const [key, branch] of [
      ['s1', 'a1'],
      ['s3', 'a2'],
    ] as const)
      fx.id[key] = (
        await tx.query(
          `INSERT INTO students(organization_id,branch_id,name,dob) VALUES($1,$2,$3,'2022-01-01') RETURNING id`,
          [fx.org, fx.id[branch], `طفل ${key}`],
        )
      ).rows[0]!.id
  })
  expect(
    (
      await admin.post('/finance/invoices', {
        studentId: fx.id.s1,
        feeType: 'other',
        description: 'فاتورة الحضانة الأصلية',
        amountMinor: 1000,
        dueOn: '2030-01-01',
      })
    ).status,
  ).toBe(201)
  expect(
    (
      await admin.post('/finance/payments', {
        studentId: fx.id.s1,
        incomeType: 'other',
        amountMinor: 100,
        autoAllocate: false,
      })
    ).status,
  ).toBe(201)
  learner = (
    await admin
      .post('/learners', {
        name: 'متعلم حساب مستقل',
        dob: '2019-01-01',
        registrationBranchId: fx.id.a1,
      })
      .set('Idempotency-Key', crypto.randomUUID())
  ).body.id
  service = (await admin.post('/services', { name: 'خدمة الحساب' })).body.id
  group = (
    await admin.post(`/services/${service}/groups`, {
      name: 'مجموعة الحساب',
      branchId: fx.id.a1,
      deliveryMode: 'online',
    })
  ).body.id
  const p = await admin.post(`/services/${service}/policies`, {
    name: 'سياسة الحساب',
    category: 'registration',
    branchId: null,
    reason: 'تجهيز',
  })
  policy = p.body.policy.id
  policyVersion = p.body.version.id
  const pp = `/services/${service}/policies/${policy}`
  today = (await admin.get(pp)).body.today
  let pv = (
    await admin.put(`${pp}/versions/${policyVersion}`, {
      expectedRevision: '1',
      content: 'تعليمات الخدمة',
      ownerUserId: fx.id.admin,
      effectiveFrom: today,
      registrationRules: {
        schemaVersion: 1,
        groupSelection: 'family_choice',
        seatConfirmation: 'after_payment',
        learnerAccess: 'family_only',
      },
      reason: 'اكتمال',
    })
  ).body
  for (const action of ['submit', 'approve']) {
    const r = await admin.post(`${pp}/versions/${policyVersion}/actions`, {
      action,
      expectedRevision: pv.revision,
      reason: 'مراجعة',
    })
    expect(r.status, JSON.stringify(r.body)).toBe(200)
    pv = r.body
  }
  const ob = `/services/${service}/groups/${group}/offer`,
    o = await admin.post(ob, { name: 'خطة الحساب', reason: 'تجهيز' })
  offerVersion = o.body.version.id
  const def = {
    ...blankServiceOffer(),
    levelName: 'تمهيدي',
    startsOn: today,
    endsOn: today,
    ageOn: today,
    minAgeMonths: 0,
    ageMaxMode: 'unbounded',
    capacity: 10,
    paymentOptions: 'full_only',
    agreement: {
      ...blankServiceOffer().agreement,
      billingModel: 'fixed_total',
      currency: 'EGP',
      amountMinor: 10000,
      paymentMode: 'full',
      terms: 'شروط خاصة لا تظهر للمحاسب',
    },
  }
  let ov = (
    await admin.put(`${ob}/versions/${offerVersion}`, {
      expectedRevision: '1',
      definition: def,
      policyId: policy,
      policyVersionId: policyVersion,
      effectiveFrom: today,
      reason: 'اكتمال',
    })
  ).body
  for (const action of ['submit', 'approve']) {
    const r = await admin.post(`${ob}/versions/${offerVersion}/actions`, {
      action,
      expectedRevision: ov.revision,
      reason: 'اعتماد',
    })
    expect(r.status, JSON.stringify(r.body)).toBe(200)
    ov = r.body
  }
})
afterAll(async () => app.close())
async function request(prepared = true) {
  const result = await admin.post(`/learners/${learner}/service-requests`, {
    requestKey: crypto.randomUUID(),
    serviceId: service,
    branchId: fx.id.a1,
    reason: 'طلب حساب',
  })
  expect(result.status).toBe(201)
  const path = `/learners/${learner}/service-requests/${result.body.request.id}`
  if (!prepared) return { path, d: result.body as ServiceRequestDetail }
  const offer = (await admin.get(`/services/${service}/groups/${group}/offer`)).body
    .effectiveVersion
  const saved = await admin.put(path, {
    expectedRevision: result.body.revision,
    groupId: group,
    policyId: policy,
    policyVersionId: policyVersion,
    offerVersionId: offerVersion,
    levelName: offer.definition.levelName,
    startsOn: today,
    endsOn: today,
    agreement: serviceOfferAgreement(offer.definition, 'full'),
    reason: 'تجهيز حساب',
  })
  expect(saved.status, JSON.stringify(saved.body)).toBe(200)
  return { path, d: saved.body as ServiceRequestDetail }
}
const open = (d: ServiceRequestDetail) =>
  admin.post('/finance/ledger-accounts/from-request', {
    requestId: d.request.id,
    expectedRevision: d.revision,
    reason: 'فتح حساب مستقل دون فاتورة',
  })
describe('learner/service financial accounts over the existing ledger', () => {
  it('returns the same nursery totals as the existing statement with original invoice and receipt ids', async () => {
    const list = await cashier.get('/finance/ledger-accounts?kind=nursery')
    expect(list.status).toBe(200)
    expect(list.headers['cache-control']).toContain('no-store')
    const a = list.body.items.find((a: { learnerId: string }) => a.learnerId === fx.id.s1)
    expect(a).toBeTruthy()
    const d = await cashier.get(`/finance/ledger-accounts/${a.id}`),
      old = await cashier.get(`/finance/students/${fx.id.s1}/statement`)
    expect(d.status).toBe(200)
    expect(d.body.totals).toEqual(old.body.totals)
    expect(d.body.invoices.map((i: { id: string }) => i.id).sort()).toEqual(
      old.body.invoices.map((i: { id: string }) => i.id).sort(),
    )
    expect(d.body.payments.map((p: { id: string }) => p.id).sort()).toEqual(
      old.body.payments.map((p: { id: string }) => p.id).sort(),
    )
  })
  it('opens one account across concurrent attempts without creating debt, payment, nursery admission or a seat', async () => {
    const { d, path } = await request(),
      results = await Promise.all(Array.from({ length: 8 }, () => open(d)))
    expect(results.map((r) => r.status).filter((s) => s === 201)).toHaveLength(1)
    expect(results.every((r) => [200, 201].includes(r.status))).toBe(true)
    expect(new Set(results.map((r) => r.body.account.id)).size).toBe(1)
    const id = results[0]!.body.account.id,
      detail = await cashier.get(`/finance/ledger-accounts/${id}`)
    expect(detail.status).toBe(200)
    expect(detail.body.totals).toEqual({
      billedMinor: 0,
      paidMinor: 0,
      outstandingMinor: 0,
      receivedMinor: 0,
      unallocatedMinor: 0,
      invoiceCount: 0,
      paymentCount: 0,
    })
    const current = (await admin.get(path)).body as ServiceRequestDetail
    expect(current.financeAccountId).toBe(id)
    expect(current.revision).toBe(d.revision)
    expect(current.states).toEqual(d.states)
    const facts = await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query(
        `SELECT (SELECT count(*)::integer FROM students WHERE id=$1) AS nursery,(SELECT count(*)::integer FROM invoices WHERE student_id=$1) AS invoices,(SELECT count(*)::integer FROM payments WHERE student_id=$1) AS payments,(SELECT count(*)::integer FROM audit_logs WHERE entity_id=$2 AND action='finance_account.open') AS audits`,
        [learner, id],
      ),
    )
    expect(facts.rows[0]).toEqual({ nursery: 0, invoices: 0, payments: 0, audits: 1 })
  })
  it('keeps external identity and private agreement data out of financial reads and rejects another tenant', async () => {
    const { d } = await request(),
      opened = await open(d),
      id = opened.body.account.id
    const r = await cashier.get(`/finance/ledger-accounts/${id}`)
    expect(r.status).toBe(200)
    expect(r.body.account.learnerName).toBe('متعلم حساب مستقل')
    for (const key of [
      'dob',
      'address',
      'photoFileId',
      'agreement',
      'policySnapshot',
      'offerSnapshot',
    ])
      expect(r.body.account).not.toHaveProperty(key)
    expect(JSON.stringify(r.body)).not.toContain('شروط خاصة')
    expect((await cashier.get(`/learners/${learner}`)).status).toBe(403)
    expect((await teacher.get(`/finance/ledger-accounts/${id}`)).status).toBe(403)
    expect((await foreign.get(`/finance/ledger-accounts/${id}`)).status).toBe(404)
    expect(
      (
        await cashier.post('/finance/ledger-accounts/from-request', {
          requestId: d.request.id,
          expectedRevision: d.revision,
          reason: 'غير مخول',
        })
      ).status,
    ).toBe(403)
  })
  it('requires current plan/revision and refuses client-supplied financial or identity facts', async () => {
    const empty = await request(false)
    expect((await open(empty.d)).status).toBe(409)
    const { d } = await request()
    expect(
      (
        await admin.post('/finance/ledger-accounts/from-request', {
          requestId: d.request.id,
          expectedRevision: '1',
          reason: 'قديم',
        })
      ).status,
    ).toBe(409)
    expect(
      (
        await admin.post('/finance/ledger-accounts/from-request', {
          requestId: d.request.id,
          expectedRevision: d.revision,
          reason: 'تلاعب',
          amountMinor: 1,
          paid: true,
          branchId: fx.id.a2,
        })
      ).status,
    ).toBe(400)
  })
  it('filters the service context and prevents reading an account in another branch', async () => {
    const { d } = await request(),
      opened = await open(d)
    const a2 = await withTenant(app.db, adminCtx(fx.org), async (tx) => {
      const payment = (
        await tx.query(
          `INSERT INTO payments(organization_id,branch_id,student_id,income_type,amount_minor) VALUES($1,$2,$3,'other',100) RETURNING id`,
          [fx.org, fx.id.a2, fx.id.s3],
        )
      ).rows[0]!
      return (
        await tx.query('SELECT account_id FROM payment_ledger_accounts WHERE payment_id=$1', [
          payment.id,
        ])
      ).rows[0]!.account_id as string
    })
    expect((await cashier.get(`/finance/ledger-accounts/${a2}`)).status).toBe(404)
    const filter = await cashier.get(
      `/finance/ledger-accounts?kind=service&serviceId=${service}&q=${encodeURIComponent('متعلم حساب مستقل')}`,
    )
    expect(filter.body.items.map((a: { id: string }) => a.id)).toContain(opened.body.account.id)
    expect(
      filter.body.items.every(
        (a: { serviceId: string; kind: string }) => a.serviceId === service && a.kind === 'service',
      ),
    ).toBe(true)
  })
  it('keeps currency-separated general income accounts and reversals without an invented learner', async () => {
    await withTenant(app.db, adminCtx(fx.org), async (tx) => {
      for (const currency of ['USD', 'EUR'])
        await tx.query(
          `INSERT INTO payments(organization_id,branch_id,income_type,amount_minor,currency) VALUES($1,$2,'other',200,$3)`,
          [fx.org, fx.id.a1, currency],
        )
    })
    const list = await cashier.get('/finance/ledger-accounts?kind=general'),
      usd = list.body.items.find((a: { currency: string }) => a.currency === 'USD'),
      eur = list.body.items.find((a: { currency: string }) => a.currency === 'EUR')
    expect(usd.id).not.toBe(eur.id)
    expect(usd.learnerId).toBeNull()
    for (const a of [usd, eur])
      expect(
        (await cashier.get(`/finance/ledger-accounts/${a.id}`)).body.totals.receivedMinor,
      ).toBe(200)
  })
  it('paginates each ledger independently with stable full-account totals and actor-bound cursors', async () => {
    for (let n = 0; n < 2; n++) {
      expect(
        (
          await admin.post('/finance/invoices', {
            studentId: fx.id.s1,
            feeType: 'other',
            description: 'تصفح الحساب',
            amountMinor: 1000,
            dueOn: '2030-01-01',
          })
        ).status,
      ).toBe(201)
      expect(
        (
          await admin.post('/finance/payments', {
            studentId: fx.id.s1,
            incomeType: 'other',
            amountMinor: 100,
            autoAllocate: false,
          })
        ).status,
      ).toBe(201)
    }
    const id = (await cashier.get('/finance/ledger-accounts?kind=nursery')).body.items.find(
      (a: { learnerId: string }) => a.learnerId === fx.id.s1,
    ).id
    const d = (await cashier.get(`/finance/ledger-accounts/${id}?limit=1`)).body
    expect(d.invoices).toHaveLength(1)
    expect(d.payments).toHaveLength(1)
    expect(d.nextInvoiceCursor).toBeTruthy()
    expect(d.nextPaymentCursor).toBeTruthy()
    const next = await cashier.get(
      `/finance/ledger-accounts/${id}?limit=1&invoiceCursor=${encodeURIComponent(d.nextInvoiceCursor)}&paymentCursor=${encodeURIComponent(d.nextPaymentCursor)}`,
    )
    expect(next.body.totals).toEqual(d.totals)
    expect(next.body.invoices[0].id).not.toBe(d.invoices[0].id)
    expect(next.body.payments[0].id).not.toBe(d.payments[0].id)
    expect(
      (
        await admin.get(
          `/finance/ledger-accounts/${id}?invoiceCursor=${encodeURIComponent(d.nextInvoiceCursor)}`,
        )
      ).status,
    ).toBe(409)
  })
})
