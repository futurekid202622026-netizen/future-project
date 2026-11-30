import { randomBytes } from 'node:crypto'
import { createDatabase, requireTestTargets, withTenant } from '@fk/db'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { adminCtx, seedFixture, type Fixture } from './fixture'
import { buildApp } from './helpers'
import { actor, type Actor } from './http'

let app: ReturnType<typeof buildApp>
let fx: Fixture
let manager: Actor
let manager2: Actor
let teacher: Actor
let studentId: string
let fatherId: string
let motherId: string

beforeAll(async () => {
  app = buildApp()
  fx = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  manager = await actor(app, fx.id.m1!)
  manager2 = await actor(app, fx.id.m2!)
  teacher = await actor(app, fx.id.t1!)
  const tag = parseInt(randomBytes(3).toString('hex'), 16) % 9_999_999
  const created = await manager.post('/students', {
    branchId: fx.id.a1,
    name: 'Compound guardian student',
    dob: '2022-01-01',
    guardians: [
      {
        name: 'Father',
        phone: `010${String(tag).padStart(7, '0')}1`,
        relation: 'father',
        isPrimary: true,
      },
      { name: 'Mother', phone: `010${String(tag).padStart(7, '0')}2`, relation: 'mother' },
    ],
    enrollment: { consent: true },
  })
  expect(created.status).toBe(201)
  studentId = created.body.id
  fatherId = created.body.guardians.find((g: { relation: string }) => g.relation === 'father').id
  motherId = created.body.guardians.find((g: { relation: string }) => g.relation === 'mother').id
})

afterAll(async () => {
  await app.close()
})

describe('guardian compound saves', () => {
  it('saves details, relation, pickup authorization and primary selection in one request', async () => {
    const res = await manager.patch(`/students/${studentId}/guardians/${motherId}/details`, {
      name: 'Updated mother',
      job: 'Doctor',
      link: { relation: 'guardian', isPrimary: true, canPickup: false },
    })
    expect(res.status).toBe(200)
    const mother = res.body.guardians.find((g: { id: string }) => g.id === motherId)
    expect(mother).toMatchObject({
      name: 'Updated mother',
      job: 'Doctor',
      relation: 'guardian',
      isPrimary: true,
      canPickup: false,
    })
    expect(res.body.guardians.filter((g: { isPrimary: boolean }) => g.isPrimary)).toHaveLength(1)
    expect(res.body.guardians.find((g: { id: string }) => g.id === fatherId).isPrimary).toBe(false)

    const legacy = await manager.patch(`/students/${studentId}/guardians/${motherId}/details`, {
      job: 'Engineer',
    })
    expect(legacy.status).toBe(200)
    expect(legacy.body.guardians.find((g: { id: string }) => g.id === motherId)).toMatchObject({
      job: 'Engineer',
      relation: 'guardian',
      canPickup: false,
    })
    const linkOnly = await manager.patch(`/students/${studentId}/guardians/${motherId}/details`, {
      link: { canPickup: true },
    })
    expect(linkOnly.status).toBe(200)
    expect(linkOnly.body.guardians.find((g: { id: string }) => g.id === motherId).canPickup).toBe(
      true,
    )
  })

  it('retains server permission and branch checks for the compound endpoint', async () => {
    const path = `/students/${studentId}/guardians/${motherId}/details`
    const body = { name: 'Unauthorized change', link: { canPickup: false } }
    expect((await teacher.patch(path, body)).status).toBe(403)
    expect((await manager2.patch(path, body)).status).toBe(404)
    expect(
      (await manager.patch(path, { job: 'Not saved', link: { relation: 'invalid' } })).status,
    ).toBe(400)
    expect(
      (await manager.get(`/students/${studentId}`)).body.guardians.find(
        (g: { id: string }) => g.id === motherId,
      ).job,
    ).toBe('Engineer')
  })

  it('rolls back guardian details and audit when the link update fails in PostgreSQL', async () => {
    // Only the guard-validated disposable database may receive this temporary,
    // per-fixture fault constraint. Other students are unaffected.
    const { migration } = requireTestTargets(process.env)
    const owner = createDatabase({
      connectionString: migration,
      applicationName: 'fk-guardian-atomic-test',
      max: 1,
    })
    const before = (await manager.get(`/students/${studentId}`)).body.guardians.find(
      (g: { id: string }) => g.id === motherId,
    )
    const countAudit = () =>
      withTenant(
        app.db,
        adminCtx(fx.org),
        async (tx) =>
          (
            await tx.query<{ total: number }>(
              `SELECT count(*)::int AS total FROM audit_logs WHERE entity_id = $1 AND action = 'guardian.update'`,
              [studentId],
            )
          ).rows[0]!.total,
      )
    const auditBefore = await countAudit()
    let installed = false
    try {
      await withTenant(owner, adminCtx(fx.org), async (tx) => {
        await tx.query(
          `UPDATE student_guardians SET ended_reason = 'guardian-atomic-test-fault'
           WHERE student_id = $1 AND guardian_id = $2`,
          [studentId, motherId],
        )
        await tx.query(
          `ALTER TABLE student_guardians ADD CONSTRAINT test_guardian_atomic_fault
           CHECK (ended_reason IS DISTINCT FROM 'guardian-atomic-test-fault' OR can_pickup) NOT VALID`,
        )
      })
      installed = true
      const failed = await manager.patch(`/students/${studentId}/guardians/${motherId}/details`, {
        name: 'Must roll back',
        job: 'Must roll back',
        link: { canPickup: false },
      })
      expect(failed.status).toBe(422)
      const after = (await manager.get(`/students/${studentId}`)).body.guardians.find(
        (g: { id: string }) => g.id === motherId,
      )
      expect(after).toMatchObject({
        name: before.name,
        job: before.job,
        canPickup: before.canPickup,
      })
      expect(await countAudit()).toBe(auditBefore)
    } finally {
      try {
        if (installed) {
          await withTenant(owner, adminCtx(fx.org), async (tx) => {
            await tx.query(
              'ALTER TABLE student_guardians DROP CONSTRAINT test_guardian_atomic_fault',
            )
            await tx.query(
              'UPDATE student_guardians SET ended_reason = NULL WHERE student_id = $1 AND guardian_id = $2',
              [studentId, motherId],
            )
          })
        }
      } finally {
        await owner.close()
      }
    }
  })
})
