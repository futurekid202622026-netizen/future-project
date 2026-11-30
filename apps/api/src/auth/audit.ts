import { isIP } from 'node:net'
import { withOrganizationOnly, type Database, type TenantTx } from '@fk/db'
import type { Request } from 'express'
import type { Logger } from 'pino'

/** Who is asking, as far as the audit log is concerned. */
export type RequestMeta = {
  ip: string | null
  userAgent: string | null
  requestId: string | null
}

export function requestMeta(req: Request): RequestMeta {
  const ip = req.ip && isIP(req.ip) ? req.ip : null
  const userAgent = req.get('user-agent')?.slice(0, 500) || null
  return { ip, userAgent, requestId: req.id ? String(req.id).slice(0, 128) : null }
}

export type AuditEntry = {
  /** `domain.verb`, e.g. `auth.login`, `student.update`, `payment.create`. */
  action: string
  entity: string
  entityId?: string | null
  branchId?: string | null
  /** Only fields that changed or matter; never secrets, passwords or tokens. */
  before?: Record<string, unknown> | null
  after?: Record<string, unknown> | null
}

const INSERT = `INSERT INTO audit_logs
  (organization_id, actor_user_id, actor_role, branch_id, action, entity, entity_id,
   before_data, after_data, ip, user_agent, request_id)
 VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, $10::inet, $11, $12)`

const SECRET_KEYS = /pass(word)?|secret|token|hash|code|national_?id|authorization/i

/** Removes anything that looks like a credential before it can reach the log. */
export function scrub(value: Record<string, unknown> | null | undefined) {
  if (!value) return null
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [
      key,
      SECRET_KEYS.test(key) ? '[redacted]' : entry,
    ]),
  )
}

/**
 * Writes an audit entry INSIDE the caller's transaction: the change and its
 * record commit or roll back together, so a money or permission change can never
 * exist without its audit row.
 */
export async function auditInTx(
  tx: TenantTx,
  ctx: { orgId: string; userId: string | null; role: string | null },
  entry: AuditEntry,
  meta: RequestMeta,
): Promise<void> {
  await tx.query(INSERT, [
    ctx.orgId,
    ctx.userId,
    ctx.role,
    entry.branchId ?? null,
    entry.action,
    entry.entity,
    entry.entityId ?? null,
    JSON.stringify(scrub(entry.before)),
    JSON.stringify(scrub(entry.after)),
    meta.ip,
    meta.userAgent,
    meta.requestId,
  ])
}

/**
 * An event with no signed-in person (a failed password): recorded against the
 * organization only. Best effort: it is logged, not thrown, so an audit problem
 * cannot be used to turn a failed login into a server error.
 */
export async function auditAnonymous(
  db: Database,
  logger: Logger,
  orgId: string,
  entry: AuditEntry,
  meta: RequestMeta,
): Promise<void> {
  try {
    await withOrganizationOnly(db, orgId, (tx) =>
      auditInTx(tx, { orgId, userId: null, role: null }, entry, meta).then(() => undefined),
    )
  } catch (err) {
    logger.error({ err, action: entry.action }, 'audit write failed')
  }
}
