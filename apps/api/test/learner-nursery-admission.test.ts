import { randomBytes, randomUUID } from 'node:crypto'
import { withTenant } from '@fk/db'
import { learnerIdentityDetailSchema, type LearnerIdentityDetail } from '@fk/shared'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { SQL_TODAY } from '../src/http/kit'
import { adminCtx, seedFixture, type Fixture } from './fixture'
import { buildApp } from './helpers'
import { actor, type Actor } from './http'

let app: ReturnType<typeof buildApp>
let fx: Fixture
let other: Fixture
let admin: Actor
let foreign: Actor
let denied: Actor[]
let classroom: string
let calendar: { today: string; future: string }
const SELECT_CALENDAR = `SELECT ${SQL_TODAY}::text AS today, (${SQL_TODAY} + 1)::text AS future`
const phone = () =>
  `010${String(parseInt(randomBytes(3).toString('hex'), 16) % 100_000_000).padStart(8, '0')}`

beforeAll(async () => {
  app = buildApp()
  fx = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  other = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  admin = await actor(app, fx.id.admin!)
  foreign = await actor(app, other.id.admin!)
  denied = await Promise.all([fx.id.m1!, fx.id.t1!, fx.id.acc1!].map((id) => actor(app, id)))
  const created = await admin.post('/classes', {
    branchId: fx.id.a1,
    name: 'Admission class',
    teacherIds: [fx.id.t1],
  })
  expect(created.status).toBe(201)
  classroom = created.body.id
  calendar = await withTenant(
    app.db,
    adminCtx(fx.org),
    async (tx) => (await tx.query<{ today: string; future: string }>(SELECT_CALENDAR)).rows[0]!,
  )
})
afterAll(async () => {
  await app.close()
})

async function learner(dob = '2022-03-10', caller = admin, branchId = fx.id.a1!) {
  const response = await caller
    .post('/learners', {
      registrationBranchId: branchId,
      name: `متعلم ${randomUUID()}`,
      dob,
      gender: 'boy',
      address: 'Canonical address',
    })
    .set('Idempotency-Key', randomUUID())
  expect(response.status, JSON.stringify(response.body)).toBe(201)
  return response.body as LearnerIdentityDetail
}
function application(identity: LearnerIdentityDetail, patch: Record<string, unknown> = {}) {
  return {
    expectedRevision: identity.revision,
    branchId: fx.id.a1,
    classId: classroom,
    guardians: [
      { name: 'Private father', phone: phone(), relation: 'father', nationalId: '29001011234567' },
    ],
    health: { diseases: 'Private disease', allergies: 'Private allergy', notes: 'Private notes' },
    enrollment: {
      consent: true,
      feeCycle: 'monthly',
      shift: 'morning',
      monthlyFeeMinor: 120000,
      deliveryMethod: 'guardian',
    },
    pickups: [{ name: 'Private uncle', relation: 'uncle' }],
    ...patch,
  }
}
const post = (id: string, data: unknown, key: string = randomUUID(), caller = admin) =>
  caller.post(`/learners/${id}/nursery-enrollment`, data).set('Idempotency-Key', key)
async function counts(id: string) {
  return withTenant(
    app.db,
    { ...adminCtx(fx.org), userId: fx.id.admin! },
    async (tx) =>
      (
        await tx.query<Record<string, number>>(
          `SELECT
    (SELECT count(*)::int FROM learners WHERE id = $1) AS learners,
    (SELECT count(*)::int FROM students WHERE id = $1) AS students,
    (SELECT count(*)::int FROM nursery_enrollments WHERE learner_id = $1) AS nursery,
    (SELECT count(*)::int FROM learner_nursery_admission_commands WHERE learner_id = $1) AS commands,
    (SELECT count(*)::int FROM student_enrollment WHERE student_id = $1) AS enrollment,
    (SELECT count(*)::int FROM student_health WHERE student_id = $1) AS health,
    (SELECT count(*)::int FROM student_guardians WHERE student_id = $1) AS guardians,
    (SELECT count(*)::int FROM pickup_authorizations WHERE student_id = $1) AS pickups,
    (SELECT count(*)::int FROM audit_logs WHERE entity_id = $1 AND action = 'learner.nursery.admit') AS audits`,
          [id],
        )
      ).rows[0]!,
  )
}
async function file(purpose: string, branchId = fx.id.a1!, scanStatus = 'clean', deleted = false) {
  return withTenant(
    app.db,
    adminCtx(fx.org),
    async (tx) =>
      (
        await tx.query<{ id: string }>(
          `INSERT INTO files (organization_id, branch_id, purpose, storage_key, mime, size_bytes, sha256, scan_status, deleted_at)
     VALUES ($1, $2, $3, $4, 'image/png', 100, $5, $6, CASE WHEN $7::boolean THEN now() END) RETURNING id`,
          [
            fx.org,
            branchId,
            purpose,
            randomBytes(16).toString('hex'),
            randomBytes(32).toString('hex'),
            scanStatus,
            deleted,
          ],
        )
      ).rows[0]!.id,
  )
}

describe('admitting an existing learner to nursery', () => {
  it('preserves the UUID, canonical identity and origin while writing encrypted registration without billing or login creation', async () => {
    const identity = await learner()
    const before = await withTenant(
      app.db,
      adminCtx(fx.org),
      async (tx) =>
        (
          await tx.query<{ invoices: number; payments: number; parents: number }>(`SELECT
      (SELECT count(*)::int FROM invoices) AS invoices, (SELECT count(*)::int FROM payments) AS payments,
      (SELECT count(*)::int FROM users WHERE role = 'parent') AS parents`)
        ).rows[0]!,
    )
    const body = application(identity)
    const response = await post(identity.id, body)
    expect(response.status, JSON.stringify(response.body)).toBe(201)
    expect(learnerIdentityDetailSchema.safeParse(response.body).success).toBe(true)
    expect(response.body).toMatchObject({
      id: identity.id,
      origin: 'independent',
      revision: '1',
      registrationBranchId: fx.id.a1,
      name: identity.name,
      dob: identity.dob,
      nurseryEnrollment: {
        id: identity.id,
        branchId: fx.id.a1,
        classId: classroom,
        enrollmentDate: calendar.today,
        status: 'active',
      },
    })
    expect(response.headers['cache-control']).toBe('private, no-store')
    for (const privateValue of [
      'Private father',
      'Private disease',
      'Private uncle',
      '29001011234567',
      '120000',
    ])
      expect(JSON.stringify(response.body)).not.toContain(privateValue)
    const student = await admin.get(`/students/${identity.id}`)
    expect(student.status).toBe(200)
    expect(student.body).toMatchObject({
      name: identity.name,
      dob: identity.dob,
      address: identity.address,
      health: body.health,
      enrollment: { monthlyFeeMinor: 120000 },
    })
    expect(student.body.guardians).toHaveLength(1)
    expect(student.body.guardians[0]).toMatchObject({
      isPrimary: true,
      hasNationalId: true,
      hasPortalAccount: false,
    })
    expect(await counts(identity.id)).toEqual({
      learners: 1,
      students: 1,
      nursery: 1,
      commands: 1,
      enrollment: 1,
      health: 1,
      guardians: 1,
      pickups: 1,
      audits: 1,
    })
    const stored = await withTenant(
      app.db,
      { ...adminCtx(fx.org), userId: fx.id.admin! },
      async (tx) => ({
        health: (
          await tx.query<{ value: string }>(
            'SELECT diseases_encrypted AS value FROM student_health WHERE student_id = $1',
            [identity.id],
          )
        ).rows[0]!.value,
        national: (
          await tx.query<{ value: string }>(
            'SELECT gi.national_id_encrypted AS value FROM guardian_identity gi JOIN student_guardians sg ON sg.guardian_id = gi.guardian_id WHERE sg.student_id = $1',
            [identity.id],
          )
        ).rows[0]!.value,
        commands: (
          await tx.query(
            'SELECT payload_hash, learner_id, expected_revision::text, branch_id, class_id, enrollment_date FROM learner_nursery_admission_commands WHERE learner_id = $1',
            [identity.id],
          )
        ).rows,
        totals: (
          await tx.query(
            `SELECT (SELECT count(*)::int FROM invoices) AS invoices, (SELECT count(*)::int FROM payments) AS payments, (SELECT count(*)::int FROM users WHERE role = 'parent') AS parents`,
          )
        ).rows[0],
        audit: (
          await tx.query(
            'SELECT before_data, after_data FROM audit_logs WHERE entity_id = $1 AND action = $2',
            [identity.id, 'learner.nursery.admit'],
          )
        ).rows[0],
      }),
    )
    expect(stored.health).toMatch(/^v1:/)
    expect(stored.national).toMatch(/^v1:/)
    expect(stored.health).not.toContain('Private disease')
    expect(stored.national).not.toContain('29001011234567')
    expect(stored.totals).toEqual(before)
    expect(stored.commands[0]).toMatchObject({
      payload_hash: expect.stringMatching(/^[0-9a-f]{64}$/),
      learner_id: identity.id,
      expected_revision: '1',
    })
    expect(stored.audit).toEqual({
      before_data: null,
      after_data: {
        revision: '1',
        studentId: identity.id,
        branchId: fx.id.a1,
        classId: classroom,
        enrollmentDate: calendar.today,
      },
    })
  })

  it('serializes concurrent mixed-case keys into one student, receipt, care set and audit', async () => {
    const identity = await learner(),
      body = application(identity),
      key = randomUUID()
    const replies = await Promise.all(
      Array.from({ length: 8 }, (_, index) =>
        post(identity.id, body, index % 2 ? key.toUpperCase() : key),
      ),
    )
    expect(replies.map((reply) => reply.status)).toEqual(Array(8).fill(201))
    expect(new Set(replies.map((reply) => reply.body.id))).toEqual(new Set([identity.id]))
    expect(await counts(identity.id)).toMatchObject({
      students: 1,
      commands: 1,
      enrollment: 1,
      health: 1,
      guardians: 1,
      pickups: 1,
      audits: 1,
    })
  })

  it('serializes different admission keys for one learner and refuses a second registration', async () => {
    const identity = await learner(),
      body = application(identity)
    const replies = await Promise.all([post(identity.id, body), post(identity.id, body)])
    expect(replies.map((reply) => reply.status).sort()).toEqual([201, 409])
    expect((await post(identity.id, body)).status).toBe(409)
    expect(await counts(identity.id)).toMatchObject({ students: 1, commands: 1, audits: 1 })
  })

  it('rejects changed intent and returns the current identity, class and status on successful replay', async () => {
    const identity = await learner(),
      body = application(identity),
      key = randomUUID()
    expect((await post(identity.id, body, key)).status).toBe(201)
    expect((await post(identity.id, { ...body, classId: null }, key)).status).toBe(409)
    expect(
      (
        await admin.patch(`/students/${identity.id}`, {
          name: 'Updated after admission',
          classId: null,
        })
      ).status,
    ).toBe(200)
    expect(
      (await admin.post(`/students/${identity.id}/status`, { status: 'inactive' })).status,
    ).toBe(200)
    const replay = await post(identity.id, body, key)
    expect(replay.status).toBe(201)
    expect(replay.body).toMatchObject({
      id: identity.id,
      name: 'Updated after admission',
      revision: '2',
      nurseryEnrollment: { classId: null, status: 'inactive' },
    })
    expect(await counts(identity.id)).toMatchObject({ commands: 1, audits: 1 })
  })

  it('requires fresh role authorization before replay and hides other organizations', async () => {
    const identity = await learner(),
      body = application(identity)
    for (const caller of denied)
      expect((await post(identity.id, body, randomUUID(), caller)).status).toBe(403)
    expect((await post(identity.id, body, randomUUID(), foreign)).status).toBe(404)
    const user = await admin.post('/users', {
      name: 'Temporary admission administrator',
      email: `${randomUUID()}@fk.test`,
      role: 'super_admin',
    })
    expect(user.status).toBe(201)
    const caller = await actor(app, user.body.id),
      key = randomUUID()
    expect((await post(identity.id, body, key, caller)).status).toBe(201)
    await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query("UPDATE users SET role = 'teacher' WHERE id = $1", [user.body.id]),
    )
    const replay = await post(identity.id, body, key, caller)
    expect(replay.status).toBe(403)
    expect(JSON.stringify(replay.body)).not.toContain(identity.name)
  })

  it('requires current revision, accepted consent and strict identity-free input', async () => {
    const identity = await learner(),
      body = application(identity)
    expect(
      (
        await admin.patch(`/learners/${identity.id}`, {
          expectedRevision: '1',
          name: 'Updated before admission',
        })
      ).status,
    ).toBe(200)
    expect((await post(identity.id, body)).status).toBe(409)
    for (const patch of [
      { name: identity.name },
      { dob: identity.dob },
      { photoFileId: randomUUID() },
      { guardians: [] },
      { enrollment: { consent: false } },
      { enrollmentDate: '2026-02-29' },
    ])
      expect((await post(identity.id, { ...body, expectedRevision: '2', ...patch })).status).toBe(
        400,
      )
    expect(
      (
        await admin.post(`/learners/${identity.id}/nursery-enrollment`, {
          ...body,
          expectedRevision: '2',
        })
      ).status,
    ).toBe(400)
    expect((await post(identity.id, { ...body, expectedRevision: '2' }, 'invalid')).status).toBe(
      400,
    )
    expect(await counts(identity.id)).toMatchObject({
      students: 0,
      commands: 0,
      enrollment: 0,
      audits: 0,
    })
  })

  it('rejects an old or future canonical birth date and enrollment before birth, without adding an age policy', async () => {
    const old = await learner('1990-01-01')
    expect((await post(old.id, application(old))).status).toBe(400)
    const identity = await learner()
    expect(
      (await post(identity.id, application(identity, { enrollmentDate: '2020-01-01' }))).status,
    ).toBe(400)
    const young = await learner(calendar.today)
    expect(
      (await post(young.id, application(young, { enrollmentDate: calendar.future, classId: null })))
        .status,
    ).toBe(201)
    // Exercise an imported future identity; API creation correctly prevents this state.
    const future = await learner()
    await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query('UPDATE learners SET dob = $2::date WHERE id = $1', [future.id, calendar.future]),
    )
    expect((await post(future.id, application({ ...future, revision: '2' }))).status).toBe(400)
    expect(await counts(future.id)).toMatchObject({ students: 0, commands: 0 })
  })

  it('rejects inactive, foreign and mismatched branch/class selections', async () => {
    const identity = await learner()
    for (const patch of [
      { branchId: other.id.a1 },
      { classId: randomUUID() },
      { branchId: fx.id.a2, classId: classroom },
    ])
      expect((await post(identity.id, application(identity, patch))).status).toBe(400)
    const inactive = await admin.post('/classes', {
      branchId: fx.id.a1,
      name: 'Inactive admission class',
    })
    expect((await admin.patch(`/classes/${inactive.body.id}`, { status: 'inactive' })).status).toBe(
      200,
    )
    expect(
      (await post(identity.id, application(identity, { classId: inactive.body.id }))).status,
    ).toBe(400)
    await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query("UPDATE branches SET status = 'inactive' WHERE id = $1", [fx.id.a2]),
    )
    try {
      expect(
        (await post(identity.id, application(identity, { branchId: fx.id.a2, classId: null })))
          .status,
      ).toBe(400)
    } finally {
      await withTenant(app.db, adminCtx(fx.org), (tx) =>
        tx.query("UPDATE branches SET status = 'active' WHERE id = $1", [fx.id.a2]),
      )
    }
    expect(await counts(identity.id)).toMatchObject({ students: 0, commands: 0 })
  })

  it('checks optional certificate and receipt purpose, branch, cleanliness and deletion before linking', async () => {
    const identity = await learner()
    for (const fileId of [
      await file('student_photo'),
      await file('birth_certificate', fx.id.a2),
      await file('birth_certificate', fx.id.a1, 'pending'),
      await file('birth_certificate', fx.id.a1, 'clean', true),
    ]) {
      const body = application(identity)
      const response = await post(identity.id, {
        ...body,
        enrollment: { ...body.enrollment, birthCertificateFileId: fileId },
      })
      expect(response.status).toBe(400)
    }
    const certificate = await file('birth_certificate'),
      receipt = await file('payment_receipt')
    const body = application(identity)
    expect(
      (
        await post(identity.id, {
          ...body,
          enrollment: {
            ...body.enrollment,
            birthCertificateFileId: certificate,
            paymentReceiptFileId: receipt,
          },
        })
      ).status,
    ).toBe(201)
    expect((await admin.get(`/students/${identity.id}`)).body.enrollment).toMatchObject({
      birthCertificateFileId: certificate,
      paymentReceiptFileId: receipt,
    })
  })

  it('rolls receipt, student, nursery and enrollment back after a later encryption failure, then retries the same key', async () => {
    const identity = await learner(),
      body = application(identity),
      key = randomUUID()
    const encryption = vi.spyOn(app.services.cipher, 'encrypt').mockImplementationOnce(() => {
      throw new Error('Test-only encryption failure')
    })
    try {
      expect((await post(identity.id, body, key)).status).toBe(500)
    } finally {
      encryption.mockRestore()
    }
    expect(await counts(identity.id)).toEqual({
      learners: 1,
      students: 0,
      nursery: 0,
      commands: 0,
      enrollment: 0,
      health: 0,
      guardians: 0,
      pickups: 0,
      audits: 0,
    })
    expect((await admin.get(`/learners/${identity.id}`)).body).toMatchObject({
      revision: '1',
      nurseryEnrollment: null,
    })
    expect((await post(identity.id, body, key)).status).toBe(201)
  })

  it('rechecks nursery backing after a canonical update waits for a concurrent admission', async () => {
    const identity = await learner()
    let release = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let signalLocked = (pid: number) => {
      void pid
    }
    const locked = new Promise<number>((resolve) => {
      signalLocked = resolve
    })
    let admit = false
    const registration = withTenant(
      app.db,
      { ...adminCtx(fx.org), userId: fx.id.admin! },
      async (tx) => {
        await tx.query('SELECT id FROM learners WHERE id = $1 FOR UPDATE', [identity.id])
        const absent = await tx.query('SELECT id FROM students WHERE id = $1', [identity.id])
        expect(absent.rowCount).toBe(0)
        signalLocked(
          (await tx.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0]!.pid,
        )
        await gate
        if (!admit) return
        await tx.query(
          `INSERT INTO learner_nursery_admission_commands
         (organization_id, actor_id, operation_key, payload_hash, learner_id, expected_revision, branch_id, class_id, enrollment_date)
         VALUES ($1, $2, $3, $4, $5, $6::bigint, $7, NULL, $8::date)`,
          [
            fx.org,
            fx.id.admin,
            randomUUID(),
            'c'.repeat(64),
            identity.id,
            identity.revision,
            fx.id.a1,
            calendar.today,
          ],
        )
        await tx.query(
          `INSERT INTO students (id, organization_id, branch_id, name, dob, gender, address, enrollment_date)
         VALUES ($1, $2, $3, $4, $5::date, $6, $7, $8::date)`,
          [
            identity.id,
            fx.org,
            fx.id.a1,
            identity.name,
            identity.dob,
            identity.gender,
            identity.address,
            calendar.today,
          ],
        )
      },
    )
    let patch: Promise<{ status: number; body: unknown }> | undefined
    try {
      const holder = await Promise.race([locked, registration])
      expect(holder).toEqual(expect.any(Number))
      let settled = false
      patch = admin
        .patch(`/learners/${identity.id}`, {
          expectedRevision: identity.revision,
          dob: '1999-01-01',
        })
        .then((response) => {
          settled = true
          return response
        })
      // The real PATCH passed its initial no-student read and is waiting on this exact holder.
      await expect
        .poll(
          async () =>
            withTenant(
              app.db,
              adminCtx(fx.org),
              async (tx) =>
                (
                  await tx.query(
                    `SELECT 1 FROM pg_stat_activity a
         WHERE a.application_name = 'fk-api-test' AND a.wait_event_type = 'Lock'
           AND a.query LIKE '%FROM learners l%' AND a.query LIKE '%FOR UPDATE OF l%'
           AND $1::integer = ANY(pg_blocking_pids(a.pid)) LIMIT 1`,
                    [holder],
                  )
                ).rowCount,
            ),
          { timeout: 5_000, interval: 20 },
        )
        .toBe(1)
      expect(settled).toBe(false)
      admit = true
      release()
      await registration
      const response = await patch
      expect(response.status).toBe(400)
      expect(response.body).toMatchObject({ error: { details: [{ path: 'dob' }] } })
      const current = await admin.get(`/learners/${identity.id}`)
      expect(current.body).toMatchObject({
        id: identity.id,
        name: identity.name,
        dob: identity.dob,
        gender: identity.gender,
        address: identity.address,
        photoFileId: identity.photoFileId,
        revision: identity.revision,
        origin: 'independent',
        nurseryEnrollment: { id: identity.id },
      })
      expect((await admin.get(`/students/${identity.id}`)).body).toMatchObject({
        id: identity.id,
        name: identity.name,
        dob: identity.dob,
        gender: identity.gender,
        address: identity.address,
        photoFileId: identity.photoFileId,
      })
      const audits = await withTenant(app.db, adminCtx(fx.org), (tx) =>
        tx.query(
          "SELECT id FROM audit_logs WHERE entity_id = $1 AND action = 'learner.identity.update'",
          [identity.id],
        ),
      )
      expect(audits.rowCount).toBe(0)
    } finally {
      release()
      await Promise.allSettled([registration, ...(patch ? [patch] : [])])
    }
  })

  it('preserves two-way identity and photo compatibility after admission, including the nursery DOB floor', async () => {
    const identity = await learner(),
      body = application(identity)
    expect((await post(identity.id, body)).status).toBe(201)
    const photo = await file('student_photo')
    expect(
      (await admin.patch(`/students/${identity.id}`, { photoFileId: photo, name: 'Student edit' }))
        .status,
    ).toBe(200)
    const canonical = await admin.get(`/learners/${identity.id}`)
    expect(canonical.body).toMatchObject({
      origin: 'independent',
      photoFileId: photo,
      name: 'Student edit',
      revision: '2',
    })
    expect(
      (await admin.patch(`/learners/${identity.id}`, { expectedRevision: '2', dob: '1990-01-01' }))
        .status,
    ).toBe(400)
    expect(
      (
        await admin.patch(`/learners/${identity.id}`, {
          expectedRevision: '2',
          address: 'Canonical edit',
        })
      ).status,
    ).toBe(200)
    expect((await admin.get(`/students/${identity.id}`)).body).toMatchObject({
      address: 'Canonical edit',
      photoFileId: photo,
    })
    expect(
      (
        await admin.post(`/students/${identity.id}/status`, {
          status: 'withdrawn',
          reason: 'Test withdrawal',
        })
      ).status,
    ).toBe(200)
    expect((await admin.get(`/learners/${identity.id}`)).body).toMatchObject({
      origin: 'independent',
      revision: '3',
      nurseryEnrollment: { status: 'withdrawn' },
    })
  })
})
