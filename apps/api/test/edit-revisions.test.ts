import { withTenant } from '@fk/db'
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { adminCtx, seedFixture, type Fixture } from './fixture'
import { buildApp } from './helpers'
import { actor, type Actor } from './http'

let app: ReturnType<typeof buildApp>
let fx: Fixture
let admin: Actor
let manager: Actor
let teacher: Actor
let accountant: Actor
let foreignAdmin: Actor
let classId: string

beforeAll(async () => {
  app = buildApp()
  fx = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  const other = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  admin = await actor(app, fx.id.admin!)
  manager = await actor(app, fx.id.m1!)
  teacher = await actor(app, fx.id.t1!)
  accountant = await actor(app, fx.id.acc1!)
  foreignAdmin = await actor(app, other.id.admin!)
  const classroom = await admin.post('/classes', {
    branchId: fx.id.a1,
    name: 'Revision class',
    teacherIds: [fx.id.t1],
  })
  expect(classroom.status).toBe(201)
  classId = classroom.body.id
})
afterAll(async () => {
  await app.close()
})

const student = async () =>
  withTenant(app.db, adminCtx(fx.org), async (tx) => {
    const result = await tx.query<{ id: string }>(
      `INSERT INTO students (organization_id, branch_id, class_id, name, dob)
     VALUES ($1, $2, $3, 'Revision child', '2022-03-10') RETURNING id`,
      [fx.org, fx.id.a1, classId],
    )
    return result.rows[0]!.id
  })
const staff = async () => {
  const result = await admin.post('/users', {
    name: 'Revision teacher',
    email: `revision-${randomUUID()}@fk.test`,
    role: 'teacher',
    branchIds: [fx.id.a1],
    baseSalaryMinor: 100_000,
  })
  expect(result.status).toBe(201)
  return result.body.id as string
}
const auditCount = async (action: string, id: string) =>
  withTenant(
    app.db,
    adminCtx(fx.org),
    async (tx) =>
      (
        await tx.query<{ count: number }>(
          'SELECT count(*)::int AS count FROM audit_logs WHERE action = $1 AND entity_id = $2',
          [action, id],
        )
      ).rows[0]!.count,
  )

describe('health compare-and-save', () => {
  it('rejects stale values without overwriting encrypted health or recording another audit', async () => {
    const id = await student()
    const read = await admin.get(`/students/${id}/health`)
    expect(read.headers['cache-control']).toBe('private, no-store')
    expect(read.body).toEqual({
      revision: 'missing',
      value: null,
    })
    const created = await admin.put(`/students/${id}/health`, {
      allergies: 'Original',
      expectedRevision: 'missing',
    })
    expect(created.status).toBe(200)
    expect(created.headers['cache-control']).toBe('private, no-store')
    const token = created.body.healthRevision
    const changed = await manager.put(`/students/${id}/health`, {
      allergies: 'Updated by manager',
      expectedRevision: token,
    })
    expect(changed.status).toBe(200)
    const before = await auditCount('student.health_update', id)
    const stale = await admin.put(`/students/${id}/health`, {
      allergies: 'Stale administrator draft',
      expectedRevision: token,
    })
    expect(stale.status).toBe(409)
    expect(stale.body.error.code).toBe('CONFLICT')
    expect((await admin.get(`/students/${id}/health`)).body).toEqual({
      revision: changed.body.healthRevision,
      value: { diseases: '', allergies: 'Updated by manager', notes: '' },
    })
    expect(await auditCount('student.health_update', id)).toBe(before)
  })

  it('allows exactly one winner from twenty saves based on the same revision', async () => {
    const id = await student()
    const initial = await admin.put(`/students/${id}/health`, {
      allergies: 'Baseline',
      expectedRevision: 'missing',
    })
    const before = await auditCount('student.health_update', id)
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, index) =>
        admin.put(`/students/${id}/health`, {
          allergies: `Winner ${index}`,
          expectedRevision: initial.body.healthRevision,
        }),
      ),
    )
    expect(results.filter((result) => result.status === 200)).toHaveLength(1)
    expect(results.filter((result) => result.status === 409)).toHaveLength(19)
    const winner = results.find((result) => result.status === 200)!
    expect((await admin.get(`/students/${id}/health`)).body.value).toEqual(winner.body.health)
    expect(await auditCount('student.health_update', id)).toBe(before + 1)
  })

  it('rejects a revision for an absent row and atomically admits one missing-row creator', async () => {
    const id = await student()
    expect(
      (
        await admin.put(`/students/${id}/health`, {
          notes: 'Stale absent row',
          expectedRevision: '1',
        })
      ).status,
    ).toBe(409)
    expect((await admin.get(`/students/${id}/health`)).body.revision).toBe('missing')
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, index) =>
        admin.put(`/students/${id}/health`, {
          notes: `First ${index}`,
          expectedRevision: 'missing',
        }),
      ),
    )
    expect(results.filter((result) => result.status === 200)).toHaveLength(1)
    expect(results.filter((result) => result.status === 409)).toHaveLength(9)
    expect(await auditCount('student.health_update', id)).toBe(1)
  })

  it('keeps all revision digits beyond JS integer precision and rejects missing tokens without a write', async () => {
    const id = await student()
    await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query(
        'INSERT INTO student_health (organization_id, student_id, revision) VALUES ($1, $2, $3::bigint)',
        [fx.org, id, '9007199254740993'],
      ),
    )
    expect((await admin.get(`/students/${id}/health`)).body.revision).toBe('9007199254740993')
    const saved = await admin.put(`/students/${id}/health`, {
      diseases: 'Exact token',
      expectedRevision: '9007199254740993',
    })
    expect(saved.status).toBe(200)
    expect(saved.body.healthRevision).toBe('9007199254740994')
    const before = await auditCount('student.health_update', id)
    const missing = await admin.put(`/students/${id}/health`, { notes: 'Missing token' })
    expect(missing.status).toBe(400)
    expect(missing.headers['cache-control']).toBe('private, no-store')
    expect((await admin.get(`/students/${id}/health`)).body.revision).toBe('9007199254740994')
    expect(await auditCount('student.health_update', id)).toBe(before)
    expect(
      (
        await admin.put(`/students/${id}/health`, {
          diseases: 'Old token',
          expectedRevision: '9007199254740993',
        })
      ).status,
    ).toBe(409)
  })

  it('preserves health role, class and tenant protection on the new read', async () => {
    const id = await student()
    await admin.put(`/students/${id}/health`, {
      allergies: 'Restricted allergy',
      expectedRevision: 'missing',
    })
    expect((await teacher.get(`/students/${id}/health`)).body.value.allergies).toBe(
      'Restricted allergy',
    )
    expect((await accountant.get(`/students/${id}/health`)).status).toBe(403)
    expect(
      (
        await teacher.put(`/students/${id}/health`, {
          allergies: 'Forbidden',
          expectedRevision: '1',
        })
      ).status,
    ).toBe(403)
    expect((await foreignAdmin.get(`/students/${id}/health`)).status).toBe(404)
    expect(
      (
        await foreignAdmin.put(`/students/${id}/health`, {
          allergies: 'Cross tenant',
          expectedRevision: '1',
        })
      ).status,
    ).toBe(404)
  })
})

describe('salary compare-and-save', () => {
  it('rejects a stale salary/hire-date write without changing the winner or its audit count', async () => {
    const id = await staff()
    const initial = await admin.get(`/users/${id}/profile`)
    expect(initial.status).toBe(200)
    expect(initial.headers['cache-control']).toBe('private, no-store')
    const changed = await manager.put(`/users/${id}/profile`, {
      baseSalaryMinor: 150_000,
      hireDate: '2026-09-01',
      expectedRevision: initial.body.revision,
    })
    expect(changed.status).toBe(200)
    expect(changed.headers['cache-control']).toBe('private, no-store')
    const before = await auditCount('user.profile', id)
    const stale = await admin.put(`/users/${id}/profile`, {
      baseSalaryMinor: 200_000,
      hireDate: '2026-08-01',
      expectedRevision: initial.body.revision,
    })
    expect(stale.status).toBe(409)
    expect((await admin.get(`/users/${id}/profile`)).body).toEqual({
      revision: changed.body.profileRevision,
      baseSalaryMinor: 150_000,
      hireDate: '2026-09-01',
    })
    expect(await auditCount('user.profile', id)).toBe(before)
  })

  it('allows exactly one winner from twenty salary writes sharing a revision', async () => {
    const id = await staff()
    const initial = await admin.get(`/users/${id}/profile`)
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, index) =>
        admin.put(`/users/${id}/profile`, {
          baseSalaryMinor: 100_001 + index,
          expectedRevision: initial.body.revision,
        }),
      ),
    )
    expect(results.filter((result) => result.status === 200)).toHaveLength(1)
    expect(results.filter((result) => result.status === 409)).toHaveLength(19)
    const winner = results.find((result) => result.status === 200)!
    expect((await admin.get(`/users/${id}/profile`)).body.baseSalaryMinor).toBe(
      winner.body.baseSalaryMinor,
    )
    expect(await auditCount('user.profile', id)).toBe(1)
  })

  it('atomically creates one missing profile and refuses positive tokens for absent rows', async () => {
    const id = fx.id.m1!
    expect((await admin.get(`/users/${id}/profile`)).body.revision).toBe('missing')
    expect(
      (await admin.put(`/users/${id}/profile`, { baseSalaryMinor: 500_000, expectedRevision: '1' }))
        .status,
    ).toBe(409)
    expect((await admin.get(`/users/${id}/profile`)).body.revision).toBe('missing')
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, index) =>
        admin.put(`/users/${id}/profile`, {
          baseSalaryMinor: 500_000 + index,
          expectedRevision: 'missing',
        }),
      ),
    )
    expect(results.filter((result) => result.status === 200)).toHaveLength(1)
    expect(results.filter((result) => result.status === 409)).toHaveLength(9)
    expect(await auditCount('user.profile', id)).toBe(1)
  })

  it('rejects missing tokens without writes or audits and still rejects old versions after a valid save', async () => {
    const id = await staff()
    const initial = await admin.get(`/users/${id}/profile`)
    const before = await auditCount('user.profile', id)
    const missing = await admin.put(`/users/${id}/profile`, { baseSalaryMinor: 175_000 })
    expect(missing.status).toBe(400)
    expect(missing.headers['cache-control']).toBe('private, no-store')
    expect((await admin.get(`/users/${id}/profile`)).body).toEqual(initial.body)
    expect(await auditCount('user.profile', id)).toBe(before)
    expect(
      (
        await admin.put(`/users/${id}/profile`, {
          baseSalaryMinor: 175_000,
          expectedRevision: initial.body.revision,
        })
      ).status,
    ).toBe(200)
    expect((await admin.get(`/users/${id}/profile`)).body.revision).not.toBe(initial.body.revision)
    expect(
      (
        await admin.put(`/users/${id}/profile`, {
          baseSalaryMinor: 180_000,
          expectedRevision: initial.body.revision,
        })
      ).status,
    ).toBe(409)
    expect((await foreignAdmin.get(`/users/${id}/profile`)).status).toBe(404)
    expect(
      (
        await foreignAdmin.put(`/users/${id}/profile`, {
          baseSalaryMinor: 1,
          expectedRevision: '1',
        })
      ).status,
    ).toBe(404)
  })
})
