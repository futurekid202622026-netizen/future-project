import { z } from 'zod'

export const APP_ENVS = ['local', 'test', 'staging', 'production'] as const
export type AppEnv = (typeof APP_ENVS)[number]

/** Missing or unknown APP_ENV is treated as production (fail closed). */
export const appEnvSchema = z
  .string()
  .optional()
  .transform((value): AppEnv =>
    (APP_ENVS as readonly string[]).includes(value ?? '') ? (value as AppEnv) : 'production',
  )

const PLACEHOLDER_HINTS = [
  'change-me',
  'changeme',
  'dev-access-secret',
  'dev-refresh-secret',
  'secret',
  'password',
]

/** A secret must be ≥ 32 bytes and must not look like a placeholder. No fallbacks. */
export const secretSchema = z
  .string({ message: 'is required' })
  .refine((value) => new TextEncoder().encode(value).length >= 32, 'must be at least 32 bytes')
  .refine(
    (value) => !PLACEHOLDER_HINTS.some((hint) => value.toLowerCase().includes(hint)),
    'looks like a placeholder value',
  )

export const booleanFromEnv = z
  .enum(['true', 'false', '1', '0'])
  .optional()
  .transform((value) => value === 'true' || value === '1')

/**
 * Optional URL setting. An empty string counts as "not set": Docker Compose
 * passes `${VAR:-}` through as "" when the variable is undefined.
 */
export const optionalUrl = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
  z.url().optional(),
)

/**
 * Parses an environment object with a Zod schema and throws one readable error
 * listing every problem. Values are never included in the message.
 */
export function parseEnv<T extends z.ZodType>(
  schema: T,
  source: Record<string, string | undefined>,
): z.infer<T> {
  const result = schema.safeParse(source)
  if (!result.success) {
    const problems = result.error.issues.map(
      (issue) => `${issue.path.join('.') || '(root)'} ${issue.message}`,
    )
    throw new Error(`Invalid configuration: ${problems.join('; ')}`)
  }
  return result.data
}
