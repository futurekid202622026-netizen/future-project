import { z } from 'zod'

/** Every non-2xx API response has this shape. `requestId` correlates with server logs. */
export const apiErrorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    requestId: z.string(),
    details: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
  }),
})
export type ApiError = z.infer<typeof apiErrorSchema>

export const ERROR_CODES = {
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',
  RATE_LIMITED: 'RATE_LIMITED',
  INTERNAL: 'INTERNAL',
  UNAVAILABLE: 'UNAVAILABLE',
} as const
export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES]

export const REQUEST_ID_HEADER = 'x-request-id'
/** Incoming request ids are only trusted if they look like one (prevents log injection). */
export const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{8,128}$/

export const healthCheckSchema = z.object({
  status: z.enum(['ok', 'fail']),
  checks: z.record(z.string(), z.enum(['ok', 'fail'])).optional(),
})
export type HealthCheck = z.infer<typeof healthCheckSchema>
