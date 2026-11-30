import { beforeEach, afterEach, it, expect } from 'vitest'
import { randomUUID } from 'node:crypto'
import { withTenant } from '../src'
import { buildWorld, adminCtx, insert, type World } from './world'
let w: World
beforeEach(async () => {
  w = await buildWorld()
})
it('summarizes only each instructor assignments and counts a replaced assignment as removed', async () => {
  const { plan, firstId, slots } = await withTenant(w.db, await w.as('admin'), async (tx) => {
    await insert(tx, 'class_teachers', {
      organization_id: w.org.a,
      class_id: w.id.c1,
      user_id: w.id.t1b,
    })
    const slots = [
      {
        id: randomUUID(),
        weekday: 1,
        title: 'الحصة الأولى',
        teacherId: w.id.t1,
        startTime: '09:00',
        endTime: '10:00',
      },
      {
        id: randomUUID(),
        weekday: 1,
        title: 'الحصة الثانية',
        teacherId: w.id.t1b,
        startTime: '10:00',
        endTime: '11:00',
      },
    ]
    const plan = await insert(tx, 'timetable_plans', {
      organization_id: w.org.a,
      branch_id: w.id.a1,
      target_kind: 'class',
      class_id: w.id.c1,
      title: 'جدول توزيع التدريس',
      starts_on: '2030-01-05',
      ends_on: '2030-01-11',
      slots: JSON.stringify(slots),
    })
    await tx.query(
      "UPDATE timetable_plans SET status='active',last_preview_hash=$2,last_proposal_hash=$2 WHERE id=$1",
      [plan, 'a'.repeat(64)],
    )
    let firstId = ''
    for (const [index, slot] of slots.entries()) {
      const id = await insert(tx, 'timetable_sessions', {
        organization_id: w.org.a,
        branch_id: w.id.a1,
        target_kind: 'class',
        class_id: w.id.c1,
        teacher_id: slot.teacherId,
        title: slot.title,
        starts_at: `2030-01-07T0${7 + index}:00:00Z`,
        ends_at: `2030-01-07T0${8 + index}:00:00Z`,
        plan_id: plan,
        plan_slot_id: slot.id,
        plan_week_start: '2030-01-05',
        plan_generation: 2,
      })
      await tx.query("UPDATE timetable_sessions SET status='scheduled' WHERE id=$1", [id])
      if (!index) firstId = id
    }
    return { plan, firstId, slots }
  })
  await dispatch()
  const summary = async (who: string) => {
    const n = (await feed(who)).items.find((n) => n.entityId === plan)!
    expect(n).toBeTruthy()
    return withTenant(
      w.db,
      await w.as(who),
      async (tx) =>
        (await tx.query("SELECT app.notification_inbox('weekly_plan',$1) AS data", [n.id])).rows[0]!
          .data,
    )
  }
  expect(await summary('t1')).toMatchObject({ sessionCount: 1, removedCount: 0 })
  expect(await summary('t1b')).toMatchObject({ sessionCount: 1, removedCount: 0 })
  expect(await summary('p1')).toMatchObject({ sessionCount: 2, removedCount: 0 })
  await withTenant(w.db, await w.as('admin'), async (tx) => {
    slots[0]!.teacherId = w.id.t1b
    await tx.query(
      'UPDATE timetable_plans SET slots=$2::jsonb,last_preview_hash=$3,last_proposal_hash=$3 WHERE id=$1',
      [plan, JSON.stringify(slots), 'b'.repeat(64)],
    )
    await tx.query(
      "UPDATE timetable_sessions SET status='cancelled',superseded_by_plan_revision=3 WHERE id=$1",
      [firstId],
    )
    const id = await insert(tx, 'timetable_sessions', {
      organization_id: w.org.a,
      branch_id: w.id.a1,
      target_kind: 'class',
      class_id: w.id.c1,
      teacher_id: w.id.t1b,
      title: slots[0]!.title,
      starts_at: '2030-01-07T07:00:00Z',
      ends_at: '2030-01-07T08:00:00Z',
      plan_id: plan,
      plan_slot_id: slots[0]!.id,
      plan_week_start: '2030-01-05',
      plan_generation: 3,
    })
    await tx.query("UPDATE timetable_sessions SET status='scheduled' WHERE id=$1", [id])
  })
  await dispatch()
  await dispatch()
  expect(await summary('t1')).toMatchObject({ sessionCount: 0, removedCount: 1 })
  expect(await summary('t1b')).toMatchObject({ sessionCount: 2, removedCount: 0 })
})
afterEach(async () => w.close())
type Notice = { id: string; entityId: string; kind: string; assignmentStatus?: string }
const feed = async (who: string) =>
  withTenant(
    w.db,
    await w.as(who),
    async (tx) =>
      (await tx.query("SELECT app.notification_inbox('list',NULL,'timetable') AS data")).rows[0]!
        .data as { items: Notice[] },
  )
const dispatch = () =>
  withTenant(w.db, adminCtx(w.org.a), (tx) =>
    tx.query('SELECT app.dispatch_notification_events(100)'),
  )
it('routes approved lesson assignments, substitutions and cancellations to their current specialists and families only', async () => {
  await withTenant(w.db, await w.as('admin'), (tx) =>
    insert(tx, 'class_teachers', {
      organization_id: w.org.a,
      class_id: w.id.c1,
      user_id: w.id.t1b,
    }),
  )
  const id = await withTenant(w.db, await w.as('admin'), (tx) =>
    insert(tx, 'timetable_sessions', {
      organization_id: w.org.a,
      branch_id: w.id.a1,
      target_kind: 'class',
      class_id: w.id.c1,
      teacher_id: w.id.t1,
      title: 'حصة التكليف الموجه',
      starts_at: '2030-01-07T07:00:00Z',
      ends_at: '2030-01-07T08:00:00Z',
    }),
  )
  await dispatch()
  expect((await feed('t1')).items).toHaveLength(0)
  await withTenant(w.db, await w.as('admin'), (tx) =>
    tx.query("UPDATE timetable_sessions SET status='scheduled' WHERE id=$1", [id]),
  )
  await dispatch()
  await dispatch()
  const assigned = (await feed('t1')).items
  expect(assigned).toHaveLength(1)
  expect(assigned[0]).toMatchObject({ entityId: id, assignmentStatus: 'assigned' })
  expect((await feed('t1b')).items).toHaveLength(0)
  expect((await feed('m1')).items).toHaveLength(1)
  for (const who of ['m2', 't2', 'p2', 'p3', 'acc1'])
    expect((await feed(who)).items).toHaveLength(0)
  expect((await feed('p1')).items).toHaveLength(1)
  await withTenant(w.db, await w.as('admin'), (tx) =>
    tx.query('UPDATE timetable_sessions SET teacher_id=$2 WHERE id=$1', [id, w.id.t1b]),
  )
  await dispatch()
  await dispatch()
  const former = (await feed('t1')).items
  expect(former).toHaveLength(1)
  expect(former[0]).toMatchObject({ kind: 'session_changed', assignmentStatus: 'removed' })
  expect((await feed('t1b')).items[0]).toMatchObject({ assignmentStatus: 'assigned' })
  const detail = await withTenant(
    w.db,
    await w.as('t1'),
    async (tx) =>
      (await tx.query("SELECT app.notification_inbox('session',$1) AS data", [former[0]!.id]))
        .rows[0]!.data,
  )
  expect(detail).toMatchObject({ assignmentStatus: 'removed', teacherName: 'المعلمة منى' })
  expect((await feed('p1')).items[0]).toMatchObject({ kind: 'session_changed' })
  await withTenant(w.db, await w.as('admin'), (tx) =>
    tx.query("UPDATE timetable_sessions SET status='cancelled' WHERE id=$1", [id]),
  )
  await dispatch()
  expect((await feed('t1b')).items[0]).toMatchObject({ kind: 'session_cancelled' })
  expect((await feed('p1')).items[0]).toMatchObject({ kind: 'session_cancelled' })
  await withTenant(w.db, await w.as('admin'), (tx) =>
    insert(tx, 'user_permission_overrides', {
      organization_id: w.org.a,
      user_id: w.id.t1b,
      permission: 'timetable.read',
      granted: false,
    }),
  )
  expect((await feed('t1b')).items).toHaveLength(0)
})
