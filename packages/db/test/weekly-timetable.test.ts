import { randomUUID } from 'node:crypto'
import { beforeEach, afterEach, describe, it, expect } from 'vitest'
import { withTenant } from '../src'
import { buildWorld, insert, sqlState, adminCtx, type World } from './world'
let w: World
beforeEach(async () => {
  w = await buildWorld()
})
afterEach(async () => w.close())
const query = async (sql: string, values: unknown[] = []) =>
  withTenant(w.db, await w.as('admin'), (tx) => tx.query(sql, values))
const slot = () => ({
  id: randomUUID(),
  weekday: 1,
  title: 'حصة متكررة',
  teacherId: w.id.t1,
  startTime: '09:00',
  endTime: '10:00',
})
async function generate() {
  return withTenant(w.db, await w.as('admin'), async (tx) => {
    const slots = [slot()]
    const plan = await insert(tx, 'timetable_plans', {
      organization_id: w.org.a,
      branch_id: w.id.a1,
      target_kind: 'class',
      class_id: w.id.c1,
      title: 'جدول الفصل',
      starts_on: '2030-01-05',
      ends_on: '2030-02-01',
      slots: JSON.stringify(slots),
    })
    await tx.query(
      "UPDATE timetable_plans SET status='active',last_preview_hash=$2,last_proposal_hash=$2 WHERE id=$1",
      [plan, 'a'.repeat(64)],
    )
    const rows = (
      await tx.query(
        "SELECT slot_id,week_start::text,teacher_id,title,starts_at,ends_at FROM app.expand_timetable_plan($1,'2030-01-05','2030-02-01','Africa/Cairo',$2)",
        [w.org.a, JSON.stringify(slots)],
      )
    ).rows
    const ids: string[] = []
    for (const r of rows) {
      const id = await insert(tx, 'timetable_sessions', {
        organization_id: w.org.a,
        branch_id: w.id.a1,
        target_kind: 'class',
        class_id: w.id.c1,
        teacher_id: r.teacher_id,
        title: r.title,
        starts_at: r.starts_at,
        ends_at: r.ends_at,
        plan_id: plan,
        plan_slot_id: r.slot_id,
        plan_week_start: r.week_start,
        plan_generation: 2,
      })
      await tx.query("UPDATE timetable_sessions SET status='scheduled' WHERE id=$1", [id])
      ids.push(id)
    }
    return { plan, ids }
  })
}
const dispatch = () =>
  withTenant(w.db, adminCtx(w.org.a), (tx) =>
    tx.query('SELECT app.dispatch_notification_events(100)'),
  )
const feed = async (who: string) =>
  withTenant(
    w.db,
    await w.as(who),
    async (tx) =>
      (await tx.query("SELECT app.notification_inbox('list',NULL,'timetable') AS result")).rows[0]!
        .result as { items: { id: string; kind: string }[] },
  )
const detail = async (who: string, id: string) =>
  withTenant(
    w.db,
    await w.as(who),
    async (tx) =>
      (await tx.query("SELECT app.notification_inbox('weekly_plan',$1) AS result", [id])).rows[0]!
        .result,
  )
describe('weekly generation, metadata and bounded projections', () => {
  it('keeps one summary for the period, current rights and own links', async () => {
    const { plan, ids } = await generate()
    expect(ids).toHaveLength(4)
    await dispatch()
    await dispatch()
    const items = (await feed('p1')).items
    expect(items).toHaveLength(1)
    expect(items[0]!.kind).toBe('session_plan_published')
    expect(await detail('p1', items[0]!.id)).toMatchObject({
      planId: plan,
      sessionCount: 4,
      removedCount: 0,
    })
    for (const who of ['p2', 'p3', 'm2', 't2', 'acc1']) expect((await feed(who)).items).toEqual([])
    expect(await sqlState(detail('p2', items[0]!.id))).toBe('P0002')
    expect(
      await withTenant(
        w.db,
        await w.as('p1'),
        async (tx) => (await tx.query('SELECT id FROM timetable_plans')).rows,
      ),
    ).toEqual([])
    await withTenant(w.db, await w.as('p1'), (tx) =>
      insert(tx, 'notification_preferences', {
        organization_id: w.org.a,
        user_id: w.id.p1,
        timetable: false,
      }),
    )
    expect(await sqlState(detail('p1', items[0]!.id))).toBe('P0002')
  })
  it('keeps local weekly time through DST and rejects nonexistent and ambiguous wall clocks', async () => {
    const expand = async (from: string, to: string, time: string) =>
      query(
        "SELECT starts_at,clock_valid FROM app.expand_timetable_plan($1,$2,$3,'America/New_York',$4)",
        [
          w.org.a,
          from,
          to,
          JSON.stringify([
            {
              ...slot(),
              weekday: 0,
              startTime: time,
              endTime: time === '09:00' ? '10:00' : time === '02:30' ? '03:30' : '02:30',
            },
          ]),
        ],
      )
    const rows = (await expand('2027-03-07', '2027-03-21', '09:00')).rows
    expect(rows.map((r) => new Date(r.starts_at).getUTCHours())).toEqual([14, 13, 13])
    expect(rows.every((r) => r.clock_valid)).toBe(true)
    expect((await expand('2027-03-14', '2027-03-14', '02:30')).rows[0]!.clock_valid).toBe(false)
    expect((await expand('2027-11-07', '2027-11-07', '01:30')).rows[0]!.clock_valid).toBe(false)
    expect(
      await sqlState(
        withTenant(w.db, await w.as('p1'), (tx) =>
          tx.query(
            "SELECT * FROM app.expand_timetable_plan($1,'2030-01-01','2030-02-01','Africa/Cairo',$2)",
            [w.org.a, JSON.stringify([slot()])],
          ),
        ),
      ),
    ).toBe('42501')
  })
  it('preserves manual exceptions and emits normal single-occurrence changes', async () => {
    const { plan, ids } = await generate()
    await dispatch()
    await query("UPDATE timetable_sessions SET title='استثناء حصة واحدة' WHERE id=$1", [ids[0]])
    await query('UPDATE timetable_sessions SET plan_exception=false WHERE id=$1', [ids[0]])
    expect(
      (await query('SELECT plan_exception FROM timetable_sessions WHERE id=$1', [ids[0]])).rows[0]!
        .plan_exception,
    ).toBe(true)
    await dispatch()
    expect((await feed('p1')).items.map((n) => n.kind).sort()).toEqual([
      'session_changed',
      'session_plan_published',
    ])
    await query(
      "UPDATE timetable_plans SET title='نموذج جديد',last_preview_hash=$2,last_proposal_hash=$2 WHERE id=$1",
      [plan, 'b'.repeat(64)],
    )
    expect(
      await sqlState(
        query(
          "UPDATE timetable_sessions SET status='cancelled',superseded_by_plan_revision=3 WHERE id=$1",
          [ids[0]],
        ),
      ),
    ).toBe('23514')
    expect(
      await sqlState(
        query('UPDATE timetable_sessions SET plan_slot_id=$2 WHERE id=$1', [ids[0], randomUUID()]),
      ),
    ).toBe('23514')
    expect(
      await sqlState(
        query('UPDATE timetable_plan_history SET revision=99 WHERE plan_id=$1', [plan]),
      ),
    ).toBe('42501')
    const teacher = await w.as('t1')
    expect(
      await withTenant(
        w.db,
        { ...teacher, role: 'super_admin' },
        async (tx) => (await tx.query('SELECT id FROM timetable_plans')).rows,
      ),
    ).toEqual([])
  })
  it('resolves just-removed rows only in the latest summary and hides superseded calendar rows', async () => {
    const { plan, ids } = await generate()
    await dispatch()
    const previous = (await feed('p1')).items[0]!
    await query(
      "UPDATE timetable_plans SET starts_on='2030-01-08',last_preview_hash=$2,last_proposal_hash=$2 WHERE id=$1",
      [plan, 'c'.repeat(64)],
    )
    await query(
      "UPDATE timetable_sessions SET status='cancelled',superseded_by_plan_revision=3 WHERE id=$1",
      [ids[0]],
    )
    await dispatch()
    expect(await sqlState(detail('p1', previous.id))).toBe('P0002')
    const changed = (await feed('p1')).items[0]!
    expect(await detail('p1', changed.id)).toMatchObject({ sessionCount: 3, removedCount: 1 })
    const calendar = await withTenant(
      w.db,
      await w.as('p1'),
      async (tx) =>
        (
          await tx.query(
            "SELECT app.notification_inbox('timetable',NULL,'2030-01-05',false,$1) AS result",
            [plan],
          )
        ).rows[0]!.result,
    )
    expect(calendar.items).toEqual([])
  })
})
