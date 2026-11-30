import { requiresMfa, resolvePermissions, type Permission, type Role } from '@fk/shared'
import type { Database } from './database'
import { runInTransaction, type ContextSettings, type TenantContext } from './tenant'

const NO_IDS = ''

const SIGN_IN_ONLY: ContextSettings = {
  orgId: null,
  userId: null,
  role: null,
  branchIds: NO_IDS,
  classIds: NO_IDS,
  studentIds: NO_IDS,
  loginIdentifier: null,
  lookupToken: null,
}

export type LoginCandidate = {
  id: string
  organizationId: string
  role: Role
  name: string
  passwordHash: string | null
  status: 'active' | 'inactive'
  mustChangePassword: boolean
}

/**
 * Finds the account(s) matching a sign-in identifier (lower-cased e-mail or
 * E.164 phone). Runs before anyone is identified, so it uses the narrow
 * `app.login_identifier` policy, which exposes only the matching live account(s).
 * More than one row means the identifier is ambiguous across organizations: the
 * caller must refuse it (finding M2).
 */
export async function findLoginCandidates(
  db: Database,
  identifier: string,
): Promise<LoginCandidate[]> {
  const normalized = identifier.trim().toLowerCase()
  if (!normalized || normalized.length > 320) return []
  return runInTransaction(
    db,
    { ...SIGN_IN_ONLY, loginIdentifier: normalized },
    { readOnly: true },
    async (tx) => {
      const result = await tx.query<{
        id: string
        organization_id: string
        role: Role
        name: string
        password_hash: string | null
        status: 'active' | 'inactive'
        must_change_password: boolean
      }>(
        `SELECT id, organization_id, role, name, password_hash, status, must_change_password
           FROM users
          WHERE (email = $1 OR phone_e164 = $1) AND deleted_at IS NULL
          LIMIT 2`,
        [normalized],
      )
      return result.rows.map((row) => ({
        id: row.id,
        organizationId: row.organization_id,
        role: row.role,
        name: row.name,
        passwordHash: row.password_hash,
        status: row.status,
        mustChangePassword: row.must_change_password,
      }))
    },
  )
}

export type LoadedContext = {
  context: TenantContext
  /** Authoritative session-family MFA state; false before a session exists. */
  mfaVerified: boolean
  user: {
    id: string
    name: string
    role: Role
    mustChangePassword: boolean
    /** Per-user permission overrides (permission key → granted). */
    permissionOverrides: Record<string, boolean>
    customRoleId: string | null
    customRoleName: string | null
    rolePermissions: readonly Permission[] | null
    /** Effective role requirement, including the mandatory legacy administrator roles. */
    requireMfa: boolean
  }
}

/**
 * Resolves the full tenant context of a user from the database (organization,
 * role, branches, classes taught, linked children). Called once per request by
 * the authentication layer with only the user id from the verified token; the
 * role and scopes are never trusted from the token. Returns null for unknown,
 * inactive or deleted users.
 *
 * Every step is allowed by a narrow "self" policy, so this works before the
 * full context exists.
 */
export async function loadTenantContext(
  db: Database,
  userId: string,
  /** Protected access requests also validate the authoritative session family here. */
  familyId?: string,
): Promise<LoadedContext | null> {
  return runInTransaction(db, { ...SIGN_IN_ONLY, userId }, { readOnly: true }, async (tx) => {
    const me = await tx.query<{
      id: string
      organization_id: string
      role: Role
      name: string
      must_change_password: boolean
      custom_role_id: string | null
    }>(
      `SELECT id, organization_id, role, name, must_change_password, custom_role_id
         FROM users
        WHERE id = $1 AND status = 'active' AND deleted_at IS NULL`,
      [userId],
    )
    const user = me.rows[0]
    if (!user) return null

    // Same transaction: now that organization and role are known, the narrow
    // self-policies of the other tables apply.
    await tx.query(
      `SELECT set_config('app.org_id', $1, true), set_config('app.role', $2, true),
              set_config('app.custom_role_id', $3, true)`,
      [user.organization_id, user.role, user.custom_role_id ?? ''],
    )
    const customRole =
      user.role === 'custom_staff' && user.custom_role_id
        ? (
            await tx.query<{
              name: string
              permissions: Permission[]
              scope_mode: 'branches' | 'classes'
              require_mfa: boolean
              status: 'active' | 'inactive'
            }>(
              `SELECT name, permissions, scope_mode, require_mfa, status
                 FROM organization_roles WHERE id = $1`,
              [user.custom_role_id],
            )
          ).rows[0]
        : undefined
    if (user.role === 'custom_staff' && (!customRole || customRole.status !== 'active')) return null

    let mfaVerified = false
    if (familyId) {
      const session = await tx.query<{ mfa_verified: boolean | null }>(
        `SELECT bool_or(mfa_verified) AS mfa_verified FROM sessions WHERE user_id = $1 AND family_id = $2
          AND revoked_at IS NULL AND family_expires_at > now() AND expires_at > now()
          AND NOT EXISTS (SELECT 1 FROM sessions revoked WHERE revoked.user_id = $1 AND revoked.family_id = $2 AND revoked.revoked_at IS NOT NULL)
          -- A password reset also invalidates families the operator cannot UPDATE through RLS.
          -- Compare database timestamps directly, preserving PostgreSQL's sub-millisecond precision.
          AND NOT EXISTS (
            SELECT 1 FROM sessions stale
            WHERE stale.user_id = $1 AND stale.family_id = $2
              AND stale.created_at < (SELECT password_changed_at FROM users WHERE id = $1)
          )
          `,
        [userId, familyId],
      )
      if (session.rows[0]?.mfa_verified === null || !session.rows[0]) return null
      mfaVerified = session.rows[0].mfa_verified
    }

    const legacyBranches = await tx.query<{ branch_id: string }>(
      'SELECT branch_id FROM user_branches WHERE user_id = $1 ORDER BY branch_id',
      [userId],
    )
    const legacyClasses =
      user.role === 'teacher'
        ? await tx.query<{ class_id: string }>(
            // No join with `classes`: that table's teacher policy is built on these very ids.
            `SELECT class_id FROM class_teachers WHERE user_id = $1 ORDER BY class_id`,
            [userId],
          )
        : user.role === 'custom_staff'
          ? await tx.query<{ class_id: string }>(
              'SELECT class_id FROM user_class_scopes WHERE user_id = $1 ORDER BY class_id',
              [userId],
            )
          : { rows: [] as { class_id: string }[] }
    // A configured snapshot replaces all legacy links. Its fingerprint is
    // checked against the current database-loaded role, never token claims.
    // Entries outside today's organization-local interval grant nothing.
    const assignment =
      user.role !== 'super_admin' && user.role !== 'parent'
        ? (
            await tx.query<{
              revision: string
              role: Role
              custom_role_id: string | null
              scope_mode: 'branches' | 'classes'
            }>(
              `SELECT v.revision::text,v.role,v.custom_role_id,v.scope_mode
                 FROM staff_nursery_assignment_versions v
                WHERE v.user_id=$1 ORDER BY v.revision DESC LIMIT 1`,
              [userId],
            )
          ).rows[0]
        : undefined
    const expectedScope =
      user.role === 'teacher' ? 'classes' : (customRole?.scope_mode ?? 'branches')
    const assignmentMatches =
      assignment &&
      assignment.role === user.role &&
      assignment.custom_role_id === user.custom_role_id &&
      assignment.scope_mode === expectedScope
    const datedEntries = assignmentMatches
      ? (
          await tx.query<{ branch_id: string; class_id: string | null }>(
            `SELECT branch_id,class_id FROM staff_nursery_assignment_entries
              WHERE user_id=$1 AND revision=$2 AND valid_from<=app.organization_today()
                AND (valid_until IS NULL OR valid_until>=app.organization_today())
              ORDER BY entry_index`,
            [userId, assignment.revision],
          )
        ).rows
      : []
    const branchIds = assignment
      ? [...new Set(datedEntries.map((entry) => entry.branch_id))].sort()
      : legacyBranches.rows.map((row) => row.branch_id)
    const classIds = assignment
      ? [
          ...new Set(datedEntries.flatMap((entry) => (entry.class_id ? [entry.class_id] : []))),
        ].sort()
      : legacyClasses.rows.map((row) => row.class_id)
    const overrides = await tx.query<{ permission: string; granted: boolean }>(
      'SELECT permission, granted FROM user_permission_overrides WHERE user_id = $1',
      [userId],
    )
    const children =
      user.role === 'parent'
        ? await tx.query<{ student_id: string }>(
            // Only active links count: ending a link revokes access at once (finding M5).
            `SELECT sg.student_id FROM student_guardians sg WHERE sg.active ORDER BY sg.student_id`,
          )
        : { rows: [] as { student_id: string }[] }

    const permissionOverrides = Object.fromEntries(
      overrides.rows.map((r) => [r.permission, r.granted]),
    )
    const permissions = resolvePermissions(user.role, permissionOverrides, customRole?.permissions)
    return {
      mfaVerified,
      user: {
        id: user.id,
        name: user.name,
        role: user.role,
        mustChangePassword: user.must_change_password,
        permissionOverrides,
        customRoleId: user.custom_role_id,
        customRoleName: customRole?.name ?? null,
        rolePermissions: customRole?.permissions ?? null,
        requireMfa: requiresMfa(user.role, permissions, customRole?.require_mfa ?? false),
      },
      context: {
        orgId: user.organization_id,
        userId: user.id,
        role: user.role,
        branchIds,
        classIds,
        studentIds: children.rows.map((row) => row.student_id),
        permissions,
        customRoleId: user.custom_role_id,
        scopeMode: customRole?.scope_mode ?? null,
      },
    }
  })
}

export type SessionRecord = {
  id: string
  organizationId: string
  userId: string
  familyId: string
  expiresAt: Date
  familyExpiresAt: Date
  rotatedAt: Date | null
  revokedAt: Date | null
  mfaVerified: boolean
}

/** Finds a refresh-token session by the SHA-256 hex of the token (before sign-in). */
export async function findSessionByTokenHash(
  db: Database,
  tokenHash: string,
): Promise<SessionRecord | null> {
  return runInTransaction(
    db,
    { ...SIGN_IN_ONLY, lookupToken: tokenHash },
    { readOnly: true },
    async (tx) => {
      const result = await tx.query<{
        id: string
        organization_id: string
        user_id: string
        family_id: string
        expires_at: Date
        family_expires_at: Date
        rotated_at: Date | null
        revoked_at: Date | null
        mfa_verified: boolean
      }>(
        `SELECT id, organization_id, user_id, family_id, expires_at, family_expires_at,
                rotated_at, revoked_at, mfa_verified
           FROM sessions WHERE token_hash = $1`,
        [tokenHash],
      )
      const row = result.rows[0]
      return row
        ? {
            id: row.id,
            organizationId: row.organization_id,
            userId: row.user_id,
            familyId: row.family_id,
            expiresAt: row.expires_at,
            familyExpiresAt: row.family_expires_at,
            rotatedAt: row.rotated_at,
            revokedAt: row.revoked_at,
            mfaVerified: row.mfa_verified,
          }
        : null
    },
  )
}

export type OneTimeTokenRecord = {
  id: string
  organizationId: string
  userId: string
  purpose: 'activation' | 'password_reset'
  expiresAt: Date
  usedAt: Date | null
}

/** Finds an activation / password-reset token by hash (before sign-in). */
export async function findAuthTokenByHash(
  db: Database,
  tokenHash: string,
): Promise<OneTimeTokenRecord | null> {
  return runInTransaction(
    db,
    { ...SIGN_IN_ONLY, lookupToken: tokenHash },
    { readOnly: true },
    async (tx) => {
      const result = await tx.query<{
        id: string
        organization_id: string
        user_id: string
        purpose: 'activation' | 'password_reset'
        expires_at: Date
        used_at: Date | null
      }>(
        'SELECT id, organization_id, user_id, purpose, expires_at, used_at FROM auth_tokens WHERE token_hash = $1',
        [tokenHash],
      )
      const row = result.rows[0]
      return row
        ? {
            id: row.id,
            organizationId: row.organization_id,
            userId: row.user_id,
            purpose: row.purpose,
            expiresAt: row.expires_at,
            usedAt: row.used_at,
          }
        : null
    },
  )
}

export type ShareLinkRecord = {
  id: string
  organizationId: string
  branchId: string
  studentId: string
  scope: 'enrollment_contract'
  expiresAt: Date
  revokedAt: Date | null
}

/** Finds a share link by the hash of its token (public endpoint, no identity). */
export async function findShareLinkByTokenHash(
  db: Database,
  tokenHash: string,
): Promise<ShareLinkRecord | null> {
  return runInTransaction(
    db,
    { ...SIGN_IN_ONLY, lookupToken: tokenHash },
    { readOnly: true },
    async (tx) => {
      const result = await tx.query<{
        id: string
        organization_id: string
        branch_id: string
        student_id: string
        scope: 'enrollment_contract'
        expires_at: Date
        revoked_at: Date | null
      }>(
        'SELECT id, organization_id, branch_id, student_id, scope, expires_at, revoked_at FROM share_links WHERE token_hash = $1',
        [tokenHash],
      )
      const row = result.rows[0]
      return row
        ? {
            id: row.id,
            organizationId: row.organization_id,
            branchId: row.branch_id,
            studentId: row.student_id,
            scope: row.scope,
            expiresAt: row.expires_at,
            revokedAt: row.revoked_at,
          }
        : null
    },
  )
}
