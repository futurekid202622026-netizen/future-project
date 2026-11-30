import { randomUUID } from 'node:crypto'
import { createDatabase, requireTestTargets, withTenant, type Database } from '@fk/db'
import type { AttendanceMonthSheet, AttendanceStatus, NurseryHomeworkRoster } from '@fk/shared'
import request from 'supertest'
import sharp from 'sharp'
import { expect } from 'vitest'
import { CSRF_HEADER, CSRF_VALUE } from '@fk/shared'
import { adminCtx, type Fixture } from './fixture'
import { actor, type Actor } from './http'
import type { buildApp } from './helpers'

const month = '2026-10'
const workdays = Array.from({ length: 31 }, (_, index) => index + 1).filter(
  (day) => new Date(Date.UTC(2026, 9, day)).getUTCDay() < 5,
)
type Child = { id: string; guardians: { id: string }[] }
type HomeworkClass = { id: string; teacher: Actor; kids: Child[]; branch: string }
type Baseline = {
  status: AttendanceStatus
  checkIn: string | null
  checkOut: string | null
  note: string
}
type Roster = { studentId: string; attendance: Baseline | null }[]

export async function expectStatus<T>(
  response: PromiseLike<{ status: number; body: T }>,
  status: number,
  step: string,
): Promise<T> {
  const result = await response
  const error = (result.body as { error?: { code?: string; message?: string } } | undefined)?.error
  expect(result.status, `${step}${error ? `: ${error.code} ${error.message}` : ''}`).toBe(status)
  return result.body
}

export async function dispatchAll(db: Database, org: string) {
  for (let batch = 0; batch < 30; batch++) {
    const { processed } = await withTenant(
      db,
      adminCtx(org),
      async (tx) =>
        (
          await tx.query<{ processed: number }>(
            'SELECT app.dispatch_notification_events(200) AS processed',
          )
        ).rows[0]!,
    )
    if (processed === 0) return
  }
  throw new Error('Test organization notification outbox did not drain')
}

async function rehearseHomeworkResponses(
  app: ReturnType<typeof buildApp>,
  org: string,
  admin: Actor,
  cls: HomeworkClass,
  otherTeacher: Actor,
  lessonId: string,
  today: string,
  late: boolean,
  parents: Map<string, Actor>,
  file: { buffer: Buffer; filename: string; contentType: string },
) {
  const classPath = `/lms/lessons/${lessonId}`
  const submissions = `${classPath}/submissions`
  const rosterPath = `${classPath}/homework-roster`
  const notices = async (who: Actor, kind: string): Promise<{ studentId: string }[]> =>
    (
      await expectStatus(
        who.get('/notifications?kind=homework&limit=50'),
        200,
        'read homework inbox',
      )
    ).items.filter(
      (item: { kind: string; entityId: string }) =>
        item.kind === kind && item.entityId === lessonId,
    )
  await expectStatus(
    otherTeacher.get(rosterPath),
    403,
    'teacher cannot open other branch homework roster',
  )
  const initial: NurseryHomeworkRoster = await expectStatus(
    cls.teacher.get(rosterPath),
    200,
    'open published roster',
  )
  expect(initial.items).toHaveLength(20)
  expect(initial.items.every((item) => item.status === 'not_submitted')).toBe(true)
  const responders = cls.kids.slice(0, 16)
  const parentPath = (id: string) => `/portal/children/${id}/lessons/${lessonId}/submission`
  const account = (kid: Child) => parents.get(kid.guardians[0]!.id)!
  let attachments = 0
  for (const [index, kid] of responders.entries()) {
    const gid = kid.guardians[0]!.id
    if (!parents.has(gid)) {
      const created = await admin.post(`/students/${kid.id}/parent-account`, { guardianId: gid })
      expect([200, 201]).toContain(created.status)
      const uid = await withTenant(
        app.db,
        adminCtx(org),
        async (tx) =>
          (await tx.query<{ user_id: string }>('SELECT user_id FROM guardians WHERE id=$1', [gid]))
            .rows[0]!.user_id,
      )
      parents.set(gid, await actor(app, uid))
    }
    const who = account(kid)
    const path = parentPath(kid.id)
    if (index < 2)
      await expectStatus(
        who.get(path),
        403,
        'homework right is explicit per child, including siblings',
      )
    const rightsPath = `/students/${kid.id}/guardians/${gid}/nursery-rights`
    const rights = await expectStatus(admin.get(rightsPath), 200, 'load family rights')
    await expectStatus(
      admin.put(rightsPath, {
        expectedRevision: rights.revision,
        validFrom: today,
        validUntil: null,
        rights: { ...rights.effectiveRights, education: true, submitWork: true },
        reason: 'تجربة تسليم واجبات الحضانة',
      }),
      200,
      'grant submission right for this child',
    )
    const expectedRevision = '0'
    if (index % 3 === 2) {
      await expectStatus(
        who.put(path, { expectedRevision, answer: 'إجابة مكتوبة من المحاكاة' }),
        200,
        'submit text',
      )
    } else {
      await expectStatus(
        who.upload(
          `${path}/attachment`,
          {
            expectedRevision,
            answer: index % 3 === 0 ? '' : 'إجابة ومعها صورة',
          },
          file,
        ),
        202,
        'submit image',
      )
      attachments++
    }
  }
  const first = responders[0]!
  const filePath = `${submissions}/${first.id}/attachment`
  await expectStatus(cls.teacher.get(filePath), 404, 'attachment waits for inspection')
  await app.runScans()
  const downloaded = await cls.teacher.get(filePath)
  expect(downloaded.status).toBe(200)
  expect(downloaded.headers['content-type']).toBe('image/png')
  await expectStatus(otherTeacher.get(filePath), 403, 'other branch cannot download answer')
  await dispatchAll(app.db, org)
  await dispatchAll(app.db, org)
  expect(
    (await notices(cls.teacher, 'homework_submitted')).map((item) => item.studentId).sort(),
  ).toEqual(responders.map((kid) => kid.id).sort())
  expect(await notices(otherTeacher, 'homework_submitted')).toEqual([])
  expect(await notices(account(first), 'homework_submitted')).toEqual([])
  const review = (kid: Child, expectedRevision: string, decision: 'reviewed' | 'returned') =>
    expectStatus(
      cls.teacher.patch(`${submissions}/${kid.id}`, {
        expectedRevision,
        decision,
        feedback: decision === 'returned' ? 'أضف مثالًا.' : 'تمت المراجعة.',
      }),
      200,
      decision,
    )
  for (const [index, kid] of responders.slice(0, 14).entries())
    await review(kid, '1', index < 3 ? 'returned' : 'reviewed')
  await dispatchAll(app.db, org)
  expect(
    (await notices(account(first), 'homework_returned')).map((item) => item.studentId).sort(),
  ).toEqual(
    responders
      .slice(0, 2)
      .map((kid) => kid.id)
      .sort(),
  )
  for (const kid of responders.slice(0, 2))
    await expectStatus(
      account(kid).upload(
        `${parentPath(kid.id)}/attachment`,
        {
          expectedRevision: '2',
          answer: 'إجابة معدّلة',
        },
        file,
      ),
      202,
      'resubmit returned answer with replacement attachment',
    )
  await app.runScans()
  await dispatchAll(app.db, org)
  expect(await notices(account(first), 'homework_returned')).toEqual([])
  expect(
    (await notices(cls.teacher, 'homework_submitted')).map((item) => item.studentId).sort(),
  ).toEqual([...responders.slice(0, 2), ...responders.slice(14)].map((kid) => kid.id).sort())
  for (const kid of responders.slice(0, 2)) await review(kid, '3', 'reviewed')
  await dispatchAll(app.db, org)
  expect(
    (await notices(account(first), 'homework_reviewed')).map((item) => item.studentId).sort(),
  ).toEqual(
    responders
      .slice(0, 2)
      .map((kid) => kid.id)
      .sort(),
  )
  const final: NurseryHomeworkRoster = await expectStatus(
    cls.teacher.get(rosterPath),
    200,
    'check final class roster',
  )
  const count = (status: NurseryHomeworkRoster['items'][number]['status']) =>
    final.items.filter((item) => item.status === status).length
  const summary = {
    roster: final.items.length,
    submitted: responders.length,
    withAttachment: attachments,
    resubmitted: 2,
    late: final.items.filter((item) => item.late).length,
    reviewed: count('reviewed'),
    returned: count('returned'),
    pending: count('submitted'),
    notSubmitted: count('not_submitted'),
  }
  expect(summary).toMatchObject({
    roster: 20,
    submitted: 16,
    withAttachment: 11,
    late: late ? 16 : 0,
    reviewed: 13,
    returned: 1,
    pending: 2,
    notSubmitted: 4,
  })
  return summary
}

export async function rehearseNursery(
  app: ReturnType<typeof buildApp>,
  fx: Fixture,
  admin: Actor,
  today: string,
) {
  const classes: HomeworkClass[] = []
  const marks = new Map<string, (AttendanceStatus | null)[]>()
  expect(workdays).toHaveLength(21)
  for (const [index, branch, teacherId] of [
    [0, fx.id.a1!, fx.id.t1!],
    [1, fx.id.a2!, fx.id.t2!],
  ] as const) {
    const cls = await expectStatus(
      admin.post('/classes', {
        name: `فصل المحاكاة ${index + 1}`,
        branchId: branch,
        teacherIds: [teacherId],
      }),
      201,
      'create class',
    )
    const teacher = await actor(app, teacherId)
    const kids: Child[] = []
    for (let n = 0; n < 20; n++) {
      // The first two children in each branch share a guardian; the other children use distinct test contacts.
      const household = index * 20 + (n === 1 ? 0 : n)
      const student = await expectStatus(
        admin.post('/students', {
          name: `طفل المحاكاة ${index * 20 + n + 1}`,
          dob: '2021-06-01',
          branchId: branch,
          classId: cls.id,
          guardians: [
            {
              name: `أسرة الاختبار ${household + 1}`,
              phone: `010${String(67500000 + household)}`,
              relation: 'mother',
              isPrimary: true,
            },
          ],
          enrollment: { consent: true },
        }),
        201,
        `create child ${index * 20 + n + 1}`,
      )
      kids.push(student)
      marks.set(
        student.id,
        Array.from({ length: 31 }, () => null),
      )
    }
    classes.push({ id: cls.id as string, teacher, kids, branch })
  }
  const [first, second] = [classes[0]!, classes[1]!]
  await expectStatus(
    first.teacher.get(`/attendance/roster?classId=${second.id}`),
    404,
    'cross-branch roster denied',
  )

  for (const cls of classes) {
    for (const day of workdays) {
      const date = `${month}-${String(day).padStart(2, '0')}`
      const records = cls.kids.map((kid, index) => {
        const status =
          (index + day) % 13 === 0 ? 'absent' : (index + day) % 7 === 0 ? 'late' : 'present'
        marks.get(kid.id)![day - 1] = status
        return {
          studentId: kid.id,
          status,
          expectedAttendance: null,
          checkIn: status === 'absent' ? null : `${date}T06:${status === 'late' ? '30' : '00'}:00Z`,
          checkOut: status === 'absent' ? null : `${date}T12:00:00Z`,
        }
      })
      const saved = await expectStatus(
        cls.teacher.put(`/attendance/classes/${cls.id}/days/${date}`, { records }),
        200,
        `manual register ${date}`,
      )
      expect(saved.roster).toHaveLength(20)
      for (const expected of records) {
        const actual = (saved.roster as Roster).find(
          (row) => row.studentId === expected.studentId,
        )!.attendance!
        expect(actual.status).toBe(expected.status)
        expect(actual.checkOut === null ? null : new Date(actual.checkOut).toISOString()).toBe(
          expected.checkOut?.replace('Z', '.000Z') ?? null,
        )
      }
    }
  }
  const corrected = first.kids.find((kid) => marks.get(kid.id)![12] === 'absent')!
  const editDate = `${month}-13`
  const url = `/attendance/classes/${first.id}/days/${editDate}`
  const register = await expectStatus(
    first.teacher.get(`/attendance/roster?classId=${first.id}&date=${editDate}`),
    200,
    'load correction baseline',
  )
  const baseline = (register.roster as Roster).find(
    (row) => row.studentId === corrected.id,
  )!.attendance!
  const correction = {
    studentId: corrected.id,
    expectedAttendance: baseline,
    status: 'present',
    checkIn: `${editDate}T06:00:00Z`,
    checkOut: `${editDate}T12:00:00Z`,
  }
  const manager = await actor(app, fx.id.m1!)
  const saves = await Promise.all([
    first.teacher.put(url, { records: [{ ...correction, note: 'تصحيح المعلم' }] }),
    manager.put(url, { records: [{ ...correction, note: 'تصحيح المدير' }] }),
  ])
  expect(saves.map((r) => r.status).sort()).toEqual([200, 409])
  marks.get(corrected.id)![12] = 'present'

  const totals = { present: 0, late: 0, absent: 0, unrecorded: 0 }
  for (const cls of classes) {
    const sheet = (await expectStatus(
      cls.teacher.get(`/reports/attendance-sheet/${cls.id}/${month}`),
      200,
      'monthly sheet',
    )) as AttendanceMonthSheet
    expect(sheet.days).toBe(31)
    expect(sheet.rows).toHaveLength(20)
    for (const row of sheet.rows) expect(row.days).toEqual(marks.get(row.studentId))
    for (const key of ['present', 'late', 'absent', 'unrecorded'] as const)
      totals[key] += sheet.totals[key]
    const pdf = await cls.teacher.get(`/reports/attendance-sheet/${cls.id}/${month}.pdf`)
    expect(pdf.status).toBe(200)
    expect(pdf.headers['content-type']).toContain('application/pdf')
  }
  expect(totals.present + totals.late + totals.absent).toBe(840)
  expect(totals.unrecorded).toBe(400)
  const summary = await expectStatus(
    admin.get(`/attendance/summary?month=${month}`),
    200,
    'attendance totals',
  )
  expect(summary.summary).toMatchObject({
    total: 840,
    present: totals.present,
    late: totals.late,
    absent: totals.absent,
  })

  const [parent, unrelated] = await Promise.all(
    [first.kids[0]!, second.kids[0]!].map(async (child) => {
      const gid = child.guardians[0]!.id
      const account = await admin.post(`/students/${child.id}/parent-account`, { guardianId: gid })
      expect([200, 201]).toContain(account.status)
      const uid = await withTenant(
        app.db,
        adminCtx(fx.org),
        async (tx) =>
          (await tx.query<{ user_id: string }>('SELECT user_id FROM guardians WHERE id=$1', [gid]))
            .rows[0]!.user_id,
      )
      return { gid, user: await actor(app, uid), id: child.id }
    }),
  )
  const subject = await expectStatus(
    admin.post(`/lms/classes/${first.id}/subjects`, { name: 'أنشطة المحاكاة' }),
    201,
    'create subject',
  )
  const homeworkDraft = {
    title: 'واجب الأشكال',
    homeworkText: 'لوّن الأشكال',
    published: false,
    homeworkDueAt: new Date(Date.now() + 3 * 86_400_000).toISOString(),
  }
  await expectStatus(
    first.teacher.post(`/lms/subjects/${subject.id}/lessons`, homeworkDraft),
    403,
    'default teacher cannot create homework',
  )
  await expectStatus(
    admin.put(`/users/${fx.id.t1}/permissions`, {
      permissions: {
        lms: true,
        'lms.read': true,
        'lms.write': true,
        services: true,
        'services.read': true,
      },
    }),
    200,
    'grant teacher lesson writing and assigned services in the test organization',
  )
  await expectStatus(
    admin.put(`/users/${fx.id.t2}/permissions`, {
      permissions: { lms: true, 'lms.read': true, 'lms.write': true },
    }),
    200,
    'grant second teacher lesson writing in the test organization',
  )
  const file = {
    buffer: await sharp({ create: { width: 24, height: 24, channels: 3, background: '#226699' } })
      .png()
      .toBuffer(),
    filename: 'shapes.png',
    contentType: 'image/png',
  }
  const worksheet = (cls: HomeworkClass) =>
    expectStatus(
      cls.teacher.upload('/files', { purpose: 'lms_lesson', branchId: cls.branch }, file),
      202,
      'upload homework worksheet',
    )
  const firstSheet = await worksheet(first)
  const homework = await expectStatus(
    first.teacher.post(`/lms/subjects/${subject.id}/lessons`, {
      ...homeworkDraft,
      pdfFileId: firstSheet.id,
    }),
    201,
    'authorized teacher creates homework draft',
  )
  await dispatchAll(app.db, fx.org)
  expect((await parent!.user.get('/notifications?kind=homework')).body.items).toEqual([])
  expect((await parent!.user.get(`/portal/lessons/${homework.id}`)).status).toBe(404)
  await expectStatus(
    first.teacher.patch(`/lms/lessons/${homework.id}`, {
      homeworkText: 'لوّن الدوائر واكتب عددها',
      published: true,
    }),
    200,
    'edit and publish homework',
  )
  await dispatchAll(app.db, fx.org)
  const notices = await expectStatus(
    parent!.user.get('/notifications?kind=homework'),
    200,
    'siblings receive published homework',
  )
  expect(notices.items.map((item: { studentId: string }) => item.studentId).sort()).toEqual(
    first.kids
      .slice(0, 2)
      .map((kid) => kid.id)
      .sort(),
  )
  await expectStatus(
    parent!.user.get(`/portal/lessons/${homework.id}`),
    200,
    'authorized parent opens homework',
  )
  expect((await unrelated!.user.get(`/portal/lessons/${homework.id}`)).status).toBe(404)
  await expectStatus(
    parent!.user.get(`/files/${firstSheet.id}/url`),
    409,
    'worksheet waits for scan',
  )
  await app.runScans()
  await expectStatus(
    parent!.user.get(`/files/${firstSheet.id}/url`),
    200,
    'family can open clean worksheet',
  )
  await expectStatus(
    unrelated!.user.get(`/files/${firstSheet.id}/url`),
    404,
    'other branch cannot open worksheet',
  )

  const secondSubject = await expectStatus(
    admin.post(`/lms/classes/${second.id}/subjects`, { name: 'أنشطة الفرع الثاني' }),
    201,
    'create second class subject',
  )
  const secondSheet = await worksheet(second)
  const overdue = await expectStatus(
    second.teacher.post(`/lms/subjects/${secondSubject.id}/lessons`, {
      ...homeworkDraft,
      published: true,
      pdfFileId: secondSheet.id,
      homeworkDueAt: new Date(Date.now() - 86_400_000).toISOString(),
    }),
    201,
    'publish synthetic overdue assignment',
  )
  await app.runScans()
  await expectStatus(
    unrelated!.user.get(`/files/${secondSheet.id}/url`),
    200,
    'second class can open clean worksheet',
  )
  const parents = new Map([
    [parent!.gid, parent!.user],
    [unrelated!.gid, unrelated!.user],
  ])
  const homeworkResponses = [
    await rehearseHomeworkResponses(
      app,
      fx.org,
      admin,
      first,
      second.teacher,
      homework.id,
      today,
      false,
      parents,
      file,
    ),
    await rehearseHomeworkResponses(
      app,
      fx.org,
      admin,
      second,
      first.teacher,
      overdue.id,
      today,
      true,
      parents,
      file,
    ),
  ]

  const pickup = `/pickup/children/${parent!.id}`
  const family = `/portal/children/${parent!.id}/pickup`
  await expectStatus(
    first.teacher.put(`/attendance/classes/${first.id}/days/${today}`, {
      records: [{ studentId: parent!.id, status: 'present' }],
    }),
    200,
    'today manual arrival',
  )
  const future = await expectStatus(
    parent!.user.post(`${family}/delegations`, {
      commandId: randomUUID(),
      name: 'مستلم مستقبلي',
      relation: 'خال',
      validFrom: new Date(Date.parse(today) + 86_400_000).toISOString().slice(0, 10),
      validUntil: new Date(Date.parse(today) + 86_400_000).toISOString().slice(0, 10),
      reason: 'طلب استلام ليوم لاحق',
    }),
    201,
    'future delegation request',
  )
  const valid = await expectStatus(
    parent!.user.post(`${family}/delegations`, {
      commandId: randomUUID(),
      name: 'مستلم اليوم',
      relation: 'خال',
      validFrom: today,
      validUntil: today,
      reason: 'طلب استلام صالح اليوم',
    }),
    201,
    'today delegation request',
  )
  const expired = await expectStatus(
    parent!.user.post(`${family}/delegations`, {
      commandId: randomUUID(),
      name: 'مستلم انتهى تفويضه',
      relation: 'خال',
      validFrom: today,
      validUntil: today,
      reason: 'حالة اختبار لانتهاء مدة التفويض',
    }),
    201,
    'historical delegation fixture',
  )
  for (const delegation of [future, valid, expired])
    await expectStatus(
      admin.post(`${pickup}/delegations/${delegation.id}/decision`, {
        decision: 'approve',
        expectedRevision: '1',
        reviewed: true,
        reason: 'مراجعة التفويض',
      }),
      200,
      'approve delegation',
    )
  // The live API does not allow backdating. Age only this synthetic record in the guarded test DB.
  const owner = createDatabase({
    connectionString: requireTestTargets(process.env).migration,
    max: 1,
    applicationName: 'fk-month-rehearsal-fixture',
  })
  try {
    const aged = await withTenant(owner, adminCtx(fx.org), (tx) =>
      tx.query(
        `UPDATE student_pickup_delegations SET valid_from=app.organization_today()-1,valid_until=app.organization_today()-1
       WHERE organization_id=app.org_id() AND id=$1 AND student_id=$2 AND status='approved'`,
        [expired.id, parent!.id],
      ),
    )
    expect(aged.rowCount).toBe(1)
  } finally {
    await owner.close()
  }
  const review = await expectStatus(admin.get(`${pickup}/review`), 200, 'manual pickup review')
  for (const blocked of [expired, future])
    expect(review.recipients.map((item: { id: string }) => item.id)).not.toContain(blocked.id)
  const handover = {
    commandId: randomUUID(),
    recipientKind: 'delegation',
    recipientId: valid.id,
    expectedFingerprint: review.fingerprint,
    identityVerified: true,
    reason: 'محاكاة مطابقة الهوية حضوريًا',
  }
  await expectStatus(
    unrelated!.user.get(`${family}/receipt`),
    403,
    'unlinked parent cannot read pickup',
  )
  await expectStatus(
    admin.post(`${pickup}/handover`, { ...handover, identityVerified: false }),
    400,
    'identity confirmation required',
  )
  await expectStatus(
    admin.post(`${pickup}/handover`, {
      ...handover,
      commandId: randomUUID(),
      recipientId: expired.id,
    }),
    403,
    'expired pickup authorization denied',
  )
  await expectStatus(admin.post(`${pickup}/handover`, handover), 200, 'manual verified pickup')
  const receipt = await expectStatus(
    parent!.user.get(`${family}/receipt`),
    200,
    'family pickup receipt',
  )
  expect(receipt.receipt.recipientName).toBe('مستلم اليوم')

  app.config.PUBLIC_ORGANIZATION_ID = fx.org
  await expectStatus(
    request(app.app).post('/api/public/enquiries').set(CSRF_HEADER, CSRF_VALUE).send({
      kind: 'visit',
      name: 'أسرة طلب الزيارة',
      phone: '01067500090',
      message: 'زيارة اختبار للحضانة',
      consent: true,
    }),
    202,
    'public visit request',
  )
  await dispatchAll(app.db, fx.org)
  const visits = await expectStatus(
    admin.get('/notifications?kind=site'),
    200,
    'administrator receives visit notice',
  )
  const visit = visits.items.find((item: { kind: string }) => item.kind === 'site_request')
  expect(visit).toBeDefined()
  const inbox = await expectStatus(
    admin.get(`/cms/enquiries?id=${visit.entityId}`),
    200,
    'administrator reads visit request',
  )
  expect(inbox.items[0].kind).toBe('visit')
  const updated = await expectStatus(
    admin.patch(`/cms/enquiries/${visit.entityId}`, { status: 'contacted' }),
    200,
    'mark visit contacted',
  )
  expect(updated.status).toBe('contacted')
  return {
    kids: first.kids,
    parent: parent!,
    unrelated: unrelated!,
    totals,
    month,
    workdays: workdays.length,
    classes: classes.length,
    homeworkPublished: 2,
    homeworkResponses,
    pickupReceipts: 1,
    websiteVisits: 1,
  }
}
