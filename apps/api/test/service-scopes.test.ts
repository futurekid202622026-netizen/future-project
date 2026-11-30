import { randomUUID } from 'node:crypto'
import { withTenant } from '@fk/db'
import type { StaffServiceAssignmentEntry } from '@fk/shared'
import { beforeAll, afterAll, describe, it, expect } from 'vitest'
import { seedFixture, adminCtx, type Fixture } from './fixture'
import { buildApp } from './helpers'
import { actor, type Actor } from './http'

let app: ReturnType<typeof buildApp>
let fx: Fixture
let other: Fixture
let admin: Actor
let teacher: Actor
let manager: Actor
let foreign: Actor
let service: string
let second: string
let group: string
let otherGroup: string
let remote: string
let today: string
let tomorrow: string
let yesterday: string
beforeAll(async () => {
  app = buildApp()
  fx = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  other = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  ;[admin, teacher, manager, foreign] = await Promise.all([
    actor(app, fx.id.admin!),
    actor(app, fx.id.t1!),
    actor(app, fx.id.m1!),
    actor(app, other.id.admin!),
  ])
  const serviceResponse = await admin.post('/services', { name: 'البرمجة' })
  expect(serviceResponse.status, JSON.stringify(serviceResponse.body)).toBe(201)
  service = serviceResponse.body.id
  second = (await admin.post('/services', { name: 'القرآن' })).body.id
  group = (
    await admin.post(`/services/${service}/groups`, {
      name: 'مجموعة حضوري',
      branchId: fx.id.a1,
      deliveryMode: 'in_person',
    })
  ).body.id
  otherGroup = (
    await admin.post(`/services/${service}/groups`, {
      name: 'مجموعة أونلاين',
      branchId: fx.id.a1,
      deliveryMode: 'online',
    })
  ).body.id
  remote = (
    await admin.post(`/services/${service}/groups`, {
      name: 'مجموعة الفرع الثاني',
      branchId: fx.id.a2,
      deliveryMode: 'online',
    })
  ).body.id
  await withTenant(app.db, { ...adminCtx(fx.org), userId: fx.id.admin! }, async (tx) => {
    const days = (
      await tx.query<{ today: string; tomorrow: string; yesterday: string }>(
        'SELECT app.organization_today()::text AS today,(app.organization_today()+1)::text AS tomorrow,(app.organization_today()-1)::text AS yesterday',
      )
    ).rows[0]!
    ;({ today, tomorrow, yesterday } = days)
  })
})
afterAll(async () => app.close())
const path = (id: string) => `/users/${id}/service-assignments`
const entry = (patch: Partial<StaffServiceAssignmentEntry> = {}): StaffServiceAssignmentEntry => ({
  serviceId: service,
  branchId: fx.id.a1!,
  groupId: group,
  validFrom: today,
  validUntil: null,
  ...patch,
})
const body = (
  entries: StaffServiceAssignmentEntry[],
  expectedRevision = '0',
  role = 'teacher',
  customRoleId: string | null = null,
  scopeMode = role === 'teacher' || role === 'custom_staff' ? 'classes' : 'branches',
) => ({
  entries,
  expectedRevision,
  expectedRole: { role, customRoleId, scopeMode },
  reason: 'تكليف مستقل لخدمة',
})
async function staff(role = 'teacher', customRoleId: string | null = null) {
  return withTenant(app.db, { ...adminCtx(fx.org), userId: fx.id.admin! }, async (tx) => {
    return (
      await tx.query<{ id: string }>(
        'INSERT INTO users(organization_id,role,custom_role_id,name,email) VALUES($1,$2,$3,$4,$5) RETURNING id',
        [fx.org, role, customRoleId, 'موظف خدمات', `${randomUUID()}@services.test`],
      )
    ).rows[0]!.id
  })
}
async function grant(id: string) {
  await withTenant(app.db, { ...adminCtx(fx.org), userId: fx.id.admin! }, async (tx) => {
    for (const key of ['services', 'services.read'])
      await tx.query(
        'INSERT INTO user_permission_overrides(organization_id,user_id,permission,granted) VALUES($1,$2,$3,true) ON CONFLICT(user_id,permission) DO UPDATE SET granted=true',
        [fx.org, id, key],
      )
  })
}
const ids = (res: { status: number; body: { items: { id: string }[] } }) => {
  expect(res.status, JSON.stringify(res.body)).toBe(200)
  return res.body.items.map((i) => i.id)
}
describe('service catalog and dated service authorization', () => {
  it('requires review after a concurrent staff role change, even before the first assignment', async () => {
    const id = await staff()
    const before = await admin.get(path(id))
    expect(before.body.role).toBe('teacher')
    await withTenant(app.db, { ...adminCtx(fx.org), userId: fx.id.admin! }, (tx) =>
      tx.query("UPDATE users SET role='accountant' WHERE id=$1", [id]),
    )
    expect((await admin.put(path(id), body([]))).status).toBe(409)
    const current = await admin.get(path(id))
    expect(current.body.revision).toBe('0')
    expect(current.body.scopeMode).toBe('branches')
    expect(
      (await admin.put(path(id), body([entry({ groupId: null })], '0', 'accountant'))).status,
    ).toBe(200)
  })
  it('creates and edits definitions with immutable location and optimistic revisions', async () => {
    const made = await admin.post('/services', { name: 'خدمة جديدة' })
    expect(made.status).toBe(201)
    expect(made.body.revision).toBe('1')
    const changed = await admin.patch(`/services/${made.body.id}`, {
      name: 'اسم معدل',
      expectedRevision: '1',
    })
    expect(changed.status).toBe(200)
    expect(changed.body.revision).toBe('2')
    expect(
      (
        await admin.patch(`/services/${made.body.id}`, {
          status: 'inactive',
          expectedRevision: '1',
        })
      ).status,
    ).toBe(409)
    expect(
      (
        await admin.patch(`/services/${service}/groups/${group}`, {
          branchId: fx.id.a2,
          expectedRevision: '1',
        })
      ).status,
    ).toBe(400)
    expect((await admin.post('/services', { name: 'سعر مصطنع', price: 100 })).status).toBe(400)
    expect((await admin.post('/services', { name: 'خدمة جديدة' })).status).toBe(201) // previous definition was renamed
  })
  it('rejects catalog management and assignment management by other roles and tenants', async () => {
    for (const caller of [teacher, manager]) {
      expect((await caller.get('/services')).status).toBe(403)
      expect((await caller.get(path(fx.id.t1!))).status).toBe(403)
      expect((await caller.put(path(fx.id.t1!), body([]))).status).toBe(403)
      expect((await caller.post('/services', { name: 'غير مخول' })).status).toBe(403)
    }
    expect((await foreign.get(`/services/${service}`)).status).toBe(404)
    expect((await foreign.get(path(fx.id.t1!))).status).toBe(404)
    expect((await admin.put(path(fx.id.admin!), body([]))).status).toBe(400)
    const parent = await staff('parent')
    expect((await admin.put(path(parent), body([]))).status).toBe(400)
  })
  it('has no nursery inheritance and no implicit role grants', async () => {
    const id = await staff()
    const caller = await actor(app, id)
    expect((await caller.get('/services')).status).toBe(403)
    await grant(id)
    expect(ids(await caller.get('/services'))).toEqual([])
    const saved = await admin.put(path(id), body([entry()]))
    expect(saved.status, JSON.stringify(saved.body)).toBe(200)
    expect(saved.body).toMatchObject({
      revision: '1',
      hasServicePermission: true,
      effectiveEntries: [entry()],
    })
    expect(ids(await caller.get('/services'))).toEqual([service])
    expect(ids(await caller.get(`/services/${service}/groups`))).toEqual([group])
    expect((await caller.post('/services', { name: 'ممنوع رغم العرض' })).status).toBe(403)
  })
  it('allows service-only teachers in a separate branch without nursery access', async () => {
    const id = await staff()
    await grant(id)
    const caller = await actor(app, id)
    expect(
      (await admin.put(path(id), body([entry({ branchId: fx.id.a2!, groupId: remote })]))).status,
    ).toBe(200)
    const response = await caller.get(`/services/${service}/groups`)
    expect(ids(response)).toEqual([remote])
    expect(response.body.items[0].branchName).toBeNull()
    expect(ids(await caller.get('/classes'))).toEqual([])
    expect((await caller.get(`/services/${second}`)).status).toBe(404)
    expect(ids(await caller.get(`/services/${service}/groups?branchId=${fx.id.a1}`))).toEqual([])
  })
  it('provides service-specific branch access while group roles require an explicit group', async () => {
    const id = await staff('accountant')
    await grant(id)
    const caller = await actor(app, id)
    expect(
      (await admin.put(path(id), body([entry({ groupId: null })], '0', 'accountant'))).status,
    ).toBe(200)
    expect(ids(await caller.get(`/services/${service}/groups`)).sort()).toEqual(
      [group, otherGroup].sort(),
    )
    expect((await admin.put(path(id), body([entry()], '1', 'accountant'))).status).toBe(400)
    expect((await admin.put(path(await staff()), body([entry({ groupId: null })]))).status).toBe(
      400,
    )
  })
  it('revokes existing sessions with empty, future and expired snapshots, with no fallback', async () => {
    const id = await staff()
    await grant(id)
    const caller = await actor(app, id)
    for (const [index, entries] of [
      [entry()],
      [],
      [entry({ validFrom: tomorrow })],
      [entry({ validFrom: '2000-01-01', validUntil: yesterday })],
      [entry({ validUntil: today })],
    ].entries()) {
      expect((await admin.put(path(id), body(entries, String(index)))).status).toBe(200)
      expect(ids(await caller.get('/services'))).toEqual(
        index === 0 || index === 4 ? [service] : [],
      )
    }
  })
  it('preserves numeric revision history past nine and records the audit reason', async () => {
    const id = await staff()
    for (let n = 0; n < 12; n++)
      expect((await admin.put(path(id), body(n === 11 ? [] : [entry()], String(n)))).status).toBe(
        200,
      )
    const detail = await admin.get(path(id))
    expect(detail.body.revision).toBe('12')
    expect(detail.body.history.map((v: { revision: string }) => v.revision)).toEqual(
      Array.from({ length: 12 }, (_, i) => String(12 - i)),
    )
    expect(detail.body.current.reason).toBe('تكليف مستقل لخدمة')
    expect(detail.headers['cache-control']).toBe('private, no-store')
  })
  it('retains a complete baseline and returns conflict for concurrent full replacements', async () => {
    const id = await staff()
    const responses = await Promise.all([
      admin.put(path(id), body([entry()])),
      admin.put(path(id), body([entry({ groupId: otherGroup })])),
    ])
    expect(responses.map((r) => r.status).sort()).toEqual([200, 409])
    expect((await admin.get(path(id))).body.history).toHaveLength(1)
  })
  it('rejects invalid, duplicate and foreign catalog entries without partial revisions', async () => {
    const id = await staff()
    for (const entries of [
      [entry({ serviceId: second })],
      [entry({ branchId: fx.id.a2! })],
      [entry(), entry()],
      [entry({ serviceId: randomUUID() })],
      [entry({ validUntil: yesterday })],
    ])
      expect((await admin.put(path(id), body(entries))).status).toBe(400)
    expect((await admin.get(path(id))).body.revision).toBe('0')
    expect(
      (
        await admin.post(`/services/${service}/groups`, {
          name: 'فرع آخر',
          branchId: other.id.a1,
          deliveryMode: 'online',
        })
      ).status,
    ).toBe(404)
  })
  it('revalidates custom role permissions and role fingerprints on already-open sessions', async () => {
    const role = await admin.post('/roles', {
      name: `دور خدمات ${randomUUID()}`,
      permissions: ['dashboard', 'services', 'services.read'],
      scopeMode: 'classes',
      requireMfa: false,
      status: 'active',
    })
    expect(role.status).toBe(201)
    const id = await staff('custom_staff', role.body.id)
    const caller = await actor(app, id)
    expect(
      (await admin.put(path(id), body([entry()], '0', 'custom_staff', role.body.id))).status,
    ).toBe(200)
    expect(ids(await caller.get(`/services/${service}/groups`))).toEqual([group])
    const changed = await admin.patch(`/roles/${role.body.id}`, {
      name: role.body.name,
      permissions: ['dashboard'],
      scopeMode: 'classes',
      requireMfa: false,
      status: 'active',
      expectedRevision: role.body.revision,
    })
    expect(changed.status).toBe(200)
    expect((await caller.get('/services')).status).toBe(403)
    await withTenant(app.db, { ...adminCtx(fx.org), userId: fx.id.admin! }, (tx) =>
      tx.query("UPDATE users SET role='teacher',custom_role_id=NULL WHERE id=$1", [id]),
    )
    const detail = await admin.get(path(id))
    expect(detail.body.configurationMatchesRole).toBe(false)
    expect(detail.body.effectiveEntries).toEqual([])
  })
  it('disables a group and its service with revision conflicts checked', async () => {
    const s = (await admin.post('/services', { name: 'خدمة إيقاف' })).body
    const g = (
      await admin.post(`/services/${s.id}/groups`, {
        name: 'مجموعة إيقاف',
        branchId: fx.id.a1,
        deliveryMode: 'in_person',
      })
    ).body
    const id = await staff()
    await grant(id)
    const caller = await actor(app, id)
    expect(
      (await admin.put(path(id), body([entry({ serviceId: s.id, groupId: g.id })]))).status,
    ).toBe(200)
    expect(
      (
        await admin.patch(`/services/${s.id}/groups/${g.id}`, {
          status: 'inactive',
          expectedRevision: '1',
        })
      ).status,
    ).toBe(200)
    expect(
      (
        await admin.patch(`/services/${s.id}/groups/${g.id}`, {
          status: 'active',
          expectedRevision: '1',
        })
      ).status,
    ).toBe(409)
    expect(ids(await caller.get(`/services/${s.id}/groups`))).toEqual([])
    expect((await admin.get(path(id))).body.effectiveEntries).toEqual([])
    expect(
      (await admin.patch(`/services/${s.id}`, { status: 'inactive', expectedRevision: '1' }))
        .status,
    ).toBe(200)
    expect((await caller.get(`/services/${s.id}/groups`)).status).toBe(404)
  })
  it('paginates catalogs and groups with scoped filters and no cursor reuse across filters', async () => {
    const page = await admin.get('/services?limit=1')
    expect(page.status).toBe(200)
    expect(page.body.items).toHaveLength(1)
    expect(page.body.nextCursor).toBeTruthy()
    const next = await admin.get(`/services?limit=1&cursor=${page.body.nextCursor}`)
    expect(next.status).toBe(200)
    expect(next.body.items[0].id).not.toBe(page.body.items[0].id)
    expect(
      (await admin.get(`/services?limit=1&q=تغيير&cursor=${page.body.nextCursor}`)).status,
    ).toBe(409)
    const groups = await admin.get(`/services/${service}/groups?limit=1&branchId=${fx.id.a1}`)
    expect(groups.body.nextCursor).toBeTruthy()
    expect(
      (
        await admin.get(
          `/services/${service}/groups?limit=1&branchId=${fx.id.a2}&cursor=${groups.body.nextCursor}`,
        )
      ).status,
    ).toBe(409)
  })
})
