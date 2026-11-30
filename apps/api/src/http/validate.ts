import type { RequestHandler } from 'express'
import type { z } from 'zod'

export type Schemas = {
  params?: z.ZodType
  query?: z.ZodType
  body?: z.ZodType
}

export type Validated<S extends Schemas> = {
  [K in keyof S]: S[K] extends z.ZodType ? z.infer<S[K]> : never
}

/**
 * Validates params/query/body with Zod schemas from @fk/shared and stores the
 * parsed values in `res.locals.input`. Handlers read only from there, never
 * from req.body — which keeps DTOs explicit (no mass assignment, finding H4).
 * A ZodError becomes a 400 in the error handler (malformed UUID ⇒ 400, F2).
 */
export function validate<S extends Schemas>(schemas: S): RequestHandler {
  return (req, res, next) => {
    const input: Record<string, unknown> = {}
    for (const key of ['params', 'query', 'body'] as const) {
      const schema = schemas[key]
      // A request with no body (DELETE, bodyless POST) is an empty object, not undefined.
      if (schema) input[key] = schema.parse(key === 'body' ? (req.body ?? {}) : req[key])
    }
    res.locals.input = input
    next()
  }
}
