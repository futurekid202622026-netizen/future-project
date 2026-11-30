import { randomBytes, randomUUID } from 'node:crypto'
import { withTenant } from '@fk/db'
import {
  learnerIdentityDetailSchema,
  learnerIdentitySchema,
  type CreateLearnerIdentity,
  type LearnerIdentityDetail,
} from '@fk/shared'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { SQL_TODAY } from '../src/http/kit'
import { adminCtx, seedFixture, type Fixture } from './fixture'
import { buildApp } from './helpers'
import { actor, type Actor } from './http'

let app: ReturnType<typeof buildApp>
let fx: Fixture
let other: Fixture
let admin: Actor
let foreign: Actor
let secondAdmin: Actor
let denied: Actor[]
let classroomId: string
const SELECT_CALENDAR = `SELECT (${SQL_TODAY} + 1)::text AS future, ${SQL_TODAY}::text AS today`

beforeAll(async () => {
  app = buildApp()
  fx = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  other = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  admin = await actor(app, fx.id.admin!)
  foreign = await actor(app, other.id.admin!)
  const extra = await admin.post('/users', {
    name: 'Second registry administrator',
    email: `${randomUUID()}@fk.test`,
    role: 'super_admin',
  })
  expect(extra.status).toBe(201)
  secondAdmin = await actor(app, extra.body.id)
  const classroom = await admin.post('/classes', {
    branchId: fx.id.a1,
    name: 'Learner privacy classroom',
    teacherIds: [fx.id.t1],
  })
  expect(classroom.status).toBe(201)
  classroomId = classroom.body.id
  const definition = await admin.post('/roles', {
    name: 'Legacy profile reader',
    permissions: ['dashboard', 'students', 'students.read'],
    scopeMode: 'branches',
    requireMfa: false,
    status: 'active',
  })
  expect(definition.status).toBe(201)
  const custom = await admin.post('/users', {
    name: 'Custom profile reader',
    email: `${randomUUID()}@fk.test`,
    role: 'custom_staff',
    customRoleId: definition.body.id,
    branchIds: [fx.id.a1],
  })
  expect(custom.status).toBe(201)
  const parent = await withTenant(app.db, adminCtx(fx.org), (tx) =>
    tx.query<{ id: string }>(
      `INSERT INTO users (organization_id, role, name, email)
       VALUES ($1, 'parent', 'Unlinked guardian', $2) RETURNING id`,
      [fx.org, `${randomUUID()}@fk.test`],
    ),
  )
  denied = await Promise.all(
    [fx.id.m1!, fx.id.m2!, fx.id.t1!, fx.id.acc1!, custom.body.id, parent.rows[0]!.id].map((id) =>
      actor(app, id),
    ),
  )
})

afterAll(async () => {
  await app.close()
})

function draft(overrides: Partial<CreateLearnerIdentity> = {}): CreateLearnerIdentity {
  return {
    registrationBranchId: fx.id.a1!,
    name: `متعلم مستقل ${randomUUID()}`,
    dob: '1995-02-28',
    address: 'Identity address',
    ...overrides,
  }
}

async function create(
  data = draft(),
  key = randomUUID(),
  caller = admin,
): Promise<LearnerIdentityDetail> {
  const response = await caller.post('/learners', data).set('Idempotency-Key', key)
  expect(response.status, JSON.stringify(response.body)).toBe(201)
  expect(learnerIdentityDetailSchema.safeParse(response.body).success).toBe(true)
  return response.body as LearnerIdentityDetail
}

async function auditRows(id: string) {
  return withTenant(
    app.db,
    adminCtx(fx.org),
    async (tx) =>
      (
        await tx.query<{
          action: string
          before_data: Record<string, unknown> | null
          after_data: Record<string, unknown>
        }>(
          `SELECT action, before_data, after_data FROM audit_logs
         WHERE entity = 'learner' AND entity_id = $1 ORDER BY at, id`,
          [id],
        )
      ).rows,
  )
}

async function legacy(name = `Legacy ${randomUUID()}`, branch = fx.id.a1!) {
  return withTenant(
    app.db,
    adminCtx(fx.org),
    async (tx) =>
      (
        await tx.query<{ id: string }>(
          `INSERT INTO students (organization_id, branch_id, name, dob, gender, address)
         VALUES ($1, $2, $3, '2022-03-10', 'boy', 'Nursery address') RETURNING id`,
          [fx.org, branch, name],
        )
      ).rows[0]!.id,
  )
}

describe('independent learner identity creation', () => {
  it('creates only canonical identity and command, without admission, billing, family or attendance records', async () => {
    const counts = () =>
      withTenant(
        app.db,
        adminCtx(fx.org),
        async (tx) =>
          (
            await tx.query<Record<string, number>>(`SELECT
            (SELECT count(*)::int FROM students) AS students,
            (SELECT count(*)::int FROM nursery_enrollments) AS nursery,
            (SELECT count(*)::int FROM guardians) AS guardians,
            (SELECT count(*)::int FROM student_guardians) AS family,
            (SELECT count(*)::int FROM student_health) AS health,
            (SELECT count(*)::int FROM student_enrollment) AS enrollment,
            (SELECT count(*)::int FROM pickup_authorizations) AS pickups,
            (SELECT count(*)::int FROM invoices) AS invoices,
            (SELECT count(*)::int FROM payments) AS payments,
            (SELECT count(*)::int FROM student_attendance_cards) AS cards`)
          ).rows[0]!,
      )
    const before = await counts()
    const created = await create()
    expect(created).toMatchObject({
      origin: 'independent',
      registrationBranchId: fx.id.a1,
      registrationBranchName: 'Branch One',
      revision: '1',
      gender: null,
      photoFileId: null,
      nurseryEnrollment: null,
      dob: '1995-02-28',
    })
    expect(await counts()).toEqual(before)
    expect((await admin.get(`/students/${created.id}`)).status).toBe(404)
    expect(await auditRows(created.id)).toEqual([
      {
        action: 'learner.identity.create',
        before_data: null,
        after_data: { revision: '1', changedFields: ['name', 'dob', 'gender', 'address'] },
      },
    ])
  })

  it('serializes concurrent UUID keys irrespective of case and records exactly one identity and audit', async () => {
    const key = randomUUID()
    const data = draft({ name: `Exactly once ${randomUUID()}` })
    const replies = await Promise.all(
      Array.from({ length: 12 }, (_, index) =>
        admin.post('/learners', data).set('Idempotency-Key', index % 2 ? key.toUpperCase() : key),
      ),
    )
    expect(replies.map((reply) => reply.status)).toEqual(Array(12).fill(201))
    const ids = new Set(replies.map((reply) => reply.body.id))
    expect(ids.size).toBe(1)
    const id = replies[0]!.body.id as string
    expect(await auditRows(id)).toHaveLength(1)
    // Command receipts are actor-private even to another administrator.
    const stored = await withTenant(app.db, { ...adminCtx(fx.org), userId: fx.id.admin! }, (tx) =>
      tx.query<{ commands: number; identities: number }>(
        `SELECT
          (SELECT count(*)::int FROM learner_identity_commands WHERE operation_key = $1) AS commands,
          (SELECT count(*)::int FROM learners WHERE name = $2) AS identities`,
        [key, data.name],
      ),
    )
    expect(stored.rows[0]).toEqual({ commands: 1, identities: 1 })
  })

  it('replays normalized intent, rejects key reuse with different data and returns the current visible identity', async () => {
    const key = randomUUID()
    const data = draft({ name: '  Normalized learner  ', address: '' })
    const created = await create(data, key)
    const replay = await create({ ...data, name: 'Normalized learner', gender: null }, key)
    expect(replay.id).toBe(created.id)
    expect(
      (await admin.post('/learners', { ...data, name: 'Other intent' }).set('Idempotency-Key', key))
        .status,
    ).toBe(409)
    const updated = await admin.patch(`/learners/${created.id}`, {
      expectedRevision: created.revision,
      name: 'Current authorized value',
    })
    expect(updated.status).toBe(200)
    const after = await create(data, key)
    expect(after).toEqual(updated.body)
    expect(await auditRows(created.id)).toHaveLength(2)
  })

  it('scopes operation keys to both actor and organization', async () => {
    const key = randomUUID()
    const first = await create(draft({ name: 'Shared intent' }), key)
    const second = await create(draft({ name: 'Shared intent' }), key, secondAdmin)
    const third = await create(
      draft({ name: 'Shared intent', registrationBranchId: other.id.a1 }),
      key,
      foreign,
    )
    expect(new Set([first.id, second.id, third.id]).size).toBe(3)
    expect((await admin.get(`/learners/${third.id}`)).status).toBe(404)
    expect((await foreign.get(`/learners/${first.id}`)).status).toBe(404)
  })

  it('rejects missing keys, unknown/private fields, impossible dates and future dates without reserving the key', async () => {
    const data = draft()
    expect((await admin.post('/learners', data)).status).toBe(400)
    expect((await admin.post('/learners', data).set('Idempotency-Key', 'not-a-uuid')).status).toBe(
      400,
    )
    const calendar = await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query<{ future: string; today: string }>(SELECT_CALENDAR),
    )
    const key = randomUUID()
    for (const invalid of [
      { dob: '2023-02-29' },
      { dob: '0000-01-01' },
      { dob: calendar.rows[0]!.future },
      { guardians: [] },
      { health: { diseases: 'Private' } },
      { enrollment: { consent: true } },
      { classId: classroomId },
      { photoFileId: randomUUID() },
      { payment: { amountMinor: 500 } },
    ])
      expect(
        (await admin.post('/learners', { ...data, ...invalid }).set('Idempotency-Key', key)).status,
      ).toBe(400)
    const created = await create({ ...data, dob: calendar.rows[0]!.today }, key)
    expect(created.revision).toBe('1')
    expect((await create(draft({ dob: '0001-01-01' }))).dob).toBe('0001-01-01')
  })

  it('requires an active visible registration branch and leaves failed commands reusable', async () => {
    const branch = await admin.post('/branches', {
      name: 'Inactive registration branch',
      capacity: 20,
    })
    expect(branch.status).toBe(201)
    expect((await admin.patch(`/branches/${branch.body.id}`, { status: 'inactive' })).status).toBe(
      200,
    )
    const key = randomUUID()
    for (const registrationBranchId of [branch.body.id, other.id.a1!, randomUUID()])
      expect(
        (await admin.post('/learners', draft({ registrationBranchId })).set('Idempotency-Key', key))
          .status,
      ).toBe(404)
    expect((await create(draft(), key)).registrationBranchId).toBe(fx.id.a1)
  })
})

describe('learner registry privacy and authorization', () => {
  it('denies all non-administrators regardless of legacy student, branch and financial grants', async () => {
    const created = await create()
    for (const caller of denied) {
      expect((await caller.get('/learners')).status).toBe(403)
      expect((await caller.get(`/learners/${created.id}`)).status).toBe(403)
      expect(
        (await caller.post('/learners', draft()).set('Idempotency-Key', randomUUID())).status,
      ).toBe(403)
      expect(
        (
          await caller.patch(`/learners/${created.id}`, {
            expectedRevision: '1',
            name: 'Denied edit',
          })
        ).status,
      ).toBe(403)
    }
    expect((await admin.get(`/learners/${created.id}`)).body.name).toBe(created.name)
    expect(await auditRows(created.id)).toHaveLength(1)
  })

  it('keeps administrative identity APIs closed after an explicit scoped read grant', async () => {
    for (const key of ['learners.read', 'learners.create', 'learners.write']) {
      expect(
        (
          await admin.post('/roles', {
            name: `Forbidden ${key}`,
            permissions: ['dashboard', key],
            scopeMode: 'branches',
          })
        ).status,
      ).toBe(400)
    }
    expect(
      (
        await admin.put(`/users/${fx.id.t1}/permissions`, {
          permissions: { learners: true, 'learners.read': true },
        })
      ).status,
    ).toBe(200)
    try {
      for (const key of ['learners.create', 'learners.write'])
        expect(
          (await admin.put(`/users/${fx.id.t1}/permissions`, { permissions: { [key]: true } }))
            .status,
        ).toBe(400)
      const teacher = await actor(app, fx.id.t1!)
      const identity = await create()
      expect((await teacher.get('/auth/me')).body.permissions).toEqual(
        expect.arrayContaining(['learners', 'learners.read']),
      )
      expect((await teacher.get('/learners')).status).toBe(403)
      expect((await teacher.get(`/learners/${identity.id}`)).status).toBe(403)
      expect(
        (await teacher.post('/learners', draft()).set('Idempotency-Key', randomUUID())).status,
      ).toBe(403)
      expect(
        (
          await teacher.patch(`/learners/${identity.id}`, {
            expectedRevision: identity.revision,
            name: 'Scoped read cannot edit through administration',
          })
        ).status,
      ).toBe(403)
    } finally {
      await withTenant(app.db, adminCtx(fx.org), (tx) =>
        tx.query(
          `DELETE FROM user_permission_overrides WHERE user_id = $1
           AND permission IN ('learners', 'learners.read', 'learners.write')`,
          [fx.id.t1],
        ),
      )
    }
  })

  it('checks current role before replay rather than disclosing a stored command response', async () => {
    const extra = await admin.post('/users', {
      name: 'Temporary registry administrator',
      email: `${randomUUID()}@fk.test`,
      role: 'super_admin',
    })
    expect(extra.status).toBe(201)
    const caller = await actor(app, extra.body.id)
    const key = randomUUID()
    const data = draft()
    const created = await create(data, key, caller)
    await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query("UPDATE users SET role = 'teacher' WHERE id = $1", [extra.body.id]),
    )
    const replay = await caller.post('/learners', data).set('Idempotency-Key', key)
    expect(replay.status).toBe(403)
    expect(JSON.stringify(replay.body)).not.toContain(created.name)
    expect((await caller.get(`/learners/${created.id}`)).status).toBe(403)
  })

  it('returns only identity and minimal nursery context even when private family and service data exist', async () => {
    const phone = `010${String(parseInt(randomBytes(3).toString('hex'), 16) % 10_000_000).padStart(7, '0')}1`
    const admission = await admin.post('/students', {
      branchId: fx.id.a1,
      classId: classroomId,
      name: `Privacy nursery ${randomUUID()}`,
      dob: '2022-03-10',
      guardians: [
        { name: 'Private guardian', phone, relation: 'father', nationalId: '29001011234567' },
      ],
      health: { diseases: 'Private disease', allergies: 'Private allergy' },
      enrollment: { consent: true, monthlyFeeMinor: 123456, deliveryMethod: 'guardian' },
    })
    expect(admission.status, JSON.stringify(admission.body)).toBe(201)
    const response = await admin.get(`/learners/${admission.body.id}`)
    expect(response.status).toBe(200)
    expect(response.headers['cache-control']).toBe('private, no-store')
    expect(learnerIdentityDetailSchema.safeParse(response.body).success).toBe(true)
    expect(response.body).toMatchObject({
      id: admission.body.id,
      origin: 'legacy_nursery',
      registrationBranchId: null,
      registrationBranchName: null,
      nurseryEnrollment: {
        id: admission.body.id,
        branchId: fx.id.a1,
        classId: classroomId,
        className: 'Learner privacy classroom',
        status: 'active',
      },
    })
    for (const secret of [
      'Private guardian',
      'Private disease',
      'Private allergy',
      phone,
      '123456',
    ])
      expect(JSON.stringify(response.body)).not.toContain(secret)
    const listed = await admin.get(`/learners?q=${encodeURIComponent(admission.body.name)}`)
    expect(listed.headers['cache-control']).toBe('private, no-store')
    expect(listed.body.items).toHaveLength(1)
    expect(learnerIdentitySchema.safeParse(listed.body.items[0]).success).toBe(true)
    expect(listed.body.items[0]).not.toHaveProperty('nurseryEnrollment')
  })

  it('hides other organizations on both reads and identity writes', async () => {
    const created = await create()
    expect((await foreign.get(`/learners/${created.id}`)).status).toBe(404)
    expect(
      (
        await foreign.patch(`/learners/${created.id}`, {
          expectedRevision: '1',
          name: 'Foreign overwrite',
        })
      ).status,
    ).toBe(404)
    expect(
      (await foreign.get(`/learners?q=${encodeURIComponent(created.name)}`)).body.items,
    ).toEqual([])
    expect((await admin.get(`/learners/${created.id}`)).body.name).toBe(created.name)
  })
})

describe('learner identity cursor filtering', () => {
  it('traverses duplicate normalized Arabic names without omissions and scopes origins and branches', async () => {
    const marker = `صفحة ${randomUUID()}`
    const created = await Promise.all(
      [
        draft({ name: `أُسرة ${marker}`, registrationBranchId: fx.id.a1 }),
        draft({ name: `اسره ${marker}`, registrationBranchId: fx.id.a1 }),
        draft({ name: `أسرة ${marker}`, registrationBranchId: fx.id.a2 }),
      ].map((data) => create(data)),
    )
    const nursery = await legacy(`اسره ${marker}`, fx.id.a2)
    const found: string[] = []
    let cursor: string | null = null
    do {
      const page = await admin.get(
        `/learners?q=${encodeURIComponent(`اسره ${marker}`)}&limit=1${cursor ? `&cursor=${cursor}` : ''}`,
      )
      expect(page.status).toBe(200)
      expect(
        page.body.items.every((row: unknown) => learnerIdentitySchema.safeParse(row).success),
      ).toBe(true)
      found.push(...page.body.items.map((row: { id: string }) => row.id))
      cursor = page.body.nextCursor
    } while (cursor)
    expect(new Set(found)).toEqual(new Set([...created.map((row) => row.id), nursery]))
    expect(found).toHaveLength(4)
    const branch = await admin.get(`/learners?q=${encodeURIComponent(marker)}&branchId=${fx.id.a2}`)
    expect(new Set(branch.body.items.map((row: { id: string }) => row.id))).toEqual(
      new Set([created[2]!.id, nursery]),
    )
    const independent = await admin.get(
      `/learners?q=${encodeURIComponent(marker)}&origin=independent`,
    )
    expect(new Set(independent.body.items.map((row: { id: string }) => row.id))).toEqual(
      new Set(created.map((row) => row.id)),
    )
    const nurseryOnly = await admin.get(
      `/learners?q=${encodeURIComponent(marker)}&origin=legacy_nursery`,
    )
    expect(nurseryOnly.body.items.map((row: { id: string }) => row.id)).toEqual([nursery])
  })

  it('rejects malformed, cross-filter and cross-tenant cursors but accepts full-length Arabic names', async () => {
    const longName = 'س'.repeat(190)
    const search = longName.slice(0, 100)
    await create(draft({ name: `${longName} أ` }))
    await create(draft({ name: `${longName} ب` }))
    const first = await admin.get(`/learners?q=${encodeURIComponent(search)}&limit=1`)
    expect(first.status).toBe(200)
    expect(first.body.nextCursor.length).toBeGreaterThan(512)
    const cursor = first.body.nextCursor as string
    const second = await admin.get(
      `/learners?q=${encodeURIComponent(search)}&limit=1&cursor=${cursor}`,
    )
    expect(second.status).toBe(200)
    expect(second.body.items[0].id).not.toBe(first.body.items[0].id)
    expect(second.body.nextCursor).toBeNull()
    for (const path of [
      '/learners?cursor=broken',
      '/learners?limit=101',
      '/learners?origin=course',
      '/learners?health=true',
      `/learners?cursor=${cursor}`,
      `/learners?q=${encodeURIComponent(search)}&origin=independent&cursor=${cursor}`,
      `/learners?q=${encodeURIComponent(search)}&branchId=${fx.id.a1}&cursor=${cursor}`,
    ])
      expect((await admin.get(path)).status).toBe(400)
    expect(
      (await foreign.get(`/learners?q=${encodeURIComponent(search)}&cursor=${cursor}`)).status,
    ).toBe(400)
  })
})

describe('revision-controlled identity changes and legacy compatibility', () => {
  it('keeps no-op revisions stable and records only revision and field names for a real change', async () => {
    const created = await create()
    const same = await admin.patch(`/learners/${created.id}`, {
      expectedRevision: created.revision,
      name: created.name,
      gender: created.gender,
    })
    expect(same.status).toBe(200)
    expect(same.body).toEqual(created)
    expect(await auditRows(created.id)).toHaveLength(1)
    const changed = await admin.patch(`/learners/${created.id}`, {
      expectedRevision: created.revision,
      name: 'Updated private identity',
      address: 'Updated private address',
      gender: 'girl',
    })
    expect(changed.status).toBe(200)
    expect(changed.body.revision).toBe('2')
    const entries = await auditRows(created.id)
    expect(entries[1]).toEqual({
      action: 'learner.identity.update',
      before_data: { revision: '1' },
      after_data: { revision: '2', changedFields: ['name', 'gender', 'address'] },
    })
    expect(JSON.stringify(entries)).not.toContain('Updated private')
  })

  it('admits exactly one simultaneous save against a revision and rejects stale follow-up writes', async () => {
    const created = await create()
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, index) =>
        admin.patch(`/learners/${created.id}`, {
          expectedRevision: created.revision,
          name: `Revision winner ${index}`,
        }),
      ),
    )
    expect(results.filter((reply) => reply.status === 200)).toHaveLength(1)
    expect(results.filter((reply) => reply.status === 409)).toHaveLength(7)
    const winner = results.find((reply) => reply.status === 200)!
    expect((await admin.get(`/learners/${created.id}`)).body).toEqual(winner.body)
    expect(await auditRows(created.id)).toHaveLength(2)
    expect(
      (
        await admin.patch(`/learners/${created.id}`, {
          expectedRevision: created.revision,
          name: winner.body.name,
        })
      ).status,
    ).toBe(409)
  })

  it('rejects malformed revisions and immutable/service fields without changing identity or audit', async () => {
    const created = await create()
    for (const body of [
      { name: 'Missing revision' },
      { expectedRevision: '1' },
      { expectedRevision: '0', name: 'Invalid' },
      { expectedRevision: '9223372036854775808', name: 'Overflow' },
      { expectedRevision: '1', registrationBranchId: fx.id.a2, name: 'Move' },
      { expectedRevision: '1', photoFileId: randomUUID() },
      { expectedRevision: '1', classId: classroomId, name: 'Admission' },
      { expectedRevision: '1', origin: 'legacy_nursery', name: 'Reclassify' },
    ])
      expect((await admin.patch(`/learners/${created.id}`, body)).status).toBe(400)
    expect((await admin.get(`/learners/${created.id}`)).body).toEqual(created)
    expect(await auditRows(created.id)).toHaveLength(1)
  })

  it('synchronizes identity both ways while service-only edits update the nursery projection independently', async () => {
    const id = await legacy()
    const before = await admin.get(`/learners/${id}`)
    const canonical = await admin.patch(`/learners/${id}`, {
      expectedRevision: before.body.revision,
      name: 'Canonical correction',
      dob: '2021-04-11',
      gender: null,
      address: 'Corrected identity address',
    })
    expect(canonical.status).toBe(200)
    const student = await admin.get(`/students/${id}`)
    expect(student.body).toMatchObject({
      name: 'Canonical correction',
      dob: '2021-04-11',
      gender: null,
      address: 'Corrected identity address',
      branchId: fx.id.a1,
      status: 'active',
      classId: null,
    })
    expect(
      (
        await denied[0]!.patch(`/students/${id}`, {
          name: 'Legacy correction',
          address: 'Legacy address',
        })
      ).status,
    ).toBe(200)
    const mirrored = await admin.get(`/learners/${id}`)
    expect(mirrored.body).toMatchObject({
      name: 'Legacy correction',
      address: 'Legacy address',
      revision: '3',
    })
    expect(
      (
        await admin.patch(`/learners/${id}`, {
          expectedRevision: '2',
          name: 'Stale canonical draft',
        })
      ).status,
    ).toBe(409)
    expect((await admin.patch(`/students/${id}`, { classId: classroomId })).status).toBe(200)
    expect((await admin.post(`/students/${id}/status`, { status: 'inactive' })).status).toBe(200)
    const serviceChanged = await admin.get(`/learners/${id}`)
    expect(serviceChanged.body.revision).toBe('3')
    expect(serviceChanged.body.nurseryEnrollment).toMatchObject({
      classId: classroomId,
      status: 'inactive',
    })
  })

  it('returns 400 and rolls back every field when a canonical legacy update violates the retained nursery DOB boundary', async () => {
    const id = await legacy()
    const before = await admin.get(`/learners/${id}`)
    const studentBefore = await admin.get(`/students/${id}`)
    const rejected = await admin.patch(`/learners/${id}`, {
      expectedRevision: before.body.revision,
      name: 'Must never persist',
      dob: '1999-12-31',
      address: 'Must never persist address',
    })
    expect(rejected.status).toBe(400)
    expect(rejected.body.error.code).toBe('VALIDATION_FAILED')
    expect((await admin.get(`/learners/${id}`)).body).toEqual(before.body)
    expect((await admin.get(`/students/${id}`)).body).toEqual(studentBefore.body)
    expect(await auditRows(id)).toEqual([])
    expect((await create(draft({ dob: '1999-12-31' }))).dob).toBe('1999-12-31')
  })
})
