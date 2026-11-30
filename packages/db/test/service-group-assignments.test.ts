import { beforeEach, afterEach, describe, it, expect } from 'vitest'
import { randomUUID } from 'node:crypto'
import { blankServiceOffer, type ServiceOfferDefinition } from '@fk/shared'
import { withTenant, type TenantContext, type TenantTx } from '../src'
import { buildWorld, insert, adminCtx, sqlState, type World } from './world'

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
      `UPDATE service_policy_versions SET content='شروط خاصة',owner_user_id=$2,effective_from=$3,registration_rules='{"schemaVersion":1,"groupSelection":"staff_assignment","seatConfirmation":"after_payment","learnerAccess":"family_only"}'::jsonb,revision=revision+1 WHERE id=$1`,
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
  groupId: string | null = null,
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
    let head = (await tx.query('SELECT id FROM service_offers WHERE group_id=$1', [groupId]))
      .rows[0]?.id
    if (!head)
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
      `UPDATE service_policy_versions SET content='الدفع لاحقًا',owner_user_id=$2,effective_from=$3,registration_rules='{"schemaVersion":1,"groupSelection":"staff_assignment","seatConfirmation":"before_payment","learnerAccess":"family_only"}'::jsonb,revision=revision+1 WHERE id=$1`,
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

async function destination(d: ServiceOfferDefinition, mode = 'online', branch = w.id.a1) {
  const name = 'المجموعة النهائية ' + crypto.randomUUID()
  const id = await withTenant(w.db, admin, (tx) =>
    insert(tx, 'service_groups', {
      organization_id: w.org.a,
      service_id: service,
      branch_id: branch,
      name,
      delivery_mode: mode,
    }),
  )
  return { id, name, version: await nextPlan(d, id) }
}
const assign = (
  enrollment: string,
  target: { id: string; version: string },
  extra: Record<string, unknown> = {},
  context = admin,
) =>
  withTenant(w.db, context, (tx) =>
    insert(tx, 'service_group_assignments', {
      organization_id: w.org.a,
      enrollment_id: enrollment,
      group_id: target.id,
      capacity_version_id: target.version,
      reason: 'تحديد المجموعة',
      ...extra,
    }),
  )
const usage = (id: string, from = today, to: string | null = today) =>
  query('SELECT app.service_group_seat_usage($1,$2,$3) AS n', [id, from, to]).then(
    (r) => r.rows[0]!.n,
  )
async function ready() {
  await beforePayment()
  const p = await prepare()
  const issued = await post(p)
  return { p, issued, enrollment: await confirm(p) }
}

const dispatchNotifications = () =>
  withTenant(w.db, adminCtx(w.org.a), (tx) =>
    tx.query('SELECT app.dispatch_notification_events(200)'),
  )
const notificationFeed = async (who = 'p1') =>
  withTenant(
    w.db,
    await w.as(who),
    async (tx) =>
      (
        await tx.query<{ result: { items: { id: string; kind: string; entityId: string }[] } }>(
          "SELECT app.notification_inbox('list',NULL,'registrations') AS result",
        )
      ).rows[0]!.result.items,
  )
const notificationDetail = async (id: string, who = 'p1') =>
  withTenant(
    w.db,
    await w.as(who),
    async (tx) =>
      (
        await tx.query<{ result: Record<string, unknown> }>(
          "SELECT app.notification_inbox('registration',$1) AS result",
          [id],
        )
      ).rows[0]!.result,
  )
async function familyGrant(revision = 1, education = true, active = true, scopeBranch = w.id.a1) {
  await withTenant(w.db, admin, async (tx) => {
    await tx.query(
      `INSERT INTO learner_family_versions(organization_id,learner_id,guardian_id,revision,relation,active,valid_from,entry_count,reason,created_by) VALUES($1,$2,$3,$4,'father',$5,app.organization_today(),$6,'Explicit service family rights',$7)`,
      [w.org.a, learner, w.id.g1, revision, active, active ? 1 : 0, w.id.admin],
    )
    if (active)
      await tx.query(
        `INSERT INTO learner_family_service_entries(organization_id,learner_id,guardian_id,revision,entry_index,service_id,branch_id,education,attendance,meetings,created_by) VALUES($1,$2,$3,$4,1,$5,$6,$7,true,false,$8)`,
        [w.org.a, learner, w.id.g1, revision, service, scopeBranch, education, w.id.admin],
      )
  })
}
describe('confirmed registrations awaiting one immutable first group assignment', () => {
  it('clips weekly summaries to enrollment dates and preserves a final removed-session notice', async () => {
    await familyGrant()
    await beforePayment()
    const dates = (
      await query(
        'SELECT (app.organization_today()+1)::text AS first,(app.organization_today()+7)::text AS enrolled_until,(app.organization_today()+8)::text AS later,(app.organization_today()+28)::text AS last',
      )
    ).rows[0]!
    const p = await prepare(false, { endsOn: dates.enrolled_until })
    await post(p)
    const enrollment = await confirm(p),
      target = await destination(p.definition)
    await assign(enrollment, target)
    const created = await withTenant(w.db, admin, async (tx) => {
      for (const permission of ['services', 'services.read'])
        await insert(tx, 'user_permission_overrides', {
          organization_id: w.org.a,
          user_id: w.id.t1,
          permission,
          granted: true,
        })
      await tx.query(
        "INSERT INTO staff_service_assignment_versions(organization_id,user_id,revision,role,scope_mode,entry_count,reason) VALUES($1,$2,1,'teacher','classes',1,'Weekly teaching scope')",
        [w.org.a, w.id.t1],
      )
      await tx.query(
        'INSERT INTO staff_service_assignment_entries(organization_id,user_id,revision,entry_index,service_id,branch_id,group_id,valid_from) VALUES($1,$2,1,0,$3,$4,$5,app.organization_today())',
        [w.org.a, w.id.t1, service, w.id.a1, target.id],
      )
      const weekday = (
        await tx.query('SELECT extract(dow FROM $1::date)::int AS day', [dates.first])
      ).rows[0]!.day
      const slots = JSON.stringify([
        {
          id: randomUUID(),
          weekday,
          title: 'حصة الكورس الأسبوعية',
          teacherId: w.id.t1,
          startTime: '09:00',
          endTime: '10:00',
        },
      ])
      const plan = await insert(tx, 'timetable_plans', {
        organization_id: w.org.a,
        branch_id: w.id.a1,
        target_kind: 'group',
        group_id: target.id,
        title: 'جدول الكورس',
        starts_on: dates.first,
        ends_on: dates.last,
        slots,
      })
      await tx.query(
        "UPDATE timetable_plans SET status='active',last_preview_hash=$2,last_proposal_hash=$2 WHERE id=$1",
        [plan, 'a'.repeat(64)],
      )
      const expanded = (
        await tx.query("SELECT * FROM app.expand_timetable_plan($1,$2,$3,'Africa/Cairo',$4)", [
          w.org.a,
          dates.first,
          dates.last,
          slots,
        ])
      ).rows
      const ids = []
      for (const x of expanded) {
        const id = await insert(tx, 'timetable_sessions', {
          organization_id: w.org.a,
          branch_id: w.id.a1,
          target_kind: 'group',
          group_id: target.id,
          teacher_id: w.id.t1,
          title: x.title,
          starts_at: x.starts_at,
          ends_at: x.ends_at,
          plan_id: plan,
          plan_slot_id: x.slot_id,
          plan_week_start: x.week_start,
          plan_generation: 2,
        })
        await tx.query("UPDATE timetable_sessions SET status='scheduled' WHERE id=$1", [id])
        ids.push(id)
      }
      return { plan, ids }
    })
    const parent = await w.as('p1')
    const notices = () =>
      withTenant(
        w.db,
        parent,
        async (tx) =>
          (await tx.query("SELECT app.notification_inbox('list',NULL,'timetable') AS result"))
            .rows[0]!.result.items as { id: string }[],
      )
    const own = (id: string) =>
      withTenant(
        w.db,
        parent,
        async (tx) =>
          (await tx.query("SELECT app.notification_inbox('weekly_plan',$1) AS result", [id]))
            .rows[0]!.result,
      )
    await dispatchNotifications()
    expect(created.ids).toHaveLength(4)
    expect(await own((await notices())[0]!.id)).toMatchObject({
      sessionCount: 1,
      removedCount: 0,
      availableFrom: dates.first,
      availableUntil: dates.first,
    })
    await query(
      'UPDATE timetable_plans SET starts_on=$2,last_preview_hash=$3,last_proposal_hash=$3 WHERE id=$1',
      [created.plan, dates.later, 'b'.repeat(64)],
    )
    await query(
      "UPDATE timetable_sessions SET status='cancelled',superseded_by_plan_revision=3 WHERE id=$1",
      [created.ids[0]],
    )
    await dispatchNotifications()
    expect(await own((await notices())[0]!.id)).toMatchObject({
      sessionCount: 0,
      removedCount: 1,
      availableFrom: dates.first,
      availableUntil: dates.first,
    })
    await familyGrant(2, false)
    expect(await notices()).toEqual([])
  })
  it('limits timetable notices to actual course groups and subscription dates under canonical education rights', async () => {
    await familyGrant()
    await beforePayment()
    const ends = (await query('SELECT (app.organization_today()+7)::text AS day')).rows[0]!
      .day as string
    const p = await prepare(false, { endsOn: ends })
    await post(p)
    const enrollment = await confirm(p),
      target = await destination(p.definition)
    await withTenant(w.db, admin, async (tx) => {
      for (const permission of ['services', 'services.read'])
        await insert(tx, 'user_permission_overrides', {
          organization_id: w.org.a,
          user_id: w.id.t1,
          permission,
          granted: true,
        })
      await tx.query(
        "INSERT INTO staff_service_assignment_versions(organization_id,user_id,revision,role,scope_mode,entry_count,reason) VALUES($1,$2,1,'teacher','classes',2,'Course teaching scope')",
        [w.org.a, w.id.t1],
      )
      for (const [index, groupId] of [group, target.id].entries())
        await tx.query(
          'INSERT INTO staff_service_assignment_entries(organization_id,user_id,revision,entry_index,service_id,branch_id,group_id,valid_from) VALUES($1,$2,1,$3,$4,$5,$6,app.organization_today())',
          [w.org.a, w.id.t1, index, service, w.id.a1, groupId],
        )
    })
    const session = async (groupId: string, hours: number) =>
      withTenant(w.db, admin, async (tx) => {
        const id = await insert(tx, 'timetable_sessions', {
          organization_id: w.org.a,
          branch_id: w.id.a1,
          target_kind: 'group',
          group_id: groupId,
          teacher_id: w.id.t1,
          title: 'Course session',
          starts_at: new Date(Date.now() + hours * 3600000),
          ends_at: new Date(Date.now() + (hours + 1) * 3600000),
        })
        await tx.query("UPDATE timetable_sessions SET status='scheduled' WHERE id=$1", [id])
        return id
      })
    const notices = () =>
      withTenant(
        w.db,
        { ...admin, userId: w.id.p1, role: 'parent' },
        async (tx) =>
          (
            await tx.query<{ result: { items: { entityId: string }[] } }>(
              "SELECT app.notification_inbox('list',NULL,'timetable') AS result",
            )
          ).rows[0]!.result.items,
      )
    await session(group, 24)
    await dispatchNotifications()
    expect(await notices()).toEqual([])
    await assign(enrollment, target)
    const actual = await session(target.id, 26)
    await session(target.id, 24 * 30)
    await dispatchNotifications()
    expect((await notices()).map((n) => n.entityId)).toEqual([actual])
    await familyGrant(2, false)
    expect(await notices()).toEqual([])
  })
  it('targets actual course group membership, never a waiting enrollment pricing group, and rechecks education rights', async () => {
    await familyGrant()
    const { enrollment } = await ready()
    const announce = async (groupId: string) =>
      withTenant(w.db, admin, async (tx) => {
        const id = await insert(tx, 'announcements', {
          organization_id: w.org.a,
          branch_id: w.id.a1,
          target_kind: 'group',
          group_id: groupId,
          audience: 'parents',
          title: 'Group notice',
          body: 'Current group instructions',
        })
        await tx.query("UPDATE announcements SET status='published' WHERE id=$1", [id])
        return id
      })
    const notices = () =>
      withTenant(
        w.db,
        { ...admin, userId: w.id.p1, role: 'parent' },
        async (tx) =>
          (
            await tx.query<{ result: { items: { id: string; entityId: string }[] } }>(
              "SELECT app.notification_inbox('list',NULL,'announcements') AS result",
            )
          ).rows[0]!.result.items,
      )
    await announce(group)
    await dispatchNotifications()
    expect(await notices()).toEqual([])
    const target = await destination(definition())
    await assign(enrollment, target)
    const id = await announce(target.id)
    await dispatchNotifications()
    expect((await notices()).map((n) => n.entityId)).toEqual([id])
    await familyGrant(2, false)
    expect(await notices()).toEqual([])
  })
  it('notifies a confirmed first-installment registration and its real assignment once without financial details or a source seat', async () => {
    await familyGrant()
    const p = await prepare(true),
      issued = await post(p)
    await expect(confirm(p)).rejects.toThrow('pay the first agreed installment')
    await dispatchNotifications()
    expect(await notificationFeed()).toEqual([])
    await collect(p, issued.ids[0]!, 3000)
    const enrollment = await confirm(p)
    await dispatchNotifications()
    await dispatchNotifications()
    const first = (await notificationFeed())[0]!
    expect(first).toMatchObject({ kind: 'registration_waiting', entityId: enrollment })
    expect(await notificationDetail(first.id)).toMatchObject({
      status: 'waiting_group',
      groupName: null,
      deliveryMode: null,
    })
    expect(await usage(group)).toBe(0)
    for (const who of ['t1', 'm1', 'acc1', 'p2', 'p3'])
      expect(await notificationFeed(who)).toEqual([])
    expect(await sqlState(notificationDetail(first.id, 'p2'))).toBe('P0002')
    expect(
      await withTenant(
        w.db,
        await w.as('p1'),
        async (tx) => (await tx.query('SELECT id FROM service_enrollments')).rows,
      ),
    ).toEqual([])
    const target = await destination(p.definition)
    await assign(enrollment, target)
    await dispatchNotifications()
    await dispatchNotifications()
    const items = await notificationFeed()
    expect(items).toHaveLength(1)
    expect(items[0]!.kind).toBe('registration_assigned')
    expect(await sqlState(notificationDetail(first.id))).toBe('P0002')
    const current = await notificationDetail(items[0]!.id)
    expect(current).toMatchObject({ status: 'assigned', groupName: target.name, startsOn: today })
    expect(JSON.stringify(current)).not.toMatch(
      /amountMinor|accountId|agreement|reason|confirmedBy|sourceGroup/,
    )
    expect(await usage(target.id)).toBe(1)
  })
  it('uses the latest service education grant and current preference, never nursery rights or the billing contact', async () => {
    const { enrollment } = await ready()
    await familyGrant(1, false)
    await withTenant(w.db, admin, (tx) =>
      insert(tx, 'learner_billing_contacts', {
        organization_id: w.org.a,
        learner_id: learner,
        guardian_id: w.id.g1,
      }),
    )
    await dispatchNotifications()
    expect(await notificationFeed()).toEqual([])
    // A later grant does not backfill an already processed event. Test a new assignment.
    await familyGrant(2, true)
    const pdef = definition(),
      target = await destination(pdef)
    await assign(enrollment, target)
    await dispatchNotifications()
    const item = (await notificationFeed())[0]!
    expect(item.kind).toBe('registration_assigned')
    await withTenant(w.db, await w.as('p1'), (tx) =>
      insert(tx, 'notification_preferences', {
        organization_id: w.org.a,
        user_id: w.id.p1,
        registrations: false,
      }),
    )
    expect(await sqlState(notificationDetail(item.id))).toBe('P0002')
    await withTenant(w.db, await w.as('p1'), (tx) =>
      tx.query('UPDATE notification_preferences SET registrations=true'),
    )
    await familyGrant(3, true, false)
    expect(await notificationFeed()).toEqual([])
    expect(await sqlState(notificationDetail(item.id))).toBe('P0002')
  })
  it('rolls back registration notifications with a failed transaction and rejects private resolver and forged tenant access', async () => {
    await familyGrant()
    await beforePayment()
    const p = await prepare()
    await post(p)
    await expect(
      withTenant(w.db, admin, async (tx) => {
        await insert(tx, 'service_enrollments', {
          organization_id: w.org.a,
          request_id: p.request,
          request_revision: 1,
          reason: 'Rolled back confirmation',
        })
        throw Error('abort registration')
      }),
    ).rejects.toThrow('abort registration')
    await dispatchNotifications()
    expect(await notificationFeed()).toEqual([])
    expect(
      await sqlState(
        withTenant(w.db, await w.as('p1'), (tx) =>
          tx.query(
            'SELECT app.notification_registration_access($1,en) FROM service_enrollments en',
            [w.id.p1],
          ),
        ),
      ),
    ).toBe('42501')
    expect(
      await sqlState(
        withTenant(w.db, { ...(await w.as('p1')), orgId: w.org.b }, (tx) =>
          tx.query('SELECT app.notification_inbox()'),
        ),
      ),
    ).toBe('42501')
  })
  it('captures the pricing source, bills and confirms without reserving any source seat', async () => {
    const { p, enrollment } = await ready()
    expect(
      (
        await query(
          'SELECT group_id,capacity_version_id,capacity_limit FROM service_enrollments WHERE id=$1',
          [enrollment],
        )
      ).rows[0],
    ).toEqual({ group_id: null, capacity_version_id: null, capacity_limit: null })
    expect(
      (
        await query(
          'SELECT offer_snapshot FROM service_registration_request_versions WHERE request_id=$1',
          [p.request],
        )
      ).rows[0]!.offer_snapshot,
    ).toMatchObject({
      sourceGroupId: group,
      sourceGroupName: 'مجموعة الفواتير',
      deliveryMode: 'online',
    })
    expect(await usage(group)).toBe(0)
    expect(
      (await query('SELECT id FROM nursery_enrollments WHERE learner_id=$1', [learner])).rows,
    ).toHaveLength(0)
  })

  it('permits pending registration even when the pricing source has no available seats', async () => {
    await beforePayment()
    const p = await prepare(false, { capacity: 1 })
    const direct = await anotherRequest(p.definition, await newLearner(), group)
    await post(direct)
    await confirm(direct)
    await post(p)
    await confirm(p)
    expect(await usage(group)).toBe(1)
  })

  it('requires staff-assignment rules for a source-priced group-null request', async () => {
    // The new rule must be approved before the first source plan.
    await withTenant(w.db, admin, async (tx) => {
      const id = await insert(tx, 'service_policy_versions', {
        organization_id: w.org.a,
        policy_id: policy,
        version_number: 2,
        reason: 'اختيار الأسرة',
      })
      await tx.query(
        `UPDATE service_policy_versions SET content='اختيار',owner_user_id=$2,effective_from=$3,registration_rules='{"schemaVersion":1,"groupSelection":"family_choice","seatConfirmation":"after_payment","learnerAccess":"family_only"}'::jsonb,revision=revision+1 WHERE id=$1`,
        [id, w.id.admin, today],
      )
      for (const status of ['submitted', 'approved'])
        await tx.query(
          'UPDATE service_policy_versions SET status=$2,revision=revision+1 WHERE id=$1',
          [id, status],
        )
      policyVersion = id
    })
    await expect(prepare()).rejects.toThrow('request does not match the approved offer')
  })

  it('assigns a differently priced compatible group without changing financial facts or dates', async () => {
    const { p, issued, enrollment } = await ready()
    const before = (
      await query('SELECT to_jsonb(e) AS e FROM service_enrollments e WHERE id=$1', [enrollment])
    ).rows[0]!.e
    const target = await destination({
      ...p.definition,
      capacity: 3,
      agreement: { ...p.definition.agreement, amountMinor: 90000 },
    })
    const id = await assign(enrollment, target)
    const row = (await query('SELECT * FROM service_group_assignments WHERE id=$1', [id])).rows[0]!
    expect(row).toMatchObject({
      enrollment_id: enrollment,
      request_id: p.request,
      request_revision: 1,
      learner_id: learner,
      service_id: service,
      branch_id: w.id.a1,
      group_id: target.id,
      group_name: target.name,
      delivery_mode: 'online',
      capacity_version_id: target.version,
      capacity_limit: 3,
      assigned_by: w.id.admin,
      created_by: w.id.admin,
    })
    expect(
      (await query('SELECT to_jsonb(e) AS e FROM service_enrollments e WHERE id=$1', [enrollment]))
        .rows[0]!.e,
    ).toEqual(before)
    expect(
      (await query('SELECT amount_minor FROM invoices WHERE id=$1', [issued.ids[0]])).rows[0]!
        .amount_minor,
    ).toBe(10000)
    expect(await usage(group)).toBe(0)
    expect(await usage(target.id)).toBe(1)
    await expect(assign(enrollment, target)).rejects.toThrow('already has an assigned group')
    await expect(
      query('UPDATE service_group_assignments SET reason=$2 WHERE id=$1', [id, 'تعديل']),
    ).rejects.toThrow()
    await expect(query('DELETE FROM service_group_assignments WHERE id=$1', [id])).rejects.toThrow()
  })

  it('rechecks actual first-installment cash after a refund while waiting for allocation', async () => {
    const p = await prepare(true),
      issued = await post(p)
    await expect(confirm(p)).rejects.toThrow('pay the first agreed installment')
    const cash = await collect(p, issued.ids[0]!, 3000),
      enrollment = await confirm(p),
      target = await destination(p.definition)
    await withTenant(w.db, admin, async (tx) => {
      const refund = await payment(tx, p, issued.ids[0]!, -1000, { reverses_payment_id: cash })
      await allocate(tx, refund, issued.ids[0]!, -1000)
    })
    await expect(assign(enrollment, target)).rejects.toThrow('pay the first agreed installment')
    expect(await usage(target.id)).toBe(0)
    await collect(p, issued.ids[0]!, 1000)
    await assign(enrollment, target)
    expect(await usage(target.id)).toBe(1)
    expect(
      (
        await query('SELECT outstanding_minor FROM invoice_balances WHERE invoice_id=$1', [
          issued.ids[1],
        ])
      ).rows[0]!.outstanding_minor,
    ).toBe(7000)
  })

  it('keeps the duplicate learner/service guard across pending and direct registrations', async () => {
    const { p } = await ready(),
      other = await anotherRequest(p.definition, learner, group)
    await post(other)
    await expect(confirm(other)).rejects.toThrow('overlapping registration')
  })

  it('rejects assignment to the wrong delivery mode, level, age or period', async () => {
    const { p, enrollment } = await ready()
    const mode = await destination(p.definition, 'in_person')
    await expect(assign(enrollment, mode)).rejects.toThrow('delivery mode')
    const level = await destination({ ...p.definition, levelName: 'مستوى مختلف' })
    await expect(assign(enrollment, level)).rejects.toThrow('destination level')
    const age = await destination({
      ...p.definition,
      minAgeMonths: 0,
      ageMaxMode: 'bounded',
      maxAgeMonths: 12,
    })
    await expect(assign(enrollment, age)).rejects.toThrow('learner age')
    const tomorrow = (await query('SELECT (app.organization_today()+1)::text AS d')).rows[0]!.d
    const period = await destination({ ...p.definition, startsOn: tomorrow, endsOn: tomorrow })
    await expect(assign(enrollment, period)).rejects.toThrow('saved registration period')
  })

  it('rejects inactive and cross-branch destinations and stale capacity selections', async () => {
    const { p, enrollment } = await ready(),
      target = await destination(p.definition)
    const newer = await nextPlan({ ...p.definition, capacity: 1 }, target.id)
    await expect(assign(enrollment, target)).rejects.toThrow('capacity plan changed')
    await query("UPDATE service_groups SET status='inactive' WHERE id=$1", [target.id])
    await expect(assign(enrollment, { ...target, version: newer })).rejects.toThrow(
      'active service group',
    )
    const branch = await destination(p.definition, 'online', w.id.a2)
    await expect(assign(enrollment, branch)).rejects.toThrow('same service and branch')
  })

  it('rejects forged identity, actor, date, label and capacity facts', async () => {
    const { p, enrollment } = await ready(),
      target = await destination(p.definition)
    for (const extra of [
      { learner_id: await newLearner() },
      { request_revision: 2 },
      { assigned_by: w.id.acc1 },
      { assigned_at: '2000-01-01' },
      { starts_on: '2000-01-01' },
      { group_name: 'مزيف' },
      { delivery_mode: 'in_person' },
      { capacity_limit: 999 },
    ])
      await expect(assign(enrollment, target, extra)).rejects.toThrow('facts are derived')
    expect(await usage(target.id)).toBe(0)
    await expect(confirm(p, { group_id: target.id })).rejects.toThrow()
  })

  it('serializes two first assignments and a direct confirmation for the same final seat', async () => {
    const { p, enrollment } = await ready(),
      target = await destination({ ...p.definition, capacity: 1 })
    const pending = await anotherRequest(p.definition, await newLearner()),
      direct = await anotherRequest(
        { ...p.definition, capacity: 1 },
        await newLearner(),
        target.id,
        target.version,
      )
    await post(pending)
    await post(direct)
    const pendingEnrollment = await confirm(pending)
    const results = await Promise.allSettled([
      assign(enrollment, target),
      assign(pendingEnrollment, target),
      confirm(direct),
    ])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(2)
    for (const result of results)
      if (result.status === 'rejected')
        expect(result.reason.message).toContain('no service group seats remain')
    expect(await usage(target.id)).toBe(1)
  })

  it('serializes competing first assignments for one confirmed registration', async () => {
    const { p, enrollment } = await ready(),
      a = await destination(p.definition),
      b = await destination(p.definition)
    const results = await Promise.allSettled([assign(enrollment, a), assign(enrollment, b)])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const loser = results.find((r) => r.status === 'rejected') as PromiseRejectedResult
    expect(loser.reason.message).toContain('already has an assigned group')
    expect(
      (await query('SELECT id FROM service_group_assignments WHERE enrollment_id=$1', [enrollment]))
        .rows,
    ).toHaveLength(1)
  })

  it('keeps assignments invisible and unwritable to financial staff, teachers and other tenants', async () => {
    const { p, enrollment } = await ready(),
      target = await destination(p.definition)
    await assign(enrollment, target)
    const limited: TenantContext = {
      ...admin,
      permissions: ['learners', 'learners.read', 'learners.write', 'services', 'services.read'],
    }
    expect(
      (
        await withTenant(w.db, limited, (tx) =>
          tx.query('SELECT id FROM service_group_assignments'),
        )
      ).rows,
    ).toHaveLength(0)
    await expect(assign(enrollment, target, {}, limited)).rejects.toThrow(
      'authorized administrator',
    )
    for (const role of ['acc1', 't1', 'bAdmin'] as const) {
      const ctx = await w.as(role)
      expect(
        (
          await withTenant(w.db, ctx, (tx) =>
            tx.query('SELECT id FROM service_group_assignments WHERE enrollment_id=$1', [
              enrollment,
            ]),
          )
        ).rows,
      ).toHaveLength(0)
      await expect(assign(enrollment, target, {}, ctx)).rejects.toThrow()
    }
  })

  it('supports open-ended monthly waiting, first-invoice cash and renewals using the assigned group', async () => {
    await familyGrant()
    const d = definition(),
      p = await prepare(false, {
        endsOn: null,
        agreement: {
          ...d.agreement,
          billingModel: 'monthly',
          monthlyPeriod: 'calendar',
          partialMonthBilling: 'prorated',
        },
      })
    const initial = await withTenant(w.db, admin, async (tx) => {
      const agreement = await insert(tx, 'service_monthly_agreements', {
        organization_id: w.org.a,
        request_id: p.request,
        request_revision: 1,
        account_id: p.account,
        reason: 'اشتراك شهري',
      })
      const inv = await monthlyInvoice(tx, p, agreement, 0)
      return { agreement, inv }
    })
    await expect(confirm(p)).rejects.toThrow('pay the first agreed installment')
    const amount = (await query('SELECT amount_minor FROM invoices WHERE id=$1', [initial.inv]))
      .rows[0]!.amount_minor
    await collect(p, initial.inv, amount)
    const enrollment = await confirm(p)
    expect(await usage(group, today, null)).toBe(0)
    await dispatchNotifications()
    expect(await notificationDetail((await notificationFeed())[0]!.id)).toMatchObject({
      status: 'waiting_group',
      endsOn: null,
    })
    const finite = await destination({ ...p.definition, endsOn: today })
    await expect(assign(enrollment, finite)).rejects.toThrow('saved registration period')
    const target = await destination({
      ...p.definition,
      agreement: { ...p.definition.agreement, amountMinor: 99900 },
    })
    await assign(enrollment, target)
    expect(await usage(target.id, today, null)).toBe(1)
    await query("UPDATE service_groups SET status='inactive' WHERE id=$1", [group])
    const later = await withTenant(w.db, admin, (tx) => monthlyInvoice(tx, p, initial.agreement, 1))
    expect(
      (await query('SELECT amount_minor FROM invoices WHERE id=$1', [later])).rows[0]!.amount_minor,
    ).toBe(10000)
    await query("UPDATE service_groups SET status='inactive' WHERE id=$1", [target.id])
    await expect(
      withTenant(w.db, admin, (tx) => monthlyInvoice(tx, p, initial.agreement, 2)),
    ).rejects.toThrow('active service group')
  })
})

async function monthlyInvoice(tx: TenantTx, p: Prepared, agreement: string, index: number) {
  const period = await insert(tx, 'service_monthly_invoice_periods', {
    organization_id: w.org.a,
    agreement_id: agreement,
    period_index: index,
    due_on: today,
    reason: 'فاتورة شهرية',
  })
  const row = (
    await tx.query('SELECT amount_minor FROM service_monthly_invoice_periods WHERE id=$1', [period])
  ).rows[0]!
  return insert(tx, 'invoices', {
    organization_id: w.org.a,
    branch_id: w.id.a1,
    student_id: null,
    fee_type: 'other',
    description: 'اشتراك',
    amount_minor: row.amount_minor,
    currency: 'EGP',
    issued_on: today,
    due_on: today,
    service_account_id: p.account,
    service_monthly_period_id: period,
  })
}

// SUBSCRIPTION-LIFECYCLE-0175
const lifecycleDay = (offset: number) =>
  new Date(Date.parse(today + 'T12:00:00Z') + offset * 86400000).toISOString().slice(0, 10)
const lifecycleReview = (rid: string, action: string, day: string, target: string | null = null) =>
  query('SELECT app.service_subscription_review($1,$2,$3,$4,$5) AS r', [
    rid,
    action,
    day,
    target,
    'تغيير الاشتراك',
  ]).then((r) => r.rows[0]!.r)
async function lifecycleCommit(rid: string, r: Record<string, unknown>, context = admin) {
  return withTenant(w.db, context, (tx) =>
    insert(tx, 'service_subscription_changes', {
      organization_id: w.org.a,
      request_id: rid,
      revision: Number(r.revision) + 1,
      command_id: randomUUID(),
      action: r.action,
      effective_on: r.effectiveOn,
      group_id: r.groupId,
      preview_hash: r.fingerprint,
      reason: r.reason,
    }),
  )
}
describe('subscription lifecycle over immutable agreements', () => {
  it('rejects starting a new financial issue after an unbilled request was cancelled', async () => {
    await beforePayment()
    const p = await prepare()
    const cancel = await lifecycleReview(p.request, 'cancel', today)
    expect(cancel.eligible).toBe(true)
    await lifecycleCommit(p.request, cancel)
    expect(await sqlState(post(p))).toBe('23514')
  })
  it('stops new monthly periods at the cutoff while preserving the issued first invoice and its cash', async () => {
    const d = definition(),
      p = await prepare(false, {
        endsOn: null,
        agreement: {
          ...d.agreement,
          billingModel: 'monthly',
          monthlyPeriod: 'calendar',
          partialMonthBilling: 'prorated',
        },
      })
    const initial = await withTenant(w.db, admin, async (tx) => {
      const agreement = await insert(tx, 'service_monthly_agreements', {
        organization_id: w.org.a,
        request_id: p.request,
        request_revision: 1,
        account_id: p.account,
        reason: 'اتفاق شهري',
      })
      const inv = await monthlyInvoice(tx, p, agreement, 0)
      return { agreement, inv }
    })
    const amount = (await query('SELECT amount_minor FROM invoices WHERE id=$1', [initial.inv]))
      .rows[0]!.amount_minor
    await collect(p, initial.inv, amount)
    const en = await confirm(p)
    await assign(en, { id: group, version })
    const before = (
      await query('SELECT to_jsonb(i) AS fact FROM invoices i WHERE id=$1', [initial.inv])
    ).rows
    const stop = await lifecycleReview(p.request, 'terminate', lifecycleDay(1))
    expect(stop.eligible, JSON.stringify(stop)).toBe(true)
    await lifecycleCommit(p.request, stop)
    expect(await usage(group, lifecycleDay(1), null)).toBe(0)
    expect(
      (await query('SELECT to_jsonb(i) AS fact FROM invoices i WHERE id=$1', [initial.inv])).rows,
    ).toEqual(before)
    await expect(
      withTenant(w.db, admin, (tx) => monthlyInvoice(tx, p, initial.agreement, 1)),
    ).rejects.toThrow()
    expect(
      (await query('SELECT paid_minor FROM invoice_balances WHERE invoice_id=$1', [initial.inv]))
        .rows[0]!.paid_minor,
    ).toBe(amount)
  })
  it('moves only the effective membership, releases the original seat and preserves all issued financial facts', async () => {
    await familyGrant()
    await beforePayment()
    const p = await prepare(false, { endsOn: lifecycleDay(60) })
    await post(p)
    const en = await confirm(p)
    await assign(en, { id: group, version })
    const target = await destination({
      ...p.definition,
      capacity: 1,
      agreement: { ...p.definition.agreement, amountMinor: 50000 },
    })
    const before = (
      await query(
        'SELECT to_jsonb(i) AS r FROM invoices i WHERE service_issue_id IN(SELECT id FROM service_invoice_issues WHERE request_id=$1)',
        [p.request],
      )
    ).rows
    const review = await lifecycleReview(p.request, 'transfer', lifecycleDay(1), target.id)
    expect(review.eligible, JSON.stringify(review)).toBe(true)
    await lifecycleCommit(p.request, review)
    expect(await usage(group, today, today)).toBe(1)
    expect(await usage(group, lifecycleDay(1), lifecycleDay(60))).toBe(0)
    expect(await usage(target.id, lifecycleDay(1), lifecycleDay(60))).toBe(1)
    expect(
      (await query('SELECT group_id FROM service_group_assignments WHERE enrollment_id=$1', [en]))
        .rows[0]!.group_id,
    ).toBe(group)
    expect(
      (
        await query(
          'SELECT to_jsonb(i) AS r FROM invoices i WHERE service_issue_id IN(SELECT id FROM service_invoice_issues WHERE request_id=$1)',
          [p.request],
        )
      ).rows,
    ).toEqual(before)
    expect(await sqlState(lifecycleCommit(p.request, review))).toBe('40001')
    await dispatchNotifications()
    await dispatchNotifications()
    const notice = (await notificationFeed()).find(
      (item) => item.kind === 'registration_transferred',
    )!
    expect(notice).toBeTruthy()
    const parentContext = await w.as('p1')
    const projection = await withTenant(
      w.db,
      parentContext,
      async (tx) =>
        (
          await tx.query("SELECT app.notification_inbox('subscription_change',$1) AS result", [
            notice.id,
          ])
        ).rows[0]!.result,
    )
    expect(projection).toMatchObject({ action: 'transfer', scheduled: true })
    expect(projection).not.toHaveProperty('reason')
    expect(projection).not.toHaveProperty('paidMinor')
    await familyGrant(2, false)
    expect(
      await sqlState(
        withTenant(w.db, await w.as('p1'), (tx) =>
          tx.query("SELECT app.notification_inbox('subscription_change',$1)", [notice.id]),
        ),
      ),
    ).toBe('P0002')
  })
  it('ends operational access without deleting bills, frees the same-day seat and permits a new independent registration', async () => {
    const { p, enrollment } = await ready()
    await assign(enrollment, { id: group, version })
    const financial = (
      await query('SELECT amount_minor FROM invoices WHERE service_account_id=$1', [p.account])
    ).rows
    const r = await lifecycleReview(p.request, 'terminate', today)
    expect(r.eligible, JSON.stringify(r)).toBe(true)
    await lifecycleCommit(p.request, r)
    expect(await usage(group)).toBe(0)
    expect(
      (await query('SELECT * FROM service_enrollment_periods WHERE request_id=$1', [p.request]))
        .rows,
    ).toHaveLength(0)
    expect(
      (await query('SELECT amount_minor FROM invoices WHERE service_account_id=$1', [p.account]))
        .rows,
    ).toEqual(financial)
    const another = await anotherRequest(p.definition)
    await post(another)
    expect(await confirm(another)).toBeTruthy()
  })
  it('cancels an unconfirmed request, locks its definition and rejects stale, foreign and financially unauthorized writes', async () => {
    await beforePayment()
    const p = await prepare()
    await post(p)
    const r = await lifecycleReview(p.request, 'cancel', today)
    expect(r.eligible).toBe(true)
    expect(await sqlState(lifecycleCommit(p.request, r, await w.as('t1')))).toBe('42501')
    await lifecycleCommit(p.request, r)
    expect(await sqlState(confirm(p))).toBe('23514')
    expect((await lifecycleReview(p.request, 'transfer', today, group)).blockers).toContain(
      'already_closing',
    )
    expect(
      await sqlState(
        query('UPDATE service_subscription_changes SET reason=$1 WHERE request_id=$2', [
          'rewrite',
          p.request,
        ]),
      ),
    ).toBe('42501')
  })
})
