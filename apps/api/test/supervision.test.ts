import { beforeAll, afterAll, describe, it, expect } from 'vitest'
import { withTenant } from '@fk/db'
import { supervisionEntryInput, type SupervisionEntry } from '@fk/shared'
import { seedFixture, adminCtx, type Fixture } from './fixture'
import { buildApp } from './helpers'
import { actor, type Actor } from './http'
let app: ReturnType<typeof buildApp>,
  fx: Fixture,
  other: Fixture,
  admin: Actor,
  reader: Actor,
  manager: Actor,
  teacher: Actor,
  foreign: Actor,
  userId: string,
  roleId: string,
  classId: string,
  serviceId: string,
  groupId: string,
  today: string,
  tomorrow: string
beforeAll(async () => {
  app = buildApp()
  fx = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  other = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  ;[admin, manager, teacher, foreign] = await Promise.all([
    actor(app, fx.id.admin!),
    actor(app, fx.id.m1!),
    actor(app, fx.id.t1!),
    actor(app, other.id.admin!),
  ])
  const role = await admin.post('/roles', {
    name: 'مشرف محدود',
    permissions: ['dashboard', 'supervision', 'supervision.read'],
    scopeMode: 'branches',
    requireMfa: false,
    status: 'active',
  })
  expect(role.status, JSON.stringify(role.body)).toBe(201)
  roleId = role.body.id
  const user = await admin.post('/users', {
    name: 'مشرف تكليفات فقط',
    email: `supervisor-${crypto.randomUUID()}@fk.test`,
    role: 'custom_staff',
    customRoleId: roleId,
    branchIds: [fx.id.a1],
  })
  expect(user.status, JSON.stringify(user.body)).toBe(201)
  userId = user.body.id
  reader = await actor(app, userId)
  const classroom = await admin.post('/classes', {
    branchId: fx.id.a1,
    name: 'فصل إشراف',
    teacherIds: [fx.id.t1],
  })
  expect(classroom.status).toBe(201)
  classId = classroom.body.id
  serviceId = (await admin.post('/services', { name: 'خدمة إشراف' })).body.id
  groupId = (
    await admin.post(`/services/${serviceId}/groups`, {
      name: 'مجموعة إشراف',
      branchId: fx.id.a1,
      deliveryMode: 'in_person',
    })
  ).body.id
  ;({ today, tomorrow } = await withTenant(
    app.db,
    adminCtx(fx.org),
    async (tx) =>
      (
        await tx.query<{ today: string; tomorrow: string }>(
          'SELECT app.organization_today()::text AS today,(app.organization_today()+1)::text AS tomorrow',
        )
      ).rows[0]!,
  ))
})
afterAll(async () => app.close())
const base = () => `/users/${userId}/supervision`
const entry = (): SupervisionEntry => ({
  domain: 'nursery',
  branchId: fx.id.a1!,
  classId,
  serviceId: null,
  groupId: null,
  teacherId: fx.id.t1!,
  validFrom: today,
  validUntil: null,
})
const body = (revision = '0', entries: SupervisionEntry[] = [entry()]) => ({
  expectedRevision: revision,
  expectedRole: { role: 'custom_staff', customRoleId: roleId, scopeMode: 'branches' },
  reason: 'قرار إشراف',
  entries,
})
describe('supervision configuration and private roster', () => {
  it('stores nursery and service metadata and reveals no contact or employee profile authority', async () => {
    const service = {
      ...entry(),
      domain: 'service' as const,
      classId: null,
      serviceId,
      groupId,
      teacherId: null,
    }
    const response = await admin.put(base(), body('0', [entry(), service]))
    expect(response.status, JSON.stringify(response.body)).toBe(200)
    expect(response.body).toMatchObject({
      revision: '1',
      hasReadPermission: true,
      configurationMatchesRole: true,
    })
    expect(response.body.scheduledEntries).toHaveLength(2)
    const own = await reader.get('/supervision/mine')
    expect(own.status).toBe(200)
    expect(own.body.user.id).toBe(userId)
    expect(own.body.current.entries[0]).toMatchObject({
      scopeName: 'فصل إشراف',
      teacherName: 'User t1',
    })
    expect(JSON.stringify(own.body)).not.toContain('phone')
    expect(JSON.stringify(own.body)).not.toContain('@fk.test')
    expect((await reader.get(`/users/${fx.id.t1}`)).status).toBe(403)
    expect((await reader.get('/finance/summary')).status).toBe(403)
  })
  it('replaces schedules with future, expired and empty snapshots without falling back', async () => {
    const future = await admin.put(base(), body('1', [{ ...entry(), validFrom: tomorrow }]))
    expect(future.status).toBe(200)
    expect(future.body.scheduledEntries).toEqual([])
    const expired = await admin.put(
      base(),
      body('2', [{ ...entry(), validFrom: '2020-01-01', validUntil: '2020-01-02' }]),
    )
    expect(expired.body.scheduledEntries).toEqual([])
    const empty = await admin.put(base(), body('3', []))
    expect(empty.body.scheduledEntries).toEqual([])
    expect(empty.body.history).toHaveLength(4)
    const current = await admin.put(base(), body('4'))
    expect(current.body.revision).toBe('5')
  })
  it('serializes simultaneous saves and protects complete immutable history', async () => {
    const results = await Promise.all([
      admin.put(base(), body('5')),
      admin.put(base(), { ...body('5'), reason: 'طلب متزامن' }),
    ])
    expect(results.map((r) => r.status).sort()).toEqual([200, 409])
    const latest = await admin.get(base())
    expect(latest.body.revision).toBe('6')
    expect(
      latest.body.history.find((v: { revision: string }) => v.revision === '1').entries,
    ).toHaveLength(2)
  })
  it('does not let another role configure assignments or choose a different personal target', async () => {
    for (const denied of [reader, manager, teacher])
      expect((await denied.put(base(), body('6'))).status).toBe(403)
    expect((await manager.get('/supervision/mine')).status).toBe(403)
    expect((await teacher.get('/supervision/mine')).status).toBe(403)
    expect(
      (await reader.get('/supervision/mine').query({ userId: fx.id.admin })).body.user.id,
    ).toBe(userId)
    expect((await foreign.get(base())).status).toBe(404)
  })
  it('rolls back wrong branch or cross-organization identities and rejects duplicates', async () => {
    expect((await admin.put(base(), body('6', [{ ...entry(), branchId: fx.id.a2! }]))).status).toBe(
      422,
    )
    expect(
      (await admin.put(base(), body('6', [{ ...entry(), teacherId: other.id.t1! }]))).status,
    ).toBe(422)
    expect((await admin.put(base(), body('6', [entry(), entry()]))).status).toBe(400)
    expect((await admin.get(base())).body.revision).toBe('6')
  })
  it('requires the expected staff role as well as the current snapshot revision', async () => {
    expect(
      (
        await admin.put(base(), {
          ...body('6'),
          expectedRole: { role: 'teacher', customRoleId: null, scopeMode: 'classes' },
        })
      ).status,
    ).toBe(409)
    const current = await admin.get(base())
    expect(current.body.current.entries.map(supervisionEntryInput)).toHaveLength(1)
  })
  it('revokes a live session immediately when the new operation is removed', async () => {
    await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query(
        `INSERT INTO user_permission_overrides(organization_id,user_id,permission,granted) VALUES($1,$2,'supervision.read',false)`,
        [fx.org, userId],
      ),
    )
    try {
      expect((await reader.get('/supervision/mine')).status).toBe(403)
    } finally {
      await withTenant(app.db, adminCtx(fx.org), (tx) =>
        tx.query(
          "DELETE FROM user_permission_overrides WHERE user_id=$1 AND permission='supervision.read'",
          [userId],
        ),
      )
    }
    expect((await reader.get('/supervision/mine')).status).toBe(200)
  })
  it('binds history cursors and keeps snapshot names out of wider audit metadata', async () => {
    const first = await admin.get(base()).query({ limit: 2 })
    expect(first.body.history).toHaveLength(2)
    expect(first.headers['cache-control']).toBe('private, no-store')
    expect(
      (await admin.get(base()).query({ limit: 2, cursor: first.body.nextCursor })).body.history[0]
        .revision,
    ).toBe('4')
    expect(
      (await reader.get('/supervision/mine').query({ cursor: first.body.nextCursor })).status,
    ).toBe(409)
    const audits = await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query(
        "SELECT after_data FROM audit_logs WHERE entity_id=$1 AND action='staff.supervision.configure'",
        [userId],
      ),
    )
    expect(JSON.stringify(audits.rows)).not.toContain('User t1')
    expect(JSON.stringify(audits.rows)).not.toContain('فصل إشراف')
  })
})
