import type { Request } from 'express'
import { AuditLog } from '../modules/audit/audit.model.js'
import type { AuthUser } from '../modules/users/user.types.js'

export async function writeAudit(
  actor: AuthUser | null,
  action: string,
  entity: string,
  entityId = '',
  meta: Record<string, unknown> = {},
  req?: Request,
) {
  try {
    await AuditLog.create({
      userId: actor?.id ?? null,
      userName: actor?.name ?? 'system',
      action,
      entity,
      entityId,
      meta,
      ip: req?.ip ?? req?.socket?.remoteAddress ?? '',
    })
  } catch (err) {
    console.warn('[audit] Failed to write audit log:', err)
  }
}
