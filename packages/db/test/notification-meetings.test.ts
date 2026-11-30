import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { withTenant } from '../src'
import { adminCtx, buildWorld, insert, sqlState, type World } from './world'
let w: World
beforeEach(async () => {
  w = await buildWorld()
})
afterEach(async () => w.close())
const dispatch = () =>
  withTenant(w.db, adminCtx(w.org.a), (tx) =>
    tx.query('SELECT app.dispatch_notification_events(200)'),
  )
const meeting = (extra = {}) =>
  withTenant(w.db, adminCtx(w.org.a), (tx) =>
    insert(tx, 'meetings', {
      organization_id: w.org.a,
      branch_id: w.id.a1,
      title: 'Upcoming branch meeting',
      audience: 'both',
      starts_at: new Date(Date.now() + 172800000),
      meeting_url: 'https://example.test/private-room',
      notes: 'Details visible only to invitees',
      ...extra,
    }),
  )
const feed = async (who: string) =>
  withTenant(
    w.db,
    await w.as(who),
    async (tx) =>
      (
        await tx.query<{
          result: { items: { id: string; entityId: string; kind: string }[]; unreadCount: number }
        }>("SELECT app.notification_inbox('list',NULL,'meetings') AS result")
      ).rows[0]!.result,
  )
const detail = async (who: string, id: string) =>
  withTenant(
    w.db,
    await w.as(who),
    async (tx) =>
      (
        await tx.query<{ result: Record<string, unknown> }>(
          "SELECT app.notification_inbox('meeting',$1) AS result",
          [id],
        )
      ).rows[0]!.result,
  )
const edit = (id: string, sql: string, values: unknown[] = []) =>
  withTenant(w.db, adminCtx(w.org.a), (tx) =>
    // eslint-disable-next-line no-restricted-syntax -- fixed SQL fragments below are test literals, never caller input
    tx.query(`UPDATE meetings SET ${sql} WHERE id=$1`, [id, ...values]),
  )

describe('meeting event and access boundaries', () => {
  it('sends a single near-start reminder to the current audience and invalidates it on rescheduling', async () => {
    const startsAt = new Date(Date.now() + 30 * 60_000)
    const id = await meeting({ audience: 'parents', starts_at: startsAt })
    const reminders = async (who: string) =>
      (await feed(who)).items.filter((item) => item.kind === 'meeting_reminder')
    await dispatch()
    expect(await reminders('p1')).toEqual([])
    await withTenant(w.db, await w.as('admin'), (tx) =>
      insert(tx, 'organization_notification_settings', {
        organization_id: w.org.a,
        meeting_reminders: true,
        meeting_hours: 1,
        send_hour: 23,
      }),
    )
    await dispatch()
    await dispatch()
    const [first] = await reminders('p1')
    expect(await reminders('p1')).toEqual([
      expect.objectContaining({ id: first!.id, entityId: id }),
    ])
    expect(await reminders('p3')).toEqual([])
    expect(await reminders('t1')).toEqual([])
    expect(await detail('p1', first!.id)).toMatchObject({ status: 'scheduled' })

    await edit(id, "starts_at=starts_at+interval '3 hours'")
    await dispatch()
    expect(await reminders('p1')).toEqual([])
    expect(await sqlState(detail('p1', first!.id))).toBe('P0002')
    await edit(id, 'starts_at=$2', [startsAt])
    await dispatch()
    const [current] = await reminders('p1')
    expect(current!.id).not.toBe(first!.id)
    await edit(id, 'deleted_at=now()')
    await dispatch()
    expect(await reminders('p1')).toEqual([])
    expect(await sqlState(detail('p1', current!.id))).toBe('P0002')
  })
  it('delivers once per user to the actual branch audience and responsible managers only', async () => {
    const id = await meeting({ audience: 'parents' })
    await dispatch()
    await dispatch()
    for (const who of ['admin', 'm1', 'p1', 'p2']) expect((await feed(who)).items).toHaveLength(1)
    for (const who of ['m2', 't1', 't2', 'p3', 'acc1']) expect((await feed(who)).items).toEqual([])
    const item = (await feed('p1')).items[0]!
    expect(item.entityId).toBe(id)
    expect(await detail('p1', item.id)).toMatchObject({
      title: 'Upcoming branch meeting',
      status: 'scheduled',
      meetingUrl: 'https://example.test/private-room',
    })
    expect(await sqlState(detail('p3', item.id))).toBe('P0002')
    expect(await sqlState(detail('admin', item.id))).toBe('P0002')
  })
  it('supersedes obsolete occurrences through A-to-B-to-A edits and closes cancelled joining details', async () => {
    const id = await meeting()
    await dispatch()
    const original = (await feed('p1')).items[0]!
    await edit(id, "title='Changed time and room',starts_at=starts_at+interval '1 hour'")
    await dispatch()
    const changed = (await feed('p1')).items[0]!
    expect(changed.kind).toBe('meeting_changed')
    expect(await sqlState(detail('p1', original.id))).toBe('P0002')
    await edit(id, "title='Upcoming branch meeting',starts_at=starts_at-interval '1 hour'")
    await dispatch()
    expect((await feed('p1')).items).toHaveLength(1)
    expect(await sqlState(detail('p1', original.id))).toBe('P0002')
    expect(await sqlState(detail('p1', changed.id))).toBe('P0002')
    await edit(id, 'deleted_at=now()')
    await dispatch()
    await dispatch()
    const cancelled = (await feed('p1')).items[0]!
    expect(cancelled.kind).toBe('meeting_cancelled')
    expect(await detail('p1', cancelled.id)).toMatchObject({
      status: 'cancelled',
      meetingUrl: null,
      notes: '',
    })
    expect((await feed('p1')).items).toHaveLength(1)
    expect(
      await withTenant(
        w.db,
        await w.as('p1'),
        async (tx) => (await tx.query('SELECT id FROM meetings WHERE id=$1', [id])).rows,
      ),
    ).toEqual([])
  })
  it('does not create duplicates for unchanged saves or note-only edits and never backfills past meetings', async () => {
    const id = await meeting()
    await dispatch()
    const first = (await feed('p1')).items[0]!
    await edit(id, 'title=title')
    await edit(id, "notes='Updated current details'")
    await meeting({ starts_at: new Date(Date.now() - 86400000) })
    await dispatch()
    expect((await feed('p1')).items.map((n) => n.id)).toEqual([first.id])
    expect((await detail('p1', first.id)).notes).toBe('Updated current details')
  })
  it('honours current family meeting rights, opt-out, audience changes and a withdrawn child', async () => {
    const id = await meeting()
    await dispatch()
    const item = (await feed('p1')).items[0]!
    await withTenant(w.db, await w.as('p1'), (tx) =>
      insert(tx, 'notification_preferences', {
        organization_id: w.org.a,
        user_id: w.id.p1,
        meetings: false,
      }),
    )
    expect((await feed('p1')).items).toEqual([])
    expect(await sqlState(detail('p1', item.id))).toBe('P0002')
    await withTenant(w.db, await w.as('p1'), (tx) =>
      tx.query('UPDATE notification_preferences SET meetings=true'),
    )
    await withTenant(w.db, await w.as('admin'), (tx) =>
      tx.query(
        `INSERT INTO guardian_nursery_rights_versions(organization_id,student_id,guardian_id,revision,valid_from,education,attendance,meetings,pickup,finance,health,submit_work,reason,created_by)
      VALUES($1,$2,$3,1,app.organization_today(),true,true,false,false,false,false,false,'No meeting right',$4)`,
        [w.org.a, w.id.s1, w.id.g1, w.id.admin],
      ),
    )
    expect((await feed('p1')).items).toEqual([])
    await withTenant(w.db, adminCtx(w.org.a), (tx) =>
      tx.query(
        "UPDATE students SET status='withdrawn',withdrawn_on=app.organization_today() WHERE id=$1",
        [w.id.s2],
      ),
    )
    expect((await feed('p2')).items).toEqual([])
    await edit(id, "audience='teachers'")
    await dispatch()
    expect((await feed('p2')).items).toEqual([])
    expect((await feed('t1')).items).toHaveLength(1)
  })
  it('rechecks actual staff scope and denials instead of trusting cached or forged branch claims', async () => {
    await meeting()
    await dispatch()
    const item = (await feed('t1')).items[0]!
    await withTenant(w.db, await w.as('admin'), (tx) =>
      insert(tx, 'user_permission_overrides', {
        organization_id: w.org.a,
        user_id: w.id.t1,
        permission: 'meetings.read',
        granted: false,
      }),
    )
    expect((await feed('t1')).items).toEqual([])
    expect(await sqlState(detail('t1', item.id))).toBe('P0002')
    await withTenant(w.db, await w.as('admin'), async (tx) => {
      await tx.query(
        `INSERT INTO staff_nursery_assignment_versions(organization_id,user_id,revision,role,scope_mode,entry_count,reason,created_by) VALUES($1,$2,1,'branch_manager','branches',0,'End branch assignment',$3)`,
        [w.org.a, w.id.m1, w.id.admin],
      )
      await tx.query('DELETE FROM user_branches WHERE user_id=$1', [w.id.m1])
    })
    expect((await feed('m1')).items).toEqual([])
    expect(
      await withTenant(
        w.db,
        { ...(await w.as('m2')), branchIds: [w.id.a1] },
        async (tx) =>
          (
            await tx.query<{ result: { items: unknown[] } }>(
              "SELECT app.notification_inbox('list',NULL,'meetings') AS result",
            )
          ).rows[0]!.result.items,
      ),
    ).toEqual([])
  })
  it('enforces active custom branch roles and expiring dated assignments', async () => {
    let roleId = '',
      userId = ''
    await withTenant(w.db, await w.as('admin'), async (tx) => {
      roleId = await insert(tx, 'organization_roles', {
        organization_id: w.org.a,
        name: 'Meeting coordinator',
        scope_mode: 'branches',
        permissions: ['dashboard', 'meetings', 'meetings.read'],
      })
      userId = await insert(tx, 'users', {
        organization_id: w.org.a,
        role: 'custom_staff',
        custom_role_id: roleId,
        name: 'Meeting coordinator',
        email: `meeting-${crypto.randomUUID()}@example.test`,
      })
      await insert(tx, 'user_branches', {
        organization_id: w.org.a,
        user_id: userId,
        branch_id: w.id.a1,
      })
    })
    w.id.coordinator = userId
    await meeting()
    await dispatch()
    expect((await feed('coordinator')).items).toHaveLength(1)
    await withTenant(w.db, await w.as('admin'), (tx) =>
      tx.query("UPDATE organization_roles SET status='inactive' WHERE id=$1", [roleId]),
    )
    expect((await feed('coordinator')).items).toEqual([])
    await withTenant(w.db, await w.as('admin'), async (tx) => {
      await tx.query(
        `INSERT INTO staff_nursery_assignment_versions(organization_id,user_id,revision,role,scope_mode,entry_count,reason,created_by) VALUES($1,$2,1,'teacher','classes',1,'Expired teaching assignment',$3)`,
        [w.org.a, w.id.t1, w.id.admin],
      )
      await tx.query(
        `INSERT INTO staff_nursery_assignment_entries(organization_id,user_id,revision,entry_index,branch_id,class_id,valid_from,valid_until) VALUES($1,$2,1,0,$3,$4,app.organization_today()-10,app.organization_today()-1)`,
        [w.org.a, w.id.t1, w.id.a1, w.id.c1],
      )
    })
    expect((await feed('t1')).items).toEqual([])
  })
  it('keeps private resolvers inaccessible and rolls source and outbox back together', async () => {
    expect(
      await sqlState(
        withTenant(w.db, await w.as('p1'), (tx) =>
          tx.query("SELECT app.notification_meeting_access($1,$2,'both')", [w.id.p1, w.id.a1]),
        ),
      ),
    ).toBe('42501')
    await expect(
      withTenant(w.db, adminCtx(w.org.a), async (tx) => {
        await insert(tx, 'meetings', {
          organization_id: w.org.a,
          branch_id: w.id.a1,
          title: 'Rolled back',
          starts_at: new Date(Date.now() + 172800000),
        })
        throw Error('abort meeting transaction')
      }),
    ).rejects.toThrow('abort meeting transaction')
    await dispatch()
    expect((await feed('p1')).items).toEqual([])
    expect(
      await sqlState(
        withTenant(w.db, { ...(await w.as('p1')), orgId: w.org.b }, (tx) =>
          tx.query('SELECT app.notification_inbox()'),
        ),
      ),
    ).toBe('42501')
  })
})
