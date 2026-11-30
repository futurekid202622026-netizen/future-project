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
const definition = (installments = false): ServiceOfferDefinition => ({
  ...blankServiceOffer(),
  levelName: 'تمهيدي',
  startsOn: today,
  endsOn: today,
  ageOn: today,
  minAgeMonths: 0,
  ageMaxMode: 'unbounded',
  capacity: 10,
  paymentOptions: installments ? 'installments_only' : 'full_only',
  agreement: {
    ...blankServiceOffer().agreement,
    billingModel: 'fixed_total',
    currency: 'EGP',
    amountMinor: 10000,
    paymentMode: installments ? 'installments' : 'full',
    installments: installments
      ? [
          { dueOn: today, amountMinor: 3000 },
          { dueOn: today, amountMinor: 7000 },
        ]
      : [],
  },
})
type Prepared = { request: string; account: string; definition: ServiceOfferDefinition }
async function prepare(
  installments = false,
  overrides: Partial<ServiceOfferDefinition> = {},
): Promise<Prepared> {
  const d = { ...definition(installments), ...overrides }
  await query(
    'UPDATE service_offer_versions SET definition=$2::jsonb,policy_id=$3,policy_version_id=$4,effective_from=$5,revision=revision+1 WHERE id=$1',
    [version, JSON.stringify(d), policy, policyVersion, today],
  )
  for (const status of ['submitted', 'approved'])
    await query('UPDATE service_offer_versions SET status=$2,revision=revision+1 WHERE id=$1', [
      version,
      status,
    ])
  return anotherRequest(d)
}
const issue = (tx: TenantTx, p: Prepared, overrides: Record<string, unknown> = {}) =>
  insert(tx, 'service_invoice_issues', {
    organization_id: w.org.a,
    request_id: p.request,
    request_revision: 1,
    account_id: p.account,
    due_on: p.definition.agreement.paymentMode === 'full' ? today : null,
    reason: 'إصدار الاتفاق',
    ...overrides,
  })
const line = (
  tx: TenantTx,
  p: Prepared,
  id: string,
  index = 1,
  overrides: Record<string, unknown> = {},
) =>
  insert(tx, 'invoices', {
    organization_id: w.org.a,
    branch_id: w.id.a1,
    student_id: null,
    service_issue_id: id,
    service_line: index,
    service_account_id: p.account,
    fee_type: 'other',
    description: 'لا ينسخ هذا النص الخاص',
    amount_minor:
      p.definition.agreement.paymentMode === 'full'
        ? p.definition.agreement.amountMinor
        : p.definition.agreement.installments[index - 1]!.amountMinor,
    currency: 'EGP',
    issued_on: today,
    due_on: today,
    ...overrides,
  })
async function post(p: Prepared) {
  return withTenant(w.db, admin, async (tx) => {
    const id = await issue(tx, p),
      ids = []
    for (
      let n = 1;
      n <=
      (p.definition.agreement.paymentMode === 'full'
        ? 1
        : p.definition.agreement.installments.length);
      n++
    )
      ids.push(await line(tx, p, id, n))
    return { id, ids }
  })
}
async function payment(
  tx: TenantTx,
  p: Prepared,
  invoice: string,
  amount = 1000,
  overrides: Record<string, unknown> = {},
) {
  return insert(tx, 'payments', {
    organization_id: w.org.a,
    branch_id: w.id.a1,
    student_id: null,
    service_account_id: p.account,
    service_invoice_id: invoice,
    income_type: 'other',
    amount_minor: amount,
    currency: 'EGP',
    ...overrides,
  })
}
const allocate = (tx: TenantTx, paymentId: string, invoiceId: string, amount = 1000) =>
  insert(tx, 'payment_allocations', {
    organization_id: w.org.a,
    payment_id: paymentId,
    invoice_id: invoiceId,
    amount_minor: amount,
  })

const confirm = (p: Prepared, facts: Record<string, unknown> = {}, context = admin) =>
  withTenant(w.db, context, (tx) =>
    insert(tx, 'service_enrollments', {
      organization_id: w.org.a,
      request_id: p.request,
      request_revision: 1,
      reason: 'تأكيد وحجز مقعد',
      ...facts,
    }),
  )
async function collect(p: Prepared, invoice: string, amount: number) {
  return withTenant(w.db, await w.as('acc1'), async (tx) => {
    const id = await payment(tx, p, invoice, amount)
    await allocate(tx, id, invoice, amount)
    return id
  })
}
async function newLearner() {
  return withTenant(w.db, admin, (tx) =>
    insert(tx, 'learners', {
      organization_id: w.org.a,
      origin: 'independent',
      registration_branch_id: w.id.a1,
      name: 'متعلم مقعد ' + crypto.randomUUID(),
      dob: '2018-01-01',
    }),
  )
}
async function anotherRequest(
  d: ServiceOfferDefinition,
  learnerId = learner,
  groupId = group,
  versionId = version,
): Promise<Prepared> {
  return withTenant(w.db, admin, async (tx) => {
    const request = await insert(tx, 'service_registration_requests', {
      organization_id: w.org.a,
      learner_id: learnerId,
      service_id: service,
      branch_id: w.id.a1,
      request_key: crypto.randomUUID(),
      request_hash: 'b'.repeat(64),
      created_by: w.id.admin,
    })
    await tx.query(
      `INSERT INTO service_registration_request_versions(organization_id,request_id,revision,group_id,policy_id,policy_version_id,level_name,starts_on,ends_on,agreement,reason,created_by,offer_version_id) VALUES($1,$2,1,$3,$4,$5,'تمهيدي',$6,$7,$8::jsonb,'اتفاق',$9,$10)`,
      [
        w.org.a,
        request,
        groupId,
        policy,
        policyVersion,
        d.startsOn,
        d.endsOn,
        JSON.stringify(d.agreement),
        w.id.admin,
        versionId,
      ],
    )
    const prior = (
      await tx.query(
        'SELECT id FROM finance_ledger_accounts WHERE learner_id=$1 AND service_id=$2 AND branch_id=$3 AND currency=$4',
        [learnerId, service, w.id.a1, d.agreement.currency],
      )
    ).rows[0]
    const account =
      prior?.id ??
      (await insert(tx, 'finance_ledger_accounts', {
        organization_id: w.org.a,
        kind: 'service',
        source_request_id: request,
        source_request_revision: 1,
        reason: 'حساب الخدمة',
      }))
    return { request, account, definition: d }
  })
}
async function nextPlan(d: ServiceOfferDefinition, groupId = group) {
  return withTenant(w.db, admin, async (tx) => {
    let head = offer
    if (groupId !== group)
      head = await insert(tx, 'service_offers', {
        organization_id: w.org.a,
        service_id: service,
        group_id: groupId,
        name: 'خطة المجموعة الأخرى',
      })
    const n = (
      await tx.query(
        'SELECT coalesce(max(version_number),0)+1 AS n FROM service_offer_versions WHERE offer_id=$1',
        [head],
      )
    ).rows[0]!.n
    const id = await insert(tx, 'service_offer_versions', {
      organization_id: w.org.a,
      offer_id: head,
      version_number: n,
      definition: JSON.stringify(blankServiceOffer()),
      reason: 'إصدار جديد',
    })
    await tx.query(
      'UPDATE service_offer_versions SET definition=$2::jsonb,policy_id=$3,policy_version_id=$4,effective_from=$5,revision=revision+1 WHERE id=$1',
      [id, JSON.stringify(d), policy, policyVersion, today],
    )
    for (const status of ['submitted', 'approved'])
      await tx.query(
        'UPDATE service_offer_versions SET status=$2,revision=revision+1 WHERE id=$1',
        [id, status],
      )
    return id
  })
}
async function beforePayment() {
  // Configure before the first plan is approved; this is an explicit fixture choice.
  const fresh = await withTenant(w.db, admin, async (tx) => {
    const number = (
      await tx.query(
        'SELECT coalesce(max(version_number),0)+1 AS n FROM service_policy_versions WHERE policy_id=$1',
        [policy],
      )
    ).rows[0]!.n
    const id = await insert(tx, 'service_policy_versions', {
      organization_id: w.org.a,
      policy_id: policy,
      version_number: number,
      reason: 'الدفع لاحقًا',
    })
    await tx.query(
      `UPDATE service_policy_versions SET content='الدفع لاحقًا',owner_user_id=$2,effective_from=$3,registration_rules='{"schemaVersion":1,"groupSelection":"family_choice","seatConfirmation":"before_payment","learnerAccess":"family_only"}'::jsonb,revision=revision+1 WHERE id=$1`,
      [id, w.id.admin, today],
    )
    for (const status of ['submitted', 'approved'])
      await tx.query(
        'UPDATE service_policy_versions SET status=$2,revision=revision+1 WHERE id=$1',
        [id, status],
      )
    return id
  })
  policyVersion = fresh
}
describe('confirmed service registration and atomic dated seats', () => {
  it('confirms unpaid before-payment registration with canonical immutable facts and no nursery record', async () => {
    await beforePayment()
    const p = await prepare(),
      issued = await post(p),
      id = await confirm(p)
    const row = (await query('SELECT * FROM service_enrollments WHERE id=$1', [id])).rows[0]!
    expect(row).toMatchObject({
      request_id: p.request,
      request_revision: 1,
      invoice_issue_id: issued.id,
      learner_id: learner,
      service_id: service,
      group_id: group,
      branch_id: w.id.a1,
      required_payment_minor: 0,
      required_invoice_id: issued.ids[0],
      capacity_version_id: version,
      capacity_limit: 10,
      confirmed_by: w.id.admin,
    })
    expect(row.registration_rules.seatConfirmation).toBe('before_payment')
    expect((await query('SELECT id FROM students WHERE id=$1', [learner])).rows).toHaveLength(0)
    expect(
      (await query('SELECT app.service_group_seat_usage($1,$2,$2) AS n', [group, today])).rows[0]!
        .n,
    ).toBe(1)
    await expect(
      query("UPDATE service_enrollments SET reason='تغيير' WHERE id=$1", [id]),
    ).rejects.toThrow()
    await expect(query('DELETE FROM service_enrollments WHERE id=$1', [id])).rejects.toThrow()
  })
  it('requires actual full one-time payment and ignores credits as proof of payment', async () => {
    const p = await prepare(),
      issued = await post(p)
    await expect(confirm(p)).rejects.toThrow('pay the first agreed installment')
    await collect(p, issued.ids[0]!, 1000)
    await expect(confirm(p)).rejects.toThrow('pay the first agreed installment')
    await withTenant(w.db, admin, (tx) =>
      line(tx, p, issued.id, 1, { amount_minor: -9000, reverses_invoice_id: issued.ids[0] }),
    )
    expect(
      (
        await query('SELECT outstanding_minor FROM invoice_balances WHERE invoice_id=$1', [
          issued.ids[0],
        ])
      ).rows[0]!.outstanding_minor,
    ).toBe(0)
    await expect(confirm(p)).rejects.toThrow('pay the first agreed installment')
  })
  it('confirms after numbered installment1 only, without requiring later installments', async () => {
    const p = await prepare(true),
      issued = await post(p)
    const other = await anotherRequest(p.definition, await newLearner()),
      otherIssued = await post(other)
    await collect(other, otherIssued.ids[1]!, 7000)
    await expect(confirm(other)).rejects.toThrow('pay the first agreed installment')
    await collect(p, issued.ids[0]!, 3000)
    const id = await confirm(p)
    expect(
      (
        await query(
          'SELECT required_payment_minor,required_invoice_id FROM service_enrollments WHERE id=$1',
          [id],
        )
      ).rows[0],
    ).toEqual({ required_payment_minor: 3000, required_invoice_id: issued.ids[0] })
    expect(
      (
        await query('SELECT outstanding_minor FROM invoice_balances WHERE invoice_id=$1', [
          issued.ids[1],
        ])
      ).rows[0]!.outstanding_minor,
    ).toBe(7000)
  })
  it('serializes last-seat contenders across different learners without overselling', async () => {
    await beforePayment()
    const p = await prepare(false, { capacity: 1 }),
      other = await anotherRequest(p.definition, await newLearner())
    await post(p)
    await post(other)
    const results = await Promise.allSettled([confirm(p), confirm(other)])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1)
    expect(
      (await query('SELECT * FROM service_enrollments WHERE group_id=$1', [group])).rows,
    ).toHaveLength(1)
  })
  it('serializes duplicate learner/service registrations across different groups', async () => {
    await beforePayment()
    const p = await prepare()
    const secondGroup = await withTenant(w.db, admin, (tx) =>
      insert(tx, 'service_groups', {
        organization_id: w.org.a,
        service_id: service,
        branch_id: w.id.a1,
        name: 'مجموعة ثانية',
        delivery_mode: 'in_person',
      }),
    )
    const secondVersion = await nextPlan(p.definition, secondGroup),
      other = await anotherRequest(p.definition, learner, secondGroup, secondVersion)
    await post(p)
    await post(other)
    const results = await Promise.allSettled([confirm(p), confirm(other)])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect(
      (
        await query('SELECT * FROM service_enrollments WHERE learner_id=$1 AND service_id=$2', [
          learner,
          service,
        ])
      ).rows,
    ).toHaveLength(1)
  })
  it('uses live capacity across price versions while honoring the old billed agreement and rules', async () => {
    await beforePayment()
    const p = await prepare(),
      other = await anotherRequest(p.definition, await newLearner())
    await post(p)
    await post(other)
    const live = await nextPlan({
      ...p.definition,
      capacity: 1,
      agreement: { ...p.definition.agreement, amountMinor: 20000 },
    })
    expect(
      (await query('SELECT app.service_offer_current($1) AS current', [version])).rows[0]!.current,
    ).toBe(false)
    const id = await confirm(p)
    expect(
      (
        await query(
          'SELECT capacity_version_id,capacity_limit FROM service_enrollments WHERE id=$1',
          [id],
        )
      ).rows[0],
    ).toEqual({ capacity_version_id: live, capacity_limit: 1 })
    await expect(confirm(other)).rejects.toThrow('no service group seats')
  })
  it('retains a confirmed seat after refund while actual cash allocation falls', async () => {
    const p = await prepare(true),
      issued = await post(p),
      cash = await collect(p, issued.ids[0]!, 3000),
      id = await confirm(p)
    await withTenant(w.db, admin, async (tx) => {
      const refund = await payment(tx, p, issued.ids[0]!, -1000, { reverses_payment_id: cash })
      await allocate(tx, refund, issued.ids[0]!, -1000)
    })
    expect((await query('SELECT id FROM service_enrollments WHERE id=$1', [id])).rows).toHaveLength(
      1,
    )
    expect(
      (
        await query(
          'SELECT sum(amount_minor)::bigint AS paid FROM payment_allocations WHERE invoice_id=$1',
          [issued.ids[0]],
        )
      ).rows[0]!.paid,
    ).toBe(2000)
    expect(
      (await query('SELECT app.service_group_seat_usage($1,$2,$2) AS n', [group, today])).rows[0]!
        .n,
    ).toBe(1)
  })
  it('confirms the saved billed rules after a newer policy supersedes their plan dependency', async () => {
    await beforePayment()
    const p = await prepare()
    await post(p)
    await beforePayment()
    expect(
      (await query('SELECT app.service_offer_current($1) AS current', [version])).rows[0]!.current,
    ).toBe(false)
    const id = await confirm(p)
    expect(
      (await query('SELECT required_payment_minor FROM service_enrollments WHERE id=$1', [id]))
        .rows[0]!.required_payment_minor,
    ).toBe(0)
  })
  it('rejects forged derived facts, stale revision, missing issuance and inactive groups', async () => {
    await beforePayment()
    const p = await prepare()
    await expect(confirm(p)).rejects.toThrow('issue the fixed total agreement')
    await post(p)
    await expect(confirm(p, { request_revision: 2 })).rejects.toThrow('revision changed')
    for (const facts of [
      { learner_id: w.id.s1 },
      { required_payment_minor: 999 },
      { capacity_limit: 100 },
      { confirmed_by: w.id.t1 },
      { confirmed_at: '2000-01-01' },
    ])
      await expect(confirm(p, facts)).rejects.toThrow('facts are derived')
    await query("UPDATE service_groups SET status='inactive',revision=revision+1 WHERE id=$1", [
      group,
    ])
    await expect(confirm(p)).rejects.toThrow('active service group and branch')
    expect(
      (await query('SELECT * FROM service_enrollments WHERE request_id=$1', [p.request])).rows,
    ).toHaveLength(0)
  })
  it('denies finance staff/teachers/other tenants both registration writes and private seat reads', async () => {
    await beforePayment()
    const p = await prepare()
    await post(p)
    const id = await confirm(p)
    for (const key of ['acc1', 't1', 'm2', 'bAdmin']) {
      const context = await w.as(key)
      expect(
        (
          await withTenant(w.db, context, (tx) =>
            tx.query('SELECT * FROM service_enrollments WHERE id=$1', [id]),
          )
        ).rows,
      ).toHaveLength(0)
      await expect(confirm(p, {}, context)).rejects.toThrow()
    }
  })
  it('measures peak dated occupancy instead of summing disjoint overlaps', async () => {
    await beforePayment()
    const dates = (
      await query(
        'SELECT app.organization_today()::text AS a,(app.organization_today()+4)::text AS b,(app.organization_today()+5)::text AS c,(app.organization_today()+9)::text AS d',
      )
    ).rows[0]!
    const p = await prepare(false, { startsOn: dates.a, endsOn: dates.b, capacity: 2 })
    await post(p)
    await confirm(p)
    const d2 = { ...p.definition, startsOn: dates.c, endsOn: dates.d }
    const v2 = await nextPlan(d2),
      p2 = await anotherRequest(d2, learner, group, v2)
    await post(p2)
    await confirm(p2)
    expect(
      (await query('SELECT app.service_group_seat_usage($1,$2,$3) AS n', [group, dates.a, dates.d]))
        .rows[0]!.n,
    ).toBe(1)
    const d3 = { ...p.definition, startsOn: dates.a, endsOn: dates.d },
      v3 = await nextPlan(d3),
      p3 = await anotherRequest(d3, await newLearner(), group, v3)
    await post(p3)
    await confirm(p3)
    expect(
      (await query('SELECT app.service_group_seat_usage($1,$2,$3) AS n', [group, dates.a, dates.d]))
        .rows[0]!.n,
    ).toBe(2)
    const another = await anotherRequest(d3, await newLearner(), group, v3)
    await post(another)
    await expect(confirm(another)).rejects.toThrow('no service group seats')
  })
})
