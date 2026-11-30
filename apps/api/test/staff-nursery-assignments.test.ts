import { randomUUID } from 'node:crypto'
import { loadTenantContext, withTenant } from '@fk/db'
import type { Role, StaffNurseryAssignmentEntry } from '@fk/shared'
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
let manager: Actor
let teacher: Actor
let accountant: Actor
let classes: [string, string, string]
let days: { today: string; yesterday: string; tomorrow: string }
const CALENDAR = `SELECT ${SQL_TODAY} AS today, (${SQL_TODAY}-1)::date AS yesterday, (${SQL_TODAY}+1)::date AS tomorrow`

beforeAll(async () => {
  app = buildApp()
  fx = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  other = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  ;[admin, foreign, manager, teacher, accountant] = await Promise.all([
    actor(app, fx.id.admin!),
    actor(app, other.id.admin!),
    actor(app, fx.id.m1!),
    actor(app, fx.id.t1!),
    actor(app, fx.id.acc1!),
  ])
  await withTenant(app.db, adminCtx(fx.org), async (tx) => {
    days = (await tx.query<{ today: string; yesterday: string; tomorrow: string }>(CALENDAR))
      .rows[0]!
    const ids: string[] = []
    for (const branch of [fx.id.a1, fx.id.a1, fx.id.a2])
      ids.push(
        (
          await tx.query<{ id: string }>(
            'INSERT INTO classes (organization_id,branch_id,name) VALUES ($1,$2,$3) RETURNING id',
            [fx.org, branch, `Assignment ${randomUUID()}`],
          )
        ).rows[0]!.id,
      )
    classes = ids as [string, string, string]
  })
})
afterAll(async () => {
  await app.close()
})

const entry = (
  branchId = fx.id.a1!,
  classId: string | null = null,
  patch: Partial<StaffNurseryAssignmentEntry> = {},
): StaffNurseryAssignmentEntry => ({
  branchId,
  classId,
  validFrom: days.today,
  validUntil: null,
  ...patch,
})
const body = (entries: StaffNurseryAssignmentEntry[], expectedRevision = '0') => ({
  entries,
  expectedRevision,
  reason: 'Explicit employment assignment',
})
const path = (id: string) => `/users/${id}/assignments`
const ids = (response: { status: number; body: { items: { id: string }[] } }) => {
  expect(response.status).toBe(200)
  return response.body.items.map((item) => item.id)
}
async function user(
  role: Role = 'teacher',
  branchId = fx.id.a1!,
  classId: string | null = classes[0],
  customRoleId: string | null = null,
) {
  return withTenant(app.db, adminCtx(fx.org), async (tx) => {
    const id = (
      await tx.query<{ id: string }>(
        'INSERT INTO users (organization_id,role,custom_role_id,name,email) VALUES ($1,$2,$3,$4,$5) RETURNING id',
        [fx.org, role, customRoleId, 'Assignment staff', `${randomUUID()}@fk.test`],
      )
    ).rows[0]!.id
    if (role !== 'parent')
      await tx.query(
        'INSERT INTO user_branches (organization_id,user_id,branch_id) VALUES ($1,$2,$3)',
        [fx.org, id, branchId],
      )
    if (role === 'teacher' && classId)
      await tx.query(
        'INSERT INTO class_teachers (organization_id,user_id,class_id) VALUES ($1,$2,$3)',
        [fx.org, id, classId],
      )
    return id
  })
}
async function customRole(
  scopeMode: 'branches' | 'classes',
  permissions: string[] = ['dashboard', 'classes', 'classes.read', 'students', 'students.read'],
) {
  const response = await admin.post('/roles', {
    name: `Assignment role ${randomUUID()}`,
    permissions,
    scopeMode,
    requireMfa: false,
    status: 'active',
  })
  expect(response.status, JSON.stringify(response.body)).toBe(201)
  return response.body as {
    id: string
    revision: string
    name: string
    permissions: string[]
    scopeMode: string
    status: string
  }
}

describe('administrative dated nursery staff snapshots', () => {
  it('reads unchanged legacy bindings and denies configuration to every other actor and tenant', async () => {
    const id = await user()
    const before = await admin.get(path(id))
    expect(before.status).toBe(200)
    expect(before.headers['cache-control']).toBe('private, no-store')
    expect(before.body).toMatchObject({
      revision: '0',
      mode: 'legacy',
      assignmentConfigured: false,
      configurationMatchesRole: true,
      legacyBindings: { branchIds: [fx.id.a1], classIds: [classes[0]] },
    })
    expect(before.body.current).toBeNull()
    for (const denied of [manager, teacher, accountant]) {
      expect((await denied.get(path(id))).status).toBe(403)
      expect((await denied.put(path(id), body([]))).status).toBe(403)
    }
    expect((await foreign.get(path(id))).status).toBe(404)
    expect((await foreign.put(path(id), body([]))).status).toBe(404)
    expect((await admin.put(path(fx.id.admin!), body([]))).status).toBe(400)
    expect((await admin.put(path(await user('parent')), body([]))).status).toBe(400)
  })

  it('replaces legacy scope immediately for an already signed-in teacher without expanding operations', async () => {
    const id = await user()
    const caller = await actor(app, id)
    expect(ids(await caller.get('/classes'))).toContain(classes[0])
    const saved = await admin.put(path(id), body([entry(fx.id.a1!, classes[1])]))
    expect(saved.status, JSON.stringify(saved.body)).toBe(200)
    expect(saved.body).toMatchObject({
      revision: '1',
      assignmentConfigured: true,
      effectiveBindings: { branchIds: [fx.id.a1], classIds: [classes[1]] },
    })
    const visible = ids(await caller.get('/classes'))
    expect(visible).toContain(classes[1])
    expect(visible).not.toContain(classes[0])
    expect(visible).not.toContain(classes[2])
    expect((await caller.get('/learners')).status).toBe(403)
    expect(
      (await caller.post('/classes', { branchId: fx.id.a1, name: 'Unauthorized' })).status,
    ).toBe(403)
    expect((await admin.get(`/users/${id}`)).body.assignmentConfigured).toBe(true)
  })

  it('supports inclusive dates and branch-only teacher employment without granting sibling class access', async () => {
    const id = await user()
    const caller = await actor(app, id)
    const saved = await admin.put(
      path(id),
      body([
        entry(fx.id.a1!, null),
        entry(fx.id.a1!, classes[1], { validUntil: days.today }),
        entry(fx.id.a2!, classes[2], { validFrom: days.tomorrow }),
      ]),
    )
    expect(saved.status).toBe(200)
    expect(saved.body.effectiveBindings).toEqual({ branchIds: [fx.id.a1], classIds: [classes[1]] })
    expect(ids(await caller.get('/classes'))).toEqual([classes[1]])
  })

  it('never revives a legacy or earlier assignment when the latest version is empty, expired or future-dated', async () => {
    const id = await user()
    const caller = await actor(app, id)
    expect((await admin.put(path(id), body([entry(fx.id.a1!, classes[1])]))).status).toBe(200)
    for (const [index, entries] of [
      [],
      [entry(fx.id.a1!, classes[1], { validFrom: days.yesterday, validUntil: days.yesterday })],
      [entry(fx.id.a2!, classes[2], { validFrom: days.tomorrow })],
    ].entries()) {
      const saved = await admin.put(path(id), body(entries, String(index + 1)))
      expect(saved.status).toBe(200)
      expect(saved.body.effectiveBindings).toEqual({ branchIds: [], classIds: [] })
      expect(ids(await caller.get('/classes'))).toEqual([])
    }
    const latest = await admin.get(path(id))
    expect(latest.body.history.map((version: { revision: string }) => version.revision)).toEqual([
      '4',
      '3',
      '2',
      '1',
    ])
    // Compatibility bindings are the union of the latest snapshot, even when
    // its only interval has not started. They are never an authorization fallback.
    expect(latest.body.legacyBindings).toEqual({ branchIds: [fx.id.a2], classIds: [classes[2]] })
  })

  it('serializes competing revisions and rejects a stale full replacement without half-writing entries', async () => {
    const id = await user()
    const responses = await Promise.all([
      admin.put(path(id), body([entry(fx.id.a1!, classes[1])])),
      admin.put(path(id), body([entry(fx.id.a2!, classes[2])])),
    ])
    expect(responses.map((result) => result.status).sort()).toEqual([200, 409])
    expect((await admin.put(path(id), body([]))).status).toBe(409)
    const current = await admin.get(path(id))
    expect(current.body.history).toHaveLength(1)
    expect(current.body.current.entries).toHaveLength(1)
    const audits = await withTenant(
      app.db,
      adminCtx(fx.org),
      async (tx) =>
        (
          await tx.query<{ count: number }>(
            "SELECT count(*)::int AS count FROM audit_logs WHERE entity_id=$1 AND action='user.nursery_assignments'",
            [id],
          )
        ).rows[0]!.count,
    )
    expect(audits).toBe(1)
  })

  it('reads and replaces the numeric latest revision after ten saves', async () => {
    const id = await user()
    for (let revision = 0; revision < 10; revision++) {
      const saved = await admin.put(
        path(id),
        body([entry(fx.id.a1!, classes[revision % 2]!)], String(revision)),
      )
      expect(saved.status, JSON.stringify(saved.body)).toBe(200)
      expect(saved.body.revision).toBe(String(revision + 1))
    }
    const latest = await admin.get(path(id))
    expect(latest.status).toBe(200)
    expect(latest.body.revision).toBe('10')
    expect(latest.body.history.map((version: { revision: string }) => version.revision)).toEqual([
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
    expect(latest.body.current.entries[0].classId).toBe(classes[1])
    expect((await admin.put(path(id), body([], '10'))).status).toBe(200)
    expect((await admin.get(path(id))).body.revision).toBe('11')
  })

  it('validates branch/class ownership, activity, interval, strict identity fields and role ceilings atomically', async () => {
    const id = await user('accountant', fx.id.a1!, null)
    for (const value of [
      body([entry(fx.id.a1!, classes[0])]),
      body([entry(other.id.a1!)]),
      { ...body([]), role: 'super_admin' },
      { ...body([]), reason: ' ' },
      body([entry(fx.id.a1!, null, { validFrom: '2026-02-30' })]),
    ])
      expect((await admin.put(path(id), value)).status).toBe(400)
    const t = await user()
    expect((await admin.put(path(t), body([entry(fx.id.a1!, classes[2])]))).status).toBe(400)
    expect((await admin.get(path(id))).body.revision).toBe('0')
    expect((await admin.get(path(t))).body.revision).toBe('0')
  })

  it('applies dated branch scopes to managers and accountants on their next authenticated request', async () => {
    for (const role of ['branch_manager', 'accountant'] as const) {
      const id = await user(role, fx.id.a1!, null)
      const caller = await actor(app, id)
      const saved = await admin.put(path(id), body([entry(fx.id.a2!)]))
      expect(saved.status).toBe(200)
      const loaded = await loadTenantContext(app.db, id)
      expect(loaded?.context.branchIds).toEqual([fx.id.a2])
      expect(loaded?.context.classIds).toEqual([])
      if (role === 'branch_manager') {
        expect(ids(await caller.get('/classes'))).toEqual([classes[2]])
        expect((await caller.get(`/classes/${classes[0]}`)).status).toBe(404)
      } else expect((await caller.get('/students')).status).toBe(403)
      expect((await admin.put(path(id), body([], '1'))).status).toBe(200)
      expect((await loadTenantContext(app.db, id))?.context.branchIds).toEqual([])
    }
  })

  it('keeps configured legacy branch/scope/class edits closed while allowing ordinary user updates', async () => {
    const id = await user()
    expect((await admin.put(path(id), body([entry(fx.id.a1!, classes[1])]))).status).toBe(200)
    expect((await admin.put(`/users/${id}/branches`, { branchIds: [fx.id.a2] })).status).toBe(409)
    expect(
      (await admin.put(`/users/${id}/scope`, { branchIds: [fx.id.a1], classIds: [classes[0]] }))
        .status,
    ).toBe(409)
    expect((await admin.patch(`/users/${id}`, { classIds: [classes[0]] })).status).toBe(409)
    expect((await admin.patch(`/users/${id}`, { name: 'Updated staff name' })).status).toBe(200)
    expect((await admin.put(`/classes/${classes[1]}/teachers`, { teacherIds: [] })).status).toBe(
      409,
    )
    expect((await admin.put(`/classes/${classes[0]}/teachers`, { teacherIds: [id] })).status).toBe(
      409,
    )
    const preserved = await withTenant(app.db, adminCtx(fx.org), async (tx) =>
      (
        await tx.query<{ user_id: string }>(
          'SELECT user_id FROM class_teachers WHERE class_id=$1',
          [classes[1]],
        )
      ).rows.map((row) => row.user_id),
    )
    expect(
      (await admin.put(`/classes/${classes[1]}/teachers`, { teacherIds: preserved })).status,
    ).toBe(200)
  })

  it('shows effective teachers separately from the complete class edit bindings', async () => {
    const id = await user()
    const baseline = await manager.get('/dashboard/overview')
    expect(baseline.status, JSON.stringify(baseline.body)).toBe(200)
    const legacyActiveTeachers = baseline.body.kpis.activeTeachers as number
    expect(
      (
        await admin.put(
          path(id),
          body([entry(fx.id.a1!, classes[1], { validFrom: days.tomorrow })]),
        )
      ).status,
    ).toBe(200)
    expect((await manager.get('/dashboard/overview')).body.kpis.activeTeachers).toBe(
      legacyActiveTeachers - 1,
    )
    for (const caller of [admin, manager]) {
      const classroom = await caller.get(`/classes/${classes[1]}`)
      expect(classroom.status, JSON.stringify(classroom.body)).toBe(200)
      expect(classroom.body.teacherBindingIds).toContain(id)
      expect(classroom.body.teachers.map((item: { id: string }) => item.id)).not.toContain(id)
      expect((await caller.get(`/users/${id}`)).body.assignmentConfigured).toBe(true)
    }
    const preserved = (await admin.get(`/classes/${classes[1]}`)).body.teacherBindingIds
    expect(
      (await admin.put(`/classes/${classes[1]}/teachers`, { teacherIds: preserved })).status,
    ).toBe(200)
    const saved = await admin.put(path(id), body([entry(fx.id.a1!, classes[1])], '1'))
    expect(saved.status).toBe(200)
    expect((await manager.get('/dashboard/overview')).body.kpis.activeTeachers).toBe(
      legacyActiveTeachers,
    )
    const classroom = await manager.get(`/classes/${classes[1]}`)
    expect(classroom.body.teachers).toContainEqual(
      expect.objectContaining({ id, assignmentConfigured: true }),
    )
    const directory = await manager.get(`/teachers/${id}`)
    expect(directory.status, JSON.stringify(directory.body)).toBe(200)
    expect(directory.body.classes.map((item: { id: string }) => item.id)).toEqual([classes[1]])
    expect(
      (
        await admin.put(
          path(id),
          body(
            [
              entry(fx.id.a1!, classes[1], {
                validFrom: days.yesterday,
                validUntil: days.yesterday,
              }),
            ],
            '2',
          ),
        )
      ).status,
    ).toBe(200)
    expect((await manager.get('/dashboard/overview')).body.kpis.activeTeachers).toBe(
      legacyActiveTeachers - 1,
    )
    const expiredDirectory = await manager.get(`/teachers/${id}`)
    expect(expiredDirectory.status).toBe(200)
    expect(expiredDirectory.body.classes).toEqual([])
    expect(expiredDirectory.body.branches).toEqual([])
    expect((await admin.put(path(id), body([], '3'))).status).toBe(200)
    expect((await admin.get(`/teachers/${id}`)).body.classes).toEqual([])
    expect((await manager.get(`/teachers/${id}`)).status).toBe(404)
  })

  it('removes file, child card and attendance access on the next request of an existing session', async () => {
    const id = await user('branch_manager', fx.id.a1!, null)
    const caller = await actor(app, id)
    const fixture = await withTenant(app.db, adminCtx(fx.org), async (tx) => {
      const fileId = (
        await tx.query<{ id: string }>(
          `INSERT INTO files (organization_id,branch_id,purpose,storage_key,mime,size_bytes,sha256,scan_status)
           VALUES ($1,$2,'student_photo',$3,'image/png',10,$4,'clean') RETURNING id`,
          [fx.org, fx.id.a1, randomUUID().replaceAll('-', ''), 'a'.repeat(64)],
        )
      ).rows[0]!.id
      const studentId = (
        await tx.query<{ id: string }>(
          `INSERT INTO students (organization_id,branch_id,class_id,name,dob,photo_file_id)
           VALUES ($1,$2,$3,'Assignment access child','2022-01-01',$4) RETURNING id`,
          [fx.org, fx.id.a1, classes[0], fileId],
        )
      ).rows[0]!.id
      return { fileId, studentId }
    })
    const routes = [
      `/files/${fixture.fileId}`,
      `/files/${fixture.fileId}/url`,
      `/students/${fixture.studentId}`,
      `/attendance/cards/students/${fixture.studentId}`,
      `/attendance/staff/cards/users/${fx.id.t1}?branchId=${fx.id.a1}`,
      `/attendance/roster?classId=${classes[0]}`,
    ]
    expect((await admin.put(path(id), body([entry()]))).status).toBe(200)
    for (const route of routes) {
      const response = await caller.get(route)
      expect(response.status, route + JSON.stringify(response.body)).toBe(200)
    }
    expect(
      (
        await admin.put(
          path(id),
          body(
            [entry(fx.id.a1!, null, { validFrom: days.yesterday, validUntil: days.yesterday })],
            '1',
          ),
        )
      ).status,
    ).toBe(200)
    // The same signed session remains valid; its dated scope is re-evaluated.
    expect((await caller.get('/classes')).status).toBe(200)
    for (const route of routes) expect((await caller.get(route)).status, route).toBe(404)
  })

  it('invalidates scope after a configured fixed role change and restores it only with a fresh snapshot', async () => {
    const id = await user()
    expect((await admin.put(path(id), body([entry(fx.id.a1!, classes[1])]))).status).toBe(200)
    const changed = await admin.patch(`/users/${id}`, { role: 'accountant' })
    expect(changed.status, JSON.stringify(changed.body)).toBe(200)
    const current = await admin.get(path(id))
    expect(current.body.configurationMatchesRole).toBe(false)
    expect(current.body.effectiveBindings).toEqual({ branchIds: [], classIds: [] })
    expect((await loadTenantContext(app.db, id))?.context.branchIds).toEqual([])
    const saved = await admin.put(path(id), body([entry(fx.id.a2!)], '1'))
    expect(saved.status).toBe(200)
    expect(saved.body.configurationMatchesRole).toBe(true)
    expect((await loadTenantContext(app.db, id))?.context.branchIds).toEqual([fx.id.a2])
  })

  it('requires the exact custom role scope shape and invalidates class scopes when that scope mode changes', async () => {
    const definition = await customRole('classes')
    const id = await user('custom_staff', fx.id.a1!, null, definition.id)
    const caller = await actor(app, id)
    expect((await admin.put(path(id), body([entry()]))).status).toBe(400)
    expect((await admin.put(path(id), body([entry(fx.id.a1!, classes[1])]))).status).toBe(200)
    expect(ids(await caller.get('/classes'))).toEqual([classes[1]])
    const roleChanged = await admin.patch(`/roles/${definition.id}`, {
      name: definition.name,
      permissions: definition.permissions,
      status: 'active',
      scopeMode: 'branches',
      requireMfa: false,
      expectedRevision: definition.revision,
    })
    expect(roleChanged.status, JSON.stringify(roleChanged.body)).toBe(200)
    expect((await admin.get(path(id))).body.configurationMatchesRole).toBe(false)
    expect((await loadTenantContext(app.db, id))?.context.branchIds).toEqual([])
    expect((await admin.put(path(id), body([entry(fx.id.a1!, classes[1])], '1'))).status).toBe(400)
    expect((await admin.put(path(id), body([entry(fx.id.a2!)], '1'))).status).toBe(200)
    const nextCaller = await actor(app, id)
    expect(ids(await nextCaller.get('/classes'))).toEqual([classes[2]])
  })

  it('keeps a matching custom-role assignment when only its name and capabilities change', async () => {
    const definition = await customRole('classes')
    const id = await user('custom_staff', fx.id.a1!, null, definition.id)
    const caller = await actor(app, id)
    expect((await admin.put(path(id), body([entry(fx.id.a1!, classes[1])]))).status).toBe(200)
    const changed = await admin.patch(`/roles/${definition.id}`, {
      name: `Renamed ${definition.name}`,
      permissions: ['dashboard', 'classes', 'classes.read'],
      scopeMode: 'classes',
      status: 'active',
      requireMfa: false,
      expectedRevision: definition.revision,
    })
    expect(changed.status, JSON.stringify(changed.body)).toBe(200)
    const current = await admin.get(path(id))
    expect(current.body.configurationMatchesRole).toBe(true)
    expect(current.body.effectiveBindings).toEqual({
      branchIds: [fx.id.a1],
      classIds: [classes[1]],
    })
    expect(ids(await caller.get('/classes'))).toEqual([classes[1]])
    expect((await caller.get('/students')).status).toBe(403)
  })

  it('requires a new snapshot when the custom role identity changes without forcing legacy class edits', async () => {
    const first = await customRole('classes')
    const next = await customRole('classes')
    const id = await user('custom_staff', fx.id.a1!, null, first.id)
    expect((await admin.put(path(id), body([entry(fx.id.a1!, classes[1])]))).status).toBe(200)
    const changed = await admin.patch(`/users/${id}`, {
      role: 'custom_staff',
      customRoleId: next.id,
    })
    expect(changed.status, JSON.stringify(changed.body)).toBe(200)
    const current = await admin.get(path(id))
    expect(current.body.configurationMatchesRole).toBe(false)
    expect((await loadTenantContext(app.db, id))?.context.classIds).toEqual([])
    expect((await admin.put(path(id), body([entry(fx.id.a2!, classes[2])], '1'))).status).toBe(200)
    expect((await loadTenantContext(app.db, id))?.context.classIds).toEqual([classes[2]])
  })
})
