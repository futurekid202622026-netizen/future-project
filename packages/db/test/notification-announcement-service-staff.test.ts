import { it, expect } from 'vitest'
import { withTenant } from '../src'
import { buildWorld, insert, adminCtx } from './world'
it('requires explicit current service capability and assignment for group staff notices', async () => {
  const w = await buildWorld()
  try {
    const admin = await w.as('admin')
    let group: string, service: string, id: string
    await withTenant(w.db, admin, async (tx) => {
      service = await insert(tx, 'education_services', {
        organization_id: w.org.a,
        name: 'Announcement service',
      })
      group = await insert(tx, 'service_groups', {
        organization_id: w.org.a,
        service_id: service,
        branch_id: w.id.a1,
        name: 'Announcement group',
        delivery_mode: 'online',
      })
      id = await insert(tx, 'announcements', {
        organization_id: w.org.a,
        branch_id: w.id.a1,
        target_kind: 'group',
        group_id: group,
        audience: 'staff',
        title: 'Staff group notice',
        body: 'Group instructions',
      })
      for (const permission of ['services', 'services.read'])
        await insert(tx, 'user_permission_overrides', {
          organization_id: w.org.a,
          user_id: w.id.t1,
          permission,
          granted: true,
        })
      await tx.query(
        `INSERT INTO staff_service_assignment_versions(organization_id,user_id,revision,role,scope_mode,entry_count,reason) VALUES($1,$2,1,'teacher','classes',1,'Explicit group scope')`,
        [w.org.a, w.id.t1],
      )
      await tx.query(
        `INSERT INTO staff_service_assignment_entries(organization_id,user_id,revision,entry_index,service_id,branch_id,group_id,valid_from) VALUES($1,$2,1,0,$3,$4,$5,app.organization_today())`,
        [w.org.a, w.id.t1, service, w.id.a1, group],
      )
      await tx.query("UPDATE announcements SET status='published' WHERE id=$1", [id])
    })
    await withTenant(w.db, adminCtx(w.org.a), (tx) =>
      tx.query('SELECT app.dispatch_notification_events(100)'),
    )
    const feed = async (who: string) =>
      withTenant(
        w.db,
        await w.as(who),
        async (tx) =>
          (
            await tx.query<{ result: { items: unknown[] } }>(
              "SELECT app.notification_inbox('list',NULL,'announcements') AS result",
            )
          ).rows[0]!.result.items,
      )
    expect(await feed('t1')).toHaveLength(1)
    expect(await feed('m1')).toEqual([])
    expect(await feed('t1b')).toEqual([])
    await withTenant(w.db, admin, (tx) =>
      tx.query(
        "UPDATE user_permission_overrides SET granted=false WHERE user_id=$1 AND permission='services.read'",
        [w.id.t1],
      ),
    )
    expect(await feed('t1')).toEqual([])
    await withTenant(w.db, admin, async (tx) => {
      await tx.query(
        "UPDATE user_permission_overrides SET granted=true WHERE user_id=$1 AND permission='services.read'",
        [w.id.t1],
      )
      await tx.query(
        `INSERT INTO staff_service_assignment_versions(organization_id,user_id,revision,role,scope_mode,entry_count,reason) VALUES($1,$2,2,'teacher','classes',0,'End service scope')`,
        [w.org.a, w.id.t1],
      )
    })
    expect(await feed('t1')).toEqual([])
    await withTenant(w.db, admin, async (tx) => {
      const customRole = await insert(tx, 'organization_roles', {
        organization_id: w.org.a,
        name: 'إعلانات خدمة مخصصة',
        permissions: ['services', 'services.read'],
        scope_mode: 'classes',
      })
      w.id.courseCustom = await insert(tx, 'users', {
        organization_id: w.org.a,
        role: 'custom_staff',
        custom_role_id: customRole,
        name: 'موظف خدمة مخصص',
        email: w.email('coursecustom'),
      })
      await tx.query(
        `INSERT INTO staff_service_assignment_versions(organization_id,user_id,revision,role,custom_role_id,scope_mode,entry_count,reason) VALUES($1,$2,1,'custom_staff',$3,'classes',1,'Explicit custom service scope')`,
        [w.org.a, w.id.courseCustom, customRole],
      )
      await tx.query(
        `INSERT INTO staff_service_assignment_entries(organization_id,user_id,revision,entry_index,service_id,branch_id,group_id,valid_from) VALUES($1,$2,1,0,$3,$4,$5,app.organization_today())`,
        [w.org.a, w.id.courseCustom, service!, w.id.a1, group!],
      )
      const notice = await insert(tx, 'announcements', {
        organization_id: w.org.a,
        branch_id: w.id.a1,
        target_kind: 'group',
        group_id: group!,
        audience: 'staff',
        title: 'Custom service notice',
        body: 'Custom role service capabilities and dated group scope',
      })
      await tx.query("UPDATE announcements SET status='published' WHERE id=$1", [notice])
    })
    await withTenant(w.db, adminCtx(w.org.a), (tx) =>
      tx.query('SELECT app.dispatch_notification_events(100)'),
    )
    expect(await feed('courseCustom')).toHaveLength(1)
    await withTenant(w.db, admin, (tx) =>
      insert(tx, 'user_permission_overrides', {
        organization_id: w.org.a,
        user_id: w.id.courseCustom,
        permission: 'services.read',
        granted: false,
      }),
    )
    expect(await feed('courseCustom')).toEqual([])
  } finally {
    await w.close()
  }
})
