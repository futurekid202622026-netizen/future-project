/* eslint-disable no-restricted-syntax -- SQL fragments are fixed test literals, never request values. */
import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { withTenant, loadTenantContext, type TenantContext } from '../src'
import { buildWorld, insert, sqlState, type World } from './world'
let w: World
beforeEach(async () => {
  w = await buildWorld()
})
afterEach(async () => w.close())
async function staff(key: string, operations: string[], mode = 'classes') {
  await withTenant(w.db, await w.as('admin'), async (tx) => {
    w.id[key + 'Role'] = await insert(tx, 'organization_roles', {
      organization_id: w.org.a,
      name: key,
      scope_mode: mode,
      permissions: ['dashboard', 'timetable', 'timetable.read', ...operations],
    })
    w.id[key] = await insert(tx, 'users', {
      organization_id: w.org.a,
      role: 'custom_staff',
      custom_role_id: w.id[key + 'Role'],
      name: key,
      email: w.email(key).toLowerCase(),
    })
    await insert(tx, 'user_branches', {
      organization_id: w.org.a,
      user_id: w.id[key],
      branch_id: w.id.a1,
    })
    if (mode === 'classes')
      await tx.query(
        'INSERT INTO user_class_scopes(organization_id,user_id,branch_id,class_id) VALUES($1,$2,$3,$4)',
        [w.org.a, w.id[key], w.id.a1, w.id.c1],
      )
  })
  return w.as(key)
}
const draft = (ctx: TenantContext, cls = w.id.c1, branch = w.id.a1) =>
  withTenant(w.db, ctx, (tx) =>
    insert(tx, 'timetable_sessions', {
      organization_id: w.org.a,
      branch_id: branch,
      target_kind: 'class',
      class_id: cls,
      teacher_id: w.id.t1,
      title: 'مسودة مخولة',
      starts_at: '2030-01-07T07:00:00Z',
      ends_at: '2030-01-07T08:00:00Z',
    }),
  )
const update = (ctx: TenantContext, id: string, sql: string) =>
  withTenant(w.db, ctx, (tx) =>
    tx.query(`UPDATE timetable_sessions SET ${sql} WHERE id=$1 RETURNING id`, [id]),
  )
describe('explicit scoped timetable capabilities in SQL', () => {
  it('separates draft writing, publishing and cancellation, without opening private user records', async () => {
    const writer = await staff('writer', ['timetable.write']),
      approver = await staff('approver', ['timetable.publish']),
      cancel = await staff('cancel', ['timetable.cancel'])
    const id = await draft(writer)
    expect(await sqlState(update(writer, id, "status='scheduled'"))).toBe('42501')
    expect(await sqlState(draft(approver))).toBe('42501')
    expect(await sqlState(update(approver, id, "title='unauthorized edit'"))).toBe('42501')
    expect((await update(approver, id, "status='scheduled'")).rowCount).toBe(1)
    expect(await sqlState(update(writer, id, "title='cannot publish an edit'"))).toBe('42501')
    expect(await sqlState(update(approver, id, "status='cancelled'"))).toBe('42501')
    expect((await update(cancel, id, "status='cancelled'")).rowCount).toBe(1)
    const choices = await withTenant(w.db, writer, (tx) =>
      tx.query(
        "SELECT * FROM app.timetable_teacher_choices($1,$2,NULL,'2030-01-07','2030-01-07')",
        [w.id.a1, w.id.c1],
      ),
    )
    expect(choices.rows.map((x) => x.id)).toEqual([w.id.t1])
    const raw = await withTenant(w.db, writer, (tx) =>
      tx.query('SELECT id,email FROM users WHERE id=$1', [w.id.t1]),
    )
    expect(raw.rows).toEqual([])
  })
  it('limits reads, targets and writes to assigned classes and rejects forged widened scope', async () => {
    const ctx = await staff('scoped', ['timetable.write', 'timetable.publish', 'timetable.cancel'])
    const id = await draft(ctx)
    expect(await sqlState(draft(ctx, w.id.c2))).toBe('42501')
    expect(await sqlState(draft(ctx, w.id.c3, w.id.a2))).toBe('42501')
    const forged = {
      ...ctx,
      branchIds: [w.id.a1!, w.id.a2!],
      classIds: [w.id.c1!, w.id.c2!, w.id.c3!],
    }
    expect(await sqlState(draft(forged, w.id.c2))).toBe('42501')
    const targets = await withTenant(w.db, ctx, (tx) =>
      tx.query("SELECT * FROM app.timetable_targets($1,'class')", [w.id.a1]),
    )
    expect(targets.rows.map((x) => x.id)).toEqual([w.id.c1])
    await withTenant(w.db, await w.as('admin'), async (tx) => {
      await insert(tx, 'user_permission_overrides', {
        organization_id: w.org.a,
        user_id: w.id.scoped,
        permission: 'timetable.write',
        granted: false,
      })
    })
    expect(await sqlState(update(ctx, id, "title='stale write'"))).toBe('42501')
    expect((await update(ctx, id, "status='scheduled'")).rowCount).toBe(1)
  })
  it('rechecks live role grants and builtin overrides instead of trusting an old context', async () => {
    const ctx = await staff('revoked', ['timetable.write'])
    const id = await draft(ctx)
    await withTenant(w.db, await w.as('admin'), (tx) =>
      tx.query(
        "UPDATE organization_roles SET permissions=ARRAY['dashboard','timetable','timetable.read'] WHERE id=$1",
        [w.id.revokedRole],
      ),
    )
    expect((await update(ctx, id, "title='stale role'")).rowCount).toBe(0)
    const manager = await w.as('m1')
    expect(await sqlState(draft(manager))).toBe('42501')
    await withTenant(w.db, await w.as('admin'), (tx) =>
      insert(tx, 'user_permission_overrides', {
        organization_id: w.org.a,
        user_id: w.id.m1,
        permission: 'timetable.write',
        granted: true,
      }),
    )
    const managerWriter = (await loadTenantContext(w.db, w.id.m1!))!.context
    const owned = await draft(managerWriter)
    await withTenant(w.db, await w.as('admin'), (tx) =>
      tx.query(
        "UPDATE user_permission_overrides SET granted=false WHERE user_id=$1 AND permission='timetable.write'",
        [w.id.m1],
      ),
    )
    expect((await update(managerWriter, owned, "title='stale override'")).rowCount).toBe(0)
    expect(
      (
        await withTenant(w.db, await w.as('p1'), (tx) =>
          tx.query('SELECT id FROM timetable_sessions'),
        )
      ).rows,
    ).toEqual([])
  })
  it('lets an approver materialize a saved plan but rejects changing its saved definition', async () => {
    const writer = await staff('planWriter', ['timetable.write']),
      approver = await staff('planApprover', ['timetable.publish'])
    const slots = [
      {
        id: randomUUID(),
        weekday: 1,
        title: 'خطة معتمدة',
        teacherId: w.id.t1,
        startTime: '09:00',
        endTime: '10:00',
      },
    ]
    const plan = await withTenant(w.db, writer, (tx) =>
      insert(tx, 'timetable_plans', {
        organization_id: w.org.a,
        branch_id: w.id.a1,
        target_kind: 'class',
        class_id: w.id.c1,
        title: 'خطة للمراجعة',
        starts_on: '2030-01-05',
        ends_on: '2030-01-11',
        slots: JSON.stringify(slots),
      }),
    )
    expect(
      await sqlState(
        withTenant(w.db, writer, (tx) =>
          tx.query(
            "UPDATE timetable_plans SET status='active',last_preview_hash=$2,last_proposal_hash=$2 WHERE id=$1",
            [plan, 'a'.repeat(64)],
          ),
        ),
      ),
    ).toBe('42501')
    expect(
      await sqlState(
        withTenant(w.db, approver, (tx) =>
          tx.query(
            "UPDATE timetable_plans SET status='active',title='unauthorized',last_preview_hash=$2,last_proposal_hash=$2 WHERE id=$1",
            [plan, 'a'.repeat(64)],
          ),
        ),
      ),
    ).toBe('42501')
    await withTenant(w.db, approver, (tx) =>
      tx.query(
        "UPDATE timetable_plans SET status='active',last_preview_hash=$2,last_proposal_hash=$2 WHERE id=$1",
        [plan, 'a'.repeat(64)],
      ),
    )
    const id = await withTenant(w.db, approver, (tx) =>
      insert(tx, 'timetable_sessions', {
        organization_id: w.org.a,
        branch_id: w.id.a1,
        target_kind: 'class',
        class_id: w.id.c1,
        teacher_id: w.id.t1,
        title: slots[0]!.title,
        starts_at: '2030-01-07T07:00:00Z',
        ends_at: '2030-01-07T08:00:00Z',
        plan_id: plan,
        plan_slot_id: slots[0]!.id,
        plan_week_start: '2030-01-05',
        plan_generation: 2,
      }),
    )
    expect((await update(approver, id, "status='scheduled'")).rowCount).toBe(1)
  })
})
