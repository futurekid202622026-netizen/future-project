import { beforeEach, afterEach, describe, it, expect } from 'vitest'
import { blankServiceOffer, type ServiceOfferDefinition } from '@fk/shared'
import { withTenant, type TenantContext, type TenantTx } from '../src'
import { buildWorld, insert, adminCtx, type World } from './world'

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
  return withTenant(w.db, admin, async (tx) => {
    const request = await insert(tx, 'service_registration_requests', {
      organization_id: w.org.a,
      learner_id: learner,
      service_id: service,
      branch_id: w.id.a1,
      request_key: crypto.randomUUID(),
      request_hash: 'a'.repeat(64),
      created_by: w.id.admin,
    })
    await tx.query(
      `INSERT INTO service_registration_request_versions(organization_id,request_id,revision,group_id,policy_id,policy_version_id,level_name,starts_on,ends_on,agreement,reason,created_by,offer_version_id) VALUES($1,$2,1,$3,$4,$5,'تمهيدي',$6,$6,$7::jsonb,'اتفاق',$8,$9)`,
      [
        w.org.a,
        request,
        group,
        policy,
        policyVersion,
        today,
        JSON.stringify(d.agreement),
        w.id.admin,
        version,
      ],
    )
    const account = await insert(tx, 'finance_ledger_accounts', {
      organization_id: w.org.a,
      kind: 'service',
      source_request_id: request,
      source_request_revision: 1,
      reason: 'حساب الخدمة',
    })
    return { request, account, definition: d }
  })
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
        ? 10000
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

describe('service invoice database invariants', () => {
  it('projects an independent service invoice only to its explicitly selected current billing contact', async () => {
    const p = await prepare(),
      posted = await post(p)
    await withTenant(w.db, admin, async (tx) => {
      await tx.query(
        `INSERT INTO learner_family_versions(organization_id,learner_id,guardian_id,revision,relation,active,valid_from,entry_count,reason,created_by)
       VALUES($1,$2,$3,1,'father',true,$4,0,'Explicit billing family link',$5)`,
        [w.org.a, learner, w.id.g1, today, w.id.admin],
      )
      await insert(tx, 'learner_billing_contacts', {
        organization_id: w.org.a,
        learner_id: learner,
        guardian_id: w.id.g1,
      })
    })
    await withTenant(w.db, adminCtx(w.org.a), (tx) =>
      tx.query('SELECT app.dispatch_notification_events(100)'),
    )
    const parent = await w.as('p1')
    const items = await withTenant(
      w.db,
      parent,
      async (tx) =>
        (
          await tx.query<{
            result: { items: { entityId: string; studentId: string; outstandingMinor: string }[] }
          }>('SELECT app.notification_inbox() AS result')
        ).rows[0]!.result.items,
    )
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      entityId: posted.ids[0],
      studentId: learner,
      outstandingMinor: '10000',
    })
    await withTenant(w.db, parent, async (tx) => {
      expect((await tx.query('SELECT * FROM learners WHERE id=$1', [learner])).rows).toEqual([])
      expect((await tx.query('SELECT * FROM invoices WHERE id=$1', [posted.ids[0]])).rows).toEqual(
        [],
      )
    })
    const paid = await withTenant(w.db, admin, async (tx) => {
      const id = await payment(tx, p, posted.ids[0]!)
      await allocate(tx, id, posted.ids[0]!)
      return id
    })
    await withTenant(w.db, adminCtx(w.org.a), (tx) =>
      tx.query('SELECT app.dispatch_notification_events(100)'),
    )
    const receiptId = await withTenant(
      w.db,
      parent,
      async (tx) =>
        (
          await tx.query<{ result: { items: { id: string; kind: string; entityId: string }[] } }>(
            'SELECT app.notification_inbox() AS result',
          )
        ).rows[0]!.result.items.find((n) => n.kind === 'payment_received' && n.entityId === paid)!
          .id,
    )
    expect(
      await withTenant(
        w.db,
        parent,
        async (tx) =>
          (
            await tx.query<{ result: Record<string, unknown> }>(
              "SELECT app.notification_inbox('receipt',$1) AS result",
              [receiptId],
            )
          ).rows[0]!.result,
      ),
    ).toMatchObject({
      receiptId: paid,
      amountMinor: '1000',
      netMinor: '1000',
      studentName: 'متعلم مستقل للفواتير',
    })
    expect(
      await withTenant(
        w.db,
        parent,
        async (tx) => (await tx.query('SELECT id FROM payments WHERE id=$1', [paid])).rows,
      ),
    ).toEqual([])
    await withTenant(w.db, admin, (tx) =>
      tx.query(
        `INSERT INTO learner_family_versions(organization_id,learner_id,guardian_id,revision,relation,active,valid_from,entry_count,reason,created_by)
      VALUES($1,$2,$3,2,'father',false,$4,0,'Revoked family link',$5)`,
        [w.org.a, learner, w.id.g1, today, w.id.admin],
      ),
    )
    expect(
      await withTenant(
        w.db,
        parent,
        async (tx) =>
          (
            await tx.query<{ result: { items: unknown[] } }>(
              'SELECT app.notification_inbox() AS result',
            )
          ).rows[0]!.result.items,
      ),
    ).toEqual([])
  })
  it('creates a canonical complete batch and account links without a nursery identity', async () => {
    const p = await prepare(true),
      result = await post(p)
    const rows = (
      await query(
        `SELECT i.student_id,i.service_line,i.amount_minor,i.description,a.account_id FROM invoices i JOIN invoice_ledger_accounts a ON a.invoice_id=i.id WHERE service_issue_id=$1 ORDER BY service_line`,
        [result.id],
      )
    ).rows
    expect(rows.map((r) => r.amount_minor)).toEqual([3000, 7000])
    expect(
      rows.every(
        (r) =>
          r.student_id === null &&
          r.account_id === p.account &&
          r.description.includes('خدمة الفواتير') &&
          !r.description.includes('النص الخاص'),
      ),
    ).toBe(true)
    expect((await query('SELECT id FROM students WHERE id=$1', [learner])).rows).toHaveLength(0)
    expect(
      (await query('SELECT created_by FROM service_invoice_issues WHERE id=$1', [result.id]))
        .rows[0]!.created_by,
    ).toBe(w.id.admin)
  })
  it('rejects a missing or partial batch at commit and rolls back the issue with every line', async () => {
    const p = await prepare(true)
    for (const count of [0, 1])
      await expect(
        withTenant(w.db, admin, async (tx) => {
          const id = await issue(tx, p)
          if (count) await line(tx, p, id)
        }),
      ).rejects.toThrow('complete service invoice batch')
    expect(
      (await query('SELECT * FROM service_invoice_issues WHERE request_id=$1', [p.request])).rows,
    ).toHaveLength(0)
  })
  it('rejects forged monetary, branch, account, nullable line and identity context', async () => {
    const p = await prepare()
    for (const overrides of [
      { amount_minor: 1 },
      { branch_id: w.id.a2 },
      { student_id: w.id.s1 },
      { service_account_id: crypto.randomUUID() },
      { service_line: null },
      { currency: 'USD' },
    ])
      await expect(
        withTenant(w.db, admin, async (tx) => {
          const id = await issue(tx, p)
          await line(tx, p, id, 1, overrides)
        }),
      ).rejects.toThrow()
    expect(
      (await query('SELECT * FROM service_invoice_issues WHERE request_id=$1', [p.request])).rows,
    ).toHaveLength(0)
  })
  it('prevents duplicate concurrent issuances, later line additions and modifications to the billed draft', async () => {
    const p = await prepare(),
      results = await Promise.allSettled([post(p), post(p)])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1)
    const id = (
      await query('SELECT id FROM service_invoice_issues WHERE request_id=$1', [p.request])
    ).rows[0]!.id
    await expect(withTenant(w.db, admin, (tx) => line(tx, p, id))).rejects.toThrow(
      'issued together',
    )
    await expect(
      query(
        `INSERT INTO service_registration_request_versions(organization_id,request_id,revision,group_id,policy_id,policy_version_id,level_name,starts_on,ends_on,agreement,reason,created_by,offer_version_id) SELECT organization_id,request_id,revision+1,group_id,policy_id,policy_version_id,level_name,starts_on,ends_on,agreement,'تعديل',created_by,offer_version_id FROM service_registration_request_versions WHERE request_id=$1`,
        [p.request],
      ),
    ).rejects.toThrow('billed service agreement is locked')
    await expect(
      query('UPDATE service_invoice_issues SET reason=reason WHERE id=$1', [id]),
    ).rejects.toThrow()
    await expect(query('DELETE FROM service_invoice_issues WHERE id=$1', [id])).rejects.toThrow()
  })
  it('restricts financial rows by branch and keeps issue/agreement and learner identity private', async () => {
    const p = await prepare(),
      r = await post(p)
    await withTenant(w.db, await w.as('acc1'), async (tx) => {
      expect((await tx.query('SELECT * FROM invoices WHERE id=$1', [r.ids[0]])).rows).toHaveLength(
        1,
      )
      expect((await tx.query('SELECT * FROM service_invoice_issues')).rows).toHaveLength(0)
      expect((await tx.query('SELECT * FROM learners')).rows).toHaveLength(0)
    })
    for (const actor of ['m2', 't1', 'p1', 'bAdmin'])
      await withTenant(w.db, await w.as(actor), async (tx) => {
        expect(
          (await tx.query('SELECT * FROM invoices WHERE id=$1', [r.ids[0]])).rows,
        ).toHaveLength(0)
        expect(
          (await tx.query('SELECT * FROM finance_ledger_accounts WHERE id=$1', [p.account])).rows,
        ).toHaveLength(0)
      })
    await expect(withTenant(w.db, await w.as('acc1'), (tx) => issue(tx, p))).rejects.toThrow()
  })
  it('requires payment and full allocation together and rejects a different installment or general payment', async () => {
    const p = await prepare(true),
      r = await post(p)
    await expect(withTenant(w.db, admin, (tx) => payment(tx, p, r.ids[0]!))).rejects.toThrow(
      'saved together',
    )
    await expect(
      withTenant(w.db, admin, async (tx) => {
        const id = await payment(tx, p, r.ids[0]!)
        await allocate(tx, id, r.ids[1]!)
      }),
    ).rejects.toThrow('collected invoice and account')
    await expect(
      withTenant(w.db, admin, async (tx) => {
        const id = await insert(tx, 'payments', {
          organization_id: w.org.a,
          branch_id: w.id.a1,
          income_type: 'other',
          amount_minor: 1000,
        })
        await allocate(tx, id, r.ids[0]!)
      }),
    ).rejects.toThrow('collected invoice and account')
    await expect(
      withTenant(w.db, admin, async (tx) => {
        const id = await payment(tx, p, r.ids[0]!)
        await allocate(tx, id, r.ids[0]!, 500)
      }),
    ).rejects.toThrow('saved together')
  })
  it('rejects cross-account collections and credits while preserving the original refund account', async () => {
    const p = await prepare(),
      r = await post(p)
    await expect(
      withTenant(w.db, admin, (tx) =>
        payment(tx, p, r.ids[0]!, 1000, { service_account_id: crypto.randomUUID() }),
      ),
    ).rejects.toThrow('original invoice and account')
    const cash = await withTenant(w.db, await w.as('acc1'), async (tx) => {
      const id = await payment(tx, p, r.ids[0]!)
      await allocate(tx, id, r.ids[0]!)
      return id
    })
    const refund = await withTenant(w.db, admin, async (tx) => {
      const id = await payment(tx, p, r.ids[0]!, -400, { reverses_payment_id: cash })
      await allocate(tx, id, r.ids[0]!, -400)
      return id
    })
    const mapped = (
      await query(
        'SELECT account_id FROM payment_ledger_accounts WHERE payment_id=ANY($1::uuid[])',
        [[cash, refund]],
      )
    ).rows
    expect(mapped).toHaveLength(2)
    expect(mapped.every((v) => v.account_id === p.account)).toBe(true)
    await expect(
      withTenant(w.db, admin, (tx) =>
        payment(tx, p, r.ids[0]!, -100, {
          reverses_payment_id: cash,
          service_invoice_id: w.id.inv1,
        }),
      ),
    ).rejects.toThrow('refund service context')
    await expect(
      withTenant(w.db, admin, (tx) =>
        line(tx, p, r.id, 1, {
          amount_minor: -100,
          reverses_invoice_id: r.ids[0],
          service_line: 2,
        }),
      ),
    ).rejects.toThrow('credit note service context')
    const credit = await withTenant(w.db, admin, (tx) =>
      line(tx, p, r.id, 1, { amount_minor: -500, reverses_invoice_id: r.ids[0] }),
    )
    expect(
      (await query('SELECT account_id FROM invoice_ledger_accounts WHERE invoice_id=$1', [credit]))
        .rows[0]!.account_id,
    ).toBe(p.account)
    expect(
      (
        await query('SELECT outstanding_minor FROM invoice_balances WHERE invoice_id=$1', [
          r.ids[0],
        ])
      ).rows[0]!.outstanding_minor,
    ).toBe(8900)
  })
  it('rejects stale revisions, ineligible age and inactive current plans before recording debt', async () => {
    const p = await prepare()
    await expect(
      withTenant(w.db, admin, (tx) => issue(tx, p, { request_revision: 2 })),
    ).rejects.toThrow('revision changed')
    await query(
      'UPDATE learners SET dob=app.organization_today()+1,revision=revision+1 WHERE id=$1',
      [learner],
    )
    await expect(post(p)).rejects.toThrow('outside the approved plan')
    await query("UPDATE learners SET dob='2018-01-01',revision=revision+1 WHERE id=$1", [learner])
    await query("UPDATE service_groups SET status='inactive',revision=revision+1 WHERE id=$1", [
      group,
    ])
    await expect(post(p)).rejects.toThrow('current approved plan')
    expect(
      (await query('SELECT * FROM service_invoice_issues WHERE request_id=$1', [p.request])).rows,
    ).toHaveLength(0)
  })
  it('requires due dates compatible with the saved agreement without silently backdating', async () => {
    const p = await prepare()
    for (const due_on of [null, '2000-01-01'])
      await expect(withTenant(w.db, admin, (tx) => issue(tx, p, { due_on }))).rejects.toThrow(
        'current or future invoice due date',
      )
  })
})
