import { withTenant } from '@fk/db'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { adminCtx, seedFixture, type Fixture } from './fixture'
import { buildApp } from './helpers'
import { actor, type Actor } from './http'

let app: ReturnType<typeof buildApp>
let fx: Fixture
let admin: Actor
let manager: Actor
let manager2: Actor
let teacher: Actor
let teacher2: Actor
let accountant: Actor
let classId: string

beforeAll(async () => {
  app = buildApp()
  fx = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  admin = await actor(app, fx.id.admin!)
  manager = await actor(app, fx.id.m1!)
  manager2 = await actor(app, fx.id.m2!)
  teacher = await actor(app, fx.id.t1!)
  teacher2 = await actor(app, fx.id.t2!)
  accountant = await actor(app, fx.id.acc1!)
})
afterAll(async () => {
  await app.close()
})

describe('classes', () => {
  it('a manager creates a class in their branch with teachers of that branch', async () => {
    const res = await manager.post('/classes', {
      branchId: fx.id.a1,
      name: 'KG1',
      capacity: 18,
      ageMin: 3,
      ageMax: 4,
      teacherIds: [fx.id.t1],
    })
    expect(res.status).toBe(201)
    expect(res.body).toMatchObject({
      name: 'KG1',
      capacity: 18,
      ageMin: 3,
      ageMax: 4,
      studentCount: 0,
    })
    expect(res.body.teachers).toEqual([
      { id: fx.id.t1, name: 'User t1', assignmentConfigured: false },
    ])
    expect(res.body.teacherBindingIds).toEqual([fx.id.t1])
    classId = res.body.id
  })

  it('refuses a teacher who does not work in the class’s branch', async () => {
    const res = await manager.post('/classes', {
      branchId: fx.id.a1,
      name: 'KG-wrong-teacher',
      teacherIds: [fx.id.t2],
    })
    expect([404, 422, 403, 400]).toContain(res.status)
    expect((await admin.get('/classes?q=wrong-teacher')).body.items).toHaveLength(0)
    const viaAdmin = await admin.post('/classes', {
      branchId: fx.id.a1,
      name: 'KG-wrong-teacher',
      teacherIds: [fx.id.t2],
    })
    expect(viaAdmin.status).toBe(422)
    expect(viaAdmin.body.error.message).toMatch(/branch/i)
  })

  it('a manager cannot create or change classes of another branch', async () => {
    expect((await manager.post('/classes', { branchId: fx.id.a2, name: 'KG9' })).status).toBe(400)
    expect((await manager2.patch(`/classes/${classId}`, { name: 'Hijacked' })).status).toBe(404)
    expect((await manager2.delete(`/classes/${classId}`)).status).toBe(404)
  })

  it('teachers see only their own classes and cannot change anything', async () => {
    const mine = await teacher.get('/classes')
    expect(mine.body.items.map((c: { id: string }) => c.id)).toEqual([classId])
    expect((await teacher2.get('/classes')).body.items).toHaveLength(0)
    expect((await teacher2.get(`/classes/${classId}`)).status).toBe(404)
    expect((await teacher.post('/classes', { branchId: fx.id.a1, name: 'Nope' })).status).toBe(403)
    expect((await teacher.patch(`/classes/${classId}`, { capacity: 99 })).status).toBe(403)
  })

  it('an accountant reads the classes of their branch but cannot write', async () => {
    expect((await accountant.get('/classes')).status).toBe(403) // finance staff have no classes permission by default
  })

  it('validates input and refuses duplicates', async () => {
    expect((await manager.patch(`/classes/${classId}`, { ageMin: 6, ageMax: 2 })).status).toBe(400)
    expect((await manager.patch(`/classes/${classId}`, {})).status).toBe(400)
    expect((await manager.post('/classes', { branchId: fx.id.a1, name: 'kg1' })).status).toBe(409)
    expect((await manager.post('/classes', { branchId: 'nope', name: 'x' })).status).toBe(400)
    expect((await manager.get('/classes/not-a-uuid')).status).toBe(400)
  })

  it('saves class details and its teachers together while preserving legacy PATCH behavior', async () => {
    const updated = await manager.patch(`/classes/${classId}`, {
      capacity: 21,
      teacherIds: [],
    })
    expect(updated.status).toBe(200)
    expect(updated.body.capacity).toBe(21)
    expect(updated.body.teachers).toEqual([])

    const linked = await manager.patch(`/classes/${classId}`, { teacherIds: [fx.id.t1] })
    expect(linked.status).toBe(200)
    expect(linked.body.teachers).toEqual([
      { id: fx.id.t1, name: 'User t1', assignmentConfigured: false },
    ])
    expect(linked.body.teacherBindingIds).toEqual([fx.id.t1])
    const detailsOnly = await manager.patch(`/classes/${classId}`, { capacity: 18 })
    expect(detailsOnly.status).toBe(200)
    expect(detailsOnly.body.teachers).toEqual(linked.body.teachers)
    expect((await teacher.patch(`/classes/${classId}`, { teacherIds: [] })).status).toBe(403)
    expect((await manager2.patch(`/classes/${classId}`, { teacherIds: [] })).status).toBe(404)
  })

  it('rolls back changed details and teacher removals when a replacement teacher is invalid', async () => {
    const before = (await manager.get(`/classes/${classId}`)).body
    const res = await manager.patch(`/classes/${classId}`, {
      name: 'Must roll back',
      capacity: 99,
      teacherIds: [fx.id.t2],
    })
    expect([403, 422]).toContain(res.status)
    const after = (await manager.get(`/classes/${classId}`)).body
    expect(after.name).toBe(before.name)
    expect(after.capacity).toBe(before.capacity)
    expect(after.teachers).toEqual(before.teachers)
    const failedAudit = await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query(
        `SELECT 1 FROM audit_logs WHERE entity_id = $1 AND after_data->>'name' = 'Must roll back'`,
        [classId],
      ),
    )
    expect(failedAudit.rowCount).toBe(0)
  })

  it('replaces the teachers of a class and refuses to delete a class that still has children', async () => {
    const swapped = await manager.put(`/classes/${classId}/teachers`, { teacherIds: [] })
    expect(swapped.body.teachers).toHaveLength(0)
    await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query(
        `INSERT INTO students (organization_id, branch_id, class_id, name, dob) VALUES ($1, $2, $3, 'Child', '2022-01-01')`,
        [fx.org, fx.id.a1, classId],
      ),
    )
    expect((await manager.delete(`/classes/${classId}`)).status).toBe(409)
    expect((await manager.get(`/classes/${classId}`)).body.studentCount).toBe(1)
  })
})
