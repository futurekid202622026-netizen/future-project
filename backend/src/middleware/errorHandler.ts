import { randomUUID } from 'node:crypto'
import type { NextFunction, Request, Response } from 'express'

function statusFrom(err: unknown): number {
  if (typeof err !== 'object' || err === null) return 500
  const record = err as { status?: unknown; statusCode?: unknown; name?: unknown }
  // Malformed ObjectIds anywhere become a uniform 400 instead of a 500 (F2).
  if (record.name === 'CastError' || record.name === 'BSONError') return 400
  if (typeof record.status === 'number') return record.status
  if (typeof record.statusCode === 'number') return record.statusCode
  return 500
}

export function notFound(_req: Request, res: Response): void {
  res.status(404).json({ message: 'Not found' })
}

/**
 * Client-facing messages are only ever our own 4xx HttpError messages. Anything
 * 5xx (including database driver errors) returns a generic message plus a
 * correlation id; details stay in the server log (audit finding M6).
 */
export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void {
  const status = statusFrom(err)
  const correlationId = randomUUID()
  if (status >= 500) {
    console.error(`[error] ${correlationId}`, err)
  }

  const record = (typeof err === 'object' && err !== null ? err : {}) as {
    name?: unknown
    code?: unknown
  }
  let message = 'Internal server error'
  if (status === 400 && (record.name === 'CastError' || record.name === 'BSONError')) {
    message = 'Invalid id'
  } else if (status === 503) {
    message = 'Service temporarily unavailable'
  } else if (status < 500 && err instanceof Error) {
    message = err.message
  }

  res.status(status).json({
    message,
    ...(status < 500 && typeof record.code === 'string' ? { code: record.code } : {}),
    ...(status >= 500 ? { correlationId } : {}),
  })
}
