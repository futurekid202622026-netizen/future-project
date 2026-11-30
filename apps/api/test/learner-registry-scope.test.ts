import { randomUUID } from 'node:crypto'
import { withTenant } from '@fk/db'
import {
  blankServiceOffer,
  serviceOfferAgreement,
  type Permission,
  type Role,
  type ServiceOfferDefinition,
  type ServiceOfferVersion,
} from '@fk/shared'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { adminCtx, seedFixture, type Fixture } from './fixture'
import { buildApp } from './helpers'
import { actor, type Actor } from './http'

let app: ReturnType<typeof buildApp>
let fx: Fixture
let other: Fixture
let admin: Actor
let foreign: Actor
let classroom: string
let siblingClassroom: string
let otherClassroom: string
let assignedLearner: string
let siblingLearner: string
let remoteLearner: string
let withdrawnLearner: string
let today: string
let yesterday: string
let tomorrow: string

const READ: Permission[] = ['dashboard', 'learners', 'learners.read']
const CREATE: Permission[] = [...READ, 'learners.create']
const EDIT: Permission[] = [...READ, 'learners.write']
const ALL: Permission[] = [...CREATE, 'learners.write']
const endpoint = '/learners/scoped'
const context = () => ({ ...adminCtx(fx.org), userId: fx.id.admin! })
const path = (id: string) => `${endpoint}/${id}`
const ids = (response: { status: number; body: { items: { id: string }[] } }) => {
  expect(response.status, JSON.stringify(response.body)).toBe(200)
  return response.body.items.map((row) => row.id)
}

beforeAll(async () => {
  app = buildApp()
  fx = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  other = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  admin = await actor(app, fx.id.admin!)
  foreign = await actor(app, other.id.admin!)
  await withTenant(app.db, context(), async (tx) => {
    const days = (
      await tx.query<{ today: string; yesterday: string; tomorrow: string }>(
        'SELECT app.organization_today()::text AS today,(app.organization_today()-1)::text AS yesterday,(app.organization_today()+1)::text AS tomorrow',
      )
    ).rows[0]!
    ;({ today, yesterday, tomorrow } = days)
    const classes: string[] = []
    for (const branch of [fx.id.a1!, fx.id.a1!, fx.id.a2!]) {
      classes.push(
        (
          await tx.query<{ id: string }>(
            'INSERT INTO classes(organization_id,branch_id,name) VALUES($1,$2,$3) RETURNING id',
            [fx.org, branch, `Scoped registry class ${randomUUID()}`],
          )
        ).rows[0]!.id,
      )
    }
    ;[classroom, siblingClassroom, otherClassroom] = classes as [string, string, string]
  })
  assignedLearner = await nursery(fx.id.a1!, classroom)
  siblingLearner = await nursery(fx.id.a1!, siblingClassroom)
  remoteLearner = await nursery(fx.id.a2!, otherClassroom)
  withdrawnLearner = await nursery(fx.id.a1!, classroom, true)
})

afterAll(async () => app.close())

async function nursery(branch: string, classId: string, withdrawn = false) {
  return withTenant(
    app.db,
    context(),
    async (tx) =>
      (
        await tx.query<{ id: string }>(
          `INSERT INTO students(organization_id,branch_id,class_id,name,dob,gender,address,status,withdrawn_on)
         VALUES($1,$2,$3,$4,'2022-03-10','girl','Private nursery address',$5,$6::date) RETURNING id`,
          [
            fx.org,
            branch,
            classId,
            `Scoped child ${randomUUID()}`,
            withdrawn ? 'withdrawn' : 'active',
            withdrawn ? today : null,
          ],
        )
      ).rows[0]!.id,
  )
}

async function independent(branch = fx.id.a1!, name = `Scoped independent ${randomUUID()}`) {
  const response = await admin
    .post('/learners', {
      registrationBranchId: branch,
      name,
      dob: '2019-02-28',
      address: 'Private independent address',
    })
    .set('Idempotency-Key', randomUUID())
  expect(response.status, JSON.stringify(response.body)).toBe(201)
  return response.body as { id: string; name: string; revision: string }
}

type CustomRole = {
  id: string
  name: string
  permissions: Permission[]
  scopeMode: 'branches' | 'classes'
  requireMfa: boolean
  revision: string
}
async function custom(
  permissions: Permission[] = READ,
  scopeMode: 'branches' | 'classes' = 'branches',
  branches: string[] = [fx.id.a1!],
  classes: string[] = [],
) {
  const role = await admin.post('/roles', {
    name: `Scoped registry role ${randomUUID()}`,
    permissions,
    scopeMode,
    requireMfa: permissions.includes('learners.write'),
    status: 'active',
  })
  expect(role.status, JSON.stringify(role.body)).toBe(201)
  const staff = await admin.post('/users', {
    name: `Scoped registry staff ${randomUUID()}`,
    email: `${randomUUID()}@fk.test`,
    role: 'custom_staff',
    customRoleId: role.body.id,
    branchIds: branches,
    classIds: classes,
  })
  expect(staff.status, JSON.stringify(staff.body)).toBe(201)
  return {
    id: staff.body.id as string,
    caller: await actor(app, staff.body.id),
    role: role.body as CustomRole,
  }
}

async function grant(userId: string, permissions: Permission[]) {
  const response = await admin.put(`/users/${userId}/permissions`, {
    permissions: Object.fromEntries(
      permissions.filter((key) => key !== 'dashboard').map((key) => [key, true]),
    ),
  })
  expect(response.status, JSON.stringify(response.body)).toBe(200)
}

async function staff(role: Role, branchIds = [fx.id.a1!], classIds: string[] = []) {
  const response = await admin.post('/users', {
    role,
    name: `Scoped ${role} ${randomUUID()}`,
    email: `${randomUUID()}@fk.test`,
    branchIds,
    classIds,
  })
  expect(response.status, JSON.stringify(response.body)).toBe(201)
  // Teacher classIds on the general create form are not legacy class-teacher bindings.
  // Use the same explicit dated work-place operation that administrators use in the product.
  if (role === 'teacher' && classIds.length)
    await assigned(
      response.body.id,
      classIds.map((classId) => ({
        branchId: branchIds[0]!,
        classId,
        validFrom: today,
        validUntil: null,
      })),
    )
  return { id: response.body.id as string, caller: await actor(app, response.body.id) }
}

async function assigned(
  userId: string,
  entries: {
    branchId: string
    classId: string | null
    validFrom: string
    validUntil: string | null
  }[],
  revision = '0',
) {
  const response = await admin.put(`/users/${userId}/assignments`, {
    expectedRevision: revision,
    reason: 'Reviewed registry work places',
    entries,
  })
  expect(response.status, JSON.stringify(response.body)).toBe(200)
  return response.body.revision as string
}

function basic(value: Record<string, unknown>, id: string) {
  expect(Object.keys(value).sort()).toEqual(
    [
      'accessLevel',
      'id',
      'name',
      'ageYears',
      'gender',
      'canEdit',
      'editRestriction',
      'nurseryEnrollment',
    ].sort(),
  )
  expect(value).toMatchObject({
    accessLevel: 'basic',
    id,
    canEdit: false,
    editRestriction: 'read_only_role',
    nurseryEnrollment: null,
  })
  expect(typeof value.ageYears).toBe('number')
}

describe('scoped learner registry capabilities', () => {
  it('does not add registry access to existing default staff or accountant/parent accounts', async () => {
    for (const userId of [fx.id.m1!, fx.id.t1!, fx.id.acc1!]) {
      const caller = await actor(app, userId)
      expect((await caller.get(endpoint)).status).toBe(403)
      expect((await caller.get(`${endpoint}/branches`)).status).toBe(403)
      expect((await caller.get('/learners')).status).toBe(403)
    }
    const parentId = await withTenant(
      app.db,
      context(),
      async (tx) =>
        (
          await tx.query<{ id: string }>(
            `INSERT INTO users(organization_id,role,name,email) VALUES($1,'parent','Scoped parent',$2) RETURNING id`,
            [fx.org, `${randomUUID()}@fk.test`],
          )
        ).rows[0]!.id,
    )
    const parent = await actor(app, parentId)
    expect((await parent.get(endpoint)).status).toBe(403)
    for (const userId of [fx.id.acc1!, parentId]) {
      const denied = await admin.put(`/users/${userId}/permissions`, {
        permissions: { learners: true, 'learners.read': true },
      })
      if (userId === parentId) expect([403, 404]).toContain(denied.status)
      else expect(denied.status).toBe(400)
    }
  })

  it('requires explicit complete read grants and keeps existing administration APIs closed', async () => {
    const manager = await staff('branch_manager')
    await grant(manager.id, READ)
    expect(ids(await manager.caller.get(endpoint))).toContain(assignedLearner)
    expect((await manager.caller.get('/learners')).status).toBe(403)
    expect((await manager.caller.get(`/learners/${assignedLearner}`)).status).toBe(403)
    expect((await manager.caller.get(`/learners/${assignedLearner}/family`)).status).toBe(403)
    expect((await manager.caller.get(`/learners/${assignedLearner}/service-requests`)).status).toBe(
      403,
    )
    expect(
      (await manager.caller.post(`/learners/${assignedLearner}/nursery-enrollment`, {})).status,
    ).toBe(403)
    const definition = await admin.post('/roles', {
      name: `Incomplete registry ${randomUUID()}`,
      permissions: ['dashboard', 'learners.create'],
      scopeMode: 'branches',
      requireMfa: false,
      status: 'active',
    })
    expect(definition.status).toBe(400)
    const classWriter = await admin.post('/roles', {
      name: `Invalid class writer ${randomUUID()}`,
      permissions: ALL,
      scopeMode: 'classes',
      requireMfa: true,
      status: 'active',
    })
    expect(classWriter.status).toBe(400)
  })

  it('returns branch-owned identity records and rejects other branch/tenant identifiers without leaking them', async () => {
    const own = await independent()
    const remote = await independent(fx.id.a2!)
    const reader = await custom()
    const visible = ids(await reader.caller.get(`${endpoint}?limit=100`))
    expect(visible).toEqual(
      expect.arrayContaining([own.id, assignedLearner, siblingLearner, withdrawnLearner]),
    )
    expect(visible).not.toContain(remote.id)
    expect(visible).not.toContain(remoteLearner)
    const detail = await reader.caller.get(path(own.id))
    expect(detail.status).toBe(200)
    expect(detail.headers['cache-control']).toBe('private, no-store')
    expect(detail.body).toMatchObject({
      accessLevel: 'identity',
      id: own.id,
      dob: '2019-02-28',
      canEdit: false,
      editRestriction: 'missing_permission',
    })
    expect((await reader.caller.get(path(remote.id))).status).toBe(404)
    expect(ids(await reader.caller.get(`${endpoint}?branchId=${fx.id.a2}`))).toEqual([])
    expect((await foreign.get(path(own.id))).status).toBe(404)
    expect(
      (await foreign.patch(path(own.id), { expectedRevision: '1', name: 'Foreign change' })).status,
    ).toBe(404)
    expect((await reader.caller.get(`${endpoint}/branches`)).body.items).toEqual([
      { id: fx.id.a1, name: 'Branch One', canCreate: false },
    ])
  })

  it('limits explicitly granted teachers and class-scoped staff to basic currently assigned learners', async () => {
    const teacher = await staff('teacher', [fx.id.a1!], [classroom])
    await grant(teacher.id, READ)
    const classroomReader = await custom(READ, 'classes', [fx.id.a1!], [classroom])
    for (const caller of [teacher.caller, classroomReader.caller]) {
      const response = await caller.get(`${endpoint}?limit=100`)
      expect(ids(response)).toEqual([assignedLearner])
      basic(response.body.items[0], assignedLearner)
      const detail = await caller.get(path(assignedLearner))
      expect(detail.status).toBe(200)
      basic(detail.body, assignedLearner)
      for (const id of [siblingLearner, remoteLearner, withdrawnLearner])
        expect((await caller.get(path(id))).status).toBe(404)
      expect((await caller.get(`${endpoint}?origin=legacy_nursery`)).status).toBe(400)
      expect((await caller.get(`${endpoint}/branches`)).body.items).toEqual([
        { id: fx.id.a1, name: 'Branch One', canCreate: false },
      ])
      expect(
        (
          await caller
            .post(endpoint, {
              registrationBranchId: fx.id.a1,
              name: 'Forbidden class create',
              dob: '2019-01-01',
            })
            .set('Idempotency-Key', randomUUID())
        ).status,
      ).toBe(403)
      expect(
        (
          await caller.patch(path(assignedLearner), {
            expectedRevision: '1',
            name: 'Forbidden class edit',
          })
        ).status,
      ).toBe(403)
    }
  })

  it('separates creation from editing, preserves identity-only creation and guards exact replay by current scope', async () => {
    const creator = await custom(CREATE)
    const data = {
      registrationBranchId: fx.id.a1,
      name: `Scoped create ${randomUUID()}`,
      dob: '2019-02-28',
      address: 'Created address',
    }
    const key = randomUUID()
    const created = await creator.caller.post(endpoint, data).set('Idempotency-Key', key)
    expect(created.status, JSON.stringify(created.body)).toBe(201)
    expect(created.body).toMatchObject({
      accessLevel: 'identity',
      origin: 'independent',
      nurseryEnrollment: null,
      canEdit: false,
    })
    expect((await creator.caller.post(endpoint, data).set('Idempotency-Key', key)).body.id).toBe(
      created.body.id,
    )
    const changed = await creator.caller
      .post(endpoint, { ...data, name: 'Changed command' })
      .set('Idempotency-Key', key)
    expect(changed.status).toBe(409)
    expect(
      (
        await creator.caller.patch(path(created.body.id), {
          expectedRevision: '1',
          name: 'Create is not edit',
        })
      ).status,
    ).toBe(403)
    expect(
      (
        await creator.caller
          .post(endpoint, { ...data, registrationBranchId: fx.id.a2 })
          .set('Idempotency-Key', randomUUID())
      ).status,
    ).toBe(403)
    expect((await creator.caller.get(`${endpoint}/branches`)).body.items).toEqual([
      { id: fx.id.a1, name: 'Branch One', canCreate: true },
    ])
    const sideEffects = await withTenant(app.db, context(), (tx) =>
      tx.query<{ n: number }>(
        `SELECT (SELECT count(*) FROM students WHERE id=$1)+(SELECT count(*) FROM nursery_enrollments WHERE learner_id=$1)+(SELECT count(*) FROM student_guardians WHERE student_id=$1)+(SELECT count(*) FROM service_registration_requests WHERE learner_id=$1)+(SELECT count(*) FROM finance_ledger_accounts WHERE learner_id=$1) AS n`,
        [created.body.id],
      ),
    )
    expect(Number(sideEffects.rows[0]!.n)).toBe(0)
    await assigned(creator.id, [
      { branchId: fx.id.a2!, classId: null, validFrom: today, validUntil: null },
    ])
    expect((await creator.caller.get(path(created.body.id))).status).toBe(404)
    const replay = await creator.caller.post(endpoint, data).set('Idempotency-Key', key)
    expect([403, 404]).toContain(replay.status)
    expect(JSON.stringify(replay.body)).not.toContain(data.name)
  })

  it('updates one permitted identity with its revision without granting creation or other administrative operations', async () => {
    const identity = await independent()
    const editor = await custom(EDIT)
    const detail = await editor.caller.get(path(identity.id))
    expect(detail.body).toMatchObject({ canEdit: true, editRestriction: null, revision: '1' })
    const changed = await editor.caller.patch(path(identity.id), {
      expectedRevision: '1',
      name: 'Permitted scoped change',
    })
    expect(changed.status, JSON.stringify(changed.body)).toBe(200)
    expect(changed.body).toMatchObject({ name: 'Permitted scoped change', revision: '2' })
    expect(
      (
        await editor.caller.patch(path(identity.id), {
          expectedRevision: '1',
          address: 'Stale address',
        })
      ).status,
    ).toBe(409)
    expect(
      (
        await editor.caller
          .post(endpoint, {
            registrationBranchId: fx.id.a1,
            name: 'Edit is not create',
            dob: '2020-01-01',
          })
          .set('Idempotency-Key', randomUUID())
      ).status,
    ).toBe(403)
    expect(
      (
        await editor.caller.patch(`/learners/${identity.id}`, {
          expectedRevision: '2',
          name: 'Old route remains admin',
        })
      ).status,
    ).toBe(403)
    expect((await editor.caller.get(`/learners/${identity.id}/family`)).status).toBe(403)
    expect((await editor.caller.get(`/learners/${identity.id}/service-requests`)).status).toBe(403)
    expect(
      (await editor.caller.post(`/learners/${identity.id}/nursery-enrollment`, {})).status,
    ).toBe(403)
  })

  it('uses organization-date inclusive work places and removes stale legacy scope without signing in again', async () => {
    const reader = await custom(ALL)
    const identity = await independent()
    expect((await reader.caller.get(path(identity.id))).status).toBe(200)
    let revision = await assigned(reader.id, [
      { branchId: fx.id.a1!, classId: null, validFrom: tomorrow, validUntil: null },
    ])
    expect(ids(await reader.caller.get(endpoint))).toEqual([])
    expect((await reader.caller.get(path(identity.id))).status).toBe(404)
    revision = await assigned(
      reader.id,
      [{ branchId: fx.id.a1!, classId: null, validFrom: today, validUntil: today }],
      revision,
    )
    expect((await reader.caller.get(path(identity.id))).status).toBe(200)
    await assigned(
      reader.id,
      [{ branchId: fx.id.a1!, classId: null, validFrom: yesterday, validUntil: yesterday }],
      revision,
    )
    expect(ids(await reader.caller.get(endpoint))).toEqual([])
    expect((await reader.caller.get(`${endpoint}/branches`)).body.items).toEqual([])
    expect(
      (
        await reader.caller.patch(path(identity.id), {
          expectedRevision: '1',
          name: 'Expired scope edit',
        })
      ).status,
    ).toBe(404)
  })

  it('rechecks role definition grants and account state for an already signed-in caller', async () => {
    const identity = await independent()
    const reader = await custom(READ)
    expect((await reader.caller.get(path(identity.id))).status).toBe(200)
    const changed = await admin.patch(`/roles/${reader.role.id}`, {
      name: reader.role.name,
      description: null,
      permissions: ['dashboard'],
      scopeMode: 'branches',
      requireMfa: false,
      status: 'active',
      expectedRevision: reader.role.revision,
    })
    expect(changed.status, JSON.stringify(changed.body)).toBe(200)
    const denied = await reader.caller.get(path(identity.id))
    expect(denied.status).toBe(403)
    expect(JSON.stringify(denied.body)).not.toContain(identity.name)
    const another = await custom()
    await withTenant(app.db, context(), (tx) =>
      tx.query("UPDATE users SET status='inactive' WHERE id=$1", [another.id]),
    )
    expect((await another.caller.get(endpoint)).status).toBe(401)
  })

  it('binds cursor filters and refuses origin filtering for a basic reader', async () => {
    const marker = `Scoped page ${randomUUID()}`
    await independent(fx.id.a1!, `${marker} A`)
    await independent(fx.id.a1!, `${marker} B`)
    const reader = await custom()
    const first = await reader.caller.get(`${endpoint}?q=${encodeURIComponent(marker)}&limit=1`)
    expect(first.status).toBe(200)
    expect(first.body.nextCursor).toBeTruthy()
    const second = await reader.caller.get(
      `${endpoint}?q=${encodeURIComponent(marker)}&limit=1&cursor=${encodeURIComponent(first.body.nextCursor)}`,
    )
    expect(second.status).toBe(200)
    expect(second.body.items).toHaveLength(1)
    expect(second.body.items[0].id).not.toBe(first.body.items[0].id)
    expect(
      (
        await reader.caller.get(
          `${endpoint}?branchId=${fx.id.a2}&cursor=${encodeURIComponent(first.body.nextCursor)}`,
        )
      ).status,
    ).toBe(400)
    expect((await reader.caller.get(`${endpoint}?cursor=invalid`)).status).toBe(400)
  })

  it('allows only the administrator to delegate registry grants and refuses teacher write authority', async () => {
    const teacher = await staff('teacher', [fx.id.a1!], [classroom])
    const managerMember = await staff('branch_manager')
    await grant(managerMember.id, READ)
    const manager = managerMember.caller
    const delegated = await manager.put(`/users/${teacher.id}/permissions`, {
      permissions: { learners: true, 'learners.read': true },
    })
    expect(delegated.status).toBe(403)
    expect((await teacher.caller.get(endpoint)).status).toBe(403)
    // A reusable role cannot bypass the same delegation ceiling when the
    // manager already owns every permission in that role.
    const reusable = await custom(READ)
    const assignedRole = await manager.post('/users', {
      name: 'Indirect registry delegation',
      email: `${randomUUID()}@fk.test`,
      role: 'custom_staff',
      customRoleId: reusable.role.id,
      branchIds: [fx.id.a1],
      classIds: [],
    })
    expect(assignedRole.status, JSON.stringify(assignedRole.body)).toBe(403)
    for (const key of ['learners.create', 'learners.write']) {
      const denied = await admin.put(`/users/${teacher.id}/permissions`, {
        permissions: { learners: true, 'learners.read': true, [key]: true },
      })
      expect(denied.status, JSON.stringify(denied.body)).toBe(400)
    }
    await grant(teacher.id, READ)
    expect((await teacher.caller.get(path(assignedLearner))).status).toBe(200)
  })

  it('withdraws a built-in employee registry grant from the same session without losing the identity', async () => {
    const identity = await independent()
    const manager = await staff('branch_manager')
    await grant(manager.id, CREATE)
    expect((await manager.caller.get(path(identity.id))).status).toBe(200)
    const revoked = await admin.put(`/users/${manager.id}/permissions`, {
      permissions: { learners: false, 'learners.read': false, 'learners.create': false },
    })
    expect(revoked.status, JSON.stringify(revoked.body)).toBe(200)
    const denied = await manager.caller.get(path(identity.id))
    expect(denied.status).toBe(403)
    expect(JSON.stringify(denied.body)).not.toContain(identity.name)
    expect((await manager.caller.get(`${endpoint}/branches`)).status).toBe(403)
    expect((await admin.get(`/learners/${identity.id}`)).body.name).toBe(identity.name)
  })
})

async function serviceWorld() {
  const serviceResponse = await admin.post('/services', {
    name: `Registry service ${randomUUID()}`,
  })
  expect(serviceResponse.status).toBe(201)
  const service = serviceResponse.body.id as string
  const rules = await admin.post(`/services/${service}/policies/quick-registration`, {
    policyId: randomUUID(),
    name: `Registry rules ${randomUUID()}`,
    branchId: null,
    expectedVersionId: null,
    expectedRevision: null,
    content: 'Explicit registry test policy',
    registrationRules: {
      schemaVersion: 1,
      groupSelection: 'staff_assignment',
      seatConfirmation: 'before_payment',
      learnerAccess: 'family_only',
    },
  })
  expect(rules.status, JSON.stringify(rules.body)).toBe(201)
  const policyId = rules.body.policy.id as string
  const policyVersionId = rules.body.version.id as string
  const definition: ServiceOfferDefinition = {
    ...blankServiceOffer(),
    levelName: 'Registry level',
    startsOn: today,
    endsOn: tomorrow,
    ageOn: today,
    minAgeMonths: 0,
    ageMaxMode: 'unbounded',
    capacity: 5,
    paymentOptions: 'full_only',
    agreement: {
      ...blankServiceOffer().agreement,
      billingModel: 'fixed_total',
      currency: 'EGP',
      amountMinor: 10000,
      paymentMode: 'full',
      installments: [],
      terms: 'Saved registry agreement',
    },
  }
  const plan = async () => {
    const groupResponse = await admin.post(`/services/${service}/groups`, {
      name: `Registry group ${randomUUID()}`,
      branchId: fx.id.a1,
      deliveryMode: 'in_person',
    })
    expect(groupResponse.status).toBe(201)
    const groupId = groupResponse.body.id as string
    const base = `/services/${service}/groups/${groupId}/offer`
    const offer = await admin.post(base, { name: 'Registry offer', reason: 'Registry offer setup' })
    expect(offer.status).toBe(201)
    let version = offer.body.version as ServiceOfferVersion
    let response = await admin.put(`${base}/versions/${version.id}`, {
      expectedRevision: version.revision,
      definition,
      policyId,
      policyVersionId,
      effectiveFrom: today,
      reason: 'Prepared registry offer',
    })
    expect(response.status, JSON.stringify(response.body)).toBe(200)
    version = response.body as ServiceOfferVersion
    for (const action of ['submit', 'approve']) {
      response = await admin.post(`${base}/versions/${version.id}/actions`, {
        expectedRevision: version.revision,
        action,
        reason: 'Approve registry offer',
      })
      expect(response.status, JSON.stringify(response.body)).toBe(200)
      version = response.body as ServiceOfferVersion
    }
    return { groupId, version }
  }
  const source = await plan()
  const target = await plan()
  return { service, policyId, policyVersionId, definition, source, target }
}

async function serviceAssignment(
  member: Awaited<ReturnType<typeof custom>>,
  serviceId: string,
  groupId: string | null,
  entries = true,
  expectedRevision = '0',
) {
  const response = await admin.put(`/users/${member.id}/service-assignments`, {
    expectedRevision,
    expectedRole: {
      role: 'custom_staff',
      customRoleId: member.role.id,
      scopeMode: member.role.scopeMode,
    },
    reason: 'Registry service assignment',
    entries: entries
      ? [{ serviceId, branchId: fx.id.a1, groupId, validFrom: today, validUntil: null }]
      : [],
  })
  expect(response.status, JSON.stringify(response.body)).toBe(200)
  return response.body.revision as string
}

async function serviceMember(permissions: Permission[], scopeMode: 'branches' | 'classes') {
  // User creation requires a valid initial branch/class. An explicit empty nursery
  // snapshot then revokes those bindings; only the separately dated service scope remains.
  const member = await custom(
    permissions,
    scopeMode,
    [fx.id.a2!],
    scopeMode === 'classes' ? [otherClassroom] : [],
  )
  await assigned(member.id, [])
  return member
}

describe('actual service membership and shared learner identity', () => {
  it('does not expose draft or priced-source rosters and exposes actual current group membership only', async () => {
    const world = await serviceWorld()
    const learner = await independent(fx.id.a2!)
    const serviceRead: Permission[] = [...READ, 'services', 'services.read']
    const sourceReader = await serviceMember(serviceRead, 'classes')
    const targetReader = await serviceMember(serviceRead, 'classes')
    const wideReader = await serviceMember(serviceRead, 'branches')
    await serviceAssignment(sourceReader, world.service, world.source.groupId)
    await serviceAssignment(targetReader, world.service, world.target.groupId)
    await serviceAssignment(wideReader, world.service, null)
    const request = await admin.post(`/learners/${learner.id}/service-requests`, {
      requestKey: randomUUID(),
      serviceId: world.service,
      branchId: fx.id.a1,
      reason: 'Registry service request',
    })
    expect(request.status, JSON.stringify(request.body)).toBe(201)
    const requestPath = `/learners/${learner.id}/service-requests/${request.body.request.id}`
    const saved = await admin.put(requestPath, {
      expectedRevision: request.body.revision,
      groupId: null,
      offerVersionId: world.source.version.id,
      policyId: world.policyId,
      policyVersionId: world.policyVersionId,
      levelName: world.definition.levelName,
      startsOn: today,
      endsOn: tomorrow,
      agreement: serviceOfferAgreement(world.definition, 'full'),
      reason: 'Price source awaiting assignment',
    })
    expect(saved.status, JSON.stringify(saved.body)).toBe(200)
    for (const member of [sourceReader, targetReader, wideReader])
      expect((await member.caller.get(path(learner.id))).status).toBe(404)
    const issued = await admin.post('/finance/service-invoices/from-request', {
      requestId: saved.body.request.id,
      expectedRevision: saved.body.revision,
      dueOn: today,
      reason: 'Registry invoiced agreement',
    })
    expect(issued.status, JSON.stringify(issued.body)).toBe(201)
    const confirmed = await admin.post(`${requestPath}/confirm`, {
      expectedRevision: saved.body.revision,
      reason: 'Registry confirmed waiting registration',
    })
    expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(201)
    expect(confirmed.body.enrollment.groupId).toBeNull()
    expect((await sourceReader.caller.get(path(learner.id))).status).toBe(404)
    expect((await targetReader.caller.get(path(learner.id))).status).toBe(404)
    expect((await wideReader.caller.get(path(learner.id))).status).toBe(200)
    const assignment = await admin.post(`${requestPath}/assign-group`, {
      expectedRevision: saved.body.revision,
      groupId: world.target.groupId,
      expectedCapacityVersionId: world.target.version.id,
      reason: 'Actual registry group',
    })
    expect(assignment.status, JSON.stringify(assignment.body)).toBe(201)
    const actual = await targetReader.caller.get(path(learner.id))
    expect(actual.status, JSON.stringify(actual.body)).toBe(200)
    basic(actual.body, learner.id)
    expect((await sourceReader.caller.get(path(learner.id))).status).toBe(404)
    await serviceAssignment(targetReader, world.service, world.target.groupId, false, '1')
    expect((await targetReader.caller.get(path(learner.id))).status).toBe(404)
  })

  it('reserves shared cross-branch changes to the administrator through canonical and legacy nursery paths', async () => {
    const world = await serviceWorld()
    const learner = await independent(fx.id.a1!)
    const request = await admin.post(`/learners/${learner.id}/service-requests`, {
      requestKey: randomUUID(),
      serviceId: world.service,
      branchId: fx.id.a2,
      reason: 'Second branch identity reference',
    })
    expect(request.status, JSON.stringify(request.body)).toBe(201)
    const editor = await custom(ALL)
    const detail = await editor.caller.get(path(learner.id))
    expect(detail.body).toMatchObject({ canEdit: false, editRestriction: 'shared_branches' })
    expect(
      (
        await editor.caller.patch(path(learner.id), {
          expectedRevision: learner.revision,
          name: 'Forbidden shared edit',
        })
      ).status,
    ).toBe(403)
    expect((await admin.get(`/learners/${learner.id}`)).body.name).toBe(learner.name)
    // An existing nursery manager's older student API must not bypass the same shared-identity rule.
    const nurseryRequest = await admin.post(`/learners/${assignedLearner}/service-requests`, {
      requestKey: randomUUID(),
      serviceId: world.service,
      branchId: fx.id.a2,
      reason: 'Shared nursery identity reference',
    })
    expect(nurseryRequest.status, JSON.stringify(nurseryRequest.body)).toBe(201)
    const manager = await actor(app, fx.id.m1!)
    const before = (await admin.get(`/learners/${assignedLearner}`)).body
    const legacyWrite = await manager.patch(`/students/${assignedLearner}`, {
      name: 'Legacy shared identity bypass',
    })
    expect(legacyWrite.status, JSON.stringify(legacyWrite.body)).toBe(403)
    const after = (await admin.get(`/learners/${assignedLearner}`)).body
    expect(after.name).toBe(before.name)
    expect(after.revision).toBe(before.revision)
    const administrator = await admin.patch(path(learner.id), {
      expectedRevision: learner.revision,
      name: 'Authorized shared identity update',
    })
    expect(administrator.status, JSON.stringify(administrator.body)).toBe(200)
    expect(administrator.body.name).toBe('Authorized shared identity update')
  })
})
