import { randomUUID } from 'node:crypto'
import { createFieldCipher, loadTenantContext, rotateEncryptionBatch, withTenant } from '@fk/db'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { buildApp } from './helpers'
import { adminCtx, seedFixture, type Fixture } from './fixture'

let app: ReturnType<typeof buildApp>
let fixture: Fixture
const old = createFieldCipher({ currentVersion: 1, keys: { 1: Buffer.alloc(32, 1) } })
const next = createFieldCipher({
  currentVersion: 2,
  keys: { 1: Buffer.alloc(32, 1), 2: Buffer.alloc(32, 2) },
})
const children = [randomUUID(), randomUUID()]
const guardian = randomUUID()
beforeAll(async () => {
  app = buildApp()
  fixture = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  await withTenant(app.db, adminCtx(fixture.org), async (tx) => {
    for (const id of children) {
      await tx.query(
        `INSERT INTO students (id,organization_id,branch_id,name,dob) VALUES ($1,$2,$3,'Rotation fixture','2022-01-01')`,
        [id, fixture.org, fixture.id.a1],
      )
      await tx.query(
        `INSERT INTO student_health (organization_id,student_id,notes_encrypted,allergies_encrypted) VALUES ($1,$2,$3,$4)`,
        [
          fixture.org,
          id,
          old.encrypt('old note', `student_health.notes:${id}`),
          old.encrypt('old allergy', `student_health.allergies:${id}`),
        ],
      )
    }
    await tx.query(
      `INSERT INTO guardians (id,organization_id,name,phone_e164) VALUES ($1,$2,'Rotation guardian','+201091234567')`,
      [guardian, fixture.org],
    )
    await tx.query(
      `INSERT INTO guardian_identity (organization_id,guardian_id,national_id_encrypted) VALUES ($1,$2,$3)`,
      [
        fixture.org,
        guardian,
        old.encrypt('synthetic identity', `guardian_identity.national_id:${guardian}`),
      ],
    )
  })
  const factorOwner = (await loadTenantContext(app.db, fixture.id.t1!))!
  await withTenant(app.db, factorOwner.context, async (tx) => {
    await tx.query(
      `INSERT INTO user_totp (organization_id,user_id,secret_encrypted) VALUES ($1,$2,$3)`,
      [fixture.org, fixture.id.t1, old.encrypt('synthetic TOTP', `user_totp:${fixture.id.t1}`)],
    )
  })
})
afterAll(async () => {
  await app.close()
})

it('dry-run writes nothing; bounded batches resume and rerun without corrupting AAD or TOTP', async () => {
  const options = { db: app.db, orgId: fixture.org, cipher: next, currentVersion: 2, batchSize: 1 }
  expect(await rotateEncryptionBatch({ ...options, dryRun: true })).toEqual({
    rotated: 0,
    remaining: 6,
  })
  expect(await rotateEncryptionBatch(options)).toEqual({ rotated: 4, remaining: 2 })
  expect(await rotateEncryptionBatch(options)).toEqual({ rotated: 2, remaining: 0 })
  expect(await rotateEncryptionBatch(options)).toEqual({ rotated: 0, remaining: 0 })
  await withTenant(app.db, adminCtx(fixture.org), async (tx) => {
    const rows = (
      await tx.query<{ student_id: string; notes_encrypted: string; allergies_encrypted: string }>(
        'SELECT student_id,notes_encrypted,allergies_encrypted FROM student_health',
      )
    ).rows
    for (const row of rows) {
      expect(next.decrypt(row.notes_encrypted, `student_health.notes:${row.student_id}`)).toBe(
        'old note',
      )
      expect(
        next.decrypt(row.allergies_encrypted, `student_health.allergies:${row.student_id}`),
      ).toBe('old allergy')
    }
    const totp = (
      await tx.query<{ secret_encrypted: string }>(
        'SELECT secret_encrypted FROM user_totp WHERE user_id=$1',
        [fixture.id.t1],
      )
    ).rows[0]!
    expect(next.decrypt(totp.secret_encrypted, `user_totp:${fixture.id.t1}`)).toBe('synthetic TOTP')
    const nationalId = (
      await tx.query<{ national_id_encrypted: string }>(
        'SELECT national_id_encrypted FROM guardian_identity WHERE guardian_id=$1',
        [guardian],
      )
    ).rows[0]!
    expect(
      next.decrypt(nationalId.national_id_encrypted, `guardian_identity.national_id:${guardian}`),
    ).toBe('synthetic identity')
  })
})

it('organization-local finance day is independent of the database session timezone', async () => {
  await withTenant(app.db, adminCtx(fixture.org), async (tx) => {
    await tx.query("UPDATE organizations SET timezone='Pacific/Kiritimati' WHERE id=$1", [
      fixture.org,
    ])
    await tx.query("SET LOCAL TIME ZONE 'UTC'")
    expect(
      (
        await tx.query<{ d: string }>(
          "SELECT app.organization_today('2026-10-07T10:30:00Z'::timestamptz) AS d",
        )
      ).rows[0]!.d,
    ).toBe('2026-10-08')
    const expense = (
      await tx.query<{ spent_on: string }>(
        "INSERT INTO expenses (organization_id,branch_id,category,amount_minor) VALUES ($1,$2,'other',100) RETURNING spent_on",
        [fixture.org, fixture.id.a1],
      )
    ).rows[0]!
    const day = (await tx.query<{ d: string }>('SELECT app.organization_today() AS d')).rows[0]!.d
    expect(expense.spent_on).toBe(day)
  })
})
