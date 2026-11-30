import { ERROR_CODES } from '@fk/shared'
import type { Response } from 'express'
import { z } from 'zod'
import { AppError } from './errors'
import type { Schemas, Validated } from './validate'

/** The parsed params/query/body of a request validated with `validate(schemas)`. */
export function inputOf<S extends Schemas>(res: Response, _schemas: S): Validated<S> {
  return res.locals.input as Validated<S>
}

export const notFoundError = (what = 'Record') =>
  new AppError(404, ERROR_CODES.NOT_FOUND, `${what} not found`)

export const forbiddenError = (message = 'You do not have permission to do this') =>
  new AppError(403, ERROR_CODES.FORBIDDEN, message)

export const conflictError = (message: string) => new AppError(409, ERROR_CODES.CONFLICT, message)

export const invalidError = (message: string, path = '') =>
  new AppError(400, ERROR_CODES.VALIDATION_FAILED, message, path ? [{ path, message }] : undefined)

/** The first row, or a 404. Row-level security makes "not yours" look exactly like "not there". */
export function oneOrNotFound<T>(rows: readonly T[], what?: string): T {
  const row = rows[0]
  if (row === undefined) throw notFoundError(what)
  return row
}

/** Opaque keyset cursors: base64url JSON, validated on the way back in. */
export function encodeCursor(value: Record<string, string | number>): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url')
}

export function decodeCursor<T extends z.ZodType>(
  cursor: string | undefined,
  schema: T,
): z.infer<T> | null {
  if (!cursor) return null
  try {
    const parsed = schema.safeParse(JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')))
    if (parsed.success) return parsed.data
  } catch {
    // fall through
  }
  throw invalidError('Invalid cursor', 'cursor')
}

/** Fetch `limit + 1` rows; returns the page and whether there is more. */
export function pageOf<T>(rows: T[], limit: number): { items: T[]; more: boolean } {
  return { items: rows.slice(0, limit), more: rows.length > limit }
}

/** Optional filters are sent as NULL so every statement keeps one fixed text (no string-built SQL). */
export const orNull = <T>(value: T | undefined): T | null => (value === undefined ? null : value)

export const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD')
export const monthStart = z
  .string()
  .regex(/^\d{4}-\d{2}-01$/, 'Expected the first day of a month (YYYY-MM-01)')

/** The organization's time zone (UTC if it cannot be read): what "today" and "this month" mean. */
export const ORG_TZ = `coalesce((SELECT timezone FROM organizations WHERE id = app.org_id()), 'UTC')`
/** Today's calendar date in the organization's time zone. */
export const SQL_TODAY = `(now() AT TIME ZONE ${ORG_TZ})::date`
