import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { loadTenantContext, withTenant, type TenantContext, type TenantTx } from '../src'
import { buildWorld, insert, type World } from './world'

let w: World
let admin: TenantContext
let service: string
let second: string
let group: string
let otherGroup: string
let remoteGroup: string
beforeEach(async () => {
  w = await buildWorld()
  admin = await w.as('admin')
  await withTenant(w.db, admin, async (tx) => {
    service = await insert(tx, 'education_services', { organization_id: w.org.a, name: 'البرمجة' })
    second = await insert(tx, 'education_services', { organization_id: w.org.a, name: 'القرآن' })
    group = await insert(tx, 'service_groups', {
      organization_id: w.org.a,
      service_id: service,
      branch_id: w.id.a1,
      name: 'حضوري',
      delivery_mode: 'in_person',
    })
    otherGroup = await insert(tx, 'service_groups', {
      organization_id: w.org.a,
      service_id: service,
      branch_id: w.id.a1,
      name: 'أونلاين',
      delivery_mode: 'online',
    })
    remoteGroup = await insert(tx, 'service_groups', {
      organization_id: w.org.a,
      service_id: service,
      branch_id: w.id.a2,
      name: 'فرع آخر',
      delivery_mode: 'in_person',
    })
  })
})
afterEach(async () => w.close())
type Entry = {
  serviceId?: string
  branchId?: string
  groupId?: string | null
  from?: string
  until?: string | null
}
async function appendIn(
  tx: TenantTx,
  key: string,
  entries: Entry[],
  revision = '1',
  entryCount = entries.length,
) {
  const staff = (
    await tx.query<{ role: string; custom_role_id: string | null; scope_mode: string }>(
      `SELECT u.role,u.custom_role_id,CASE WHEN u.role='teacher' THEN 'classes' ELSE coalesce(r.scope_mode,'branches') END AS scope_mode FROM users u LEFT JOIN organization_roles r ON r.id=u.custom_role_id WHERE u.id=$1`,
      [w.id[key]],
    )
  ).rows[0]!
  await tx.query(
    'INSERT INTO staff_service_assignment_versions(organization_id,user_id,revision,role,custom_role_id,scope_mode,entry_count,reason) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
    [
      w.org.a,
      w.id[key],
      revision,
      staff.role,
      staff.custom_role_id,
      staff.scope_mode,
      entryCount,
      'تحديد نطاق خدمة',
    ],
  )
  for (const [i, e] of entries.entries())
    await tx.query(
      'INSERT INTO staff_service_assignment_entries(organization_id,user_id,revision,entry_index,service_id,branch_id,group_id,valid_from,valid_until) VALUES($1,$2,$3,$4,$5,$6,$7,coalesce($8::date,app.organization_today()),$9)',
      [
        w.org.a,
        w.id[key],
        revision,
        i,
        e.serviceId ?? service,
        e.branchId ?? w.id.a1,
        e.groupId ?? null,
        e.from ?? null,
        e.until ?? null,
      ],
    )
}
const append = (key: string, entries: Entry[], revision = '1', count = entries.length) =>
  withTenant(w.db, admin, (tx) => appendIn(tx, key, entries, revision, count))
async function grant(key = 't1') {
  await withTenant(w.db, admin, async (tx) => {
    for (const permission of ['services', 'services.read'])
      await tx.query(
        'INSERT INTO user_permission_overrides(organization_id,user_id,permission,granted) VALUES($1,$2,$3,true) ON CONFLICT(user_id,permission) DO UPDATE SET granted=true',
        [w.org.a, w.id[key], permission],
      )
  })
  return (await loadTenantContext(w.db, w.id[key]!))!.context
}
async function ids(ctx: TenantContext, table: 'education_services' | 'service_groups') {
  return withTenant(w.db, ctx, async (tx) =>
    (
      await tx.query<{ id: string }>(
        table === 'education_services'
          ? 'SELECT id FROM education_services ORDER BY id'
          : 'SELECT id FROM service_groups ORDER BY id',
      )
    ).rows.map((r) => r.id),
  )
}
describe('independent service scopes', () => {
  it('does not inherit any nursery branches or classes, even with a service read capability', async () => {
    const teacher = await grant()
    expect(teacher.classIds).not.toEqual([])
    expect(await ids(teacher, 'education_services')).toEqual([])
    expect(await ids(teacher, 'service_groups')).toEqual([])
  })
  it('requires capability as well as an explicit assignment', async () => {
    await append('t1', [{ groupId: group }])
    expect(await ids(await w.as('t1'), 'education_services')).toEqual([])
    const teacher = await grant()
    expect(await ids(teacher, 'education_services')).toEqual([service])
    expect(await ids(teacher, 'service_groups')).toEqual([group])
  })
  it('permits a course group in a different branch without expanding nursery scopes', async () => {
    const before = (await loadTenantContext(w.db, w.id.t1!))!.context
    await append('t1', [{ branchId: w.id.a2, groupId: remoteGroup }])
    const teacher = await grant()
    expect(teacher.branchIds).toEqual(before.branchIds)
    expect(teacher.classIds).toEqual(before.classIds)
    expect(await ids(teacher, 'service_groups')).toEqual([remoteGroup])
    const nursery = await withTenant(w.db, teacher, async (tx) =>
      (await tx.query<{ id: string }>('SELECT id FROM students')).rows.map((r) => r.id),
    )
    expect(nursery).toEqual([w.id.s1])
  })
  it('restricts group teachers and permits branch-scoped staff only within the specified service and branch', async () => {
    await append('m1', [{}])
    const manager = await grant('m1')
    expect(await ids(manager, 'education_services')).toEqual([service])
    expect(await ids(manager, 'service_groups')).toEqual([group, otherGroup].sort())
    await expect(append('t1', [{}])).rejects.toMatchObject({ code: '23514' })
    await expect(append('m1', [{ groupId: group }], '2')).rejects.toMatchObject({ code: '23514' })
  })
  it('rechecks replacement snapshots for stale contexts and never falls back after explicit revocation', async () => {
    await append('t1', [{ groupId: group }])
    const stale = await grant()
    await append('t1', [], '2')
    expect(await ids(stale, 'service_groups')).toEqual([])
    await append('t1', [{ groupId: otherGroup }], '3')
    expect(await ids(stale, 'service_groups')).toEqual([otherGroup])
  })
  it('uses inclusive organization-local dates and grants nothing for future or expired latest snapshots', async () => {
    const days = await withTenant(
      w.db,
      admin,
      async (tx) =>
        (
          await tx.query<{ today: string; tomorrow: string; yesterday: string }>(
            'SELECT app.organization_today()::text today,(app.organization_today()+1)::text tomorrow,(app.organization_today()-1)::text yesterday',
          )
        ).rows[0]!,
    )
    const ctx = await grant()
    await append('t1', [{ groupId: group, from: days.today, until: days.today }])
    expect(await ids(ctx, 'service_groups')).toEqual([group])
    await append('t1', [{ groupId: group, from: days.tomorrow }], '2')
    expect(await ids(ctx, 'service_groups')).toEqual([])
    await append('t1', [{ groupId: group, from: '2000-01-01', until: days.yesterday }], '3')
    expect(await ids(ctx, 'service_groups')).toEqual([])
  })
  it('selects the numeric latest revision beyond nine', async () => {
    for (let n = 1; n <= 12; n++)
      await append('t1', n === 12 ? [] : [{ groupId: group }], String(n))
    expect(await ids(await grant(), 'service_groups')).toEqual([])
  })
  it('invalidates assignments on role change and inactive staff without deleting history', async () => {
    await append('t1', [{ groupId: group }])
    const stale = await grant()
    await withTenant(w.db, admin, (tx) =>
      tx.query("UPDATE users SET status='inactive' WHERE id=$1", [w.id.t1]),
    )
    expect(await ids(stale, 'service_groups')).toEqual([])
    await withTenant(w.db, admin, (tx) =>
      tx.query("UPDATE users SET status='active',role='accountant' WHERE id=$1", [w.id.t1]),
    )
    expect(await ids(stale, 'service_groups')).toEqual([])
    expect(await ids((await loadTenantContext(w.db, w.id.t1!))!.context, 'service_groups')).toEqual(
      [],
    )
  })
  it('revokes group data when the group or service is inactive and retains independent nursery access', async () => {
    await append('t1', [{ groupId: group }])
    const teacher = await grant()
    await withTenant(w.db, admin, (tx) =>
      tx.query("UPDATE service_groups SET status='inactive' WHERE id=$1", [group]),
    )
    expect(await ids(teacher, 'service_groups')).toEqual([])
    await withTenant(w.db, admin, async (tx) => {
      await tx.query("UPDATE service_groups SET status='active' WHERE id=$1", [group])
      await tx.query("UPDATE education_services SET status='inactive' WHERE id=$1", [service])
    })
    expect(await ids(teacher, 'education_services')).toEqual([])
    expect(await ids(teacher, 'service_groups')).toEqual([])
    expect((await loadTenantContext(w.db, w.id.t1!))!.context.classIds).toEqual(teacher.classIds)
  })
  it('rejects cross-service/group/branch assignments, duplicates and incomplete snapshots atomically', async () => {
    await expect(append('t1', [{ serviceId: second, groupId: group }])).rejects.toMatchObject({
      code: '23514',
    })
    await expect(append('t1', [{ branchId: w.id.a2, groupId: group }])).rejects.toMatchObject({
      code: '23514',
    })
    await expect(append('t1', [{ groupId: group }, { groupId: group }])).rejects.toMatchObject({
      code: '23514',
    })
    await expect(append('t1', [], '1', 1)).rejects.toMatchObject({ code: '23514' })
    await append('t1', [{ groupId: group }])
    expect(await ids(await grant(), 'service_groups')).toEqual([group])
  })
  it('keeps snapshots private and denies parent and cross-tenant reads or self escalation', async () => {
    await append('t1', [{ groupId: group }])
    await grant()
    for (const key of ['m1', 'p1'])
      expect(
        await withTenant(
          w.db,
          await w.as(key),
          async (tx) => (await tx.query('SELECT * FROM staff_service_assignment_versions')).rows,
        ),
      ).toEqual([])
    const other = await w.as('bAdmin')
    expect(await ids(other, 'education_services')).toEqual([])
    await expect(
      withTenant(w.db, await w.as('t1'), (tx) => appendIn(tx, 't1', [], '2')),
    ).rejects.toMatchObject({ code: '42501' })
  })
  it('keeps the catalog location immutable, serializes revisions, and preserves original creation metadata', async () => {
    const before = await withTenant(
      w.db,
      admin,
      async (tx) => (await tx.query('SELECT * FROM service_groups WHERE id=$1', [group])).rows[0]!,
    )
    await expect(
      withTenant(w.db, admin, (tx) =>
        tx.query('UPDATE service_groups SET branch_id=$2 WHERE id=$1', [group, w.id.a2]),
      ),
    ).rejects.toMatchObject({ code: '23001' })
    await withTenant(w.db, admin, (tx) =>
      tx.query("UPDATE service_groups SET name='اسم جديد',revision=999 WHERE id=$1", [group]),
    )
    const after = await withTenant(
      w.db,
      admin,
      async (tx) => (await tx.query('SELECT * FROM service_groups WHERE id=$1', [group])).rows[0]!,
    )
    expect(String(after.revision)).toBe('2')
    expect(after.created_by).toEqual(before.created_by)
    expect(after.created_at).toEqual(before.created_at)
    await expect(
      withTenant(w.db, admin, (tx) => tx.query('DELETE FROM service_groups WHERE id=$1', [group])),
    ).rejects.toMatchObject({ code: '42501' })
  })
  it('prevents branch managers from granting or removing service overrides, including on themselves', async () => {
    const manager = await grant('m1')
    await expect(
      withTenant(w.db, manager, (tx) =>
        tx.query(
          "INSERT INTO user_permission_overrides(organization_id,user_id,permission,granted) VALUES($1,$2,'services',true)",
          [w.org.a, w.id.t1],
        ),
      ),
    ).rejects.toMatchObject({ code: '42501' })
    const deleted = await withTenant(w.db, manager, (tx) =>
      tx.query("DELETE FROM user_permission_overrides WHERE user_id=$1 AND permission='services'", [
        w.id.m1,
      ]),
    )
    expect(deleted.rowCount).toBe(0)
  })
})
