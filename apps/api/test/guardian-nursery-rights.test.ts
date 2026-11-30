import { randomBytes, randomUUID } from 'node:crypto'
import { loadTenantContext, withTenant } from '@fk/db'
import type { GuardianNurseryRights, GuardianNurseryRightsDetail } from '@fk/shared'
import sharp from 'sharp'
import PDFDocument from 'pdfkit'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { SQL_TODAY } from '../src/http/kit'
import { adminCtx, seedFixture, type Fixture } from './fixture'
import { buildApp } from './helpers'
import { actor, type Actor } from './http'

let app: ReturnType<typeof buildApp>
let fx: Fixture
let foreign: Fixture
let admin: Actor
let manager: Actor
let teacher: Actor
let accountant: Actor
let foreignAdmin: Actor
let classroom: string
let today: string
let yesterday: string
let tomorrow: string
const CALENDAR = `SELECT ${SQL_TODAY} AS today, (${SQL_TODAY}-1) AS yesterday, (${SQL_TODAY}+1) AS tomorrow`

const noRights: GuardianNurseryRights = {
  education: false,
  attendance: false,
  meetings: false,
  pickup: false,
  finance: false,
  health: false,
  submitWork: false,
}
const allRights = { ...noRights, education: true, attendance: true, meetings: true, pickup: true }
type Family = { studentId: string; guardianId: string; parentId: string; parent: Actor }
const phone = () =>
  `010${String(parseInt(randomBytes(3).toString('hex'), 16) % 100_000_000).padStart(8, '0')}`
const path = (family: Pick<Family, 'studentId' | 'guardianId'>) =>
  `/students/${family.studentId}/guardians/${family.guardianId}/nursery-rights`

beforeAll(async () => {
  app = buildApp()
  fx = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  foreign = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  admin = await actor(app, fx.id.admin!)
  manager = await actor(app, fx.id.m1!)
  teacher = await actor(app, fx.id.t1!)
  accountant = await actor(app, fx.id.acc1!)
  foreignAdmin = await actor(app, foreign.id.admin!)
  classroom = (
    await admin.post('/classes', {
      branchId: fx.id.a1,
      name: 'Rights class',
      teacherIds: [fx.id.t1],
    })
  ).body.id
  const calendar = await withTenant(
    app.db,
    adminCtx(fx.org),
    async (tx) =>
      (await tx.query<{ today: string; yesterday: string; tomorrow: string }>(CALENDAR)).rows[0]!,
  )
  ;({ today, yesterday, tomorrow } = calendar)
})
afterAll(async () => {
  await app.close()
})

async function family(guardianPhone = phone()): Promise<Family> {
  const student = await admin.post('/students', {
    name: `Rights child ${randomUUID()}`,
    dob: '2022-01-01',
    gender: 'girl',
    branchId: fx.id.a1,
    classId: classroom,
    guardians: [
      { name: 'Rights mother', phone: guardianPhone, relation: 'mother', isPrimary: true },
    ],
    health: { diseases: 'Secret health' },
    enrollment: { consent: true, monthlyFeeMinor: 150000 },
    pickups: [{ name: 'Private third-party pickup', relation: 'uncle' }],
  })
  expect(student.status, JSON.stringify(student.body)).toBe(201)
  const guardianId = student.body.guardians[0].id as string
  const account = await admin.post(`/students/${student.body.id}/parent-account`, { guardianId })
  expect([200, 201]).toContain(account.status)
  const parentId = await withTenant(
    app.db,
    adminCtx(fx.org),
    async (tx) =>
      (
        await tx.query<{ user_id: string }>('SELECT user_id FROM guardians WHERE id=$1', [
          guardianId,
        ])
      ).rows[0]!.user_id,
  )
  return { studentId: student.body.id, guardianId, parentId, parent: await actor(app, parentId) }
}

function snapshot(
  expectedRevision: string,
  rights: GuardianNurseryRights,
  dates: { validFrom?: string; validUntil?: string | null } = {},
) {
  return {
    expectedRevision,
    validFrom: dates.validFrom ?? today,
    validUntil: dates.validUntil ?? null,
    rights,
    reason: 'Confirmed family decision',
  }
}
async function grant(
  family: Family,
  rights: GuardianNurseryRights,
  dates?: { validFrom?: string; validUntil?: string | null },
) {
  const before = await admin.get(path(family))
  expect(before.status).toBe(200)
  const response = await admin.put(path(family), snapshot(before.body.revision, rights, dates))
  expect(response.status, JSON.stringify(response.body)).toBe(200)
  return response.body as GuardianNurseryRightsDetail
}
async function versions(family: Family) {
  return withTenant(
    app.db,
    adminCtx(fx.org),
    async (tx) =>
      (
        await tx.query<{ revision: string; reason: string; createdBy: string }>(
          `SELECT v.revision::text, reason, created_by AS "createdBy" FROM guardian_nursery_rights_versions v
       WHERE student_id=$1 AND guardian_id=$2 ORDER BY v.revision`,
          [family.studentId, family.guardianId],
        )
      ).rows,
  )
}

it('keeps each homework response scoped and supports return, resubmission and final review', async () => {
  const f = await family(),
    other = await family()
  const subject = await admin.post(`/lms/classes/${classroom}/subjects`, {
    name: 'Submission test subject',
  })
  expect(subject.status).toBe(201)
  const photo = await sharp({
    create: { width: 24, height: 24, channels: 3, background: '#124170' },
  })
    .png()
    .toBuffer()
  const file = { buffer: photo, filename: 'homework.png', contentType: 'image/png' }
  const worksheet = await admin.upload(
    '/files',
    { purpose: 'lms_lesson', branchId: fx.id.a1! },
    file,
  )
  expect(worksheet.status, JSON.stringify(worksheet.body)).toBe(202)
  const lesson = await admin.post(`/lms/subjects/${subject.body.id}/lessons`, {
    title: 'Answer this question',
    homeworkText: 'Explain the picture',
    pdfFileId: worksheet.body.id,
    published: false,
    homeworkDueAt: new Date(Date.now() - 60_000).toISOString(),
  })
  expect(lesson.status).toBe(201)
  const familyPath = `/portal/children/${f.studentId}/lessons/${lesson.body.id}/submission`
  const listPath = `/lms/lessons/${lesson.body.id}/submissions`
  const rosterPath = `/lms/lessons/${lesson.body.id}/homework-roster`
  const reviewPath = `${listPath}/${f.studentId}`
  const answer = { expectedRevision: '0', answer: 'First answer' }
  expect((await f.parent.put(familyPath, answer)).status).toBe(403)
  expect((await grant(f, { ...allRights, submitWork: true })).effectiveRights.submitWork).toBe(true)
  expect((await f.parent.put(familyPath, answer)).status).toBe(404)
  expect((await admin.get(rosterPath)).body).toEqual({ published: false, items: [] })
  expect((await admin.patch(`/lms/lessons/${lesson.body.id}`, { published: true })).status).toBe(
    200,
  )
  expect((await f.parent.get(familyPath)).body).toEqual({ submission: null })
  expect((await f.parent.get(`/files/${worksheet.body.id}/url`)).status).toBe(409)
  await app.runScans()
  expect((await f.parent.get(`/files/${worksheet.body.id}/url`)).status).toBe(200)
  expect(
    (await other.parent.upload(`${familyPath}/attachment`, { expectedRevision: '0' }, file)).status,
  ).toBe(403)
  expect((await other.parent.get(familyPath)).status).toBe(403)
  const writes = await Promise.all([
    f.parent.put(familyPath, answer),
    f.parent.put(familyPath, answer),
  ])
  expect(writes.map((r) => r.status).sort()).toEqual([200, 409])
  expect(writes.find((r) => r.status === 200)?.body.submission).toMatchObject({
    status: 'submitted',
    late: true,
    revision: '1',
  })
  expect((await accountant.get(listPath)).status).toBe(403)
  expect((await foreignAdmin.get(listPath)).status).toBe(404)
  for (const id of [fx.id.t1, fx.id.t2]) {
    expect(
      (
        await admin.put(`/users/${id}/permissions`, {
          permissions: { lms: true, 'lms.read': true, 'lms.write': true },
        })
      ).status,
    ).toBe(200)
  }
  const remoteTeacher = await actor(app, fx.id.t2!)
  const distributeHomework = () =>
    withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query('SELECT app.dispatch_notification_events(100)'),
    )
  const notices = async (who: Actor, kind: string) => {
    const feed = await who.get('/notifications?kind=homework')
    expect(feed.status, JSON.stringify(feed.body)).toBe(200)
    return feed.body.items.filter(
      (item: { kind: string; entityId: string }) =>
        item.kind === kind && item.entityId === lesson.body.id,
    )
  }
  await distributeHomework()
  await distributeHomework()
  const sent = await notices(teacher, 'homework_submitted')
  expect(sent).toEqual([expect.objectContaining({ studentId: f.studentId, readAt: null })])
  expect(JSON.stringify(sent)).not.toContain('First answer')
  expect(await notices(remoteTeacher, 'homework_submitted')).toEqual([])
  expect(await notices(f.parent, 'homework_submitted')).toEqual([])
  expect((await remoteTeacher.get(reviewPath)).status).toBe(403)
  expect((await remoteTeacher.get(rosterPath)).status).toBe(403)
  expect((await foreignAdmin.get(rosterPath)).status).toBe(404)
  expect((await accountant.get(rosterPath)).status).toBe(403)
  expect((await f.parent.get(rosterPath)).status).toBe(403)
  const roster = await teacher.get(rosterPath)
  expect(roster.status, JSON.stringify(roster.body)).toBe(200)
  expect(roster.headers['cache-control']).toBe('private, no-store')
  expect(roster.body.published).toBe(true)
  expect(roster.body.items).toHaveLength(2)
  expect(roster.body.items).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ studentId: f.studentId, status: 'submitted', late: true }),
      expect.objectContaining({
        studentId: other.studentId,
        status: 'not_submitted',
        late: false,
        submittedAt: null,
      }),
    ]),
  )
  expect(JSON.stringify(roster.body)).not.toMatch(/"answer"|"feedback"|"attachment"/)
  const listed = await teacher.get(listPath)
  expect(listed.status, JSON.stringify(listed.body)).toBe(200)
  expect(listed.body.items).toEqual([
    expect.objectContaining({ studentId: f.studentId, status: 'submitted' }),
  ])
  expect(listed.body.items[0]).not.toHaveProperty('answer')
  expect((await teacher.get(reviewPath)).body.submission.answer).toBe('First answer')
  const returned = await teacher.patch(reviewPath, {
    expectedRevision: '1',
    decision: 'returned',
    feedback: 'Add one example.',
  })
  expect(returned.status, JSON.stringify(returned.body)).toBe(200)
  await distributeHomework()
  expect(await notices(teacher, 'homework_submitted')).toEqual([])
  expect(await notices(f.parent, 'homework_returned')).toEqual([
    expect.objectContaining({ studentId: f.studentId }),
  ])
  expect(await notices(other.parent, 'homework_returned')).toEqual([])
  expect((await teacher.get(rosterPath)).body.items).toContainEqual(
    expect.objectContaining({ studentId: f.studentId, status: 'returned' }),
  )
  expect((await f.parent.get(familyPath)).body.submission).toMatchObject({
    status: 'returned',
    feedback: 'Add one example.',
    revision: '2',
  })
  const attachmentPath = `${familyPath}/attachment`
  const teacherAttachmentPath = `${reviewPath}/attachment`
  expect(
    (
      await f.parent.upload(
        attachmentPath,
        { expectedRevision: '2' },
        {
          ...file,
          buffer: Buffer.from('<html>not a picture</html>'),
        },
      )
    ).status,
  ).toBe(400)
  const corrected = await f.parent.upload(attachmentPath, { expectedRevision: '2' }, file)
  expect(corrected.status, JSON.stringify(corrected.body)).toBe(202)
  expect(corrected.body.submission).toMatchObject({
    status: 'submitted',
    revision: '3',
    feedback: null,
    answer: '',
    attachment: { scanStatus: 'pending' },
  })
  expect(Object.keys(corrected.body)).toEqual(['submission'])
  expect((await teacher.get(teacherAttachmentPath)).status).toBe(404)
  expect((await f.parent.get(attachmentPath)).status).toBe(404)
  expect(
    (
      await teacher.patch(reviewPath, {
        expectedRevision: '3',
        decision: 'reviewed',
        feedback: 'Pending scan',
      })
    ).status,
  ).toBe(409)
  const answerFileId = app.scans.at(-1)!.fileId
  await app.runScans()
  expect((await teacher.get(reviewPath)).body.submission.attachment.scanStatus).toBe('clean')
  expect((await admin.get(`/files/${answerFileId}/url`)).status).toBe(404)
  expect((await f.parent.get(`/files/${answerFileId}/url`)).status).toBe(404)
  expect((await other.parent.get(attachmentPath)).status).toBe(403)
  expect((await remoteTeacher.get(teacherAttachmentPath)).status).toBe(403)
  expect((await foreignAdmin.get(teacherAttachmentPath)).status).toBe(404)
  for (const download of [
    await f.parent.get(attachmentPath),
    await teacher.get(teacherAttachmentPath),
  ]) {
    expect(download.status).toBe(200)
    expect(download.headers['content-type']).toBe('image/png')
    expect(download.headers['cache-control']).toBe('private, no-store')
    expect(Buffer.from(download.body).subarray(1, 4).toString()).toBe('PNG')
  }
  expect(
    (
      await teacher.patch(reviewPath, {
        expectedRevision: '1',
        decision: 'reviewed',
        feedback: 'Old review',
      })
    ).status,
  ).toBe(409)
  const final = await teacher.patch(reviewPath, {
    expectedRevision: '3',
    decision: 'reviewed',
    feedback: 'Great example.',
  })
  expect(final.body.submission).toMatchObject({ status: 'reviewed', feedback: 'Great example.' })
  await distributeHomework()
  expect(await notices(f.parent, 'homework_returned')).toEqual([])
  expect(await notices(f.parent, 'homework_reviewed')).toEqual([
    expect.objectContaining({ studentId: f.studentId }),
  ])
  expect(
    (await f.parent.put(familyPath, { expectedRevision: '4', answer: 'After review' })).status,
  ).toBe(409)
  await grant(f, allRights)
  expect(await notices(f.parent, 'homework_reviewed')).toEqual([])
  expect((await f.parent.get(familyPath)).status).toBe(403)
  expect((await f.parent.get(attachmentPath)).status).toBe(403)
  expect((await admin.patch(`/lms/lessons/${lesson.body.id}`, { published: false })).status).toBe(
    200,
  )
  const unpublished = await teacher.get(rosterPath)
  expect(unpublished.body).toEqual({
    published: false,
    items: [expect.objectContaining({ studentId: f.studentId, status: 'reviewed' })],
  })
})

describe('nursery family rights administration', () => {
  it('preserves unchanged legacy access and reports effective capabilities without creating snapshots', async () => {
    const f = await family()
    const detail = await admin.get(path(f))
    expect(detail.headers['cache-control']).toBe('private, no-store')
    expect(detail.body).toMatchObject({
      revision: '0',
      mode: 'legacy',
      today,
      current: null,
      history: [],
      linkActive: true,
      legacyCanPickup: true,
      effectiveRights: allRights,
    })
    const child = await f.parent.get(`/portal/children/${f.studentId}`)
    expect(child.body).toMatchObject({
      capabilities: allRights,
      canPickup: true,
      dob: '2022-01-01',
      gender: 'girl',
    })
    expect(child.body.pickups).toEqual([{ name: 'Private third-party pickup', relation: 'uncle' }])
    const restrictedProfile = await teacher.get(`/students/${f.studentId}`)
    expect(restrictedProfile.status).toBe(200)
    expect(restrictedProfile.body.guardians[0]).toMatchObject({
      canPickup: true,
      effectiveCanPickup: null,
    })
    expect((await manager.get(`/students/${f.studentId}`)).body.guardians[0]).toMatchObject({
      canPickup: true,
      effectiveCanPickup: true,
    })
    expect(await versions(f)).toHaveLength(0)
  })

  it('restricts administration to super admins and refuses unrelated guardian pairs and other tenants', async () => {
    const f = await family()
    const other = await family()
    for (const caller of [manager, teacher, accountant, f.parent]) {
      expect((await caller.get(path(f))).status).toBe(403)
      expect((await caller.put(path(f), snapshot('0', allRights))).status).toBe(403)
    }
    expect((await foreignAdmin.get(path(f))).status).toBe(404)
    expect((await foreignAdmin.put(path(f), snapshot('0', allRights))).status).toBe(404)
    expect(
      (await admin.get(path({ studentId: f.studentId, guardianId: other.guardianId }))).status,
    ).toBe(404)
    expect(await versions(f)).toHaveLength(0)
  })

  it('rejects incomplete snapshots, reserved grants, invalid dates and invalid revisions without side effects', async () => {
    const f = await family()
    for (const data of [
      { ...snapshot('0', allRights), reason: '  ' },
      { ...snapshot('0', allRights), rights: { education: true } },
      { ...snapshot('0', allRights), rights: { ...allRights, finance: true } },
      { ...snapshot('0', allRights), validFrom: '2026-02-30' },
      { ...snapshot('0', allRights), validFrom: tomorrow, validUntil: today },
      { ...snapshot('0', allRights), expectedRevision: '9223372036854775808' },
      { ...snapshot('0', allRights), expectedRevision: 0 },
      { ...snapshot('0', allRights), serviceId: randomUUID() },
    ])
      expect((await admin.put(path(f), data)).status, JSON.stringify(data)).toBe(400)
    expect(await versions(f)).toHaveLength(0)
  })

  it('appends audited full versions and prevents stale saves and ambiguous retries from overwriting history', async () => {
    const f = await family()
    const first = await grant(f, { ...noRights, attendance: true })
    expect(first).toMatchObject({
      revision: '1',
      mode: 'explicit',
      effectiveRights: { ...noRights, attendance: true },
    })
    expect(first.current?.createdBy).toBe(fx.id.admin)
    expect(first.current?.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    const profile = await manager.get(`/students/${f.studentId}`)
    expect(profile.body.guardians[0]).toMatchObject({ canPickup: true, effectiveCanPickup: false })
    expect(
      (
        await manager.patch(`/students/${f.studentId}/guardians/${f.guardianId}/details`, {
          name: 'Updated guardian name',
          link: { canPickup: profile.body.guardians[0].canPickup },
        })
      ).status,
    ).toBe(200)
    expect((await admin.get(path(f))).body.legacyCanPickup).toBe(true)
    expect(
      (await admin.put(path(f), snapshot('0', { ...noRights, attendance: true }))).status,
    ).toBe(409)
    expect((await admin.put(path(f), snapshot('0', allRights))).status).toBe(409)
    const second = await grant(f, { ...noRights, pickup: true })
    expect(second.history.map((v) => v.revision)).toEqual(['2', '1'])
    expect(second.history[1]).toEqual(first.current)
    const audit = await withTenant(
      app.db,
      adminCtx(fx.org),
      async (tx) =>
        (
          await tx.query<{ count: number }>(
            `SELECT count(*)::int AS count FROM audit_logs
       WHERE entity_id=$1 AND action='student.guardian_nursery_rights'`,
            [f.studentId],
          )
        ).rows[0]!.count,
    )
    expect(audit).toBe(2)
  })

  it('serializes concurrent administrator snapshots with one success and one conflict', async () => {
    const f = await family()
    const outcomes = await Promise.all([
      admin.put(path(f), snapshot('0', { ...noRights, attendance: true })),
      admin.put(path(f), snapshot('0', { ...noRights, pickup: true })),
    ])
    expect(outcomes.map((res) => res.status).sort()).toEqual([200, 409])
    expect(await versions(f)).toHaveLength(1)
    expect((await admin.get(path(f))).body.current).toEqual(
      outcomes.find((res) => res.status === 200)!.body.current,
    )
  })

  it('keeps the numeric latest family rights and permits further saves after twelve revisions', async () => {
    const f = await family()
    for (let revision = 0; revision < 12; revision++) {
      const rights = revision % 2 === 0 ? allRights : { ...noRights, attendance: true }
      const saved = await admin.put(path(f), snapshot(String(revision), rights))
      expect(saved.status, JSON.stringify(saved.body)).toBe(200)
      expect(saved.body.revision).toBe(String(revision + 1))
    }
    const latest = await admin.get(path(f))
    expect(latest.status).toBe(200)
    expect(latest.body.revision).toBe('12')
    expect(latest.body.history.map((version: { revision: string }) => version.revision)).toEqual([
      '12',
      '11',
      '10',
      '9',
      '8',
      '7',
      '6',
      '5',
      '4',
      '3',
      '2',
      '1',
    ])
    expect(latest.body.current.rights).toEqual({ ...noRights, attendance: true })
    expect(latest.body.effectiveRights).toEqual({ ...noRights, attendance: true })
    expect((await f.parent.get(`/portal/children/${f.studentId}`)).body.capabilities).toEqual({
      ...noRights,
      attendance: true,
    })
    const next = await admin.put(path(f), snapshot('12', { ...noRights, pickup: true }))
    expect(next.status, JSON.stringify(next.body)).toBe(200)
    expect(next.body.revision).toBe('13')
    expect((await admin.get(path(f))).body.effectiveRights).toEqual({ ...noRights, pickup: true })
  })
})

describe('effective family rights in the parent portal', () => {
  it('limits pickup-only users to child metadata and photo, denying education URLs, lesson files and other pickup names', async () => {
    const f = await family()
    const png = await sharp({
      create: { width: 16, height: 16, channels: 3, background: '#f59e0b' },
    })
      .png()
      .toBuffer()
    const photo = await admin.upload(
      '/files',
      { purpose: 'student_photo', branchId: fx.id.a1! },
      { buffer: png, filename: 'child.png', contentType: 'image/png' },
    )
    const pdf = await new Promise<Buffer>((resolve) => {
      const document = new PDFDocument()
      const chunks: Buffer[] = []
      document.on('data', (chunk: Buffer) => chunks.push(chunk))
      document.on('end', () => resolve(Buffer.concat(chunks)))
      document.text('Private lesson')
      document.end()
    })
    const file = await admin.upload(
      '/files',
      { purpose: 'lms_lesson', branchId: fx.id.a1! },
      { buffer: pdf, filename: 'lesson.pdf', contentType: 'application/pdf' },
    )
    expect(photo.status).toBe(202)
    expect(file.status).toBe(202)
    await app.runScans()
    expect(
      (await admin.patch(`/students/${f.studentId}`, { photoFileId: photo.body.id })).status,
    ).toBe(200)
    const subject = await admin.post(`/lms/classes/${classroom}/subjects`, {
      name: `Subject ${randomUUID()}`,
    })
    expect(subject.status).toBe(201)
    const lesson = await admin.post(`/lms/subjects/${subject.body.id}/lessons`, {
      title: 'Private lesson',
      published: true,
      pdfFileId: file.body.id,
    })
    expect(lesson.status).toBe(201)
    expect((await f.parent.get(`/portal/lessons/${lesson.body.id}`)).status).toBe(200)
    expect((await f.parent.get(`/files/${file.body.id}/url`)).status).toBe(200)
    await grant(f, { ...noRights, pickup: true })
    const child = await f.parent.get(`/portal/children/${f.studentId}`)
    expect(child.status).toBe(200)
    expect(child.headers['cache-control']).toBe('private, no-store')
    expect(child.body).toMatchObject({
      capabilities: { ...noRights, pickup: true },
      canPickup: true,
      photoFileId: photo.body.id,
      pickups: [],
      className: 'Rights class',
      branchName: 'Branch One',
    })
    for (const field of ['dob', 'gender', 'enrollmentDate'])
      expect(child.body).not.toHaveProperty(field)
    expect(JSON.stringify(child.body)).not.toMatch(/Private third-party|Secret health|150000/)
    const list = await f.parent.get('/portal/children')
    const minimal = list.body.items.find((item: { id: string }) => item.id === f.studentId)
    for (const field of ['dob', 'gender']) expect(minimal).not.toHaveProperty(field)
    for (const suffix of ['attendance', 'evaluations', 'behavior', 'curriculum'])
      expect((await f.parent.get(`/portal/children/${f.studentId}/${suffix}`)).status, suffix).toBe(
        403,
      )
    expect((await f.parent.get(`/portal/lessons/${lesson.body.id}`)).status).toBe(404)
    expect((await f.parent.get(`/files/${file.body.id}/url`)).status).toBe(404)
    expect((await f.parent.get(`/files/${photo.body.id}/url`)).status).toBe(200)
    expect((await manager.get(`/students/${f.studentId}`)).body.guardians[0].canPickup).toBe(true)
    await grant(f, { ...noRights, attendance: true })
    expect((await f.parent.get(`/files/${photo.body.id}/url`)).status).toBe(404)
    expect((await f.parent.get(`/portal/children/${f.studentId}`)).body).not.toHaveProperty(
      'photoFileId',
    )
  })

  it('separates attendance and education capabilities and retains unrelated sibling access', async () => {
    const shared = phone()
    const f = await family(shared)
    const sibling = await family(shared)
    expect(sibling.parentId).toBe(f.parentId)
    expect(
      (
        await teacher.put(`/attendance/classes/${classroom}/days/${today}`, {
          records: [{ studentId: f.studentId, status: 'late', note: 'Attendance only' }],
        })
      ).status,
    ).toBe(200)
    await grant(f, { ...noRights, attendance: true })
    expect(
      (await f.parent.get(`/portal/children/${f.studentId}/attendance`)).body.summary,
    ).toMatchObject({ late: 1, total: 1 })
    expect((await f.parent.get(`/portal/children/${f.studentId}/evaluations`)).status).toBe(403)
    expect((await f.parent.get(`/portal/children/${sibling.studentId}`)).body.capabilities).toEqual(
      allRights,
    )
    await grant(f, { ...noRights, education: true })
    expect((await f.parent.get(`/portal/children/${f.studentId}/evaluations`)).status).toBe(200)
    expect((await f.parent.get(`/portal/children/${f.studentId}/attendance`)).status).toBe(403)
    expect((await f.parent.get(`/portal/children/${sibling.studentId}/attendance`)).status).toBe(
      200,
    )
  })

  it('allows meetings independently and removes them immediately after the last meeting right is revoked', async () => {
    const f = await family()
    const meeting = await manager.post('/meetings', {
      branchId: fx.id.a1,
      title: `Family meeting ${randomUUID()}`,
      audience: 'parents',
      startsAt: new Date(Date.now() + 86_400_000).toISOString(),
    })
    expect(meeting.status).toBe(201)
    await grant(f, { ...noRights, meetings: true })
    expect(
      (await f.parent.get('/portal/meetings')).body.items.map((item: { id: string }) => item.id),
    ).toContain(meeting.body.id)
    expect((await f.parent.get(`/portal/children/${f.studentId}`)).body.capabilities).toEqual({
      ...noRights,
      meetings: true,
    })
    await grant(f, { ...noRights, attendance: true })
    expect((await f.parent.get('/portal/meetings')).body.items).toEqual([])
  })

  it('uses only the latest date-bounded version, with inclusive end dates and no legacy or previous-version fallback', async () => {
    const f = await family()
    await grant(f, allRights, { validFrom: today, validUntil: today })
    expect((await f.parent.get(`/portal/children/${f.studentId}`)).status).toBe(200)
    await grant(f, allRights, { validFrom: tomorrow })
    expect((await admin.get(path(f))).body.effectiveRights).toEqual(noRights)
    expect((await f.parent.get(`/portal/children/${f.studentId}`)).status).toBe(404)
    expect((await f.parent.get('/portal/children')).body.items).toEqual([])
    await grant(f, allRights, { validFrom: yesterday, validUntil: yesterday })
    expect((await f.parent.get(`/portal/children/${f.studentId}`)).status).toBe(404)
    expect((await admin.get(path(f))).body.history).toHaveLength(3)
  })

  it('retains the legacy pickup ceiling and reflects it in both staff profiles and portal capabilities', async () => {
    const f = await family()
    await grant(f, allRights)
    expect(
      (
        await manager.patch(`/students/${f.studentId}/guardians/${f.guardianId}`, {
          canPickup: false,
        })
      ).status,
    ).toBe(200)
    expect((await admin.get(path(f))).body).toMatchObject({
      legacyCanPickup: false,
      current: { rights: { pickup: true } },
      effectiveRights: { pickup: false },
    })
    expect((await manager.get(`/students/${f.studentId}`)).body.guardians[0].canPickup).toBe(false)
    expect((await f.parent.get(`/portal/children/${f.studentId}`)).body.capabilities.pickup).toBe(
      false,
    )
    await grant(f, { ...noRights, pickup: true })
    expect((await f.parent.get(`/portal/children/${f.studentId}`)).status).toBe(404)
  })

  it('revokes ended links despite existing tokens and stale tenant contexts, without affecting siblings or history', async () => {
    const shared = phone()
    const f = await family(shared)
    const sibling = await family(shared)
    await grant(f, allRights)
    const stale = (await loadTenantContext(app.db, f.parentId))!.context
    expect(stale.studentIds).toContain(f.studentId)
    expect(
      (await manager.delete(`/students/${f.studentId}/guardians/${f.guardianId}`)).status,
    ).toBe(200)
    expect((await admin.get(path(f))).body).toMatchObject({
      linkActive: false,
      effectiveRights: noRights,
      revision: '1',
    })
    expect((await admin.put(path(f), snapshot('1', allRights))).status).toBe(409)
    expect((await f.parent.get(`/portal/children/${f.studentId}`)).status).toBe(404)
    expect(
      (await f.parent.get('/portal/children')).body.items.map((item: { id: string }) => item.id),
    ).toEqual([sibling.studentId])
    const direct = await withTenant(app.db, stale, async (tx) => {
      const right = (
        await tx.query<{ allowed: boolean }>(
          "SELECT app.parent_student_right($1,'education') AS allowed",
          [f.studentId],
        )
      ).rows[0]!.allowed
      const rows = (await tx.query('SELECT id FROM students WHERE id=$1', [f.studentId])).rows
      return { right, rows }
    })
    expect(direct).toEqual({ right: false, rows: [] })
    expect(await versions(f)).toHaveLength(1)
  })

  it('never reuses one guardian’s grants for another guardian of the same child', async () => {
    const f = await family()
    const second = await admin.post(`/students/${f.studentId}/guardians`, {
      guardian: { name: 'Pickup father', phone: phone(), relation: 'father', canPickup: true },
    })
    expect(second.status).toBe(201)
    const guardianId = second.body.guardians.find((g: { id: string }) => g.id !== f.guardianId)
      .id as string
    expect(
      (await admin.post(`/students/${f.studentId}/parent-account`, { guardianId })).status,
    ).toBe(201)
    const parentId = app.notifier.sent.at(-1)!.userId
    const pickupParent = await actor(app, parentId)
    await grant(f, { ...noRights, education: true })
    await grant({ ...f, guardianId }, { ...noRights, pickup: true })
    expect((await f.parent.get(`/portal/children/${f.studentId}`)).body.capabilities).toEqual({
      ...noRights,
      education: true,
    })
    expect((await pickupParent.get(`/portal/children/${f.studentId}`)).body.capabilities).toEqual({
      ...noRights,
      pickup: true,
    })
    expect((await pickupParent.get(`/portal/children/${f.studentId}/curriculum`)).status).toBe(403)
    expect((await f.parent.get(`/portal/children/${f.studentId}/curriculum`)).status).toBe(200)
  })

  it('blocks unlinked and withdrawn children and never opens reserved or staff domains', async () => {
    const f = await family()
    const other = await family()
    await grant(f, allRights)
    expect((await f.parent.get(`/portal/children/${other.studentId}`)).status).toBe(404)
    for (const endpoint of [
      `/students/${f.studentId}/health`,
      '/finance/invoices',
      `/students/${f.studentId}`,
      '/classes',
    ])
      expect((await f.parent.get(endpoint)).status).toBe(403)
    expect(
      (await admin.post(`/students/${f.studentId}/status`, { status: 'withdrawn' })).status,
    ).toBe(200)
    expect((await f.parent.get(`/portal/children/${f.studentId}`)).status).toBe(404)
    expect((await admin.get(path(f))).body.effectiveRights).toEqual(noRights)
    expect((await admin.put(path(f), snapshot('1', allRights))).status).toBe(409)
    expect((await teacher.get('/portal/children')).status).toBe(403)
    expect((await request(app.app).get(`/api${path(f)}`)).status).toBe(401)
  })
})
