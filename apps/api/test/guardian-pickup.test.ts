import { randomBytes, randomUUID } from 'node:crypto'
import { withTenant } from '@fk/db'
import { afterAll, beforeAll, it, expect } from 'vitest'
import { adminCtx, seedFixture, type Fixture } from './fixture'
import { buildApp } from './helpers'
import { actor, type Actor } from './http'
let app: ReturnType<typeof buildApp>,
  fx: Fixture,
  admin: Actor,
  teacher: Actor,
  manager: Actor,
  cls: string,
  day: string
beforeAll(async () => {
  app = buildApp()
  fx = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  admin = await actor(app, fx.id.admin!)
  teacher = await actor(app, fx.id.t1!)
  manager = await actor(app, fx.id.m2!)
  const c = await admin.post('/classes', {
    branchId: fx.id.a1,
    name: 'Verified pickup class',
    teacherIds: [fx.id.t1],
  })
  expect(c.status).toBe(201)
  cls = c.body.id
  day = await withTenant(
    app.db,
    adminCtx(fx.org),
    async (tx) => (await tx.query('SELECT app.organization_today()::text AS day')).rows[0]!.day,
  )
})
afterAll(async () => app.close())
async function family() {
  const child = await admin.post('/students', {
    name: `Pickup ${randomUUID()}`,
    dob: '2022-01-01',
    branchId: fx.id.a1,
    classId: cls,
    enrollment: { consent: true },
    guardians: [
      {
        name: 'Pickup parent',
        phone: `010${String(parseInt(randomBytes(4).toString('hex'), 16) % 100000000).padStart(8, '0')}`,
        relation: 'mother',
        isPrimary: true,
      },
    ],
  })
  expect(child.status, JSON.stringify(child.body)).toBe(201)
  const id = child.body.id as string,
    gid = child.body.guardians[0].id as string
  const account = await admin.post(`/students/${id}/parent-account`, { guardianId: gid })
  expect([200, 201]).toContain(account.status)
  const uid = await withTenant(
    app.db,
    adminCtx(fx.org),
    async (tx) =>
      (await tx.query('SELECT user_id FROM guardians WHERE id=$1', [gid])).rows[0]!.user_id,
  )
  return {
    id,
    gid,
    parent: await actor(app, uid),
    base: `/portal/children/${id}/pickup`,
    staff: `/pickup/children/${id}`,
  }
}
const dispatch = () =>
  withTenant(app.db, adminCtx(fx.org), (tx) =>
    tx.query('SELECT app.dispatch_notification_events(100)'),
  )

it('shows a transport employee only their riders and currently eligible recipient names', async () => {
  const child = await family()
  const otherChild = await family()
  const role = await admin.post('/roles', {
    name: 'Transport pickup',
    permissions: ['dashboard', 'transport', 'transport.pickup'],
    scopeMode: 'branches',
    requireMfa: false,
    status: 'active',
  })
  expect(role.status, JSON.stringify(role.body)).toBe(201)
  const createOperator = async () => {
    const employee = await admin.post('/users', {
      name: 'Pickup employee',
      email: `transport-${randomUUID()}@fk.test`,
      role: 'custom_staff',
      customRoleId: role.body.id,
      branchIds: [fx.id.a1],
    })
    expect(employee.status, JSON.stringify(employee.body)).toBe(201)
    return { id: employee.body.id as string, caller: await actor(app, employee.body.id) }
  }
  const first = await createOperator()
  const second = await createOperator()
  const createRoute = async (staffId: string, studentId: string) => {
    const route = await admin.post('/transport/routes', {
      branchId: fx.id.a1,
      name: `Route ${randomUUID()}`,
      pickupStaffUserId: staffId,
    })
    expect(route.status, JSON.stringify(route.body)).toBe(201)
    expect(
      (await admin.put(`/transport/routes/${route.body.id}/students`, { studentIds: [studentId] }))
        .status,
    ).toBe(200)
    return route.body.id as string
  }
  const firstRoute = await createRoute(first.id, child.id)
  const secondRoute = await createRoute(second.id, otherChild.id)
  const maintenanceRole = await admin.post('/roles', {
    name: 'Transport route maintenance',
    permissions: ['dashboard', 'transport', 'transport.read', 'transport.write'],
    scopeMode: 'branches',
    requireMfa: false,
    status: 'active',
  })
  expect(maintenanceRole.status).toBe(201)
  const maintenance = await admin.post('/users', {
    name: 'Route editor',
    email: `transport-${randomUUID()}@fk.test`,
    role: 'custom_staff',
    customRoleId: maintenanceRole.body.id,
    branchIds: [fx.id.a1],
  })
  expect(maintenance.status).toBe(201)
  const editor = await actor(app, maintenance.body.id)
  expect(
    (
      await editor.patch(`/transport/routes/${firstRoute}`, {
        pickupStaffUserId: maintenance.body.id,
      })
    ).status,
  ).toBe(403)
  expect(
    (await editor.patch(`/transport/routes/${firstRoute}`, { pickupStaffUserId: null })).status,
  ).toBe(403)
  const root = '/transport/pickup-routes'
  const path = (route: string, student: string) => `${root}/${route}/children/${student}/recipients`
  for (const [operator, route, ownChild, awayRoute] of [
    [first.caller, firstRoute, child.id, secondRoute],
    [second.caller, secondRoute, otherChild.id, firstRoute],
  ] as const) {
    const list = await operator.get(root)
    expect(list.status, JSON.stringify(list.body)).toBe(200)
    expect(list.body.items.map((item: { id: string }) => item.id)).toEqual([route])
    const riders = await operator.get(`${root}/${route}/children`)
    expect(riders.status, JSON.stringify(riders.body)).toBe(200)
    expect(riders.body.items.map((item: { id: string }) => item.id)).toEqual([ownChild])
    expect((await operator.get(`${root}/${awayRoute}/children`)).status).toBe(404)
    expect((await operator.get(`/students/${ownChild}`)).status).toBe(403)
    expect((await operator.get(`/pickup/children/${ownChild}/review`)).status).toBe(403)
    expect((await operator.get('/transport/routes')).status).toBe(403)
  }
  expect((await first.caller.get(path(firstRoute, otherChild.id))).status).toBe(404)
  const recipientPath = path(firstRoute, child.id)
  const names = async () => {
    const response = await first.caller.get(recipientPath)
    expect(response.status, JSON.stringify(response.body)).toBe(200)
    expect(response.headers['cache-control']).toBe('private, no-store')
    return response.body.items
  }
  const guardian = { name: 'Pickup parent', relation: 'mother', kind: 'guardian' }
  expect(await names()).toEqual([guardian])
  const request = {
    commandId: randomUUID(),
    name: 'Approved delegate',
    relation: 'uncle',
    validFrom: day,
    validUntil: day,
    reason: 'Transport pickup today',
  }
  const pending = await child.parent.post(`${child.base}/delegations`, request)
  expect(pending.status).toBe(201)
  expect(await names()).toEqual([guardian])
  const approved = await admin.post(`${child.staff}/delegations/${pending.body.id}/decision`, {
    decision: 'approve',
    expectedRevision: '1',
    reviewed: true,
    reason: 'Identity checked',
  })
  expect(approved.status).toBe(200)
  expect(await names()).toEqual([
    { name: request.name, relation: request.relation, kind: 'delegation' },
    guardian,
  ])
  const revoked = await child.parent.post(`${child.base}/delegations/${pending.body.id}/revoke`, {
    reason: 'No longer collecting',
  })
  expect(revoked.status, JSON.stringify(revoked.body)).toBe(200)
  expect(await names()).toEqual([guardian])
  expect(
    (await admin.patch(`/transport/routes/${firstRoute}`, { pickupStaffUserId: second.id })).status,
  ).toBe(200)
  expect((await first.caller.get(recipientPath)).status).toBe(404)
  expect((await second.caller.get(recipientPath)).body.items).toEqual([guardian])
})

it('keeps parent requests pending, notifies current approvers, and returns a bounded decision only to its family', async () => {
  const f = await family(),
    other = await family()
  const request = {
    commandId: randomUUID(),
    name: 'مفوض الاستلام الرسمي',
    relation: 'خال',
    validFrom: day,
    validUntil: day,
    reason: 'ولي الأمر يطلب تفويض اليوم',
  }
  const pending = await f.parent.post(`${f.base}/delegations`, request)
  expect(pending.status, JSON.stringify(pending.body)).toBe(201)
  expect((await f.parent.post(`${f.base}/delegations`, request)).body.id).toBe(pending.body.id)
  let list = await f.parent.get(`${f.base}/delegations`)
  expect(list.status, JSON.stringify(list.body)).toBe(200)
  expect(list.body.items[0]).toMatchObject({
    id: pending.body.id,
    status: 'pending',
    revision: '1',
    active: false,
  })
  let review = await admin.get(`${f.staff}/review`)
  expect(review.status, JSON.stringify(review.body)).toBe(200)
  expect(review.body.recipients.some((x: { id: string }) => x.id === pending.body.id)).toBe(false)
  expect((await teacher.get('/pickup/requests')).status).toBe(403)
  expect((await other.parent.get(`${f.base}/delegations`)).status).toBe(403)
  await dispatch()
  const queue = await admin.get('/pickup/requests')
  expect(queue.status, JSON.stringify(queue.body)).toBe(200)
  expect(queue.body.items.some((x: { id: string }) => x.id === pending.body.id)).toBe(true)
  const decision = {
    decision: 'approve',
    expectedRevision: '1',
    reviewed: true,
    reason: 'راجعنا الطلب ومدة التفويض',
  }
  expect(
    (await f.parent.post(`${f.base}/delegations/${pending.body.id}/decision`, decision)).status,
  ).toBe(404)
  expect(
    (
      await admin.post(`${f.staff}/delegations/${pending.body.id}/decision`, {
        ...decision,
        reviewed: false,
      })
    ).status,
  ).toBe(400)
  const approved = await admin.post(`${f.staff}/delegations/${pending.body.id}/decision`, decision)
  expect(approved.status, JSON.stringify(approved.body)).toBe(200)
  expect(
    (await admin.post(`${f.staff}/delegations/${pending.body.id}/decision`, decision)).status,
  ).toBe(200)
  await dispatch()
  await dispatch()
  const feed = await f.parent.get('/notifications?kind=pickup')
  expect(feed.status, JSON.stringify(feed.body)).toBe(200)
  expect(feed.body.items).toHaveLength(1)
  expect(feed.body.items[0].kind).toBe('pickup_delegation_approved')
  const notice = feed.body.items[0].id
  const detail = await f.parent.get(`/notifications/${notice}/pickup-delegation`)
  expect(detail.status, JSON.stringify(detail.body)).toBe(200)
  expect(detail.body).toMatchObject({
    delegateName: request.name,
    status: 'approved',
    authorityValid: true,
  })
  expect(detail.body).not.toHaveProperty('phone')
  expect((await other.parent.get(`/notifications/${notice}/pickup-delegation`)).status).toBe(404)
  review = await admin.get(`${f.staff}/review`)
  expect(review.body.recipients.some((x: { id: string }) => x.id === pending.body.id)).toBe(true)
  expect(
    (
      await f.parent.post(`${f.base}/delegations/${pending.body.id}/revoke`, {
        reason: 'إلغاء من ولي الأمر',
      })
    ).status,
  ).toBe(200)
  expect((await f.parent.get(`/notifications/${notice}/pickup-delegation`)).status).toBe(404)
  list = await f.parent.get(`${f.base}/delegations`)
  expect(list.body.items[0].revoked).toBe(true)
})
it('rotates QR cards, rejects ordinary teachers, verifies the recipient and preserves an immutable receipt', async () => {
  const f = await family()
  const issued = await f.parent.post(`${f.base}/card`, { guardianId: f.gid })
  expect(issued.status, JSON.stringify(issued.body)).toBe(201)
  expect(issued.body.payload).toMatch(/^FKP1:[A-Za-z0-9_-]{43}$/)
  expect((await f.parent.get(`${f.base}/card?guardianId=${f.gid}`)).body).not.toHaveProperty(
    'payload',
  )
  expect((await teacher.post('/pickup/resolve-card', { code: issued.body.payload })).status).toBe(
    403,
  )
  const resolved = await admin.post('/pickup/resolve-card', { code: issued.body.payload })
  expect(resolved.status, JSON.stringify(resolved.body)).toBe(200)
  expect(resolved.body.children.some((c: { id: string }) => c.id === f.id)).toBe(true)
  const rotated = await f.parent.post(`${f.base}/card`, { guardianId: f.gid })
  expect(rotated.status).toBe(201)
  expect((await admin.post('/pickup/resolve-card', { code: issued.body.payload })).status).toBe(404)
  expect((await manager.get(`${f.staff}/review`)).status).toBe(403)
  expect(
    (
      await teacher.put(`/attendance/classes/${cls}/days/${day}`, {
        records: [{ studentId: f.id, status: 'present', note: 'private note must not leak' }],
      })
    ).status,
  ).toBe(200)
  const review = await admin.get(`${f.staff}/review`)
  expect(review.status, JSON.stringify(review.body)).toBe(200)
  expect(review.body).not.toHaveProperty('note')
  const body = {
    commandId: randomUUID(),
    recipientKind: 'guardian',
    recipientId: f.gid,
    expectedFingerprint: review.body.fingerprint,
    identityVerified: true,
    reason: 'تمت مطابقة هوية المستلم',
  }
  expect(
    (await admin.post(`${f.staff}/handover`, { ...body, identityVerified: false })).status,
  ).toBe(400)
  const [saved, parallel] = await Promise.all([
    admin.post(`${f.staff}/handover`, body),
    admin.post(`${f.staff}/handover`, body),
  ])
  expect(saved.status, JSON.stringify(saved.body)).toBe(200)
  expect(parallel.status, JSON.stringify(parallel.body)).toBe(200)
  expect(parallel.body.id).toBe(saved.body.id)
  expect((await admin.post(`${f.staff}/handover`, body)).body.id).toBe(saved.body.id)
  const receipt = await f.parent.get(`${f.base}/receipt`)
  expect(receipt.status, JSON.stringify(receipt.body)).toBe(200)
  expect(receipt.body.receipt).toMatchObject({
    recipientName: 'Pickup parent',
    corrected: false,
    handedOverAt: saved.body.handedOverAt,
  })
  expect(JSON.stringify(receipt.body)).not.toContain('private note')
})
