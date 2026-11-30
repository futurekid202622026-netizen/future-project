import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { withTenant, type TenantContext } from '../src'
import { buildWorld, type World } from './world'
let w: World, admin: TenantContext
beforeEach(async () => {
  w = await buildWorld()
  admin = await w.as('admin')
  await withTenant(w.db, admin, async (tx) => {
    for (const permission of ['supervision', 'supervision.read'])
      await tx.query(
        'INSERT INTO user_permission_overrides(organization_id,user_id,permission,granted) VALUES($1,$2,$3,true)',
        [w.org.a, w.id.m1, permission],
      )
  })
})
afterEach(async () => w.close())
async function snapshot(revision = 1, count = 1) {
  return withTenant(w.db, admin, async (tx) => {
    await tx.query(
      `INSERT INTO supervision_assignment_versions(organization_id,user_id,revision,role,custom_role_id,scope_mode,entry_count,reason,created_by) VALUES($1,$2,$3,'branch_manager',NULL,'branches',$4,'قرار تكليف',$5)`,
      [w.org.a, w.id.m1, revision, count, w.id.admin],
    )
    if (count === 1)
      await tx.query(
        `INSERT INTO supervision_assignment_entries(organization_id,user_id,revision,entry_index,domain,branch_id,class_id,teacher_id,valid_from,created_by) VALUES($1,$2,$3,1,'nursery',$4,$5,$6,app.organization_today(),$7)`,
        [w.org.a, w.id.m1, revision, w.id.a1, w.id.c1, w.id.t1, w.id.admin],
      )
  })
}
describe('supervision database boundaries', () => {
  it('lets only the assigned reader or administrator read metadata', async () => {
    await snapshot()
    await withTenant(w.db, await w.as('m1'), async (tx) => {
      const rows = (
        await tx.query('SELECT scope_name,teacher_name FROM supervision_assignment_entries')
      ).rows
      expect(rows).toEqual([{ scope_name: 'KG1', teacher_name: 'المعلمة سارة' }])
    })
    for (const key of ['m2', 't1', 'acc1', 'p1', 'bAdmin'])
      await withTenant(w.db, await w.as(key), async (tx) => {
        expect((await tx.query('SELECT * FROM supervision_assignment_versions')).rows).toHaveLength(
          0,
        )
        expect((await tx.query('SELECT * FROM supervision_assignment_entries')).rows).toHaveLength(
          0,
        )
      })
  })
  it('revokes even a stale context immediately when its explicit grant is removed', async () => {
    await snapshot()
    const stale = await w.as('m1')
    await withTenant(w.db, admin, (tx) =>
      tx.query(
        "UPDATE user_permission_overrides SET granted=false WHERE user_id=$1 AND permission='supervision.read'",
        [w.id.m1],
      ),
    )
    await withTenant(w.db, stale, async (tx) =>
      expect((await tx.query('SELECT * FROM supervision_assignment_entries')).rows).toHaveLength(0),
    )
  })
  it('keeps versions immutable and prevents incomplete or skipped snapshots', async () => {
    await snapshot()
    await expect(snapshot(3)).rejects.toThrow()
    await expect(snapshot(2, 2)).rejects.toThrow('supervision snapshot is incomplete')
    await expect(
      withTenant(w.db, admin, (tx) =>
        tx.query('UPDATE supervision_assignment_versions SET entry_count=0'),
      ),
    ).rejects.toThrow()
    await expect(
      withTenant(w.db, admin, (tx) => tx.query('DELETE FROM supervision_assignment_entries')),
    ).rejects.toThrow()
  })
  it('prevents a manager from granting or removing the new capability', async () => {
    await expect(
      withTenant(w.db, await w.as('m1'), (tx) =>
        tx.query(
          "UPDATE user_permission_overrides SET granted=false WHERE user_id=$1 AND permission='supervision.read'",
          [w.id.m1],
        ),
      ).then((r) => {
        if (r.rowCount === 0) throw new Error('filtered')
      }),
    ).rejects.toThrow()
  })
  it('checks branch identity and derives immutable scope labels from trusted records', async () => {
    await expect(
      withTenant(w.db, admin, async (tx) => {
        await tx.query(
          `INSERT INTO supervision_assignment_versions(organization_id,user_id,revision,role,scope_mode,entry_count,reason,created_by) VALUES($1,$2,1,'branch_manager','branches',1,'خطأ',$3)`,
          [w.org.a, w.id.m1, w.id.admin],
        )
        await tx.query(
          `INSERT INTO supervision_assignment_entries(organization_id,user_id,revision,entry_index,domain,branch_id,class_id,valid_from,branch_name,scope_name,created_by) VALUES($1,$2,1,1,'nursery',$3,$4,app.organization_today(),'اسم مزور','اسم مزور',$5)`,
          [w.org.a, w.id.m1, w.id.a2, w.id.c1, w.id.admin],
        )
      }),
    ).rejects.toThrow('supervision requires an active class in its branch')
    await snapshot()
    await withTenant(w.db, admin, async (tx) =>
      expect(
        (await tx.query('SELECT branch_name,scope_name FROM supervision_assignment_entries'))
          .rows[0],
      ).toEqual({ branch_name: 'فرع المعادي', scope_name: 'KG1' }),
    )
  })
})
