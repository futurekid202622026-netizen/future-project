import { ERROR_CODES, type ApiError, type ErrorCode } from '@fk/shared'
import type { ErrorRequestHandler, RequestHandler, Response } from 'express'
import type { Logger } from 'pino'
import { ZodError } from 'zod'

/** Errors thrown on purpose. Their message is safe to show to the client. */
export class AppError extends Error {
  /** Set on 429 responses; sent as the Retry-After header. */
  retryAfterSeconds?: number

  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    message: string,
    readonly details?: { path: string; message: string }[],
  ) {
    super(message)
    this.name = 'AppError'
  }
}

export function sendError(
  res: Response,
  status: number,
  code: ErrorCode,
  message: string,
  details?: ApiError['error']['details'],
) {
  const body: ApiError = {
    error: { code, message, requestId: String(res.req.id ?? ''), ...(details ? { details } : {}) },
  }
  res.status(status).json(body)
}

type PgLikeError = {
  code?: unknown
  constraint?: unknown
  message?: unknown
  routine?: unknown
}

const isPgCode = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9A-Z]{5}$/.test(value)

/**
 * Turns a PostgreSQL error into the client-safe error it means (finding M6 and
 * the legacy 500s on duplicates and bad ids). Messages written by our own
 * triggers (RAISE EXCEPTION with no constraint) are domain rules and are shown;
 * constraint and driver text never is.
 */
export function mapDatabaseError(err: unknown): AppError | null {
  const e = err as PgLikeError | null
  if (!e || !isPgCode(e.code)) return null
  const ours = typeof e.message === 'string' && e.constraint === undefined ? e.message : null
  switch (e.code) {
    case '23505':
      return new AppError(409, ERROR_CODES.CONFLICT, 'A record with these details already exists')
    case '23503':
      return new AppError(409, ERROR_CODES.CONFLICT, 'A related record is missing or still in use')
    case '23502':
    case '22P02':
    case '22007':
    case '22008':
    case '22003':
    case '22001':
    case '22023':
      return new AppError(400, ERROR_CODES.VALIDATION_FAILED, 'A value is missing or not valid')
    case '23514':
      return new AppError(422, ERROR_CODES.VALIDATION_FAILED, ours ?? 'A value is not allowed')
    case '23001':
      return new AppError(409, ERROR_CODES.CONFLICT, ours ?? 'This change is not allowed')
    case '42501':
      return new AppError(403, ERROR_CODES.FORBIDDEN, 'You do not have permission to do this')
    case '40001':
    case '40P01':
    case '57014':
    case '53300':
      return new AppError(503, ERROR_CODES.UNAVAILABLE, 'The service is busy, please try again')
    default:
      return null
  }
}

export const notFound: RequestHandler = (_req, res) => {
  sendError(res, 404, ERROR_CODES.NOT_FOUND, 'Not found')
}

/**
 * Clients only ever see our own messages. Anything unexpected — including
 * database driver errors — becomes a generic 500 whose request id links to the
 * full error in the logs (finding M6).
 */
export function errorHandler(logger: Logger): ErrorRequestHandler {
  return (err, req, res, next) => {
    if (res.headersSent) {
      next(err)
      return
    }
    if (err instanceof AppError) {
      if (err.retryAfterSeconds) res.setHeader('Retry-After', String(err.retryAfterSeconds))
      sendError(res, err.status, err.code, err.message, err.details)
      return
    }
    const mapped = mapDatabaseError(err)
    if (mapped) {
      sendError(res, mapped.status, mapped.code, mapped.message)
      return
    }
    if (err instanceof ZodError) {
      sendError(
        res,
        400,
        ERROR_CODES.VALIDATION_FAILED,
        'Validation failed',
        err.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
      )
      return
    }
    const status = typeof err?.status === 'number' ? err.status : 500
    if (err?.type === 'entity.parse.failed') {
      sendError(res, 400, ERROR_CODES.VALIDATION_FAILED, 'Malformed JSON body')
      return
    }
    if (err?.type === 'entity.too.large') {
      sendError(res, 413, ERROR_CODES.VALIDATION_FAILED, 'Request body too large')
      return
    }
    if (status >= 400 && status < 500) {
      sendError(res, status, ERROR_CODES.VALIDATION_FAILED, 'Bad request')
      return
    }
    logger.error({ err, requestId: req.id }, 'unhandled error')
    sendError(res, 500, ERROR_CODES.INTERNAL, 'Internal server error')
  }
}
