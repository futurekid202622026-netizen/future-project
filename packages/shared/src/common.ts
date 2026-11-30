import { z } from 'zod'
import { normalizePhone } from './text'

/** Free text that people type: trimmed, bounded, never empty. */
export const nameSchema = z.string().trim().min(1, 'required').max(200)
export const shortText = (max: number) => z.string().trim().max(max)

/** A phone number typed in any common format becomes canonical E.164 (+201001234567). */
export const phoneSchema = z
  .string()
  .trim()
  .min(5)
  .max(32)
  .transform((value, ctx) => {
    const phone = normalizePhone(value)
    if (!phone) {
      ctx.addIssue({ code: 'custom', message: 'Invalid phone number' })
      return z.NEVER
    }
    return phone
  })

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .regex(/^[^@\s]+@[^@\s]+$/, 'Invalid e-mail address')

/** Calendar dates travel as plain `YYYY-MM-DD` strings (no time zone shift). */
export const dateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD')
  .refine((value) => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)), 'Not a real date')

/** First day of a month, `YYYY-MM-01`. */
export const monthSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-01$/, 'Expected the first day of a month (YYYY-MM-01)')

/** Money in minor units (piasters), always an integer. */
export const moneySchema = z.number().int().min(0).max(1_000_000_000_00)
export const positiveMoneySchema = z.number().int().min(1).max(1_000_000_000_00)

/** Opaque compare-and-save token; kept as text to retain all bigint digits. */
export const editRevisionSchema = z.union([
  z.literal('missing'),
  z.string().regex(/^[1-9]\d{0,18}$/),
])

export const statusSchema = z.enum(['active', 'inactive'])

export const searchSchema = z.string().trim().min(1).max(100)

/** A PATCH body must change something. */
export const atLeastOne = <T extends z.ZodObject>(schema: T) =>
  schema.refine((value) => Object.values(value).some((entry) => entry !== undefined), {
    message: 'Provide at least one field to change',
  })
