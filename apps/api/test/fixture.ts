import { randomBytes } from 'node:crypto'
import { provisionOrganization, withTenant, type Database, type TenantContext } from '@fk/db'
import { createPasswordHasher } from '../src/auth/password'

export const PASSWORD = 'correct horse battery 7'

export type Fixture = {
  org: string
  id: Record<string, string>
  /** Sign-in e-mail of a seeded user key. */
  email: (key: string) => string
  /** E.164 phone of a seeded user key (unique per fixture: an identifier shared by two organizations is refused at sign-in). */
  phone: (key: string) => string
}

const hasher = createPasswordHasher({ memoryKib: 8_192, timeCost: 1, concurrency: 4 })

export const adminCtx = (orgId: string): TenantContext => ({
  orgId,
  userId: null,
  role: 'super_admin',
  branchIds: [],
  classIds: [],
  studentIds: [],
})

/** One organization with two branches and one account of every role, all with the same known password. */
export async function seedFixture(db: Database, ownerUrl: string): Promise<Fixture> {
  const tag = randomBytes(3).toString('hex')
  const org = (
    await provisionOrganization(ownerUrl, {
      name: 'Future Kid',
      slug: `api-${Date.now().toString(36)}${tag}`,
    })
  ).organizationId
  const email = (key: string) => `${key}-${tag}@fk.test`
  // Egyptian mobile shape 010xxxxxxxx, valid for the phone parser
  const base = 1_000_000_000 + (parseInt(tag, 16) % 9_999_000) * 10
  const phones: Record<string, string> = {}
  const phone = (key: string) => phones[key]!
  const passwordHash = await hasher.hash(PASSWORD)
  const id: Record<string, string> = {}

  await withTenant(db, adminCtx(org), async (tx) => {
    const branch = async (key: string, name: string) => {
      const result = await tx.query<{ id: string }>(
        'INSERT INTO branches (organization_id, name, capacity) VALUES ($1, $2, 100) RETURNING id',
        [org, name],
      )
      id[key] = result.rows[0]!.id
    }
    await branch('a1', 'Branch One')
    await branch('a2', 'Branch Two')

    let counter = 0
    const user = async (key: string, role: string, branchKey: string | null) => {
      phones[key] = `+20${base + counter++}`
      const result = await tx.query<{ id: string }>(
        `INSERT INTO users (organization_id, role, name, email, phone_e164, password_hash)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [org, role, `User ${key}`, email(key), phones[key], passwordHash],
      )
      id[key] = result.rows[0]!.id
      if (branchKey) {
        await tx.query(
          'INSERT INTO user_branches (organization_id, user_id, branch_id) VALUES ($1, $2, $3)',
          [org, id[key], id[branchKey]],
        )
      }
    }
    await user('admin', 'super_admin', null)
    await user('m1', 'branch_manager', 'a1')
    await user('m2', 'branch_manager', 'a2')
    await user('acc1', 'accountant', 'a1')
    await user('t1', 'teacher', 'a1')
    await user('t2', 'teacher', 'a2')
  })
  return { org, id, email, phone }
}
