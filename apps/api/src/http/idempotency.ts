import { createHash } from 'node:crypto'
import type { TenantContext, TenantTx } from '@fk/db'
import type { Request } from 'express'
import { conflictError, invalidError } from './kit'

/** Clients retain this key until the result is known, including retries after a timeout. */
export function operationKey(req: Request): string | undefined {
  const value = req.get('Idempotency-Key')
  if (value === undefined) return undefined // Preserve existing API clients during rollout.
  if (!/^[A-Za-z0-9_-]{16,100}$/.test(value)) throw invalidError('Invalid Idempotency-Key')
  return value
}

export function canonicalPayload(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalPayload).join(',')}]`
  if (value && typeof value === 'object') {
    const entries = Object.entries(value).filter(([, item]) => item !== undefined)
    entries.sort(([a], [b]) => a.localeCompare(b))
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalPayload(item)}`).join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

/** The ledger, audit and recorded response commit together; an aborted command records nothing. */
export async function idempotentCommand<T>(
  tx: TenantTx,
  context: TenantContext,
  operation: string,
  key: string | undefined,
  payload: unknown,
  command: () => Promise<T>,
): Promise<T> {
  if (!key) return command()
  const requestHash = createHash('sha256').update(canonicalPayload(payload)).digest('hex')
  const scope = `${context.orgId}:${context.userId}:${operation}:${key}`
  await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 11))', [scope])
  const prior = (
    await tx.query<{ requestHash: string; response: T }>(
      `SELECT request_hash AS "requestHash", response FROM financial_operations
      WHERE organization_id = $1 AND actor_id = $2 AND operation = $3 AND operation_key = $4`,
      [context.orgId, context.userId, operation, key],
    )
  ).rows[0]
  if (prior) {
    if (prior.requestHash !== requestHash)
      throw conflictError('This operation key was already used with different details')
    return prior.response
  }
  const result = await command()
  const branchId = (result as { branchId?: string }).branchId
  if (!branchId) throw new Error('Financial command did not return its branch')
  await tx.query(
    `INSERT INTO financial_operations (organization_id, actor_id, branch_id, operation, operation_key, request_hash, response)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
    [context.orgId, context.userId, branchId, operation, key, requestHash, JSON.stringify(result)],
  )
  return result
}
