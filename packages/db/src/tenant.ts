import type { Permission, Role } from '@fk/shared'
import { PERMISSIONS, ROLES, resolvePermissions } from '@fk/shared'
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres'
import type { PoolClient, QueryResult, QueryResultRow } from 'pg'
import { poolOf, type Database } from './database'
import * as schema from './schema'

/**
 * Who is acting, as the database must see it. Resolved from the database itself
 * at sign-in (see loadTenantContext), never taken from the client.
 *   teacher: classIds = classes they teach       parent: studentIds = linked children
 */
export type TenantContext = {
  orgId: string
  userId: string | null
  role: Role
  branchIds: readonly string[]
  classIds: readonly string[]
  studentIds: readonly string[]
  /** Effective database-resolved permissions. Omitted only by trusted manual contexts. */
  permissions?: readonly Permission[]
  /** Set only for custom_staff, from the assigned organization role. */
  customRoleId?: string | null
  scopeMode?: 'branches' | 'classes' | null
}

export type TenantTx = {
  /** Parameterized SQL inside the tenant transaction. Never build the text from input. */
  query: <R extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: readonly unknown[],
  ) => Promise<QueryResult<R>>
  /** Typed query builder bound to the same transaction. */
  orm: NodePgDatabase<typeof schema>
}

export type WithTenantOptions = {
  /** Reporting/exports: `SET TRANSACTION READ ONLY`. */
  readOnly?: boolean
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function validateTenantContext(ctx: TenantContext): void {
  if (!UUID.test(ctx.orgId)) throw new Error('Invalid tenant context: orgId')
  if (ctx.userId !== null && !UUID.test(ctx.userId))
    throw new Error('Invalid tenant context: userId')
  if (!(ROLES as readonly string[]).includes(ctx.role))
    throw new Error('Invalid tenant context: role')
  if (ctx.role === 'custom_staff') {
    if (!ctx.customRoleId || !UUID.test(ctx.customRoleId))
      throw new Error('Invalid tenant context: customRoleId')
    if (ctx.scopeMode !== 'branches' && ctx.scopeMode !== 'classes')
      throw new Error('Invalid tenant context: scopeMode')
    if (ctx.permissions === undefined)
      throw new Error('Invalid tenant context: custom staff permissions')
  } else if (ctx.customRoleId || ctx.scopeMode) {
    throw new Error('Invalid tenant context: unexpected custom role')
  }
  if (
    ctx.permissions !== undefined &&
    (!Array.isArray(ctx.permissions) ||
      ctx.permissions.length > PERMISSIONS.length ||
      !ctx.permissions.every((value) => (PERMISSIONS as readonly string[]).includes(value)))
  ) {
    throw new Error('Invalid tenant context: permissions')
  }
  for (const [name, ids] of [
    ['branchIds', ctx.branchIds],
    ['classIds', ctx.classIds],
    ['studentIds', ctx.studentIds],
  ] as const) {
    if (ids.length > 5_000) throw new Error(`Invalid tenant context: too many ${name}`)
    if (!ids.every((value) => UUID.test(value))) throw new Error(`Invalid tenant context: ${name}`)
  }
}

/** Every setting the policies read. Unset ones are sent as '' (⇒ NULL / empty in app.*()). */
export type ContextSettings = {
  orgId: string | null
  userId: string | null
  role: string | null
  branchIds: string
  classIds: string
  studentIds: string
  loginIdentifier: string | null
  /** SHA-256 hex of a refresh / one-time / share token being looked up before sign-in. */
  lookupToken: string | null
  /** JSON array; absent pre-authentication contexts fail closed in financial policies. */
  permissions?: string
  customRoleId?: string | null
  scopeMode?: string | null
}

// A fixed statement: no SQL text is ever assembled from values.
const APPLY_CONTEXT_SQL = `SELECT
  set_config('app.org_id', $1, true),
  set_config('app.user_id', $2, true),
  set_config('app.role', $3, true),
  set_config('app.branch_ids', $4, true),
  set_config('app.class_ids', $5, true),
  set_config('app.student_ids', $6, true),
  set_config('app.login_identifier', $7, true),
  set_config('app.lookup_token', $8, true),
  set_config('app.permissions', $9, true),
  set_config('app.custom_role_id', $10, true),
  set_config('app.scope_mode', $11, true)`

/** Sets the session settings for this transaction only (`set_config(..., true)`), safe behind PgBouncer. */
export async function applyContext(client: PoolClient, settings: ContextSettings): Promise<void> {
  await client.query(APPLY_CONTEXT_SQL, [
    settings.orgId ?? '',
    settings.userId ?? '',
    settings.role ?? '',
    settings.branchIds,
    settings.classIds,
    settings.studentIds,
    settings.loginIdentifier ?? '',
    settings.lookupToken ?? '',
    settings.permissions ?? '[]',
    settings.customRoleId ?? '',
    settings.scopeMode ?? '',
  ])
}

function contextSettings(ctx: TenantContext): ContextSettings {
  return {
    orgId: ctx.orgId,
    userId: ctx.userId,
    role: ctx.role,
    branchIds: ctx.branchIds.join(','),
    classIds: ctx.classIds.join(','),
    studentIds: ctx.studentIds.join(','),
    loginIdentifier: null,
    lookupToken: null,
    permissions: JSON.stringify(ctx.permissions ?? resolvePermissions(ctx.role, null)),
    customRoleId: ctx.customRoleId,
    scopeMode: ctx.scopeMode,
  }
}

/** Runs `fn` in one transaction with the row-level-security context applied. */
export async function runInTransaction<T>(
  db: Database,
  settings: ContextSettings,
  options: WithTenantOptions,
  fn: (tx: TenantTx) => Promise<T>,
): Promise<T> {
  const client = await poolOf(db).connect()
  let rollbackError: Error | undefined
  try {
    await client.query('BEGIN')
    if (options.readOnly) await client.query('SET TRANSACTION READ ONLY')
    await applyContext(client, settings)
    const tx: TenantTx = {
      query: (text, values) => client.query(text, values ? [...values] : undefined),
      orm: drizzle(client, { schema }),
    }
    const result = await fn(tx)
    await client.query('COMMIT')
    return result
  } catch (err) {
    await client.query('ROLLBACK').catch((error: unknown) => {
      // The connection is unusable; make sure it is discarded rather than reused.
      rollbackError = error instanceof Error ? error : new Error('rollback failed')
    })
    throw err
  } finally {
    client.release(rollbackError)
  }
}

/**
 * The only way to query tenant data. Opens a transaction, sets the identity the
 * database policies evaluate (organization, user, role, branches, classes,
 * children) and runs `fn`; commits on success, rolls back on any error.
 */
export function withTenant<T>(
  db: Database,
  ctx: TenantContext,
  fn: (tx: TenantTx) => Promise<T>,
  options: WithTenantOptions = {},
): Promise<T> {
  validateTenantContext(ctx)
  return runInTransaction(db, contextSettings(ctx), options, fn)
}

/**
 * Organization known, person not: events that happen before or without a
 * sign-in (a failed password attempt). Only policies that need no role apply, so
 * the caller can append an anonymous audit entry and nothing else.
 */
export function withOrganizationOnly<T>(
  db: Database,
  orgId: string,
  fn: (tx: TenantTx) => Promise<T>,
): Promise<T> {
  if (!UUID.test(orgId)) throw new Error('Invalid tenant context: orgId')
  return runInTransaction(
    db,
    {
      orgId,
      userId: null,
      role: null,
      branchIds: '',
      classIds: '',
      studentIds: '',
      loginIdentifier: null,
      lookupToken: null,
    },
    {},
    fn,
  )
}
