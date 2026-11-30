import { randomUUID } from 'node:crypto'
import { withTenant } from '@fk/db'
import type { Permission } from '@fk/shared'
import { beforeAll, afterAll, it, expect } from 'vitest'
import { seedFixture, adminCtx, type Fixture } from './fixture'
import { buildApp } from './helpers'
import { actor, type Actor } from './http'
let app: ReturnType<typeof buildApp>, fx: Fixture, admin: Actor, cls: string, otherClass: string
beforeAll(async () => {
  app = buildApp()
  fx = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  admin = await actor(app, fx.id.admin!)
  const c = await admin.post('/classes', {
    branchId: fx.id.a1,
    name: 'Delegated timetable class',
    teacherIds: [fx.id.t1],
  })
  expect(c.status).toBe(201)
  cls = c.body.id
  const other = await admin.post('/classes', { branchId: fx.id.a1, name: 'Other scoped class' })
  expect(other.status).toBe(201)
  otherClass = other.body.id
})
afterAll(async () => app.close())
async function member(ops: Permission[]) {
  const tag = randomUUID()
  const r = await admin.post('/roles', {
    name: `Schedule ${tag}`,
    permissions: ['dashboard', 'timetable', 'timetable.read', ...ops],
    scopeMode: 'classes',
    requireMfa: false,
    status: 'active',
  })
  expect(r.status, JSON.stringify(r.body)).toBe(201)
  const u = await admin.post('/users', {
    name: 'Schedule delegate',
    email: `schedule-${tag}@fk.test`,
    role: 'custom_staff',
    customRoleId: r.body.id,
    branchIds: [fx.id.a1],
    classIds: [cls],
  })
  expect(u.status, JSON.stringify(u.body)).toBe(201)
  return { caller: await actor(app, u.body.id), id: u.body.id as string, role: r.body }
}
const body = () => ({
  branchId: fx.id.a1,
  targetKind: 'class',
  classId: cls,
  groupId: null,
  teacherId: fx.id.t1,
  title: 'مسودة موظف',
  startsAt: '2030-02-04T07:00:00Z',
  endsAt: '2030-02-04T08:00:00Z',
})
it('separates a scoped preparer, approver, canceller and reader across direct HTTP requests', async () => {
  const writer = await member(['timetable.write']),
    approver = await member(['timetable.publish']),
    cancel = await member(['timetable.cancel']),
    reader = await member([])
  const created = await writer.caller.post('/timetable/manage', body())
  expect(created.status, JSON.stringify(created.body)).toBe(201)
  const id = created.body.id
  expect((await reader.caller.post('/timetable/manage', body())).status).toBe(403)
  expect(
    (
      await approver.caller.put(`/timetable/manage/${id}`, {
        ...body(),
        title: 'forged',
        expectedRevision: '1',
      })
    ).status,
  ).toBe(403)
  expect(
    (await writer.caller.post(`/timetable/manage/${id}/publish`, { expectedRevision: '1' })).status,
  ).toBe(403)
  expect(
    (await approver.caller.post(`/timetable/manage/${id}/publish`, { expectedRevision: '1' }))
      .status,
  ).toBe(200)
  expect(
    (
      await writer.caller.put(`/timetable/manage/${id}`, {
        ...body(),
        title: 'forged live edit',
        expectedRevision: '2',
      })
    ).status,
  ).toBe(403)
  expect(
    (await approver.caller.post(`/timetable/manage/${id}/cancel`, { expectedRevision: '2' }))
      .status,
  ).toBe(403)
  expect(
    (await cancel.caller.post(`/timetable/manage/${id}/cancel`, { expectedRevision: '2' })).status,
  ).toBe(200)
  const targets = await writer.caller.get(
    `/timetable/manage/targets?branchId=${fx.id.a1}&kind=class`,
  )
  expect(targets.body.items.map((x: { id: string }) => x.id)).toEqual([cls])
  expect(
    (await writer.caller.post('/timetable/manage', { ...body(), classId: otherClass })).status,
  ).toBe(403)
  expect((await writer.caller.get(`/users/${fx.id.t1}`)).status).toBe(403)
  const builtin = await actor(app, fx.id.m1!)
  expect((await builtin.post('/timetable/manage', body())).status).toBe(403)
  expect(
    (
      await admin.put(`/users/${fx.id.m1}/permissions`, {
        permissions: { 'timetable.write': true },
      })
    ).status,
  ).toBe(200)
  expect(
    (await builtin.post('/timetable/manage', { ...body(), title: 'Individual explicit grant' }))
      .status,
  ).toBe(201)
})
it('publishes an existing weekly draft without granting its reviewer the ability to edit it', async () => {
  const writer = await member(['timetable.write']),
    approver = await member(['timetable.publish'])
  const d = {
    title: 'Scoped weekly draft',
    branchId: fx.id.a1,
    targetKind: 'class',
    classId: cls,
    groupId: null,
    startsOn: '2030-03-02',
    endsOn: '2030-03-08',
    slots: [
      {
        id: randomUUID(),
        weekday: 1,
        title: 'Reviewable lesson',
        teacherId: fx.id.t1,
        startTime: '09:00',
        endTime: '10:00',
      },
    ],
  }
  const created = await writer.caller.post('/timetable/plans', d)
  expect(created.status, JSON.stringify(created.body)).toBe(201)
  const id = created.body.id
  const b = { expectedRevision: '1' }
  const preview = await approver.caller.post(`/timetable/plans/${id}/preview`, b)
  expect(preview.status, JSON.stringify(preview.body)).toBe(200)
  expect(preview.body.issueCount).toBe(0)
  expect(
    (
      await writer.caller.post(`/timetable/plans/${id}/apply`, {
        ...b,
        previewHash: preview.body.previewHash,
      })
    ).status,
  ).toBe(403)
  const forged = await approver.caller.post(`/timetable/plans/${id}/preview`, {
    ...b,
    definition: { title: 'Injected', startsOn: d.startsOn, endsOn: d.endsOn, slots: d.slots },
  })
  expect(
    (
      await approver.caller.post(`/timetable/plans/${id}/apply`, {
        ...b,
        definition: { title: 'Injected', startsOn: d.startsOn, endsOn: d.endsOn, slots: d.slots },
        previewHash: forged.body.previewHash,
      })
    ).status,
  ).toBe(403)
  const applied = await approver.caller.post(`/timetable/plans/${id}/apply`, {
    ...b,
    previewHash: preview.body.previewHash,
  })
  expect(applied.status, JSON.stringify(applied.body)).toBe(200)
  expect(
    (await writer.caller.get(`/timetable/plans/${id}/week?date=2030-03-04`)).body.items,
  ).toHaveLength(1)
})
it('rechecks role revocation for an already signed-in delegate', async () => {
  const memberBefore = await member(['timetable.write'])
  const created = await memberBefore.caller.post('/timetable/manage', {
    ...body(),
    title: 'Before revocation',
  })
  expect(created.status).toBe(201)
  await withTenant(app.db, { ...adminCtx(fx.org), userId: fx.id.admin! }, (tx) =>
    tx.query(
      "UPDATE organization_roles SET permissions=ARRAY['dashboard','timetable','timetable.read'] WHERE id=$1",
      [memberBefore.role.id],
    ),
  )
  expect(
    (
      await memberBefore.caller.put(`/timetable/manage/${created.body.id}`, {
        ...body(),
        title: 'After revocation',
        expectedRevision: '1',
      })
    ).status,
  ).toBe(403)
})
