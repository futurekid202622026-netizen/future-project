import { randomUUID } from 'node:crypto'
import { withTenant } from '@fk/db'
import { weeklyPlanSchema, weeklyPreviewSchema, notificationWeeklyPlanSchema } from '@fk/shared'
import { beforeAll, afterAll, describe, it, expect } from 'vitest'
import { seedFixture, adminCtx, type Fixture } from './fixture'
import { buildApp } from './helpers'
import { actor, type Actor } from './http'
let app: ReturnType<typeof buildApp>,
  fx: Fixture,
  other: Fixture,
  admin: Actor,
  teacher: Actor,
  foreign: Actor,
  cls: string
beforeAll(async () => {
  app = buildApp()
  fx = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  other = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  admin = await actor(app, fx.id.admin!)
  teacher = await actor(app, fx.id.t1!)
  foreign = await actor(app, other.id.admin!)
  await withTenant(app.db, { ...adminCtx(fx.org), userId: fx.id.admin! }, (tx) =>
    tx.query(
      'INSERT INTO user_branches(organization_id,user_id,branch_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
      [fx.org, fx.id.t2, fx.id.a1],
    ),
  )
  const c = await admin.post('/classes', {
    branchId: fx.id.a1,
    name: 'Weekly plan class',
    teacherIds: [fx.id.t1, fx.id.t2],
  })
  expect(c.status).toBe(201)
  cls = c.body.id
})
afterAll(async () => app.close())
const data = (startsOn = '2030-01-05', endsOn = '2030-02-01') => ({
  branchId: fx.id.a1,
  targetKind: 'class',
  classId: cls,
  groupId: null,
  title: 'جدول أسبوعي',
  startsOn,
  endsOn,
  slots: [
    {
      id: randomUUID(),
      weekday: 1,
      title: 'حصة الإثنين',
      teacherId: fx.id.t1,
      startTime: '09:00',
      endTime: '10:00',
    },
  ],
})
const dispatch = () =>
  withTenant(app.db, adminCtx(fx.org), (tx) =>
    tx.query('SELECT app.dispatch_notification_events(100)'),
  )
async function create(start?: string, end?: string) {
  const d = data(start, end),
    r = await admin.post('/timetable/plans', d)
  expect(r.status, JSON.stringify(r.body)).toBe(201)
  return { d, p: r.body as { id: string; revision: string } }
}
async function approve(id: string, rev = '1', definition?: object) {
  const b = { expectedRevision: rev, ...(definition ? { definition } : {}) },
    v = await admin.post(`/timetable/plans/${id}/preview`, b)
  expect(v.status, JSON.stringify(v.body)).toBe(200)
  expect(v.body.issueCount, JSON.stringify(v.body.issues)).toBe(0)
  const r = await admin.post(`/timetable/plans/${id}/apply`, {
    ...b,
    previewHash: v.body.previewHash,
  })
  expect(r.status, JSON.stringify(r.body)).toBe(200)
  return { preview: v.body, p: r.body, body: { ...b, previewHash: v.body.previewHash } }
}
describe('weekly timetable review and exceptions', () => {
  it('keeps management private, validates weekly definitions and tenant boundaries', async () => {
    expect((await teacher.get('/timetable/plans')).status).toBe(200)
    const d = data()
    expect(
      (await admin.post('/timetable/plans', { ...d, slots: [{ ...d.slots[0], endTime: '08:00' }] }))
        .status,
    ).toBe(400)
    const { p } = await create()
    expect((await foreign.get(`/timetable/plans/${p.id}`)).status).toBe(404)
    expect(
      weeklyPlanSchema.safeParse((await admin.get(`/timetable/plans/${p.id}`)).body).success,
    ).toBe(true)
    // Replacing a teacher mid-term checks future teaching dates, not already-past slots.
    const dates = await withTenant(
      app.db,
      { ...adminCtx(fx.org), userId: fx.id.admin! },
      async (tx) => {
        await tx.query(
          "INSERT INTO staff_nursery_assignment_versions(organization_id,user_id,revision,role,scope_mode,entry_count,reason,created_by) VALUES($1,$2,1,'teacher','classes',1,'Current weekly teaching',$3)",
          [fx.org, fx.id.t2, fx.id.admin],
        )
        await tx.query(
          'INSERT INTO staff_nursery_assignment_entries(organization_id,user_id,revision,entry_index,branch_id,class_id,valid_from) VALUES($1,$2,1,0,$3,$4,app.organization_today())',
          [fx.org, fx.id.t2, fx.id.a1, cls],
        )
        await tx.query('DELETE FROM class_teachers WHERE user_id=$1 AND class_id<>$2', [
          fx.id.t2,
          cls,
        ])
        await tx.query('DELETE FROM user_branches WHERE user_id=$1 AND branch_id<>$2', [
          fx.id.t2,
          fx.id.a1,
        ])
        return (
          await tx.query(
            'SELECT (app.organization_today()-14)::text AS first,(app.organization_today()+14)::text AS last,extract(dow FROM app.organization_today())::int AS weekday',
          )
        ).rows[0]!
      },
    )
    const choices = await admin.get(
      `/timetable/plans/teachers?branchId=${fx.id.a1}&classId=${cls}&startsOn=${dates.first}&endsOn=${dates.last}&weekday=${dates.weekday}`,
    )
    expect(choices.status, JSON.stringify(choices.body)).toBe(200)
    expect(choices.body.items.map((t: { id: string }) => t.id)).toContain(fx.id.t2)
  })
  it('materializes all weeks atomically, replays once and sends one scoped plan summary', async () => {
    const { p } = await create()
    const approved = await approve(p.id)
    expect(weeklyPreviewSchema.safeParse(approved.preview).success).toBe(true)
    expect(approved.preview.newCount).toBe(4)
    expect(approved.p.revision).toBe('2')
    expect((await admin.post(`/timetable/plans/${p.id}/apply`, approved.body)).body.revision).toBe(
      '2',
    )
    const rows = await withTenant(
      app.db,
      { ...adminCtx(fx.org), userId: fx.id.admin! },
      async (tx) =>
        (
          await tx.query(
            'SELECT id FROM timetable_sessions WHERE plan_id=$1 AND superseded_by_plan_revision IS NULL',
            [p.id],
          )
        ).rows,
    )
    expect(rows).toHaveLength(4)
    await dispatch()
    await dispatch()
    const items = (await teacher.get('/notifications?kind=timetable')).body.items.filter(
      (n: { entityId: string }) => n.entityId === p.id,
    )
    expect(items).toHaveLength(1)
    expect(items[0].kind).toBe('session_plan_published')
    const detail = await teacher.get(`/notifications/${items[0].id}/weekly-plan`)
    expect(detail.status, JSON.stringify(detail.body)).toBe(200)
    expect(notificationWeeklyPlanSchema.safeParse(detail.body).success).toBe(true)
    expect(detail.body.sessionCount).toBe(4)
    expect((await admin.get(`/notifications/${items[0].id}/weekly-plan`)).status).toBe(404)
    expect(
      (await teacher.get(`/timetable?weekOf=2030-01-05&planId=${p.id}`)).body.items,
    ).toHaveLength(1)
  })
  it('preserves a single substitute and an edited week through a later template change', async () => {
    const { p, d } = await create('2030-03-02', '2030-03-29')
    await approve(p.id)
    const first = (await admin.get(`/timetable/plans/${p.id}/week?date=2030-03-04`)).body.items[0]
    const single = {
      branchId: first.branchId,
      targetKind: first.targetKind,
      classId: first.classId,
      groupId: first.groupId,
      teacherId: fx.id.t2,
      title: 'مدرس بديل لحصة واحدة',
      startsAt: first.startsAt,
      endsAt: first.endsAt,
      expectedRevision: first.revision,
    }
    const edited = await admin.put(`/timetable/manage/${first.id}`, single)
    expect(edited.status, JSON.stringify(edited.body)).toBe(200)
    expect(edited.body.planException).toBe(true)
    const second = (await admin.get(`/timetable/plans/${p.id}/week?date=2030-03-11`)).body
    const s = second.items[0],
      changes = [
        {
          id: s.id,
          expectedRevision: s.revision,
          title: 'أسبوع خاص',
          teacherId: fx.id.t2,
          startsAt: s.startsAt,
          endsAt: s.endsAt,
          status: 'scheduled',
        },
      ]
    const weekBody = {
      expectedRevision: second.plan.revision,
      weekStart: second.weekStart,
      changes,
    }
    const v = await admin.post(`/timetable/plans/${p.id}/week-preview`, weekBody)
    expect(v.status, JSON.stringify(v.body)).toBe(200)
    expect(v.body.issueCount).toBe(0)
    const w = await admin.post(`/timetable/plans/${p.id}/week-apply`, {
      ...weekBody,
      previewHash: v.body.previewHash,
    })
    expect(w.status, JSON.stringify(w.body)).toBe(200)
    expect(w.body.protectedWeekCount).toBe(1)
    const definition = {
      title: d.title,
      startsOn: d.startsOn,
      endsOn: d.endsOn,
      slots: d.slots.map((s) => ({ ...s, startTime: '11:00', endTime: '12:00' })),
    }
    const changed = await approve(p.id, '3', definition)
    expect(changed.preview.replaceCount).toBe(2)
    expect(changed.preview.preservedExceptions).toBe(2)
    expect(changed.preview.preservedWeeks).toBe(1)
    const a = (await admin.get(`/timetable/plans/${p.id}/week?date=2030-03-04`)).body.items[0],
      b = (await admin.get(`/timetable/plans/${p.id}/week?date=2030-03-11`)).body.items[0],
      c = (await admin.get(`/timetable/plans/${p.id}/week?date=2030-03-18`)).body.items[0]
    expect(a.id).toBe(first.id)
    expect(a.teacherId).toBe(fx.id.t2)
    expect(b.id).toBe(s.id)
    expect(b.title).toBe('أسبوع خاص')
    expect(c.teacherId).toBe(fx.id.t1)
    expect(new Date(c.startsAt).getUTCHours()).toBe(9)
    const noOp = await admin.post(`/timetable/plans/${p.id}/preview`, {
      expectedRevision: '4',
      definition,
    })
    expect(noOp.body.noOp).toBe(true)
  })
  it('rejects stale/conflicting previews and leaves no partial generated rows after a failed commit', async () => {
    const { p, d } = await create('2032-01-03', '2032-01-30'),
      v = await admin.post(`/timetable/plans/${p.id}/preview`, { expectedRevision: '1' })
    expect(v.status).toBe(200)
    const x = v.body.examples[0]
    const one = await admin.post('/timetable/manage', {
      branchId: d.branchId,
      targetKind: 'class',
      classId: cls,
      groupId: null,
      teacherId: fx.id.t1,
      title: 'موعد يتعارض',
      startsAt: x.startsAt,
      endsAt: x.endsAt,
    })
    expect(one.status).toBe(201)
    expect(
      (await admin.post(`/timetable/manage/${one.body.id}/publish`, { expectedRevision: '1' }))
        .status,
    ).toBe(200)
    expect(
      (
        await admin.post(`/timetable/plans/${p.id}/apply`, {
          expectedRevision: '1',
          previewHash: v.body.previewHash,
        })
      ).status,
    ).toBe(409)
    const again = await admin.post(`/timetable/plans/${p.id}/preview`, { expectedRevision: '1' })
    expect(again.body.issueCount).toBeGreaterThan(0)
    expect(
      (
        await admin.post(`/timetable/plans/${p.id}/apply`, {
          expectedRevision: '1',
          previewHash: again.body.previewHash,
        })
      ).status,
    ).toBe(422)
    expect((await admin.get(`/timetable/plans/${p.id}`)).body.status).toBe('draft')
    expect(
      await withTenant(
        app.db,
        { ...adminCtx(fx.org), userId: fx.id.admin! },
        async (tx) =>
          (await tx.query('SELECT id FROM timetable_sessions WHERE plan_id=$1', [p.id])).rows
            .length,
      ),
    ).toBe(0)
  })
})
