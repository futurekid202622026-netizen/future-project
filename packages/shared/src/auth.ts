import { z } from 'zod'
import { ROLES } from './roles'

/** Passwords: long beats complex. 10–128 characters, not a well-known one, not derived from the account. */
export const PASSWORD_MIN = 10
export const PASSWORD_MAX = 128

const COMMON = new Set([
  'password1',
  'password12',
  'password123',
  'passw0rd123',
  '1234567890',
  '12345678910',
  '0123456789',
  'qwertyuiop',
  'qwerty12345',
  'iloveyou123',
  'admin12345',
  'welcome123',
  'letmein123',
  'changeme123',
  'futurekid123',
  'futurekid1',
  '1q2w3e4r5t',
  'abcdefghij',
  'aaaaaaaaaa',
])

export type PasswordProblem = 'too_short' | 'too_long' | 'too_common' | 'contains_identifier'

/** Returns the problems (empty = acceptable). `personal` are strings from the account (e-mail, name, phone). */
export function passwordProblems(
  password: string,
  personal: readonly string[] = [],
): PasswordProblem[] {
  const problems: PasswordProblem[] = []
  if (password.length < PASSWORD_MIN) problems.push('too_short')
  if (password.length > PASSWORD_MAX) problems.push('too_long')
  const lowered = password.toLowerCase()
  const flat = lowered.replace(/[^\p{L}\p{N}]/gu, '')
  if (COMMON.has(lowered) || /^(.)\1+$/.test(password)) problems.push('too_common')
  for (const raw of personal) {
    const part = raw
      .toLowerCase()
      .split('@')[0]!
      .replace(/[^\p{L}\p{N}]/gu, '')
    if (part.length >= 4 && flat.includes(part)) {
      problems.push('contains_identifier')
      break
    }
  }
  return problems
}

export const passwordSchema = z
  .string()
  .min(PASSWORD_MIN, 'password_too_short')
  .max(PASSWORD_MAX, 'password_too_long')

export const identifierSchema = z.string().trim().min(3).max(320)
const token = z.string().min(20).max(512)
/** A 6-digit authenticator code or a recovery code (letters, digits, dashes). */
const secondFactorCode = z
  .string()
  .trim()
  .min(6)
  .max(24)
  .regex(/^[A-Za-z0-9-]+$/)

export const loginRequestSchema = z
  .object({ identifier: identifierSchema, password: z.string().min(1).max(PASSWORD_MAX) })
  .strict()
export type LoginRequest = z.infer<typeof loginRequestSchema>

export const mfaLoginSchema = z
  .object({ challengeToken: z.string().min(20).max(4000), code: secondFactorCode })
  .strict()
export const mfaSetupStartSchema = z.object({ setupToken: z.string().min(20).max(4000) }).strict()
export const mfaSetupConfirmSchema = z
  .object({
    setupToken: z.string().min(20).max(4000),
    code: z
      .string()
      .trim()
      .regex(/^\d{6}$/),
  })
  .strict()

export const changePasswordSchema = z
  .object({ currentPassword: z.string().min(1).max(PASSWORD_MAX), newPassword: passwordSchema })
  .strict()

export const activateSchema = z.object({ token, password: passwordSchema }).strict()
export const resetRequestSchema = z.object({ identifier: identifierSchema }).strict()
export const resetCompleteSchema = z.object({ token, password: passwordSchema }).strict()

export const authUserSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  role: z.enum(ROLES),
  customRoleId: z.uuid().nullable().optional(),
  customRoleName: z.string().nullable().optional(),
  requireMfa: z.boolean().optional(),
  mustChangePassword: z.boolean(),
  permissions: z.array(z.string()),
})
export type AuthUser = z.infer<typeof authUserSchema>

export const authenticatedSchema = z.object({
  status: z.literal('authenticated'),
  accessToken: z.string(),
  expiresIn: z.number().int().positive(),
  user: authUserSchema,
  /** Only after enrolling a second factor: shown once. */
  recoveryCodes: z.array(z.string()).optional(),
})
export const loginResponseSchema = z.discriminatedUnion('status', [
  authenticatedSchema,
  z.object({ status: z.literal('mfa_required'), challengeToken: z.string() }),
  z.object({ status: z.literal('mfa_setup_required'), setupToken: z.string() }),
])
export type LoginResponse = z.infer<typeof loginResponseSchema>

/** Header the browser app sends on cookie-authenticated requests (CSRF defence in depth). */
export const CSRF_HEADER = 'x-fk-csrf'
export const CSRF_VALUE = '1'
