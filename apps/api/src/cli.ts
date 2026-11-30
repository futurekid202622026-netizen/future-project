/* eslint-disable no-console -- command-line tool */
import { parseArgs } from 'node:util'
import {
  createDatabase,
  findLoginCandidates,
  loadTenantContext,
  provisionOrganization,
  provisionSuperAdmin,
  withTenant,
  type Database,
} from '@fk/db'
import { emailSchema, normalizePhone } from '@fk/shared'
import { z } from 'zod'
import { auditInTx } from './auth/audit'
import { randomToken, sha256Hex } from './auth/tokens'

/**
 * Operator commands (run once per installation, or when someone lost their link):
 *
 *   bootstrap --org-name "Future Kid Academy" --slug futurekid --admin-name "Name" --admin-email a@b.c
 *       creates the organization and its first super admin, and prints a one-time
 *       activation link (valid 72 hours). No password is ever chosen by the operator.
 *   activation-link --email a@b.c
 *       issues a fresh activation link for an account that has not set a password yet.
 *
 * Needs DATABASE_URL (app_user) and, for bootstrap, MIGRATION_DATABASE_URL (app_owner).
 */

const ACTIVATION_TTL_MS = 72 * 3_600_000

function required(name: string): string {
  const value = process.env[name]
  if (!value) {
    console.error(`${name} is not set.`)
    process.exit(2)
  }
  return value
}

async function issueAccountLink(
  db: Database,
  userId: string,
  purpose: 'activation' | 'password_reset' = 'activation',
): Promise<{ url: string; expiresAt: Date }> {
  const loaded = await loadTenantContext(db, userId)
  if (!loaded) throw new Error('Account not found or inactive')
  const token = randomToken()
  const expiresAt = new Date(
    Date.now() + (purpose === 'activation' ? ACTIVATION_TTL_MS : 3_600_000),
  )
  await withTenant(db, loaded.context, async (tx) => {
    const has = await tx.query<{ ok: boolean }>(
      'SELECT password_hash IS NULL AS ok FROM users WHERE id = $1',
      [userId],
    )
    if (purpose === 'activation' && !has.rows[0]?.ok)
      throw new Error('This account already has a password; use the password reset instead')
    await tx.query(
      `UPDATE auth_tokens SET used_at = now() WHERE user_id = $1 AND purpose = $2 AND used_at IS NULL`,
      [userId, purpose],
    )
    await tx.query(
      `INSERT INTO auth_tokens (organization_id, user_id, purpose, token_hash, expires_at)
       VALUES ($1, $2, $3, $4, $5)`,
      [loaded.context.orgId, userId, purpose, sha256Hex(token), expiresAt],
    )
    await auditInTx(
      tx,
      loaded.context,
      {
        action: purpose === 'activation' ? 'auth.activation_link_issued' : 'auth.reset_link_issued',
        entity: 'user',
        entityId: userId,
        after: { via: 'cli' },
      },
      { ip: null, userAgent: 'fk-cli', requestId: null },
    )
  })
  const base = (process.env.PUBLIC_BASE_URL ?? 'http://localhost:3000').replace(/\/$/, '')
  return {
    url: `${base}/${purpose === 'activation' ? 'activate' : 'reset-password'}?token=${token}`,
    expiresAt,
  }
}

async function main() {
  const [command, ...rest] = process.argv.slice(2)
  const { values } = parseArgs({
    args: rest,
    options: {
      'org-name': { type: 'string' },
      slug: { type: 'string' },
      'admin-name': { type: 'string' },
      'admin-email': { type: 'string' },
      email: { type: 'string' },
      phone: { type: 'string' },
      'user-id': { type: 'string' },
    },
    strict: true,
  })
  const db = createDatabase({
    connectionString: required('DATABASE_URL'),
    applicationName: 'fk-cli',
    max: 2,
  })
  try {
    if (command === 'bootstrap') {
      const orgName = values['org-name']
      const slug = values.slug
      const adminName = values['admin-name']
      const email = emailSchema.safeParse(values['admin-email'] ?? '')
      if (!orgName || !slug || !adminName || !email.success) {
        console.error(
          'Usage: bootstrap --org-name <name> --slug <slug> --admin-name <name> --admin-email <email>',
        )
        process.exit(2)
      }
      const owner = required('MIGRATION_DATABASE_URL')
      const { organizationId } = await provisionOrganization(owner, { name: orgName, slug })
      const { userId } = await provisionSuperAdmin(owner, {
        organizationId,
        name: adminName,
        email: email.data,
      })
      const link = await issueAccountLink(db, userId)
      console.log(`Organization ${slug} created (${organizationId}).`)
      console.log(
        `Super admin ${email.data} created. Send them this one-time link (valid until ${link.expiresAt.toISOString()}):`,
      )
      console.log(link.url)
      console.log('They will be asked to set up two-factor authentication at first sign-in.')
      return
    }
    if (command === 'activation-link' || command === 'password-reset-link') {
      const selectors = [values.email, values.phone, values['user-id']].filter(Boolean)
      if (selectors.length !== 1) {
        console.error(`Usage: ${command} <--email email | --phone phone | --user-id uuid>`)
        process.exit(2)
      }
      let userId: string
      if (values['user-id']) {
        userId = z.uuid().parse(values['user-id'])
      } else {
        const identifier = values.email
          ? emailSchema.parse(values.email)
          : normalizePhone(values.phone ?? '')
        if (!identifier) throw new Error('Invalid email or phone')
        const candidates = await findLoginCandidates(db, identifier)
        if (candidates.length !== 1) throw new Error('No single account matches this identifier')
        userId = candidates[0]!.id
      }
      const link = await issueAccountLink(
        db,
        userId,
        command === 'activation-link' ? 'activation' : 'password_reset',
      )
      console.log(`One-time link (valid until ${link.expiresAt.toISOString()}):`)
      console.log(link.url)
      return
    }
    console.error('Usage: cli <bootstrap | activation-link | password-reset-link> [options]')
    process.exit(2)
  } finally {
    await db.close()
  }
}

main().catch((err: unknown) => {
  console.error((err as Error).message)
  process.exit(1)
})
