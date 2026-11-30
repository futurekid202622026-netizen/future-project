import { beforeEach, afterEach, describe, expect, it } from 'vitest'
import { withTenant } from '../src'
import { buildWorld, insert, sqlState, adminCtx, type World } from './world'
let w: World
beforeEach(async () => {
  w = await buildWorld()
})
afterEach(async () => w.close())
const draft = async (extra: Record<string, unknown> = {}) =>
  withTenant(w.db, await w.as('admin'), (tx) =>
    insert(tx, 'announcements', {
      organization_id: w.org.a,
      branch_id: w.id.a1,
      target_kind: 'class',
      class_id: w.id.c1,
      audience: 'both',
      title: 'إعلان للفصل',
      body: 'نص الإعلان الخاص',
      ...extra,
    }),
  )
const publish = async (id: string) =>
  withTenant(w.db, await w.as('admin'), (tx) =>
    tx.query("UPDATE announcements SET status='published' WHERE id=$1", [id]),
  )
const dispatch = () =>
  withTenant(w.db, adminCtx(w.org.a), (tx) =>
    tx.query('SELECT app.dispatch_notification_events(100)'),
  )
const feed = async (who: string) =>
  withTenant(
    w.db,
    await w.as(who),
    async (tx) =>
      (
        await tx.query<{
          result: { items: { id: string; entityId: string }[]; unreadCount: number }
        }>("SELECT app.notification_inbox('list',NULL,'announcements') AS result")
      ).rows[0]!.result,
  )
const detail = async (who: string, id: string) =>
  withTenant(
    w.db,
    await w.as(who),
    async (tx) =>
      (
        await tx.query<{ result: Record<string, unknown> }>(
          "SELECT app.notification_inbox('announcement',$1) AS result",
          [id],
        )
      ).rows[0]!.result,
  )
describe('reviewed targeted announcement boundaries', () => {
  it('keeps drafts silent and private, publishes once to the real class and separates own detail links', async () => {
    const id = await draft()
    await dispatch()
    expect((await feed('p1')).items).toEqual([])
    expect(
      await withTenant(
        w.db,
        await w.as('p1'),
        async (tx) => (await tx.query('SELECT id FROM announcements')).rows,
      ),
    ).toEqual([])
    await publish(id)
    await dispatch()
    await dispatch()
    for (const who of ['admin', 'p1', 't1', 'm1']) expect((await feed(who)).items).toHaveLength(1)
    for (const who of ['p2', 'p3', 't1b', 't2', 'm2', 'acc1'])
      expect((await feed(who)).items).toEqual([])
    const item = (await feed('p1')).items[0]!
    expect(await detail('p1', item.id)).toMatchObject({
      announcementId: id,
      body: 'نص الإعلان الخاص',
      targetKind: 'class',
      targetName: 'KG1',
    })
    expect(await sqlState(detail('p2', item.id))).toBe('P0002')
    expect(await sqlState(detail('admin', item.id))).toBe('P0002')
    expect(
      await sqlState(
        withTenant(w.db, await w.as('admin'), (tx) =>
          tx.query("UPDATE announcements SET body='Changed' WHERE id=$1", [id]),
        ),
      ),
    ).toBe('23514')
  })
  it('uses explicit parent/staff audiences and branch membership without accepting forged branch claims', async () => {
    await publish(await draft({ target_kind: 'branch', class_id: null, audience: 'parents' }))
    await dispatch()
    expect((await feed('p1')).items).toHaveLength(1)
    expect((await feed('p2')).items).toHaveLength(1)
    for (const who of ['admin', 'm1', 't1', 'p3']) expect((await feed(who)).items).toEqual([])
    await publish(await draft({ target_kind: 'branch', class_id: null, audience: 'staff' }))
    await dispatch()
    for (const who of ['admin', 'm1', 't1', 'acc1']) expect((await feed(who)).items).toHaveLength(1)
    expect(
      await withTenant(
        w.db,
        { ...(await w.as('m2')), branchIds: [w.id.a1] },
        async (tx) =>
          (
            await tx.query<{ result: { items: unknown[] } }>(
              "SELECT app.notification_inbox('list',NULL,'announcements') AS result",
            )
          ).rows[0]!.result.items,
      ),
    ).toEqual([])
  })
  it('hides inbox, unread and detail after preference, family right and current staff assignment revocation', async () => {
    await publish(await draft())
    await dispatch()
    const p = (await feed('p1')).items[0]!,
      t = (await feed('t1')).items[0]!
    await withTenant(w.db, await w.as('p1'), (tx) =>
      insert(tx, 'notification_preferences', {
        organization_id: w.org.a,
        user_id: w.id.p1,
        announcements: false,
      }),
    )
    expect((await feed('p1')).unreadCount).toBe(0)
    expect(await sqlState(detail('p1', p.id))).toBe('P0002')
    await withTenant(w.db, await w.as('p1'), (tx) =>
      tx.query('UPDATE notification_preferences SET announcements=true'),
    )
    await withTenant(w.db, await w.as('admin'), async (tx) => {
      await tx.query(
        `INSERT INTO guardian_nursery_rights_versions(organization_id,student_id,guardian_id,revision,valid_from,education,attendance,meetings,pickup,finance,health,submit_work,reason,created_by) VALUES($1,$2,$3,1,app.organization_today(),false,true,true,false,false,false,false,'No education right',$4)`,
        [w.org.a, w.id.s1, w.id.g1, w.id.admin],
      )
      await tx.query(
        `INSERT INTO staff_nursery_assignment_versions(organization_id,user_id,revision,role,scope_mode,entry_count,reason,created_by) VALUES($1,$2,1,'teacher','classes',0,'End assignment',$3)`,
        [w.org.a, w.id.t1, w.id.admin],
      )
      await tx.query('DELETE FROM class_teachers WHERE user_id=$1', [w.id.t1])
      await tx.query('DELETE FROM user_branches WHERE user_id=$1', [w.id.t1])
    })
    expect((await feed('p1')).items).toEqual([])
    expect((await feed('t1')).items).toEqual([])
    expect(await sqlState(detail('t1', t.id))).toBe('P0002')
  })
  it('withdraws without a second event and hides deactivated targets immediately', async () => {
    const id = await draft()
    await publish(id)
    await dispatch()
    const item = (await feed('p1')).items[0]!
    await withTenant(w.db, await w.as('admin'), (tx) =>
      tx.query("UPDATE announcements SET status='withdrawn' WHERE id=$1", [id]),
    )
    await dispatch()
    expect((await feed('p1')).items).toEqual([])
    expect(await sqlState(detail('p1', item.id))).toBe('P0002')
    const other = await draft()
    await publish(other)
    await dispatch()
    await withTenant(w.db, await w.as('admin'), (tx) =>
      tx.query("UPDATE classes SET status='inactive' WHERE id=$1", [w.id.c1]),
    )
    expect((await feed('p1')).items).toEqual([])
    expect(
      await sqlState(draft({ target_kind: 'class', class_id: w.id.c2, branch_id: w.id.a2 })),
    ).toBe('23514')
  })
  it('rejects non-admin writes, fake actors, private helpers, wrong branch targets and transaction leaks', async () => {
    const id = await draft()
    expect(
      await withTenant(
        w.db,
        { ...(await w.as('t1')), role: 'super_admin' },
        async (tx) =>
          (
            await tx.query("UPDATE announcements SET status='published' WHERE id=$1 RETURNING id", [
              id,
            ])
          ).rows,
      ),
    ).toEqual([])
    expect(
      await sqlState(
        withTenant(w.db, { ...(await w.as('t1')), role: 'super_admin' }, (tx) =>
          insert(tx, 'announcements', {
            organization_id: w.org.a,
            branch_id: w.id.a1,
            target_kind: 'branch',
            audience: 'staff',
            title: 'Forged',
            body: 'Blocked',
          }),
        ),
      ),
    ).toBe('42501')
    expect(
      await sqlState(
        withTenant(w.db, await w.as('p1'), (tx) =>
          tx.query(
            'SELECT app.notification_announcement_access(app.user_id(),a) FROM announcements a',
          ),
        ),
      ),
    ).toBe('42501')
    expect(await sqlState(draft({ branch_id: w.id.a2 }))).toBe('23514')
    await expect(
      withTenant(w.db, await w.as('admin'), async (tx) => {
        await tx.query("UPDATE announcements SET status='published' WHERE id=$1", [id])
        throw new Error('rollback')
      }),
    ).rejects.toThrow('rollback')
    await dispatch()
    expect((await feed('p1')).items).toEqual([])
    expect(
      await withTenant(
        w.db,
        adminCtx(w.org.b),
        async (tx) => (await tx.query('SELECT id FROM announcements WHERE id=$1', [id])).rows,
      ),
    ).toEqual([])
  })
})
