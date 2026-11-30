import { randomUUID } from 'node:crypto'
import { withTenant } from '@fk/db'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { adminCtx, seedFixture, type Fixture } from './fixture'
import { buildApp } from './helpers'
import { actor, type Actor } from './http'

let app: ReturnType<typeof buildApp>
let fx: Fixture
let other: Fixture
let admin: Actor
let foreign: Actor
let manager: Actor
let manager2: Actor
let teacher: Actor
let accountant: Actor
let customRead: Actor
let customWrite: Actor
let scopedClassId: string

beforeAll(async () => {
  app = buildApp()
  fx = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  other = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  admin = await actor(app, fx.id.admin!)
  foreign = await actor(app, other.id.admin!)
  manager = await actor(app, fx.id.m1!)
  manager2 = await actor(app, fx.id.m2!)
  teacher = await actor(app, fx.id.t1!)
  accountant = await actor(app, fx.id.acc1!)
  const cls = await manager.post('/classes', {
    branchId: fx.id.a1,
    name: 'Stage scope class',
    teacherIds: [fx.id.t1],
  })
  expect(cls.status).toBe(201)
  scopedClassId = cls.body.id
  for (const write of [false, true]) {
    const definition = await admin.post('/roles', {
      name: `Stage test role ${write}`,
      permissions: ['dashboard', 'classes', 'classes.read', ...(write ? ['classes.write'] : [])],
      scopeMode: 'classes',
      requireMfa: false,
      status: 'active',
    })
    expect(definition.status).toBe(201)
    const user = await admin.post('/users', {
      name: `Stage member ${write}`,
      email: `${randomUUID()}@fk.test`,
      role: 'custom_staff',
      customRoleId: definition.body.id,
      branchIds: [fx.id.a1],
      classIds: [scopedClassId],
    })
    expect(user.status, JSON.stringify(user.body)).toBe(201)
    const caller = await actor(app, user.body.id)
    if (write) customWrite = caller
    else customRead = caller
  }
})

afterAll(async () => {
  await app.close()
})

async function stage(name = `مرحلة ${randomUUID()}`, by = admin) {
  const response = await by.post('/education-stages', {
    name,
    ageMin: 3,
    ageMax: 5,
    sortOrder: 2,
    status: 'active',
  })
  expect(response.status, JSON.stringify(response.body)).toBe(201)
  return response.body as {
    id: string
    name: string
    ageMin: number | null
    ageMax: number | null
    status: 'active' | 'inactive'
    sortOrder: number
    revision: string
  }
}

describe('education stage catalog and class associations', () => {
  it('reads organization definitions through classes authority without broadening visible classes', async () => {
    const created = await stage()
    const outside = await stage('Foreign catalog stage', foreign)
    for (const caller of [manager, manager2, teacher, customRead, customWrite]) {
      const result = await caller.get('/education-stages')
      expect(result.status).toBe(200)
      expect(result.body.items).toEqual(
        expect.arrayContaining([expect.objectContaining({ id: created.id })]),
      )
      expect(result.body.items.some((row: { id: string }) => row.id === outside.id)).toBe(false)
      expect((await caller.get(`/education-stages/${outside.id}`)).status).toBe(404)
    }
    expect((await accountant.get('/education-stages')).status).toBe(403)
    expect((await teacher.get('/classes')).body.items.map((row: { id: string }) => row.id)).toEqual(
      [scopedClassId],
    )
    expect(
      (await customRead.get('/classes')).body.items.map((row: { id: string }) => row.id),
    ).toEqual([scopedClassId])
    expect((await foreign.get(`/education-stages/${created.id}`)).status).toBe(404)
    expect(
      (
        await foreign.patch(`/education-stages/${created.id}`, {
          name: 'Hijack',
          expectedRevision: created.revision,
        })
      ).status,
    ).toBe(404)
    expect(
      (
        await foreign
          .delete(`/education-stages/${created.id}`)
          .send({ expectedRevision: created.revision })
      ).status,
    ).toBe(404)
  })

  it('only a system administrator manages definitions, including against custom class writers', async () => {
    const created = await stage()
    for (const caller of [manager, teacher, customRead, customWrite, accountant]) {
      expect((await caller.post('/education-stages', { name: 'Denied' })).status).toBe(403)
      expect(
        (
          await caller.patch(`/education-stages/${created.id}`, {
            name: 'Denied',
            expectedRevision: created.revision,
          })
        ).status,
      ).toBe(403)
      expect(
        (
          await caller
            .delete(`/education-stages/${created.id}`)
            .send({ expectedRevision: created.revision })
        ).status,
      ).toBe(403)
    }
  })

  it('normalizes unique names per organization, validates age bounds and supports sorted filtered reads', async () => {
    const created = await stage('أُسرة المرحلة')
    expect((await admin.post('/education-stages', { name: 'اسره المرحله' })).status).toBe(409)
    expect((await foreign.post('/education-stages', { name: 'اسره المرحله' })).status).toBe(201)
    for (const body of [
      { name: 'Bad ages', ageMin: 6, ageMax: 2 },
      { name: 'Half ages', ageMin: 2, ageMax: null },
      { name: 'Bad bounds', ageMin: -1, ageMax: 20 },
    ])
      expect((await admin.post('/education-stages', body)).status).toBe(400)
    const updated = await admin.patch(`/education-stages/${created.id}`, {
      ageMin: null,
      ageMax: null,
      sortOrder: 0,
      expectedRevision: created.revision,
    })
    expect(updated.status).toBe(200)
    expect(updated.body).toMatchObject({ ageMin: null, ageMax: null, sortOrder: 0 })
    const found = await teacher.get('/education-stages?status=active')
    expect(found.status).toBe(200)
    expect(found.body.items.map((row: { id: string }) => row.id)).toContain(created.id)
    const order = found.body.items.map((row: { sortOrder: number }) => row.sortOrder) as number[]
    expect(order).toEqual([...order].sort((a, b) => a - b))
    expect(
      (
        await admin.patch(`/education-stages/${created.id}`, {
          ageMin: 3,
          expectedRevision: updated.body.revision,
        })
      ).status,
    ).toBe(400)
    expect(
      (
        await admin.patch(`/education-stages/${created.id}`, {
          expectedRevision: updated.body.revision,
        })
      ).status,
    ).toBe(400)
  })

  it('requires revisions, hides deleted definitions and audits mutations atomically', async () => {
    const created = await stage()
    expect(
      (await admin.patch(`/education-stages/${created.id}`, { name: 'No revision' })).status,
    ).toBe(400)
    const updated = await admin.patch(`/education-stages/${created.id}`, {
      name: `${created.name} محدثة`,
      expectedRevision: created.revision,
    })
    expect(updated.status).toBe(200)
    expect(updated.body.revision).not.toBe(created.revision)
    expect(
      (
        await admin.patch(`/education-stages/${created.id}`, {
          name: 'Stale edit',
          expectedRevision: created.revision,
        })
      ).status,
    ).toBe(409)
    expect((await admin.delete(`/education-stages/${created.id}`)).status).toBe(400)
    expect(
      (
        await admin
          .delete(`/education-stages/${created.id}`)
          .send({ expectedRevision: created.revision })
      ).status,
    ).toBe(409)
    expect(
      (
        await admin
          .delete(`/education-stages/${created.id}`)
          .send({ expectedRevision: updated.body.revision })
      ).status,
    ).toBe(204)
    expect((await teacher.get(`/education-stages/${created.id}`)).status).toBe(404)
    expect(
      (await teacher.get('/education-stages')).body.items.some(
        (row: { id: string }) => row.id === created.id,
      ),
    ).toBe(false)
    const audit = await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query('SELECT action FROM audit_logs WHERE entity_id = $1 ORDER BY at', [created.id]),
    )
    expect(audit.rows.map((row) => row.action)).toEqual([
      'education_stage.create',
      'education_stage.update',
      'education_stage.delete',
    ])
  })

  it('assigns stages under existing class-write authority while preserving independent ages and branch/class scope', async () => {
    const created = await stage()
    const assigned = await manager.post('/classes', {
      branchId: fx.id.a1,
      name: 'Manager assigned stage',
      stageId: created.id,
      ageMin: 2,
      ageMax: 4,
    })
    expect(assigned.status).toBe(201)
    expect(assigned.body).toMatchObject({
      stageId: created.id,
      stageName: created.name,
      stageStatus: 'active',
      stageAgeMin: 3,
      stageAgeMax: 5,
      ageMin: 2,
      ageMax: 4,
    })
    const customAssigned = await customWrite.patch(`/classes/${scopedClassId}`, {
      stageId: created.id,
    })
    expect(customAssigned.status, JSON.stringify(customAssigned.body)).toBe(200)
    expect(customAssigned.body.stageId).toBe(created.id)
    expect(
      (await customRead.patch(`/classes/${scopedClassId}`, { stageId: created.id })).status,
    ).toBe(403)
    expect((await teacher.patch(`/classes/${scopedClassId}`, { stageId: created.id })).status).toBe(
      403,
    )
    expect(
      (await manager2.patch(`/classes/${assigned.body.id}`, { stageId: created.id })).status,
    ).toBe(404)
    expect(
      (await customWrite.patch(`/classes/${assigned.body.id}`, { stageId: created.id })).status,
    ).toBe(404)
    const updated = await admin.patch(`/education-stages/${created.id}`, {
      name: `${created.name} الجديدة`,
      ageMin: 4,
      ageMax: 6,
      expectedRevision: created.revision,
    })
    expect(updated.status).toBe(200)
    const reflected = await manager.get(`/classes/${assigned.body.id}`)
    expect(reflected.body).toMatchObject({
      stageName: updated.body.name,
      stageAgeMin: 4,
      stageAgeMax: 6,
      ageMin: 2,
      ageMax: 4,
    })
    const cleared = await manager.patch(`/classes/${assigned.body.id}`, { stageId: null })
    expect(cleared.status).toBe(200)
    expect(cleared.body).toMatchObject({
      stageId: null,
      stageName: null,
      stageStatus: null,
      stageAgeMin: null,
      stageAgeMax: null,
    })
  })

  it('keeps archived associations editable but rejects new, foreign, deleted or changed inactive assignments', async () => {
    const created = await stage()
    const linked = await manager.post('/classes', {
      branchId: fx.id.a1,
      name: 'Archived stage class',
      stageId: created.id,
    })
    expect(linked.status).toBe(201)
    expect((await manager.patch(`/classes/${linked.body.id}`, { status: 'inactive' })).status).toBe(
      200,
    )
    expect(
      (
        await admin
          .delete(`/education-stages/${created.id}`)
          .send({ expectedRevision: created.revision })
      ).status,
    ).toBe(409)
    const archived = await admin.patch(`/education-stages/${created.id}`, {
      status: 'inactive',
      expectedRevision: created.revision,
    })
    expect(archived.status).toBe(200)
    expect(
      (await teacher.get('/education-stages?status=inactive')).body.items.map(
        (row: { id: string }) => row.id,
      ),
    ).toContain(created.id)
    const preserved = await manager.patch(`/classes/${linked.body.id}`, {
      stageId: created.id,
      name: 'Archived unchanged association',
    })
    expect(preserved.status).toBe(200)
    expect(preserved.body.stageStatus).toBe('inactive')
    const foreignStage = await stage('Foreign assignment', foreign)
    const deleted = await stage()
    expect(
      (
        await admin
          .delete(`/education-stages/${deleted.id}`)
          .send({ expectedRevision: deleted.revision })
      ).status,
    ).toBe(204)
    for (const rejectedId of [created.id, foreignStage.id, deleted.id, randomUUID()]) {
      const rejected = await manager.post('/classes', {
        branchId: fx.id.a1,
        name: `Rejected ${randomUUID()}`,
        stageId: rejectedId,
      })
      expect(rejected.status).toBe(400)
      expect(rejected.body.error.details).toEqual(
        expect.arrayContaining([expect.objectContaining({ path: 'stageId' })]),
      )
      expect(
        (await customWrite.patch(`/classes/${scopedClassId}`, { stageId: rejectedId })).status,
      ).toBe(400)
    }
    expect((await manager.delete(`/classes/${linked.body.id}`)).status).toBe(204)
    expect(
      (
        await admin
          .delete(`/education-stages/${created.id}`)
          .send({ expectedRevision: archived.body.revision })
      ).status,
    ).toBe(409)
    const audit = await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query(
        "SELECT 1 FROM audit_logs WHERE action = 'class.create' AND after_data->>'stageId' = $1",
        [foreignStage.id],
      ),
    )
    expect(audit.rowCount).toBe(0)
  })

  it('waits for an in-flight stage archive before checking assignment status', async () => {
    const created = await stage()
    let release = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let signalLocked = () => {}
    const locked = new Promise<void>((resolve) => {
      signalLocked = resolve
    })
    const archive = withTenant(app.db, adminCtx(fx.org), async (tx) => {
      await tx.query(
        "SELECT pg_advisory_xact_lock(hashtextextended('education-stage:' || $1::uuid::text, 0))",
        [created.id],
      )
      await tx.query("UPDATE education_stages SET status = 'inactive' WHERE id = $1", [created.id])
      signalLocked()
      await gate
    })
    let assignment: Promise<{ status: number }> | undefined
    try {
      await locked
      let settled = false
      assignment = manager
        .post('/classes', { branchId: fx.id.a1, name: 'Stage archive race', stageId: created.id })
        .then((result) => {
          settled = true
          return result
        })
      await expect
        .poll(async () =>
          withTenant(
            app.db,
            adminCtx(fx.org),
            async (tx) =>
              (
                await tx.query(
                  "SELECT 1 FROM pg_stat_activity WHERE application_name = 'fk-api-test' AND wait_event = 'advisory' AND query LIKE '%education-stage:%' LIMIT 1",
                )
              ).rowCount,
          ),
        )
        .toBe(1)
      expect(settled).toBe(false)
      release()
      await archive
      expect((await assignment).status).toBe(400)
      expect((await admin.get('/classes?q=Stage%20archive%20race')).body.items).toHaveLength(0)
    } finally {
      release()
      await Promise.allSettled([archive, ...(assignment ? [assignment] : [])])
    }
  })
})
