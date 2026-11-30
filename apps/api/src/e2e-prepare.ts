/* eslint-disable no-console -- command-line tool */
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import {
  createDatabase,
  ensurePartitions,
  findLoginCandidates,
  migrate,
  resetDatabase,
  requireTestTargets,
  seedSiteContent,
  withTenant,
} from '@fk/db'
import { createPasswordHasher } from './auth/password'

/**
 * Prepares the browser-test database (Phase 4 E2E): wipes it, migrates, loads the
 * demo seed and gives a few seeded accounts a random password, written to a
 * git-ignored file that the Playwright tests read. Refuses to touch anything but
 * a database whose name ends in `_e2e`, and only with APP_ENV=local|test.
 *
 *   E2E_DATABASE_URL=… E2E_MIGRATION_DATABASE_URL=… tsx src/e2e-prepare.ts
 */

const ACCOUNTS = {
  admin: 'admin@futurekid.local',
  teacher: 'teacher1kg1@futurekid.local',
  accountant: 'accountant1@futurekid.local',
}
/** Guardian of the first seeded child (see packages/db/src/seed.ts). */
const PARENT_PHONE = '+201110000000'

async function main() {
  if (process.env.APP_ENV !== 'local' && process.env.APP_ENV !== 'test') {
    throw new Error('Refusing: APP_ENV must be "local" or "test".')
  }
  const { database: appUrl, migration: ownerUrl } = requireTestTargets(process.env, 'e2e')

  await resetDatabase(ownerUrl, { purpose: 'e2e', env: process.env })
  await migrate(ownerUrl)
  await ensurePartitions(ownerUrl, 3)

  const seed = spawnSync(process.execPath, ['--import', 'tsx', 'src/seed.ts'], {
    cwd: path.resolve(import.meta.dirname, '../../../packages/db'),
    stdio: 'inherit',
    env: {
      ...process.env,
      APP_ENV: 'local',
      DATABASE_URL: appUrl,
      MIGRATION_DATABASE_URL: ownerUrl,
      SEED_STUDENTS: '12',
    },
  })
  if (seed.status !== 0) throw new Error('Seeding the E2E database failed')

  const password = `E2e-${randomBytes(12).toString('base64url')}`
  const hasher = createPasswordHasher({ memoryKib: 8_192, timeCost: 1, concurrency: 1 })
  const hash = await hasher.hash(password)

  const db = createDatabase({ connectionString: appUrl, applicationName: 'fk-e2e-prepare', max: 1 })
  let organizationId: string
  let secondParentPhone = ''
  try {
    const [admin] = await findLoginCandidates(db, ACCOUNTS.admin)
    if (!admin) throw new Error('Seeded admin account not found')
    organizationId = admin.organizationId
    const context = {
      orgId: admin.organizationId,
      userId: admin.id,
      role: 'super_admin' as const,
      branchIds: [],
      classIds: [],
      studentIds: [],
    }
    await seedSiteContent(db, context)
    await withTenant(
      db,
      {
        orgId: admin.organizationId,
        userId: admin.id,
        role: 'super_admin',
        branchIds: [],
        classIds: [],
        studentIds: [],
      },
      async (tx) => {
        await tx.query(
          `UPDATE users SET password_hash = $2, must_change_password = false
            WHERE email = ANY($1::text[])`,
          [Object.values(ACCOUNTS), hash],
        )
        const guardian = (
          await tx.query<{ id: string; name: string }>(
            'SELECT id, name FROM guardians WHERE phone_e164 = $1',
            [PARENT_PHONE],
          )
        ).rows[0]
        if (!guardian) throw new Error('Seeded guardian not found')
        const parent = (
          await tx.query<{ id: string }>(
            `INSERT INTO users (organization_id, role, name, phone_e164, password_hash)
             VALUES ($1, 'parent', $2, $3, $4) RETURNING id`,
            [admin.organizationId, guardian.name, PARENT_PHONE, hash],
          )
        ).rows[0]!
        await tx.query('UPDATE guardians SET user_id = $2 WHERE id = $1', [guardian.id, parent.id])
        const secondGuardian = (
          await tx.query<{ id: string; name: string; phone_e164: string }>(
            'SELECT id, name, phone_e164 FROM guardians WHERE id <> $1 AND phone_e164 <> $2 ORDER BY id LIMIT 1',
            [guardian.id, PARENT_PHONE],
          )
        ).rows[0]
        if (!secondGuardian) throw new Error('Second seeded guardian not found')
        secondParentPhone = secondGuardian.phone_e164
        const secondParent = (
          await tx.query<{ id: string }>(
            `INSERT INTO users (organization_id, role, name, phone_e164, password_hash)
           VALUES ($1, 'parent', $2, $3, $4) RETURNING id`,
            [admin.organizationId, secondGuardian.name, secondParentPhone, hash],
          )
        ).rows[0]!
        await tx.query('UPDATE guardians SET user_id = $2 WHERE id = $1', [
          secondGuardian.id,
          secondParent.id,
        ])
      },
    )
  } finally {
    await db.close()
  }

  const out = path.resolve(import.meta.dirname, '../../web/e2e/.auth')
  mkdirSync(out, { recursive: true })
  writeFileSync(
    path.join(out, 'accounts.json'),
    JSON.stringify(
      { password, ...ACCOUNTS, parent: '01110000000', parent2: secondParentPhone, organizationId },
      null,
      2,
    ),
  )
  console.log('E2E database ready; accounts written to apps/web/e2e/.auth/accounts.json')
}

main().catch((err) => {
  console.error((err as Error).message)
  process.exit(1)
})
