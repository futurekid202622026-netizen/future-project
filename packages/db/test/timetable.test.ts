import { beforeEach, afterEach, describe, it, expect } from 'vitest'
import { withTenant } from '../src'
import { buildWorld, insert, sqlState, adminCtx, type World } from './world'
let w: World
beforeEach(async () => {
  w = await buildWorld()
})
afterEach(async () => w.close())
const start = () => new Date(Date.now() + 86400000)
const draft = async (extra: Record<string, unknown> = {}) =>
  withTenant(w.db, await w.as('admin'), (tx) =>
    insert(tx, 'timetable_sessions', {
      organization_id: w.org.a,
      branch_id: w.id.a1,
      target_kind: 'class',
      class_id: w.id.c1,
      teacher_id: w.id.t1,
      title: 'حصة الغد',
      starts_at: start(),
      ends_at: new Date(start().getTime() + 3600000),
      ...extra,
    }),
  )
const update = async (id: string, sql: string, values: unknown[] = []) =>
  withTenant(w.db, await w.as('admin'), (tx) => tx.query(sql, [id, ...values]))
const publish = (id: string) =>
  update(id, "UPDATE timetable_sessions SET status='scheduled' WHERE id=$1")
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
        await tx.query<{ result: { items: { id: string; kind: string }[]; unreadCount: number } }>(
          "SELECT app.notification_inbox('list',NULL,'timetable') AS result",
        )
      ).rows[0]!.result,
  )
const detail = async (who: string, id: string) =>
  withTenant(
    w.db,
    await w.as(who),
    async (tx) =>
      (
        await tx.query<{ result: Record<string, unknown> }>(
          "SELECT app.notification_inbox('session',$1) AS result",
          [id],
        )
      ).rows[0]!.result,
  )
describe('reviewed dated timetable sessions', () => {
  it('reminds the assigned teacher and entitled family, then drops obsolete reminders on reassignment or cancellation', async () => {
    const startsAt = new Date(Date.now() + 30 * 60_000)
    const id = await draft({
      starts_at: startsAt,
      ends_at: new Date(startsAt.getTime() + 60 * 60_000),
    })
    const reminders = async (who: string) =>
      (await feed(who)).items.filter((item) => item.kind === 'session_reminder')
    await withTenant(w.db, await w.as('admin'), async (tx) => {
      await insert(tx, 'organization_notification_settings', {
        organization_id: w.org.a,
        session_reminders: true,
        session_hours: 1,
      })
      await insert(tx, 'class_teachers', {
        organization_id: w.org.a,
        class_id: w.id.c1,
        user_id: w.id.t1b,
      })
    })
    await dispatch()
    expect(await reminders('p1')).toEqual([])
    await publish(id)
    await dispatch()
    await dispatch()
    const [first] = await reminders('t1')
    expect(await reminders('t1')).toEqual([expect.objectContaining({ id: first!.id })])
    expect(await reminders('p1')).toHaveLength(1)
    for (const who of ['t1b', 'p2', 'm1']) expect(await reminders(who)).toEqual([])

    await update(id, 'UPDATE timetable_sessions SET teacher_id=$2 WHERE id=$1', [w.id.t1b])
    await dispatch()
    expect(await reminders('t1')).toEqual([])
    expect(await sqlState(detail('t1', first!.id))).toBe('P0002')
    const [current] = await reminders('t1b')
    expect(await detail('t1b', current!.id)).toMatchObject({ id, status: 'scheduled' })
    await update(id, "UPDATE timetable_sessions SET status='cancelled' WHERE id=$1")
    await dispatch()
    expect(await reminders('p1')).toEqual([])
    expect(await sqlState(detail('t1b', current!.id))).toBe('P0002')
  })
  it('keeps drafts silent, publishes once, checks own links and current class rights', async () => {
    const id = await draft()
    await dispatch()
    expect((await feed('p1')).items).toEqual([])
    await publish(id)
    await dispatch()
    await dispatch()
    const item = (await feed('p1')).items[0]!
    expect(item.kind).toBe('session_scheduled')
    expect(await detail('p1', item.id)).toMatchObject({
      id,
      title: 'حصة الغد',
      status: 'scheduled',
      targetKind: 'class',
      teacherName: 'المعلمة سارة',
    })
    for (const who of ['p2', 'p3', 'm2', 't2', 't1b', 'acc1'])
      expect((await feed(who)).items).toEqual([])
    expect(await sqlState(detail('p2', item.id))).toBe('P0002')
    expect(
      await withTenant(
        w.db,
        await w.as('p1'),
        async (tx) => (await tx.query('SELECT id FROM timetable_sessions')).rows,
      ),
    ).toEqual([])
    await withTenant(w.db, await w.as('p1'), (tx) =>
      insert(tx, 'notification_preferences', {
        organization_id: w.org.a,
        user_id: w.id.p1,
        timetable: false,
      }),
    )
    expect(await sqlState(detail('p1', item.id))).toBe('P0002')
  })
  it('preserves the prior time, supersedes old notices through A-B-A changes and explicit cancellation', async () => {
    const id = await draft()
    await publish(id)
    await dispatch()
    const original = (await feed('p1')).items[0]!
    await update(
      id,
      "UPDATE timetable_sessions SET starts_at=starts_at+interval '2 hours',ends_at=ends_at+interval '2 hours' WHERE id=$1",
    )
    await dispatch()
    const changed = (await feed('p1')).items[0]!
    expect(changed.kind).toBe('session_changed')
    expect(await sqlState(detail('p1', original.id))).toBe('P0002')
    expect((await detail('p1', changed.id)).previousStartsAt).not.toBeNull()
    await update(
      id,
      "UPDATE timetable_sessions SET starts_at=starts_at-interval '2 hours',ends_at=ends_at-interval '2 hours' WHERE id=$1",
    )
    await dispatch()
    expect(await sqlState(detail('p1', changed.id))).toBe('P0002')
    const current = (await feed('p1')).items[0]!
    await update(id, 'UPDATE timetable_sessions SET title=title WHERE id=$1')
    await dispatch()
    expect((await feed('p1')).items[0]!.id).toBe(current.id)
    await update(id, "UPDATE timetable_sessions SET status='cancelled' WHERE id=$1")
    await dispatch()
    expect((await feed('p1')).items).toHaveLength(1)
    expect((await feed('p1')).items[0]!.kind).toBe('session_cancelled')
    expect(await sqlState(detail('p1', current.id))).toBe('P0002')
    expect(
      await withTenant(
        w.db,
        await w.as('admin'),
        async (tx) =>
          (await tx.query('SELECT id FROM timetable_session_history WHERE session_id=$1', [id]))
            .rows.length,
      ),
    ).toBe(5)
  })
  it('rejects teacher/target overlap, allows adjacent slots and rolls back failed changes', async () => {
    const first = await draft({
      starts_at: '2030-01-01T08:00:00Z',
      ends_at: '2030-01-01T09:00:00Z',
    })
    await publish(first)
    const conflict = await draft({
      starts_at: '2030-01-01T08:30:00Z',
      ends_at: '2030-01-01T09:30:00Z',
    })
    expect(await sqlState(publish(conflict))).toBe('23514')
    const adjacent = await draft({
      starts_at: '2030-01-01T09:00:00Z',
      ends_at: '2030-01-01T10:00:00Z',
    })
    await publish(adjacent)
    await expect(
      withTenant(w.db, await w.as('admin'), async (tx) => {
        await tx.query("UPDATE timetable_sessions SET title='Rolled back' WHERE id=$1", [first])
        throw new Error('rollback')
      }),
    ).rejects.toThrow('rollback')
    await dispatch()
    expect((await feed('p1')).items).toHaveLength(2)
  })
  it('rechecks teacher scopes and date windows, forbids forged writers and closed targets', async () => {
    expect(await sqlState(draft({ teacher_id: w.id.t2 }))).toBe('23514')
    expect(await sqlState(draft({ branch_id: w.id.a2 }))).toBe('23514')
    const id = await draft()
    await withTenant(w.db, await w.as('admin'), async (tx) => {
      await tx.query(
        `INSERT INTO staff_nursery_assignment_versions(organization_id,user_id,revision,role,scope_mode,entry_count,reason,created_by) VALUES($1,$2,1,'teacher','classes',0,'End teaching scope',$3)`,
        [w.org.a, w.id.t1, w.id.admin],
      )
      await tx.query('DELETE FROM class_teachers WHERE user_id=$1', [w.id.t1])
      await tx.query('DELETE FROM user_branches WHERE user_id=$1', [w.id.t1])
    })
    expect(await sqlState(publish(id))).toBe('23514')
    expect(
      await withTenant(
        w.db,
        { ...(await w.as('t2')), role: 'super_admin' },
        async (tx) =>
          (
            await tx.query(
              "UPDATE timetable_sessions SET status='scheduled' WHERE id=$1 RETURNING id",
              [id],
            )
          ).rows,
      ),
    ).toEqual([])
    expect(
      await sqlState(
        withTenant(w.db, await w.as('p1'), (tx) =>
          tx.query(
            'SELECT app.notification_timetable_access(app.user_id(),s) FROM timetable_sessions s',
          ),
        ),
      ),
    ).toBe('42501')
    expect(
      await sqlState(
        withTenant(w.db, await w.as('p1'), (tx) =>
          tx.query(
            'SELECT app.timetable_teacher_eligible($1,$2,$3,NULL,app.organization_today(),app.organization_today())',
            [w.id.t1, w.id.a1, w.id.c1],
          ),
        ),
      ),
    ).toBe('42501')
  })
  it('uses bounded week projections and hides sessions after child withdrawal', async () => {
    const id = await draft()
    await publish(id)
    const list = async () =>
      withTenant(
        w.db,
        await w.as('p1'),
        async (tx) =>
          (
            await tx.query<{ result: { items: { id: string }[] } }>(
              "SELECT app.notification_inbox('timetable') AS result",
            )
          ).rows[0]!.result.items,
      )
    expect((await list()).map((i) => i.id)).toContain(id)
    await withTenant(w.db, await w.as('admin'), (tx) =>
      tx.query(
        "UPDATE students SET status='withdrawn',withdrawn_on=app.organization_today() WHERE id=$1",
        [w.id.s1],
      ),
    )
    expect(await list()).toEqual([])
  })
})
