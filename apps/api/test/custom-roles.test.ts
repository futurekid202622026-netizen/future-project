import { createHash, randomUUID } from 'node:crypto'
import { loadTenantContext, withTenant } from '@fk/db'
import type { Permission } from '@fk/shared'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { adminCtx, seedFixture, type Fixture } from './fixture'
import { buildApp } from './helpers'
import { actor, type Actor } from './http'

let app: ReturnType<typeof buildApp>
let fx: Fixture
let other: Fixture
let admin: Actor
let manager: Actor
let teacher: Actor
let foreign: Actor
let seq = 0
const unique = () => `${Date.now()}-${++seq}`

beforeAll(async () => {
  app = buildApp()
  fx = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  other = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  admin = await actor(app, fx.id.admin!)
  manager = await actor(app, fx.id.m1!)
  teacher = await actor(app, fx.id.t1!)
  foreign = await actor(app, other.id.admin!)
  const firstClass = await admin.post('/classes', {
    branchId: fx.id.a1,
    name: 'Custom roles class one',
  })
  const secondClass = await admin.post('/classes', {
    branchId: fx.id.a2,
    name: 'Custom roles class two',
  })
  expect(firstClass.status).toBe(201)
  expect(secondClass.status).toBe(201)
  fx.id.c1 = firstClass.body.id
  fx.id.c2 = secondClass.body.id
  const firstChild = await admin.post('/students', {
    branchId: fx.id.a1,
    classId: fx.id.c1,
    name: 'Scoped student one',
    dob: '2022-01-01',
    guardians: [{ name: 'Guardian one', phone: '+201000112233', relation: 'mother' }],
    enrollment: { consent: true },
  })
  const secondChild = await admin.post('/students', {
    branchId: fx.id.a2,
    classId: fx.id.c2,
    name: 'Scoped student two',
    dob: '2022-01-01',
    guardians: [{ name: 'Guardian two', phone: '+201000112244', relation: 'father' }],
    enrollment: { consent: true },
  })
  expect(firstChild.status, JSON.stringify(firstChild.body)).toBe(201)
  expect(secondChild.status, JSON.stringify(secondChild.body)).toBe(201)
  fx.id.s1 = firstChild.body.id
  fx.id.s2 = secondChild.body.id
  const siblingClass = await admin.post('/classes', {
    branchId: fx.id.a1,
    name: 'Other class same branch',
  })
  expect(siblingClass.status).toBe(201)
  fx.id.c3 = siblingClass.body.id
  const siblingChild = await admin.post('/students', {
    branchId: fx.id.a1,
    classId: fx.id.c3,
    name: 'Other class child',
    dob: '2022-01-01',
    guardians: [{ name: 'Guardian three', phone: '+201000112255', relation: 'mother' }],
    enrollment: { consent: true },
  })
  expect(siblingChild.status).toBe(201)
  fx.id.s3 = siblingChild.body.id
})
afterAll(async () => {
  await app.close()
})

async function role(permissions: Permission[], scopeMode = 'branches', by = admin) {
  const response = await by.post('/roles', {
    name: `Role ${unique()}`,
    description: null,
    permissions,
    scopeMode,
    requireMfa: false,
    status: 'active',
  })
  expect(response.status, JSON.stringify(response.body)).toBe(201)
  return response.body
}
async function member(
  definition: { id: string },
  classIds: string[] = [],
  by = admin,
  branchIds = [fx.id.a1!],
) {
  const response = await by.post('/users', {
    name: `Member ${unique()}`,
    email: `member-${unique()}@fk.test`,
    role: 'custom_staff',
    customRoleId: definition.id,
    branchIds,
    classIds,
  })
  expect(response.status, JSON.stringify(response.body)).toBe(201)
  return response.body
}
const draftOf = (definition: Record<string, unknown>, permissions = definition.permissions) => ({
  name: definition.name,
  description: definition.description,
  permissions,
  scopeMode: definition.scopeMode,
  requireMfa: definition.requireMfa,
  status: definition.status,
  expectedRevision: definition.revision,
})

describe('organization roles and assignments', () => {
  it('class counts reflect student row visibility, not empty occupancy for a classes-only role', async () => {
    expect((await admin.get(`/classes/${fx.id.c1}`)).body.studentCount).toBe(1)
    for (const visibility of [null, 'students', 'finance', 'transport'] as const) {
      const permissions: Permission[] = ['dashboard', 'classes', 'classes.read']
      if (visibility) permissions.push(visibility, `${visibility}.read`)
      const definition = await role(permissions)
      const user = await member(definition)
      const caller = await actor(app, user.id)
      const list = await caller.get('/classes')
      expect(list.status).toBe(200)
      const selected = list.body.items.find((row: { id: string }) => row.id === fx.id.c1)
      expect(selected).toMatchObject({ id: fx.id.c1, studentCount: visibility ? 1 : 0 })
      expect(list.body.items.some((row: { id: string }) => row.id === fx.id.c2)).toBe(false)
      if (!visibility) {
        expect((await caller.get('/students')).status).toBe(403)
        expect((await caller.get(`/students/${fx.id.s1}`)).status).toBe(403)
      }
    }
  })

  it('creates, previews, clones and updates using a revision, with tenant isolation and audit', async () => {
    const original = await role(['dashboard', 'finance', 'finance.read'])
    const updated = await admin.patch(`/roles/${original.id}`, {
      ...draftOf(original),
      name: `${original.name} edited`,
    })
    expect(updated.status).toBe(200)
    expect(updated.body.revision).not.toBe(original.revision)
    expect((await admin.patch(`/roles/${original.id}`, draftOf(original))).status).toBe(409)
    expect((await admin.post(`/roles/${original.id}/preview`, draftOf(original))).status).toBe(409)
    const preview = await admin.post(
      `/roles/${original.id}/preview`,
      draftOf(updated.body, ['dashboard', 'finance', 'finance.read', 'finance.collect']),
    )
    expect(preview.status).toBe(200)
    expect(preview.body.addedPermissions).toEqual(['finance.collect'])
    expect((await foreign.get(`/roles/${original.id}`)).status).toBe(404)
    const copied = await admin.post(`/roles/${original.id}/clone`, { name: `Copy ${unique()}` })
    expect(copied.status).toBe(201)
    expect(copied.body.permissions).toEqual(original.permissions)
    const audit = await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query('SELECT action FROM audit_logs WHERE entity_id = $1 ORDER BY at', [original.id]),
    )
    expect(audit.rows.map((row) => row.action)).toEqual(['role.create', 'role.update'])
  })
  it('protects role definitions, unique names, permission dependencies and class scope', async () => {
    const body = {
      name: `Unique ${unique()}`,
      description: '',
      permissions: ['dashboard'],
      scopeMode: 'branches',
      requireMfa: false,
      status: 'active',
    }
    expect((await manager.post('/roles', body)).status).toBe(403)
    expect((await teacher.get('/roles')).status).toBe(403)
    expect((await admin.post('/roles', body)).status).toBe(201)
    expect((await admin.post('/roles', { ...body, name: body.name.toUpperCase() })).status).toBe(
      409,
    )
    for (const permissions of [
      ['users'],
      ['permissions'],
      ['branches'],
      ['roles.manage'],
      ['finance.collect'],
      ['students.health.write'],
    ]) {
      expect((await admin.post('/roles', { ...body, name: unique(), permissions })).status).toBe(
        400,
      )
    }
    expect(
      (
        await admin.post('/roles', {
          ...body,
          name: unique(),
          permissions: ['finance', 'finance.read'],
          scopeMode: 'classes',
        })
      ).status,
    ).toBe(400)
  })
  it('managers create permitted custom staff in their branches, with working activation delivery', async () => {
    const definition = await role(['dashboard', 'finance', 'finance.read', 'finance.collect'])
    const user = await member(definition, [], manager)
    expect(user.customRoleName).toBe(definition.name)
    expect(app.notifier.sent.at(-1)).toMatchObject({ userId: user.id, kind: 'activation' })
    expect((await manager.patch(`/users/${user.id}`, { customRoleId: definition.id })).status).toBe(
      403,
    )
    expect(
      (
        await manager.put(`/users/${user.id}/permissions`, {
          permissions: { 'finance.collect': false },
        })
      ).status,
    ).toBe(403)
    expect(
      (
        await manager.post('/users', {
          name: 'Outside',
          email: `outside-${unique()}@fk.test`,
          role: 'custom_staff',
          customRoleId: definition.id,
          branchIds: [fx.id.a2],
        })
      ).status,
    ).toBe(403)
    const foreignRole = await role(['dashboard'], 'branches', foreign)
    expect(
      (
        await admin.post('/users', {
          name: 'Foreign role',
          email: `foreign-${unique()}@fk.test`,
          role: 'custom_staff',
          customRoleId: foreignRole.id,
          branchIds: [fx.id.a1],
        })
      ).status,
    ).toBe(404)
  })
  it('rejects class assignments outside branches and requires at least one selected class', async () => {
    const definition = await role(['dashboard', 'students', 'students.read'], 'classes')
    const body = {
      name: 'Scoped',
      email: `scope-${unique()}@fk.test`,
      role: 'custom_staff',
      customRoleId: definition.id,
      branchIds: [fx.id.a1],
    }
    expect((await admin.post('/users', body)).status).toBe(400)
    expect((await admin.post('/users', { ...body, classIds: [fx.id.c2] })).status).toBe(403)
    const user = await member(definition, [fx.id.c1!])
    const caller = await actor(app, user.id)
    expect((await caller.get(`/students/${fx.id.s1}`)).status).toBe(200)
    expect((await caller.get(`/students/${fx.id.s2}`)).status).toBe(404)
    expect((await caller.get(`/students/${fx.id.s3}`)).status).toBe(404)
    expect(
      (await caller.get('/students')).body.items.map((student: { id: string }) => student.id),
    ).toEqual([fx.id.s1])
    expect((await caller.patch(`/students/${fx.id.s1}`, { name: 'Denied' })).status).toBe(403)
    const branches = await caller.get('/branches')
    expect(branches.status).toBe(200)
    expect(branches.body.items.map((branch: { id: string }) => branch.id)).toEqual([fx.id.a1])
  })
  it('a custom cashier collects from invoices without reading student profiles, identities, health or staff payroll', async () => {
    const definition = await role([
      'dashboard',
      'finance',
      'finance.read',
      'finance.collect',
      'finance.receipts',
    ])
    const user = await member(definition)
    const cashier = await actor(app, user.id)
    expect((await cashier.get('/auth/me')).body.customRoleName).toBe(definition.name)
    expect((await cashier.get('/finance/students')).status).toBe(200)
    for (const path of [
      '/students',
      `/students/${fx.id.s1}`,
      `/students/${fx.id.s1}/health`,
      '/users',
      '/roles',
      '/teachers',
      '/payroll',
    ])
      expect((await cashier.get(path)).status, path).toBe(403)
    const issued = await admin.post('/finance/invoices', {
      studentId: fx.id.s1,
      amountMinor: 1000,
      feeType: 'tuition',
      dueOn: '2030-01-01',
    })
    expect(issued.status).toBe(201)
    const collected = await cashier
      .post(`/finance/invoices/${issued.body.id}/collect`, {
        amountMinor: 1000,
        expectedOutstandingMinor: 1000,
        method: 'cash',
      })
      .set('Idempotency-Key', randomUUID())
    expect(collected.status, JSON.stringify(collected.body)).toBe(201)
    expect(
      (
        await cashier.post('/finance/invoices', {
          studentId: fx.id.s1,
          amountMinor: 100,
          feeType: 'tuition',
          dueOn: '2030-01-01',
        })
      ).status,
    ).toBe(403)
    const loaded = await loadTenantContext(app.db, user.id)
    const tables = await withTenant(app.db, loaded!.context, async (tx) => {
      const counts = []
      counts.push((await tx.query('SELECT 1 FROM student_health')).rowCount)
      counts.push((await tx.query('SELECT 1 FROM guardian_identity')).rowCount)
      counts.push((await tx.query('SELECT 1 FROM guardians')).rowCount)
      counts.push((await tx.query('SELECT 1 FROM payroll_records')).rowCount)
      return counts
    })
    expect(tables).toEqual([0, 0, 0, 0])
  })
  it('private child reads are independently projected, and permissions change on the next request', async () => {
    const definition = await role(['dashboard', 'students', 'students.read'])
    const user = await member(definition)
    const caller = await actor(app, user.id)
    const before = await caller.get(`/students/${fx.id.s1}`)
    expect(before.status).toBe(200)
    expect(before.body).toMatchObject({
      guardians: [],
      health: null,
      enrollment: null,
      pickups: [],
    })
    const grant = await admin.patch(
      `/roles/${definition.id}`,
      draftOf(definition, ['dashboard', 'students', 'students.read', 'students.health.read']),
    )
    expect(grant.status).toBe(200)
    expect((await caller.get(`/students/${fx.id.s1}/health`)).status).toBe(200)
    expect(
      (
        await caller.put(`/students/${fx.id.s1}/health`, {
          diseases: 'Denied',
          expectedRevision: 'missing',
        })
      ).status,
    ).toBe(403)
    expect(
      (
        await admin.put(`/users/${user.id}/permissions`, {
          permissions: { 'students.health.read': false },
        })
      ).status,
    ).toBe(200)
    expect((await caller.get(`/students/${fx.id.s1}/health`)).status).toBe(403)
    expect(
      (
        await admin.put(`/users/${user.id}/permissions`, {
          permissions: { 'finance.collect': true },
        })
      ).status,
    ).toBe(403)
  })
  it('a scoped health writer edits only health, without authority to edit the child or another class', async () => {
    const definition = await role(
      ['dashboard', 'students', 'students.read', 'students.health.read', 'students.health.write'],
      'classes',
    )
    const user = await member(definition, [fx.id.c1!])
    const caller = await actor(app, user.id)
    const baseline = await caller.get(`/students/${fx.id.s1}/health`)
    const written = await caller.put(`/students/${fx.id.s1}/health`, {
      diseases: 'Scoped health note',
      allergies: '',
      notes: '',
      expectedRevision: baseline.body.revision,
    })
    expect(written.status, JSON.stringify(written.body)).toBe(200)
    expect(written.body.health.diseases).toBe('Scoped health note')
    expect((await caller.patch(`/students/${fx.id.s1}`, { name: 'Blocked' })).status).toBe(403)
    expect((await caller.get(`/students/${fx.id.s3}/health`)).status).toBe(404)
    expect((await caller.get(`/students/${fx.id.s1}/application.pdf`)).status).toBe(403)
  })
  it('guardian contact writers cannot change identity, while identity writers can create a newly linked identity', async () => {
    const contacts = await role(
      [
        'dashboard',
        'students',
        'students.read',
        'students.guardians.read',
        'students.guardians.write',
      ],
      'classes',
    )
    const contactUser = await member(contacts, [fx.id.c1!])
    const contactCaller = await actor(app, contactUser.id)
    const input = {
      guardian: {
        name: 'New guardian',
        phone: '+201000112266',
        relation: 'guardian',
        nationalId: '29001011234567',
      },
    }
    expect((await contactCaller.post(`/students/${fx.id.s1}/guardians`, input)).status).toBe(403)
    const identity = await role(
      [...contacts.permissions, 'students.identity.read', 'students.identity.write'],
      'classes',
    )
    const identityUser = await member(identity, [fx.id.c1!])
    const identityCaller = await actor(app, identityUser.id)
    const linked = await identityCaller.post(`/students/${fx.id.s1}/guardians`, input)
    expect(linked.status, JSON.stringify(linked.body)).toBe(201)
    const guardian = linked.body.guardians.find(
      (item: { phone: string }) => item.phone === input.guardian.phone,
    )
    expect(guardian.hasNationalId).toBe(true)
    expect(
      (await identityCaller.get(`/students/${fx.id.s1}/guardians/${guardian.id}/national-id`)).body
        .nationalId,
    ).toBe(input.guardian.nationalId)
  })
  it('enrollment writers preserve hidden documents and cannot edit their protected metadata', async () => {
    await admin.put(`/students/${fx.id.s1}/enrollment`, {
      consent: true,
      birthCertificateReceived: true,
      monthlyFeeMinor: 4000,
    })
    const definition = await role([
      'dashboard',
      'students',
      'students.read',
      'students.enrollment.read',
      'students.enrollment.write',
      'students.enrollment.fees',
    ])
    const user = await member(definition)
    const caller = await actor(app, user.id)
    const profile = await caller.get(`/students/${fx.id.s1}`)
    expect(profile.body.enrollment).toMatchObject({
      birthCertificateReceived: null,
      birthCertificateFileId: null,
      paymentReceiptFileId: null,
    })
    expect(
      (
        await caller.put(`/students/${fx.id.s1}/enrollment`, {
          consent: true,
          monthlyFeeMinor: 5000,
        })
      ).status,
    ).toBe(200)
    expect(
      (await caller.put(`/students/${fx.id.s1}/enrollment`, { birthCertificateReceived: false }))
        .status,
    ).toBe(403)
    expect(
      (await caller.put(`/students/${fx.id.s1}/enrollment`, { paymentReceiptFileId: null })).status,
    ).toBe(403)
    expect((await admin.get(`/students/${fx.id.s1}`)).body.enrollment).toMatchObject({
      birthCertificateReceived: true,
      monthlyFeeMinor: 5000,
    })
  })
  it('reception registers and updates enrollment within its branch without access to health, finance or roles', async () => {
    const receptionist = await member(
      await role([
        'dashboard',
        'classes',
        'classes.read',
        'students',
        'students.read',
        'students.write',
        'students.enrollment.read',
        'students.enrollment.write',
        'students.guardians.read',
        'students.guardians.write',
      ]),
    )
    const caller = await actor(app, receptionist.id)
    const input = {
      branchId: fx.id.a1,
      classId: fx.id.c1,
      name: 'Reception enrollment',
      dob: '2022-01-01',
      guardians: [{ name: 'Reception contact', phone: '+201000112277', relation: 'mother' }],
      enrollment: { consent: true },
    }
    for (const fees of [
      { feeCycle: 'monthly' },
      { monthlyFeeMinor: 7500 },
      { annualFeeMinor: 90000 },
      { enrollmentPaymentMethod: 'cash' },
    ]) {
      expect(
        (await caller.post('/students', { ...input, enrollment: { ...input.enrollment, ...fees } }))
          .status,
      ).toBe(403)
    }
    const created = await caller.post('/students', input)
    expect(created.status, JSON.stringify(created.body)).toBe(201)
    const student = `/students/${created.body.id}`
    const fees = {
      feeCycle: 'monthly',
      monthlyFeeMinor: 7500,
      annualFeeMinor: 90000,
      enrollmentPaymentMethod: 'cash',
    }
    expect((await admin.put(`${student}/enrollment`, { consent: true, ...fees })).status).toBe(200)
    for (const change of [
      { feeCycle: null },
      { monthlyFeeMinor: 0 },
      { annualFeeMinor: 1 },
      { enrollmentPaymentMethod: null },
    ]) {
      expect((await caller.put(`${student}/enrollment`, change)).status).toBe(403)
    }
    const updated = await caller.put(`${student}/enrollment`, {
      consent: true,
      receivedBooks: true,
    })
    expect(updated.status, JSON.stringify(updated.body)).toBe(200)
    expect(updated.body.enrollment).toMatchObject({ ...fees, receivedBooks: true })
    expect((await caller.get(`${student}/health`)).status).toBe(403)
    expect(
      (
        await caller.put(`/evaluations${student}/months/2025-01-01`, {
          criteria: [{ name: 'Language', score: 3 }],
        })
      ).status,
    ).toBe(403)
    expect((await caller.get('/finance/invoices')).status).toBe(403)
    expect((await caller.get('/roles')).status).toBe(403)
    expect((await caller.put(`/students/${fx.id.s2}/enrollment`, { consent: true })).status).toBe(
      404,
    )
  })

  it('an educational supervisor manages curriculum and saves evaluation drafts only in the assigned class', async () => {
    const definition = await role(
      [
        'dashboard',
        'classes',
        'classes.read',
        'lms',
        'lms.read',
        'lms.write',
        'students',
        'students.read',
      ],
      'classes',
    )
    const supervisor = await member(definition, [fx.id.c1!])
    const caller = await actor(app, supervisor.id)
    const subjects = (classId: string) => `/lms/classes/${classId}/subjects`
    const created = await caller.post(subjects(fx.id.c1!), { name: 'Supervisor subject' })
    expect(created.status, JSON.stringify(created.body)).toBe(201)
    expect((await caller.get(subjects(fx.id.c1!))).body.items).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: created.body.id })]),
    )
    for (const classId of [fx.id.c3!, fx.id.c2!]) {
      expect((await caller.get(subjects(classId))).status).toBe(404)
      expect((await caller.post(subjects(classId), { name: 'Outside scope' })).status).toBe(404)
    }
    const evaluationPath = `/evaluations/students/${fx.id.s1}/months/2025-01-01`
    const evaluation = { criteria: [{ name: 'Language', score: 3 }] }
    const saved = await admin.put(evaluationPath, evaluation)
    expect(saved.status, JSON.stringify(saved.body)).toBe(200)
    const otherEvaluation = await admin.put(
      `/evaluations/students/${fx.id.s3}/months/2025-01-01`,
      evaluation,
    )
    expect(otherEvaluation.status, JSON.stringify(otherEvaluation.body)).toBe(200)
    expect((await caller.get(`/evaluations/${saved.body.id}`)).status).toBe(200)
    expect((await caller.get(`/evaluations/${otherEvaluation.body.id}`)).status).toBe(404)
    expect((await caller.put(evaluationPath, evaluation)).status).toBe(403)

    const grant = await admin.patch(
      `/roles/${definition.id}`,
      draftOf(definition, [...definition.permissions, 'students.evaluations.save']),
    )
    expect(grant.status, JSON.stringify(grant.body)).toBe(200)
    const replaced = await caller.put(evaluationPath, {
      criteria: [{ name: 'Counting', score: 4 }],
    })
    expect(replaced.status, JSON.stringify(replaced.body)).toBe(200)
    expect(replaced.body.id).toBe(saved.body.id)
    expect(replaced.body.criteria).toEqual([{ name: 'Counting', score: 4, note: '' }])
    expect(replaced.body.fingerprint).not.toBe(saved.body.fingerprint)
    const createdDraft = await caller.put(
      `/evaluations/students/${fx.id.s1}/months/2025-02-01`,
      evaluation,
    )
    expect(createdDraft.status, JSON.stringify(createdDraft.body)).toBe(200)
    expect(createdDraft.body.criteria).toEqual([{ name: 'Language', score: 3, note: '' }])
    for (const studentId of [fx.id.s3, fx.id.s2]) {
      expect(
        (await caller.put(`/evaluations/students/${studentId}/months/2025-01-01`, evaluation))
          .status,
      ).toBe(404)
    }
    expect((await caller.patch(`/students/${fx.id.s1}`, { name: 'Denied' })).status).toBe(403)
    expect((await caller.post(`/evaluations/${saved.body.id}/publish`)).status).toBe(403)
    expect((await caller.delete(`/evaluations/${saved.body.id}`)).status).toBe(403)
    const revoked = await admin.patch(
      `/roles/${definition.id}`,
      draftOf(grant.body, definition.permissions),
    )
    expect(revoked.status).toBe(200)
    expect((await caller.put(evaluationPath, evaluation)).status).toBe(403)
    expect((await caller.get(`/evaluations/${saved.body.id}`)).body.criteria).toEqual([])
    expect((await caller.get('/payroll')).status).toBe(403)
    expect((await caller.get('/users')).status).toBe(403)
    expect((await caller.get('/roles')).status).toBe(403)
  })

  it('transport lists only routes in the assigned branch and limits riders to basic fields', async () => {
    const own = await admin.post('/transport/routes', { branchId: fx.id.a1, name: 'Own route' })
    const away = await admin.post('/transport/routes', { branchId: fx.id.a2, name: 'Away route' })
    expect(own.status).toBe(201)
    expect(away.status).toBe(201)
    expect(
      (await admin.put(`/transport/routes/${own.body.id}/students`, { studentIds: [fx.id.s1] }))
        .status,
    ).toBe(200)
    const employee = await member(await role(['dashboard', 'transport', 'transport.read']))
    const caller = await actor(app, employee.id)
    const routes = await caller.get('/transport/routes')
    expect(routes.status).toBe(200)
    expect(routes.body.items.map((item: { id: string }) => item.id)).toEqual([own.body.id])
    const detail = await caller.get(`/transport/routes/${own.body.id}`)
    expect(detail.status).toBe(200)
    expect(detail.body.riders).toEqual([
      { id: fx.id.s1, name: 'Scoped student one', classId: fx.id.c1 },
    ])
    expect((await caller.get(`/transport/routes/${away.body.id}`)).status).toBe(404)
    expect((await caller.get(`/students/${fx.id.s1}`)).status).toBe(403)
    expect((await caller.get(`/pickup/children/${fx.id.s1}/review`)).status).toBe(403)
  })

  it('a branch manager can update their class but cannot read or update another branch', async () => {
    expect((await manager.get(`/classes/${fx.id.c1}`)).status).toBe(200)
    expect((await manager.patch(`/classes/${fx.id.c1}`, { name: 'Manager class' })).status).toBe(
      200,
    )
    expect((await manager.get(`/classes/${fx.id.c2}`)).status).toBe(404)
    expect((await manager.patch(`/classes/${fx.id.c2}`, { name: 'Outside scope' })).status).toBe(
      404,
    )
  })

  it('deactivation requires reassignment and archived roles cannot be assigned', async () => {
    const definition = await role(['dashboard'])
    const user = await member(definition)
    const disabled = { ...draftOf(definition), status: 'inactive' }
    expect((await admin.patch(`/roles/${definition.id}`, disabled)).status).toBe(409)
    expect(
      (await admin.patch(`/users/${user.id}`, { role: 'accountant', customRoleId: null })).status,
    ).toBe(200)
    expect((await admin.patch(`/roles/${definition.id}`, disabled)).status).toBe(200)
    expect(
      (
        await admin.patch(`/users/${user.id}`, {
          role: 'custom_staff',
          customRoleId: definition.id,
        })
      ).status,
    ).toBe(409)
  })
  it('new sensitive grants require verified MFA for existing access and refresh sessions', async () => {
    const definition = await role([
      'dashboard',
      'students',
      'students.read',
      'students.health.read',
    ])
    const user = await member(definition)
    const caller = await actor(app, user.id)
    const raw = `role-refresh-${randomUUID()}-${randomUUID()}`
    const familyId = randomUUID()
    await withTenant(app.db, adminCtx(fx.org), async (tx) => {
      await tx.query('UPDATE sessions SET mfa_verified = false WHERE user_id = $1', [user.id])
      await tx.query(
        `INSERT INTO sessions (organization_id,user_id,family_id,token_hash,expires_at,family_expires_at,mfa_verified)
        VALUES ($1,$2,$3,$4,now()+interval '1 day',now()+interval '1 day',false)`,
        [fx.org, user.id, familyId, createHash('sha256').update(raw).digest('hex')],
      )
    })
    expect((await caller.get('/auth/me')).status).toBe(200)
    const grants = [...definition.permissions, 'students.health.write']
    const preview = await admin.post(`/roles/${definition.id}/preview`, draftOf(definition, grants))
    expect(preview.body.mfaChanged).toBe(true)
    expect((await admin.patch(`/roles/${definition.id}`, draftOf(definition, grants))).status).toBe(
      200,
    )
    expect((await caller.get('/auth/me')).status).toBe(401)
    await expect(
      app.services.auth.refresh(raw, {
        ip: '127.0.0.1',
        userAgent: 'roles test',
        requestId: unique(),
      }),
    ).rejects.toMatchObject({ status: 401 })
    expect((await loadTenantContext(app.db, user.id))?.user.requireMfa).toBe(true)
  })
})
