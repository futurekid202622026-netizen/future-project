import { beforeAll, beforeEach, afterAll, describe, it, expect } from 'vitest'
import {
  blankServiceOffer,
  serviceOfferAgreement,
  type ServiceOfferDefinition,
  type ServiceOfferVersion,
  type ServiceRequestDetail,
  type ServiceGroupAssignmentOption,
  notificationRegistrationSchema,
} from '@fk/shared'
import { withTenant } from '@fk/db'
import { seedFixture, adminCtx, type Fixture } from './fixture'
import { buildApp } from './helpers'
import { actor, type Actor } from './http'
import { detail as readServiceRequestDetail } from '../src/modules/service-requests'
import { dispatchAll, expectStatus, rehearseNursery } from './monthly-rehearsal'
import { writeFileSync } from 'node:fs'

let app: ReturnType<typeof buildApp>,
  fx: Fixture,
  admin: Actor,
  cashier: Actor,
  teacher: Actor,
  foreign: Actor,
  service: string,
  policy: string,
  policyVersion: string,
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
  today = (
    await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query<{ today: string }>('SELECT app.organization_today()::text AS today'),
    )
  ).rows[0]!.today
})
afterAll(async () => app.close())
beforeEach(async ({ task }) => {
  const name = task.name.includes('monthly operations rehearsal')
    ? 'الرسم والأشغال اليدوية'
    : `خدمة التوزيع ${crypto.randomUUID()}`
  const r = await admin.post('/services', { name })
  expect(r.status, JSON.stringify(r.body)).toBe(201)
  service = r.body.id
  await rules()
})

async function rules(
  condition: 'before_payment' | 'after_payment' = 'before_payment',
  selection: 'staff_assignment' | 'family_choice' = 'staff_assignment',
) {
  const r = await admin.post(`/services/${service}/policies/quick-registration`, {
    policyId: crypto.randomUUID(),
    name: `قواعد التوزيع ${crypto.randomUUID()}`,
    branchId: null,
    expectedVersionId: null,
    expectedRevision: null,
    content: 'قواعد تسجيل محفوظة',
    registrationRules: {
      schemaVersion: 1,
      groupSelection: selection,
      seatConfirmation: condition,
      learnerAccess: 'family_only',
    },
  })
  expect(r.status, JSON.stringify(r.body)).toBe(201)
  policy = r.body.policy.id
  policyVersion = r.body.version.id
}
const definition = (): ServiceOfferDefinition => ({
  ...blankServiceOffer(),
  levelName: 'تمهيدي',
  startsOn: today,
  endsOn: '2030-12-31',
  ageOn: today,
  minAgeMonths: 0,
  ageMaxMode: 'unbounded',
  capacity: 5,
  paymentOptions: 'full_or_installments',
  agreement: {
    ...blankServiceOffer().agreement,
    billingModel: 'fixed_total',
    currency: 'EGP',
    amountMinor: 10000,
    paymentMode: 'installments',
    installments: [
      { dueOn: today, amountMinor: 3000 },
      { dueOn: today, amountMinor: 7000 },
    ],
    terms: 'اتفاق السعر محفوظ ولا يتغير بالتوزيع',
  },
})
function monthlyDefinition(amount = 3100): ServiceOfferDefinition {
  return {
    ...definition(),
    endsOn: null,
    paymentOptions: 'full_only',
    agreement: {
      ...blankServiceOffer().agreement,
      billingModel: 'monthly',
      currency: 'EGP',
      amountMinor: amount,
      paymentMode: 'full',
      monthlyPeriod: 'calendar',
      partialMonthBilling: 'full',
      terms: 'اتفاق شهري محفوظ',
    },
  }
}
async function approve(base: string, version: ServiceOfferVersion, d: ServiceOfferDefinition) {
  let r = await admin.put(`${base}/versions/${version.id}`, {
    expectedRevision: version.revision,
    definition: d,
    policyId: policy,
    policyVersionId: policyVersion,
    effectiveFrom: today,
    reason: 'إعداد خطة واضحة',
  })
  expect(r.status, JSON.stringify(r.body)).toBe(200)
  for (const action of ['submit', 'approve']) {
    r = await admin.post(`${base}/versions/${version.id}/actions`, {
      expectedRevision: r.body.revision,
      action,
      reason: 'اعتماد الخطة',
    })
    expect(r.status, JSON.stringify(r.body)).toBe(200)
  }
  return r.body as ServiceOfferVersion
}
async function plan(
  d: ServiceOfferDefinition = definition(),
  deliveryMode: 'in_person' | 'online' = 'in_person',
  branchId = fx.id.a1,
) {
  const g = await admin.post(`/services/${service}/groups`, {
    name: `مجموعة ${crypto.randomUUID()}`,
    branchId,
    deliveryMode,
  })
  expect(g.status, JSON.stringify(g.body)).toBe(201)
  const group = g.body.id as string,
    base = `/services/${service}/groups/${group}/offer`,
    p = await admin.post(base, { name: 'خطة', reason: 'خطة معتمدة' })
  expect(p.status, JSON.stringify(p.body)).toBe(201)
  const version = await approve(base, p.body.version, d)
  return { group, base, version }
}
async function newLearner() {
  const r = await admin
    .post('/learners', {
      name: `متعلم التوزيع ${crypto.randomUUID()}`,
      dob: '2019-01-01',
      registrationBranchId: fx.id.a1,
    })
    .set('Idempotency-Key', crypto.randomUUID())
  expect(r.status, JSON.stringify(r.body)).toBe(201)
  return r.body.id as string
}
async function request(
  p: Awaited<ReturnType<typeof plan>>,
  options: { direct?: boolean; learner?: string; mode?: 'full' | 'installments' } = {},
) {
  const learner = options.learner ?? (await newLearner()),
    created = await admin.post(`/learners/${learner}/service-requests`, {
      requestKey: crypto.randomUUID(),
      serviceId: service,
      branchId: fx.id.a1,
      reason: 'طلب تسجيل',
    })
  expect(created.status, JSON.stringify(created.body)).toBe(201)
  const path = `/learners/${learner}/service-requests/${created.body.request.id}`,
    d = p.version.definition,
    saved = await admin.put(path, {
      expectedRevision: created.body.revision,
      groupId: options.direct ? p.group : null,
      offerVersionId: p.version.id,
      policyId: p.version.policyId,
      policyVersionId: p.version.policyVersionId,
      levelName: d.levelName,
      startsOn: d.startsOn,
      endsOn: d.endsOn,
      agreement: serviceOfferAgreement(d, options.mode ?? 'full'),
      reason: 'اختيار خطة سعر وتوزيع لاحق',
    })
  return { path, response: saved, d: saved.body as ServiceRequestDetail }
}
type Registration = Awaited<ReturnType<typeof request>>
async function issued(p: Registration, index = 0) {
  const monthly = p.d.current.agreement.billingModel === 'monthly',
    r = await admin.post(
      monthly
        ? '/finance/service-monthly-invoices/from-request'
        : '/finance/service-invoices/from-request',
      {
        requestId: p.d.request.id,
        expectedRevision: p.d.revision,
        ...(monthly ? { periodIndex: index } : {}),
        dueOn:
          !monthly && p.d.current.agreement.paymentMode === 'installments' ? null : '2031-01-01',
        reason: 'إصدار الاتفاق المحفوظ',
      },
    )
  expect(r.status, JSON.stringify(r.body)).toBe(201)
  return monthly ? r.body.billing.periods : r.body.issue.invoices
}
const confirm = (p: Registration) =>
  admin.post(`${p.path}/confirm`, {
    expectedRevision: p.d.revision,
    reason: 'تأكيد التسجيل',
  })
const assignmentIntent = (p: Registration, target: Awaited<ReturnType<typeof plan>>) => ({
  expectedRevision: p.d.revision,
  groupId: target.group,
  expectedCapacityVersionId: target.version.id,
  reason: 'توزيع التسجيل على المجموعة المناسبة',
})
const assign = (
  p: Registration,
  target: Awaited<ReturnType<typeof plan>>,
  extra: Record<string, unknown> = {},
) => admin.post(`${p.path}/assign-group`, { ...assignmentIntent(p, target), ...extra })

it.runIf(process.env.FK_RUN_MONTH_REHEARSAL === '1')(
  'monthly operations rehearsal for 40 nursery children and 20 course seats',
  async () => {
    const scenario = await rehearseNursery(app, fx, admin, today)
    const allocations: { course: string; confirmed: number; billing: string }[] = []
    const firstCourse = service
    await rules('before_payment', 'family_choice')
    const firstGroup = await plan({ ...definition(), capacity: 7 })
    const alternate = await plan({ ...definition(), capacity: 7 })
    const firstKids = scenario.kids.slice(0, 6)
    let firstRegistration: Registration | undefined
    for (const kid of firstKids) {
      const registration = await prepared(firstGroup, {
        direct: true,
        learner: kid.id,
        mode: 'full',
      })
      await expectStatus(confirm(registration), 201, 'confirm drawing enrollment')
      firstRegistration ??= registration
    }
    const remaining = await Promise.all(
      scenario.kids
        .slice(6, 8)
        .map((kid) => prepared(firstGroup, { direct: true, learner: kid.id })),
    )
    const race = await Promise.all(remaining.map(confirm))
    expect(race.filter((result) => result.status === 201)).toHaveLength(1)
    expect(race.filter((result) => [409, 422].includes(result.status))).toHaveLength(1)
    expect(await seatCount(firstGroup.group)).toBe(7)
    const rejected =
      remaining[race.findIndex((result) => result.status !== 201)]!.d.request.learnerId
    allocations.push({ course: 'الرسم والأشغال اليدوية', confirmed: 7, billing: 'دفعة واحدة' })

    const parentsPath = `/learners/${scenario.parent.id}/family/${scenario.parent.gid}`
    const grant = {
      expectedRevision: '0',
      relation: 'mother',
      active: true,
      validFrom: today,
      validUntil: null,
      reason: 'صلاحية متابعة الرسم للتجربة',
      scopes: [
        {
          serviceId: firstCourse,
          branchId: fx.id.a1,
          education: true,
          attendance: false,
          meetings: false,
          finance: false,
          health: false,
          submitWork: false,
          pickup: false,
        },
      ],
    }
    await expectStatus(
      admin.put(parentsPath, grant),
      200,
      'assign independent course education right',
    )
    await dispatchAll(app.db, fx.org)
    const notices = await expectStatus(
      scenario.parent.user.get('/notifications?kind=registrations'),
      200,
      'parent sees course enrollment',
    )
    const courseNotice = notices.items.find(
      (item: { kind: string }) => item.kind === 'registration_confirmed',
    )
    expect(courseNotice).toBeDefined()
    const details = `/notifications/${courseNotice.id}/registration`
    await expectStatus(scenario.parent.user.get(details), 200, 'own course registration details')
    await expectStatus(
      scenario.unrelated.user.get(details),
      404,
      'unrelated parent denied course details',
    )
    const registration = firstRegistration!
    const beforeWithdrawal = (await expectStatus(
      admin.get(registration.path),
      200,
      'original course enrollment',
    )) as ServiceRequestDetail
    await expectStatus(
      admin.post(`/students/${scenario.parent.id}/status`, {
        status: 'withdrawn',
        reason: 'انتهاء قيد الحضانة فقط',
      }),
      200,
      'end nursery enrollment',
    )
    const afterWithdrawal = (await expectStatus(
      admin.get(registration.path),
      200,
      'course enrollment survives nursery withdrawal',
    )) as ServiceRequestDetail
    expect(afterWithdrawal.enrollment).toEqual(beforeWithdrawal.enrollment)
    expect(afterWithdrawal.lifecycle?.groupId).toBe(firstGroup.group)
    await expectStatus(
      scenario.parent.user.get(details),
      200,
      'course right survives nursery withdrawal',
    )
    await expectStatus(
      admin.put(parentsPath, { ...grant, expectedRevision: '1', active: false, scopes: [] }),
      200,
      'revoke course right',
    )
    await expectStatus(
      scenario.parent.user.get(details),
      404,
      'old course notification closes after revocation',
    )

    const lifecycle = async (
      path: string,
      action: 'transfer' | 'terminate',
      groupId: string | null,
    ) => {
      const intent = { action, effectiveOn: today, groupId, reason: 'محاكاة تغيير اشتراك' }
      const review = await expectStatus(
        admin.post(`${path}/lifecycle/preview`, intent),
        200,
        'preview subscription change',
      )
      expect(review.eligible).toBe(true)
      await expectStatus(
        admin.post(`${path}/lifecycle`, {
          ...intent,
          commandId: crypto.randomUUID(),
          expectedRevision: review.revision,
          expectedFingerprint: review.fingerprint,
        }),
        200,
        'save subscription change',
      )
    }
    await lifecycle(registration.path, 'transfer', alternate.group)
    const moved = (await expectStatus(
      admin.get(registration.path),
      200,
      'reconcile course transfer',
    )) as ServiceRequestDetail
    expect(moved.current.agreement).toEqual(beforeWithdrawal.current.agreement)
    expect(moved.invoiceIssue).toEqual(beforeWithdrawal.invoiceIssue)
    expect(moved.lifecycle?.groupId).toBe(alternate.group)
    expect(await seatCount(firstGroup.group)).toBe(6)
    expect(await seatCount(alternate.group)).toBe(1)

    const secondService = await expectStatus(
      admin.post('/services', { name: 'برمجة للأطفال' }),
      201,
      'create programming course',
    )
    service = secondService.id
    await rules('before_payment', 'family_choice')
    const second = await plan({ ...definition(), capacity: 7 })
    const programming = [rejected, ...scenario.kids.slice(8, 14).map((kid) => kid.id)]
    let paidMinor = 0
    for (const learner of programming) {
      const p = await prepared(second, { direct: true, learner, mode: 'installments' })
      await expectStatus(confirm(p), 201, 'confirm programming enrollment')
      const firstInvoice = p.invoices[0]
      const payment = await collect(firstInvoice.id, 3000)
      expect(payment.invoice).toMatchObject({ paidMinor: 3000, outstandingMinor: 0 })
      const balance = await expectStatus(
        cashier.get(`/finance/invoices/${p.invoices[1].id}`),
        200,
        'remaining second installment',
      )
      expect(balance.outstandingMinor).toBe(7000)
      const receipt = await expectStatus(
        cashier.get(`/finance/payments/${payment.id}/receipt`),
        200,
        'cashier receipt for installment',
      )
      expect(receipt.paymentId).toBe(payment.id)
      expect((await teacher.get(`/finance/payments/${payment.id}/receipt`)).status).toBe(403)
      paidMinor += 3000
      const ledger = (await expectStatus(
        admin.get(p.path),
        200,
        'confirm installment balance',
      )) as ServiceRequestDetail
      expect(ledger.invoiceIssue?.invoices.map((invoice) => invoice.amountMinor)).toEqual([
        3000, 7000,
      ])
    }
    expect(await seatCount(second.group)).toBe(7)
    allocations.push({ course: 'برمجة للأطفال', confirmed: 7, billing: 'قسطان' })

    const thirdService = await expectStatus(
      admin.post('/services', { name: 'اللغة الإنجليزية' }),
      201,
      'create English course',
    )
    service = thirdService.id
    await rules('before_payment', 'family_choice')
    const third = await plan({ ...monthlyDefinition(), capacity: 6 })
    let toEnd: Registration | undefined
    for (const kid of scenario.kids.slice(14)) {
      const p = await prepared(third, { direct: true, learner: kid.id })
      await expectStatus(confirm(p), 201, 'confirm monthly English enrollment')
      toEnd ??= p
    }
    expect(await seatCount(third.group)).toBe(6)
    allocations.push({ course: 'اللغة الإنجليزية', confirmed: 6, billing: 'اشتراك شهري' })
    const groups = [
      { serviceId: firstCourse, groupId: firstGroup.group },
      { serviceId: secondService.id, groupId: second.group },
      { serviceId: thirdService.id, groupId: third.group },
    ]
    await expectStatus(
      admin.put(`/users/${fx.id.t1}/service-assignments`, {
        entries: [...groups, { serviceId: firstCourse, groupId: alternate.group }].map((group) => ({
          ...group,
          branchId: fx.id.a1,
          validFrom: today,
          validUntil: null,
        })),
        expectedRevision: '0',
        expectedRole: { role: 'teacher', customRoleId: null, scopeMode: 'classes' },
        reason: 'تكليف المدرس بمجموعات تجربة الشهر',
      }),
      200,
      'assign course teacher',
    )
    const nextDay = new Date(Date.parse(today) + 86_400_000).toISOString().slice(0, 10)
    const scheduledIds: string[] = []
    for (const [index, group] of groups.entries()) {
      const lesson = await expectStatus(
        admin.post('/timetable/manage', {
          branchId: fx.id.a1,
          targetKind: 'group',
          groupId: group.groupId,
          classId: null,
          teacherId: fx.id.t1,
          title: `حصة ${allocations[index]!.course}`,
          startsAt: `${nextDay}T${10 + index}:00:00Z`,
          endsAt: `${nextDay}T${11 + index}:00:00Z`,
        }),
        201,
        'create course lesson',
      )
      await expectStatus(
        admin.post(`/timetable/manage/${lesson.id}/publish`, { expectedRevision: lesson.revision }),
        200,
        'publish course lesson',
      )
      scheduledIds.push(lesson.id)
    }
    const calendar = await expectStatus(
      teacher.get(`/timetable?weekOf=${nextDay}`),
      200,
      'assigned teacher reads course schedule',
    )
    expect(calendar.items.map((item: { id: string }) => item.id)).toEqual(
      expect.arrayContaining(scheduledIds),
    )
    const stopping = toEnd!
    const before = await expectStatus(
      admin.get(stopping.path),
      200,
      'monthly subscription before termination',
    )
    await lifecycle(stopping.path, 'terminate', null)
    const ended = await expectStatus(admin.get(stopping.path), 200, 'monthly subscription ended')
    expect(ended.lifecycle.state).toBe('ended')
    expect(ended.monthlyBilling).toEqual(before.monthlyBilling)
    const deniedRenewal = await admin.post('/finance/service-monthly-invoices/from-request', {
      requestId: stopping.d.request.id,
      expectedRevision: ended.revision,
      periodIndex: 1,
      dueOn: '2031-01-01',
      reason: 'لا فوترة جديدة بعد الإنهاء',
    })
    expect([409, 422]).toContain(deniedRenewal.status)
    expect(await seatCount(third.group)).toBe(5)

    const output = process.env.FK_MONTH_REHEARSAL_REPORT
    if (output)
      writeFileSync(
        output,
        JSON.stringify(
          {
            month: scenario.month,
            children: 40,
            classes: scenario.classes,
            workdays: scenario.workdays,
            attendance: scenario.totals,
            courseEnrollments: 20,
            courses: allocations,
            paidMinor,
            scheduledCourseSessions: scheduledIds.length,
            homeworkPublished: scenario.homeworkPublished,
            homeworkResponses: scenario.homeworkResponses,
            pickupReceipts: scenario.pickupReceipts,
            websiteVisits: scenario.websiteVisits,
            checks: [
              'class and family isolation',
              'concurrent attendance correction',
              'PDF exports',
              'manual verified pickup',
              'unusable future and expired delegations',
              'public enquiry follow-up',
              'last seat race',
              'course survives nursery withdrawal',
              'old family link denied',
              'transfer preserves invoices',
              'termination stops new monthly billing',
            ],
          },
          null,
          2,
        ) + '\n',
      )
  },
  240_000,
)

it('previews and commits a dated group transfer without changing the original financial agreement, then terminates independently', async () => {
  const source = await plan(),
    destination = await plan(),
    p = await prepared(source, { direct: true })
  const confirmed = await confirm(p)
  expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(201)
  const before = (await admin.get(p.path)).body as ServiceRequestDetail
  const intent = {
    action: 'transfer',
    effectiveOn: today,
    groupId: destination.group,
    reason: 'نقل تشغيلي مع حفظ الاتفاق',
  }
  expect((await cashier.post(`${p.path}/lifecycle/preview`, intent)).status).toBe(403)
  const review = await admin.post(`${p.path}/lifecycle/preview`, intent)
  expect(review.status, JSON.stringify(review.body)).toBe(200)
  expect(review.body.eligible).toBe(true)
  const command = {
    ...intent,
    commandId: crypto.randomUUID(),
    expectedRevision: review.body.revision,
    expectedFingerprint: review.body.fingerprint,
  }
  const moved = await admin.post(`${p.path}/lifecycle`, command)
  expect(moved.status, JSON.stringify(moved.body)).toBe(200)
  const replay = await admin.post(`${p.path}/lifecycle`, command)
  expect([200, 201]).toContain(replay.status)
  expect(replay.body.id).toBe(moved.body.id)
  const after = (await admin.get(p.path)).body as ServiceRequestDetail
  expect(after.lifecycle?.groupId).toBe(destination.group)
  expect(after.current.agreement).toEqual(before.current.agreement)
  expect(after.invoiceIssue).toEqual(before.invoiceIssue)
  expect(after.enrollment).toEqual(before.enrollment)
  expect(
    (await admin.post(`${p.path}/lifecycle`, { ...command, commandId: crypto.randomUUID() }))
      .status,
  ).toBe(409)
  const stop = {
      action: 'terminate',
      effectiveOn: today,
      groupId: null,
      reason: 'إنهاء التشغيل والتسوية مستقلة',
    },
    preview = await admin.post(`${p.path}/lifecycle/preview`, stop)
  expect(preview.status, JSON.stringify(preview.body)).toBe(200)
  expect(preview.body.eligible).toBe(true)
  const ended = await admin.post(`${p.path}/lifecycle`, {
    ...stop,
    commandId: crypto.randomUUID(),
    expectedRevision: preview.body.revision,
    expectedFingerprint: preview.body.fingerprint,
  })
  expect(ended.status, JSON.stringify(ended.body)).toBe(200)
  const closed = (await admin.get(p.path)).body as ServiceRequestDetail
  expect(closed.lifecycle?.state).toBe('ended')
  expect(closed.invoiceIssue).toEqual(before.invoiceIssue)
})
async function prepared(
  chosenSource?: Awaited<ReturnType<typeof plan>>,
  options: Parameters<typeof request>[1] = {},
) {
  const source = chosenSource ?? (await plan())
  const p = await request(source, options)
  expect(p.response.status, JSON.stringify(p.response.body)).toBe(200)
  const invoices = await issued(p)
  return { ...p, source, invoices }
}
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
async function setActive(group: string, active: boolean) {
  await withTenant(app.db, { ...adminCtx(fx.org), userId: fx.id.admin! }, (tx) =>
    tx.query(`UPDATE service_groups SET status=$2,revision=revision+1 WHERE id=$1`, [
      group,
      active ? 'active' : 'inactive',
    ]),
  )
}
async function seatCount(group: string) {
  return (
    await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query<{ n: number }>('SELECT app.service_group_seat_usage($1,$2::date,NULL) AS n', [
        group,
        today,
      ]),
    )
  ).rows[0]!.n
}
async function options(p: Registration) {
  const r = await admin.get(`${p.path}/assignment-options?limit=100`)
  expect(r.status, JSON.stringify(r.body)).toBe(200)
  expect(r.headers['cache-control']).toContain('no-store')
  return r.body.items as ServiceGroupAssignmentOption[]
}

describe('registration awaiting its first administrative group assignment', () => {
  it('projects only current course education registration notices and supersedes waiting after assignment', async () => {
    const p = await prepared(),
      lid = p.d.request.learnerId
    const family = await withTenant(
      app.db,
      { ...adminCtx(fx.org), userId: fx.id.admin! },
      async (tx) => {
        const uid = (
          await tx.query<{ id: string }>(
            "INSERT INTO users(organization_id,role,name,email) VALUES($1,'parent','Course family',$2) RETURNING id",
            [fx.org, `course-${crypto.randomUUID()}@example.test`],
          )
        ).rows[0]!.id
        const gid = (
          await tx.query<{ id: string }>(
            "INSERT INTO guardians(organization_id,user_id,name,phone_e164) VALUES($1,$2,'Course family',$3) RETURNING id",
            [fx.org, uid, `+201${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`],
          )
        ).rows[0]!.id
        return { uid, gid }
      },
    )
    const parent = await actor(app, family.uid),
      path = `/learners/${lid}/family/${family.gid}`
    const grant = {
      expectedRevision: '0',
      relation: 'father',
      active: true,
      validFrom: today,
      validUntil: null,
      reason: 'Course education scope',
      scopes: [
        {
          serviceId: service,
          branchId: fx.id.a1,
          education: true,
          attendance: false,
          meetings: false,
          finance: false,
          health: false,
          submitWork: false,
          pickup: false,
        },
      ],
    }
    expect((await admin.put(path, grant)).status).toBe(200)
    expect((await confirm(p)).status).toBe(201)
    const dispatch = () =>
      withTenant(app.db, adminCtx(fx.org), (tx) =>
        tx.query('SELECT app.dispatch_notification_events(200)'),
      )
    await dispatch()
    await dispatch()
    const first = (await parent.get('/notifications?kind=registrations')).body.items[0]
    expect(first.kind).toBe('registration_waiting')
    const firstPath = `/notifications/${first.id}/registration`,
      detail = await parent.get(firstPath)
    expect(detail.status, JSON.stringify(detail.body)).toBe(200)
    expect(notificationRegistrationSchema.safeParse(detail.body).success).toBe(true)
    expect(detail.headers['cache-control']).toBe('private, no-store')
    expect(detail.body).toMatchObject({ status: 'waiting_group', groupName: null })
    for (const user of [cashier, teacher, foreign])
      expect((await user.get(firstPath)).status).toBe(404)
    expect((await parent.get(p.path)).status).toBe(403)
    expect((await parent.get(`/learners/${lid}`)).status).toBe(403)
    const target = await plan(),
      assigned = await assign(p, target)
    expect(assigned.status).toBe(201)
    expect((await assign(p, target)).body.groupAssignment.id).toBe(assigned.body.groupAssignment.id)
    await dispatch()
    await dispatch()
    expect((await parent.get(firstPath)).status).toBe(404)
    const items = (await parent.get('/notifications?kind=registrations')).body.items
    expect(items).toHaveLength(1)
    expect(items[0].kind).toBe('registration_assigned')
    const currentPath = `/notifications/${items[0].id}/registration`,
      current = await parent.get(currentPath)
    expect(current.body).toMatchObject({ status: 'assigned', deliveryMode: 'in_person' })
    expect(JSON.stringify(current.body)).not.toMatch(
      /amountMinor|accountId|agreement|reason|requiredMinor/,
    )
    expect(
      (await admin.put(path, { ...grant, expectedRevision: '1', active: false, scopes: [] }))
        .status,
    ).toBe(200)
    expect((await parent.get(currentPath)).status).toBe(404)
    expect((await parent.get('/notifications?kind=registrations')).body.items).toEqual([])
    await rules('before_payment', 'family_choice')
    const direct = await prepared(await plan(), { direct: true })
    expect(
      (await admin.put(`/learners/${direct.d.request.learnerId}/family/${family.gid}`, grant))
        .status,
    ).toBe(200)
    expect((await confirm(direct)).status).toBe(201)
    await dispatch()
    const directItem = (await parent.get('/notifications?kind=registrations')).body.items[0]
    expect(directItem.kind).toBe('registration_confirmed')
    expect((await parent.get(`/notifications/${directItem.id}/registration`)).body).toMatchObject({
      status: 'assigned',
      assignedAt: null,
      deliveryMode: 'in_person',
    })
    expect(
      (
        await parent.put('/notifications/preferences', {
          siteRequests: true,
          homework: true,
          billing: true,
          meetings: true,
          registrations: false,
        })
      ).status,
    ).toBe(200)
    expect((await parent.get(`/notifications/${directItem.id}/registration`)).status).toBe(404)
  })
  it('bills and confirms using a full price-source group while allocating no seat or capacity', async () => {
    const source = await plan({ ...definition(), capacity: 1 }),
      direct = await prepared(source, { direct: true })
    expect((await confirm(direct)).status).toBe(201)
    const pending = await prepared(source),
      r = await confirm(pending)
    expect(r.status, JSON.stringify(r.body)).toBe(201)
    expect(r.body.current.offerSnapshot).toMatchObject({
      sourceGroupId: source.group,
      deliveryMode: 'in_person',
    })
    expect(r.body.current.groupId).toBeNull()
    expect(r.body.enrollment).toMatchObject({
      groupId: null,
      capacity: null,
      capacityVersionId: null,
    })
    expect(r.body.confirmation).toMatchObject({
      capacity: null,
      occupied: null,
      available: null,
      capacityVersionId: null,
    })
    expect(r.body.states).toEqual({
      registration: 'confirmed',
      seat: 'awaiting_assignment',
      payment: 'unpaid',
    })
    expect(r.body.groupAssignment).toBeNull()
    expect(await seatCount(source.group)).toBe(1)
    expect((await options(pending)).find((v) => v.groupId === source.group)?.blockers).toContain(
      'group_full',
    )
  })

  it.each(['full', 'installments'] as const)(
    'requires the original first cash threshold for %s and rechecks refunds before assignment',
    async (mode) => {
      await rules('after_payment')
      const p = await prepared(await plan(), { mode }),
        first = p.invoices[0],
        required = mode === 'full' ? 10000 : 3000
      if (mode === 'installments') await collect(p.invoices[1].id, 7000)
      expect((await confirm(p)).status).toBe(409)
      const payment = await collect(first.id, required - 1000, required)
      expect((await confirm(p)).status).toBe(409)
      await collect(first.id, 1000)
      const r = await confirm(p)
      expect(r.status, JSON.stringify(r.body)).toBe(201)
      expect(r.body.enrollment.requiredMinor).toBe(required)
      const refund = await admin.post(`/finance/payments/${payment.id}/reverse`, {
        amountMinor: 1000,
        reason: 'رد بعد تأكيد تسجيل ينتظر المجموعة',
      })
      expect(refund.status, JSON.stringify(refund.body)).toBe(201)
      const destination = await plan()
      expect((await options(p)).find((v) => v.groupId === destination.group)?.blockers).toContain(
        'payment_required',
      )
      expect((await assign(p, destination)).status).toBe(409)
      expect((await admin.get(p.path)).body.states.seat).toBe('awaiting_assignment')
      await collect(first.id, 1000)
      expect((await assign(p, destination)).status).toBe(201)
    },
  )

  it('assigns once across concurrent exact retries without changing price, dates, invoice or agreement', async () => {
    const p = await prepared(),
      changedPrice = {
        ...definition(),
        paymentOptions: 'full_only' as const,
        agreement: {
          ...definition().agreement,
          paymentMode: 'full' as const,
          amountMinor: 50000,
          installments: [],
        },
      },
      destination = await plan(changedPrice)
    expect((await confirm(p)).status).toBe(201)
    const responses = await Promise.all(Array.from({ length: 5 }, () => assign(p, destination)))
    expect(responses.filter((r) => r.status === 201)).toHaveLength(1)
    expect(
      responses.every((r) => [200, 201].includes(r.status)),
      JSON.stringify(responses.map((r) => r.body)),
    ).toBe(true)
    expect(new Set(responses.map((r) => r.body.groupAssignment.id)).size).toBe(1)
    const d = responses[0]!.body as ServiceRequestDetail
    expect(d.enrollment!.groupId).toBeNull()
    expect(d.current).toEqual(p.d.current)
    expect(d.states.seat).toBe('reserved')
    expect(d.groupAssignment).toMatchObject({
      groupId: destination.group,
      startsOn: p.d.current.startsOn,
      endsOn: p.d.current.endsOn,
    })
    expect(d.invoiceIssue!.totalMinor).toBe(10000)
    expect(d.invoiceIssue!.invoices.map((i) => i.id)).toEqual(
      p.invoices.map((i: { id: string }) => i.id),
    )
    expect(await seatCount(p.source.group)).toBe(0)
    expect(await seatCount(destination.group)).toBe(1)
    const audits = await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query<{ n: number }>(
        `SELECT count(*)::integer AS n FROM audit_logs WHERE entity_id=$1 AND action='service_group_assignment.assign'`,
        [d.groupAssignment!.id],
      ),
    )
    expect(audits.rows[0]!.n).toBe(1)
    await setActive(destination.group, false)
    expect((await assign(p, destination)).status).toBe(200)
    expect((await assign(p, destination, { reason: 'توزيع مختلف' })).status).toBe(409)
    expect((await admin.get(`${p.path}/assignment-options`)).status).toBe(409)
  })

  it('retains monthly billing and first-month cash while renewals use the assigned group activity', async () => {
    await rules('after_payment')
    const p = await prepared(await plan(monthlyDefinition())),
      first = p.invoices[0]
    expect((await confirm(p)).status).toBe(409)
    await collect(first.invoiceId, 3100)
    expect((await confirm(p)).status).toBe(201)
    await issued(p, 1)
    const destination = await plan(monthlyDefinition(9900))
    expect((await assign(p, destination)).status).toBe(201)
    await setActive(p.source.group, false)
    const third = await issued(p, 2)
    expect(third[0].amountMinor).toBe(3100)
    const d = (await admin.get(p.path)).body
    expect(d.current.agreement.amountMinor).toBe(3100)
    expect(d.monthlyBilling.firstInvoiceId).toBe(first.invoiceId)
    expect(d.monthlyBilling.periodCount).toBe(3)
    expect(d.confirmation.paymentFollowup).toBe(false)
    await setActive(destination.group, false)
    const denied = await admin.post('/finance/service-monthly-invoices/from-request', {
      requestId: p.d.request.id,
      expectedRevision: p.d.revision,
      periodIndex: 3,
      dueOn: '2031-01-01',
      reason: 'شهر جديد',
    })
    expect(denied.status, JSON.stringify(denied.body)).toBe(409)
    expect((await assign(p, destination)).status).toBe(200)
  })

  it('shows age, level, delivery, period and missing-capacity rejection reasons without reserving seats', async () => {
    const p = await prepared(await plan(monthlyDefinition()))
    expect((await confirm(p)).status).toBe(201)
    const age = await plan({ ...monthlyDefinition(), minAgeMonths: 1000 }),
      level = await plan({ ...monthlyDefinition(), levelName: 'متقدم' }),
      delivery = await plan(monthlyDefinition(), 'online'),
      period = await plan({ ...monthlyDefinition(), endsOn: '2030-01-01' }),
      otherBranch = await plan(monthlyDefinition(), 'in_person', fx.id.a2),
      missing = await admin.post(`/services/${service}/groups`, {
        name: 'بدون خطة',
        branchId: fx.id.a1,
        deliveryMode: 'in_person',
      })
    expect(missing.status).toBe(201)
    const all = await options(p)
    for (const [group, blocker] of [
      [age.group, 'age_ineligible'],
      [level.group, 'level_mismatch'],
      [delivery.group, 'delivery_mismatch'],
      [period.group, 'period_ineligible'],
      [missing.body.id, 'capacity_unavailable'],
    ]) {
      expect(all.find((v) => v.groupId === group)?.blockers).toContain(blocker)
    }
    expect(all.some((v) => v.groupId === otherBranch.group)).toBe(false)
    expect(all.every((v) => v.occupied === null || v.occupied === 0)).toBe(true)
    expect(await seatCount(p.source.group)).toBe(0)
    expect((await assign(p, period)).status).toBe(409)
    const page1 = await admin.get(`${p.path}/assignment-options?limit=1`)
    expect(page1.body.items).toHaveLength(1)
    const page2 = await admin.get(
      `${p.path}/assignment-options?limit=1&cursor=${encodeURIComponent(page1.body.nextCursor)}`,
    )
    expect(page2.status).toBe(200)
    expect(page2.body.items[0].groupId).not.toBe(page1.body.items[0].groupId)
  })

  it('rejects stale capacity and request revisions, forged facts and assignment of a draft or directly assigned enrollment', async () => {
    const p = await prepared(),
      destination = await plan()
    expect((await admin.get(`${p.path}/assignment-options`)).status).toBe(409)
    expect((await assign(p, destination)).status).toBe(409)
    expect((await confirm(p)).status).toBe(201)
    expect((await assign(p, destination, { expectedRevision: '1' })).status).toBe(409)
    expect((await assign(p, destination, { capacity: 1000 })).status).toBe(400)
    const previousCapacityVersionId = destination.version.id
    const next = await admin.post(`${destination.base}/versions`, {
      expectedLatestVersion: destination.version.versionNumber,
      reason: 'تحديث السعة',
    })
    expect(next.status).toBe(201)
    destination.version = await approve(destination.base, next.body, {
      ...definition(),
      capacity: 2,
    })
    expect(
      (
        await assign(p, destination, {
          expectedCapacityVersionId: previousCapacityVersionId,
        })
      ).status,
    ).toBe(409)
    expect((await assign(p, destination)).status).toBe(201)
    const direct = await prepared(await plan(), { direct: true })
    expect((await confirm(direct)).status).toBe(201)
    expect((await assign(direct, destination)).status).toBe(409)
  })

  it.each([false, true])(
    'serializes the last seat against another %s direct confirmation',
    async (direct) => {
      const destination = await plan({ ...definition(), capacity: 1 }),
        first = await prepared(),
        second = await prepared(direct ? destination : await plan(), { direct })
      expect((await confirm(first)).status).toBe(201)
      if (!direct) expect((await confirm(second)).status).toBe(201)
      const responses = await Promise.all([
        assign(first, destination),
        direct ? confirm(second) : assign(second, destination),
      ])
      expect(
        responses.filter((r) => r.status === 201),
        JSON.stringify(responses.map((r) => r.body)),
      ).toHaveLength(1)
      expect(responses.filter((r) => [409, 422].includes(r.status))).toHaveLength(1)
      expect(await seatCount(destination.group)).toBe(1)
    },
  )

  it('includes pending confirmations in overlapping duplicate service registration protection', async () => {
    const learner = await newLearner(),
      p = await prepared(await plan(), { learner }),
      q = await prepared(await plan(), { learner, direct: true }),
      responses = await Promise.all([confirm(p), confirm(q)])
    expect(responses.filter((r) => r.status === 201)).toHaveLength(1)
    expect(responses.filter((r) => [409, 422].includes(r.status))).toHaveLength(1)
  })

  it('enforces administrative identity and financial scopes without opening learner details to cashiers', async () => {
    const p = await prepared(),
      destination = await plan()
    expect((await confirm(p)).status).toBe(201)
    for (const user of [cashier, teacher]) {
      expect((await user.get(`${p.path}/assignment-options`)).status).toBe(403)
      expect(
        (await user.post(`${p.path}/assign-group`, assignmentIntent(p, destination))).status,
      ).toBe(403)
      expect((await user.get(p.path)).status).toBe(403)
    }
    expect((await foreign.get(`${p.path}/assignment-options`)).status).toBe(404)
    expect(
      (await foreign.post(`${p.path}/assign-group`, assignmentIntent(p, destination))).status,
    ).toBe(404)
    const assigned = await assign(p, destination)
    expect(assigned.status, JSON.stringify(assigned.body)).toBe(201)
    expect(assigned.body.states.seat).toBe('reserved')
    const hidden = await withTenant(
      app.db,
      {
        ...adminCtx(fx.org),
        userId: fx.id.admin!,
        permissions: ['learners', 'learners.read', 'learners.write', 'services', 'services.read'],
      },
      (tx) => readServiceRequestDetail(tx, p.d.request, null, 20, 'restricted-assignment'),
    )
    expect(hidden.financialAccess).toBe(false)
    expect(hidden.states.payment).toBe('unavailable')
    expect(hidden.groupAssignment).toBeNull()
    expect(hidden.states.seat).toBe('unavailable')
    expect(hidden.invoiceIssue).toBeNull()
    expect(hidden.confirmation.eligible).toBe(false)
  })

  it('allows deferral only under saved staff-assignment rules and blocks an inactive source before confirmation', async () => {
    await rules('before_payment', 'family_choice')
    const denied = await request(await plan())
    expect([409, 422]).toContain(denied.response.status)
    await rules()
    const p = await prepared()
    await setActive(p.source.group, false)
    expect((await confirm(p)).status).toBe(409)
    expect((await admin.get(p.path)).body.confirmation.blockers).toContain('inactive_context')
  })
})
