import { beforeEach, afterEach, describe, it, expect } from 'vitest'
import { blankServiceOffer, type ServiceOfferDefinition } from '@fk/shared'
import { withTenant, type TenantContext, type TenantTx } from '../src'
import { buildWorld, insert, type World } from './world'

let w: World,
  admin: TenantContext,
  service: string,
  group: string,
  offer: string,
  version: string,
  policy: string,
  policyVersion: string,
  learner: string,
  today: string
const query = (sql: string, values: unknown[] = []) =>
  withTenant(w.db, admin, (tx) => tx.query(sql, values))
beforeEach(async () => {
  w = await buildWorld()
  admin = await w.as('admin')
  await withTenant(w.db, admin, async (tx) => {
    today = (await tx.query('SELECT app.organization_today()::text AS today')).rows[0]!.today
    learner = await insert(tx, 'learners', {
      organization_id: w.org.a,
      origin: 'independent',
      registration_branch_id: w.id.a1,
      name: 'متعلم مستقل للفواتير',
      dob: '2018-01-01',
    })
    service = await insert(tx, 'education_services', {
      organization_id: w.org.a,
      name: 'خدمة الفواتير',
    })
    group = await insert(tx, 'service_groups', {
      organization_id: w.org.a,
      service_id: service,
      branch_id: w.id.a1,
      name: 'مجموعة الفواتير',
      delivery_mode: 'online',
    })
    offer = await insert(tx, 'service_offers', {
      organization_id: w.org.a,
      service_id: service,
      group_id: group,
      name: 'سعر الخدمة',
    })
    version = await insert(tx, 'service_offer_versions', {
      organization_id: w.org.a,
      offer_id: offer,
      version_number: 1,
      definition: JSON.stringify(blankServiceOffer()),
      reason: 'تجهيز',
    })
    policy = await insert(tx, 'service_policies', {
      organization_id: w.org.a,
      service_id: service,
      name: 'اشتراك الخدمة',
      category: 'registration',
    })
    policyVersion = await insert(tx, 'service_policy_versions', {
      organization_id: w.org.a,
      policy_id: policy,
      version_number: 1,
      reason: 'تجهيز',
    })
    await tx.query(
      `UPDATE service_policy_versions SET content='شروط خاصة',owner_user_id=$2,effective_from=$3,registration_rules='{"schemaVersion":1,"groupSelection":"family_choice","seatConfirmation":"after_payment","learnerAccess":"family_only"}'::jsonb,revision=revision+1 WHERE id=$1`,
      [policyVersion, w.id.admin, today],
    )
    for (const status of ['submitted', 'approved'])
      await tx.query(
        'UPDATE service_policy_versions SET status=$2,revision=revision+1 WHERE id=$1',
        [policyVersion, status],
      )
  })
})
afterEach(async () => w.close())

const definition = (overrides: Partial<ServiceOfferDefinition> = {}): ServiceOfferDefinition => ({
  ...blankServiceOffer(),
  levelName: 'شهري',
  startsOn: today,
  endsOn: null,
  ageOn: today,
  minAgeMonths: 0,
  ageMaxMode: 'unbounded',
  capacity: 2,
  paymentOptions: 'full_only',
  agreement: {
    ...blankServiceOffer().agreement,
    billingModel: 'monthly',
    currency: 'EGP',
    amountMinor: 10000,
    paymentMode: 'full',
    monthlyPeriod: 'calendar',
    partialMonthBilling: 'prorated',
  },
  ...overrides,
})
type Prepared = { request: string; account: string; definition: ServiceOfferDefinition }
async function prepare(overrides: Partial<ServiceOfferDefinition> = {}): Promise<Prepared> {
  const d = definition(overrides)
  await query(
    'UPDATE service_offer_versions SET definition=$2::jsonb,policy_id=$3,policy_version_id=$4,effective_from=$5,revision=revision+1 WHERE id=$1',
    [version, JSON.stringify(d), policy, policyVersion, today],
  )
  for (const status of ['submitted', 'approved'])
    await query('UPDATE service_offer_versions SET status=$2,revision=revision+1 WHERE id=$1', [
      version,
      status,
    ])
  return withTenant(w.db, admin, async (tx) => {
    const request = await insert(tx, 'service_registration_requests', {
      organization_id: w.org.a,
      learner_id: learner,
      service_id: service,
      branch_id: w.id.a1,
      request_key: crypto.randomUUID(),
      request_hash: 'c'.repeat(64),
    })
    await insert(
      tx,
      'service_registration_request_versions',
      {
        organization_id: w.org.a,
        request_id: request,
        revision: 1,
        group_id: group,
        policy_id: policy,
        policy_version_id: policyVersion,
        level_name: d.levelName,
        starts_on: d.startsOn,
        ends_on: d.endsOn,
        agreement: JSON.stringify(d.agreement),
        offer_version_id: version,
        reason: 'اتفاق شهري',
      },
      false,
    )
    const account = await insert(tx, 'finance_ledger_accounts', {
      organization_id: w.org.a,
      kind: 'service',
      source_request_id: request,
      source_request_revision: 1,
      reason: 'فتح حساب شهري',
    })
    return { request, account, definition: d }
  })
}
const calculate = (p: Prepared, index = 0) =>
  query('SELECT app.service_monthly_period($1,1,$2) AS period', [p.request, index]).then(
    (r) => r.rows[0]!.period,
  )
const head = (tx: TenantTx, p: Prepared, extra: Record<string, unknown> = {}) =>
  insert(tx, 'service_monthly_agreements', {
    organization_id: w.org.a,
    request_id: p.request,
    request_revision: 1,
    account_id: p.account,
    reason: 'تثبيت اتفاق شهري',
    ...extra,
  })
const period = (tx: TenantTx, id: string, index = 0, extra: Record<string, unknown> = {}) =>
  insert(tx, 'service_monthly_invoice_periods', {
    organization_id: w.org.a,
    agreement_id: id,
    period_index: index,
    due_on: today,
    reason: 'فاتورة الفترة',
    ...extra,
  })
async function invoice(tx: TenantTx, p: Prepared, id: string, extra: Record<string, unknown> = {}) {
  const row = (await tx.query('SELECT * FROM service_monthly_invoice_periods WHERE id=$1', [id]))
    .rows[0]!
  return insert(tx, 'invoices', {
    organization_id: w.org.a,
    branch_id: w.id.a1,
    student_id: null,
    fee_type: 'other',
    description: 'لا تظهر شروط خاصة هنا',
    amount_minor: Number(row.amount_minor),
    currency: 'EGP',
    issued_on: today,
    due_on: today,
    service_account_id: p.account,
    service_monthly_period_id: id,
    ...extra,
  })
}
async function issue(p: Prepared) {
  return withTenant(w.db, admin, async (tx) => {
    const agreement = await head(tx, p),
      id = await period(tx, agreement),
      inv = await invoice(tx, p, id)
    return { agreement, period: id, invoice: inv }
  })
}
async function next(p: Prepared, id: string, index: number) {
  return withTenant(w.db, admin, async (tx) => {
    const pid = await period(tx, id, index),
      inv = await invoice(tx, p, pid)
    return { period: pid, invoice: inv }
  })
}
async function collect(p: Prepared, inv: string, amount: number) {
  return withTenant(w.db, await w.as('acc1'), async (tx) => {
    const id = await insert(tx, 'payments', {
      organization_id: w.org.a,
      branch_id: w.id.a1,
      student_id: null,
      service_account_id: p.account,
      service_invoice_id: inv,
      income_type: 'other',
      amount_minor: amount,
      currency: 'EGP',
    })
    await insert(tx, 'payment_allocations', {
      organization_id: w.org.a,
      payment_id: id,
      invoice_id: inv,
      amount_minor: amount,
    })
    return id
  })
}
const confirm = (p: Prepared) =>
  withTenant(w.db, admin, (tx) =>
    insert(tx, 'service_enrollments', {
      organization_id: w.org.a,
      request_id: p.request,
      request_revision: 1,
      reason: 'تأكيد شهري',
    }),
  )

describe('immutable canonical monthly billing over existing service ledger', () => {
  it('calculates calendar first and final partial periods with exact minor-unit rounding', async () => {
    const p = await prepare({ startsOn: '2026-10-15', endsOn: '2026-11-05' })
    expect(await calculate(p)).toEqual({
      canonicalStart: '2026-10-01',
      canonicalEnd: '2026-10-31',
      startsOn: '2026-10-15',
      endsOn: '2026-10-31',
      fullDays: 31,
      coveredDays: 17,
      amountMinor: 5484,
      isPartial: true,
    })
    expect(await calculate(p, 1)).toMatchObject({
      startsOn: '2026-11-01',
      endsOn: '2026-11-05',
      fullDays: 30,
      coveredDays: 5,
      amountMinor: 1667,
    })
    await expect(calculate(p, 2)).rejects.toThrow('outside the saved agreement dates')
  })
  it('anchors every anniversary to the original day instead of drifting after February', async () => {
    const d = definition(),
      p = await prepare({
        startsOn: '2026-01-31',
        agreement: { ...d.agreement, monthlyPeriod: 'subscription_date' },
      })
    expect(await calculate(p)).toMatchObject({
      canonicalStart: '2026-01-31',
      canonicalEnd: '2026-02-27',
      fullDays: 28,
      amountMinor: 10000,
      isPartial: false,
    })
    expect(await calculate(p, 1)).toMatchObject({
      canonicalStart: '2026-02-28',
      canonicalEnd: '2026-03-30',
      fullDays: 31,
    })
    expect(await calculate(p, 2)).toMatchObject({
      canonicalStart: '2026-03-31',
      canonicalEnd: '2026-04-29',
    })
  })
  it('supports leap dates and early four-digit years', async () => {
    const p = await prepare({ startsOn: '0099-02-15', endsOn: '0099-03-10' })
    expect(await calculate(p)).toMatchObject({
      canonicalStart: '0099-02-01',
      canonicalEnd: '0099-02-28',
      amountMinor: 5000,
    })
  })
  it('uses explicitly selected full charging for partial first and final periods', async () => {
    const d = definition(),
      p = await prepare({
        startsOn: '2026-10-15',
        endsOn: '2026-11-05',
        agreement: { ...d.agreement, partialMonthBilling: 'full' },
      })
    expect((await calculate(p)).amountMinor).toBe(10000)
    expect((await calculate(p, 1)).amountMinor).toBe(10000)
  })
  it('saves one head, first period and invoice atomically and preserves original financial context', async () => {
    const p = await prepare(),
      x = await issue(p),
      row = (
        await query(
          `SELECT i.student_id,i.service_issue_id,i.service_line,i.service_monthly_period_id,a.account_id FROM invoices i JOIN invoice_ledger_accounts a ON a.invoice_id=i.id WHERE i.id=$1`,
          [x.invoice],
        )
      ).rows[0]!
    expect(row).toEqual({
      student_id: null,
      service_issue_id: null,
      service_line: null,
      service_monthly_period_id: x.period,
      account_id: p.account,
    })
    await expect(withTenant(w.db, admin, (tx) => head(tx, p))).rejects.toThrow()
    expect(
      (
        await query(
          'SELECT count(*)::integer AS n FROM service_monthly_agreements WHERE request_id=$1',
          [p.request],
        )
      ).rows[0]!.n,
    ).toBe(1)
  })
  it('rolls back missing initial invoices and orphaned later periods', async () => {
    const p = await prepare()
    await expect(withTenant(w.db, admin, (tx) => head(tx, p))).rejects.toThrow(
      'first invoice must be saved atomically',
    )
    const x = await issue(p)
    await expect(withTenant(w.db, admin, (tx) => period(tx, x.agreement, 1))).rejects.toThrow(
      'invoice must be saved atomically',
    )
    expect(
      (
        await query(
          'SELECT count(*)::integer AS n FROM service_monthly_invoice_periods WHERE agreement_id=$1',
          [x.agreement],
        )
      ).rows[0]!.n,
    ).toBe(1)
  })
  it('requires sequential nonduplicated periods even under concurrent attempts', async () => {
    const p = await prepare(),
      x = await issue(p)
    await expect(next(p, x.agreement, 2)).rejects.toThrow('without skipping')
    const r = await Promise.allSettled([next(p, x.agreement, 1), next(p, x.agreement, 1)])
    expect(r.filter((v) => v.status === 'fulfilled')).toHaveLength(1)
    expect(
      (
        await query(
          'SELECT count(*)::integer AS n FROM service_monthly_invoice_periods WHERE agreement_id=$1',
          [x.agreement],
        )
      ).rows[0]!.n,
    ).toBe(2)
  })
  it('rejects forged money/context and freezes the billed request', async () => {
    const p = await prepare(),
      x = await issue(p)
    await expect(
      withTenant(w.db, admin, (tx) => period(tx, x.agreement, 1, { amount_minor: 1 })),
    ).rejects.toThrow('derived from the saved agreement')
    await expect(
      withTenant(w.db, admin, async (tx) => {
        const pid = await period(tx, x.agreement, 1)
        return invoice(tx, p, pid, { service_line: 1 })
      }),
    ).rejects.toThrow('does not match its canonical period')
    await expect(
      query(
        `INSERT INTO service_registration_request_versions(organization_id,request_id,revision,agreement,reason) VALUES($1,$2,2,$3::jsonb,'تغيير')`,
        [w.org.a, p.request, JSON.stringify(p.definition.agreement)],
      ),
    ).rejects.toThrow('billed service agreement is locked')
  })
  it('continues the saved price after a new plan is approved but refuses inactive contexts', async () => {
    const p = await prepare(),
      x = await issue(p),
      id = await withTenant(w.db, admin, (tx) =>
        insert(tx, 'service_offer_versions', {
          organization_id: w.org.a,
          offer_id: offer,
          version_number: 2,
          definition: JSON.stringify({
            ...p.definition,
            agreement: { ...p.definition.agreement, amountMinor: 20000 },
          }),
          policy_id: policy,
          policy_version_id: policyVersion,
          effective_from: today,
          reason: 'سعر جديد',
        }),
      )
    for (const status of ['submitted', 'approved'])
      await query('UPDATE service_offer_versions SET status=$2,revision=revision+1 WHERE id=$1', [
        id,
        status,
      ])
    const n = await next(p, x.agreement, 1)
    expect(
      Number(
        (await query('SELECT amount_minor FROM invoices WHERE id=$1', [n.invoice])).rows[0]!
          .amount_minor,
      ),
    ).toBe(10000)
    await query("UPDATE service_groups SET status='inactive',revision=revision+1 WHERE id=$1", [
      group,
    ])
    await expect(next(p, x.agreement, 2)).rejects.toThrow('active service group and branch')
  })
  it('confirms an open-ended monthly seat after only its first original invoice is fully paid', async () => {
    const p = await prepare(),
      x = await issue(p),
      amount = Number(
        (await query('SELECT amount_minor FROM invoices WHERE id=$1', [x.invoice])).rows[0]!
          .amount_minor,
      )
    await expect(confirm(p)).rejects.toThrow('pay the first agreed')
    await collect(p, x.invoice, amount)
    const enrollment = await confirm(p),
      row = (
        await query(
          'SELECT invoice_issue_id,monthly_agreement_id,ends_on,required_payment_minor FROM service_enrollments WHERE id=$1',
          [enrollment],
        )
      ).rows[0]!
    expect(row).toEqual({
      invoice_issue_id: null,
      monthly_agreement_id: x.agreement,
      ends_on: null,
      required_payment_minor: amount,
    })
    await next(p, x.agreement, 1)
    expect(
      (await query('SELECT app.service_group_seat_usage($1,$2::date,NULL) AS n', [group, today]))
        .rows[0]!.n,
    ).toBe(1)
  })
  it('rejects unconfigured partial rules and invalid periods without inventing a charge', async () => {
    const d = definition()
    await expect(
      prepare({ agreement: { ...d.agreement, partialMonthBilling: null } }),
    ).rejects.toThrow('complete the offer')
  })
  it('keeps monthly heads private from cashier, teacher and foreign organization', async () => {
    const p = await prepare()
    await issue(p)
    const limited = {
      ...admin,
      permissions: ['learners', 'learners.read', 'services', 'services.read'] as const,
    }
    await withTenant(w.db, limited, async (tx) => {
      expect(
        (
          await tx.query('SELECT id FROM service_monthly_agreements WHERE request_id=$1', [
            p.request,
          ])
        ).rows,
      ).toHaveLength(1)
      expect((await tx.query('SELECT * FROM service_monthly_invoice_periods')).rows).toHaveLength(0)
    })
    for (const context of [await w.as('acc1'), await w.as('t1'), await w.as('bAdmin')]) {
      expect(
        (
          await withTenant(w.db, context, (tx) =>
            tx.query('SELECT * FROM service_monthly_agreements WHERE request_id=$1', [p.request]),
          )
        ).rows,
      ).toHaveLength(0)
      await expect(withTenant(w.db, context, (tx) => head(tx, p))).rejects.toThrow()
    }
  })
})
