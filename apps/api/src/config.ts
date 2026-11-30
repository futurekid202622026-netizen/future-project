import { appEnvSchema, optionalUrl, parseEnv, secretSchema } from '@fk/shared'
import { z } from 'zod'
import { fieldCipherOptionsFromEnv } from '@fk/db'

const schema = z
  .object({
    APP_ENV: appEnvSchema,
    PORT: z.coerce.number().int().min(1).max(65_535).default(4000),
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/, message: 'must be a postgres:// URL' }),
    DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
    REDIS_URL: z.url({ protocol: /^rediss?$/, message: 'must be a redis:// URL' }),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    /** Number of reverse proxies in front of the API (Caddy = 1). */
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(1),
    PUBLIC_BASE_URL: optionalUrl,
    /** Prefix of every Redis key this API writes (tests use a random one for isolation). */
    REDIS_KEY_PREFIX: z
      .string()
      .regex(/^[a-z0-9:_-]{1,40}$/i)
      .default('fk'),
    /** Requests per minute per client address before 429 (auth endpoints have their own, stricter limits). */
    RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(10).max(100_000).default(600),
    SENTRY_DSN: optionalUrl,
    SENTRY_TRACES_SAMPLE_RATE: z.coerce.number().min(0).max(1).default(0),

    /** Signs access tokens and 2FA challenge tokens (HS256). ≥ 32 bytes, never a placeholder. */
    JWT_ACCESS_SECRET: secretSchema,
    /** AES-256-GCM key (base64, 32 bytes) for national ids, health notes and 2FA secrets. */
    DATA_ENCRYPTION_KEY: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
    DATA_ENCRYPTION_KEYS: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
    DATA_ENCRYPTION_CURRENT_VERSION: z.coerce.number().int().min(1).max(9999).default(1),
    /** Organization used for events that happen before anyone is identified (failed sign-ins). */
    DEFAULT_ORGANIZATION_ID: z.uuid().optional(),
    /** Organization whose published public content the website serves. */
    PUBLIC_ORGANIZATION_ID: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.uuid().optional(),
    ),
    EMAIL_DELIVERY: z.enum(['manual', 'smtp']).default('manual'),

    ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(600),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(14),
    SESSION_MAX_DAYS: z.coerce.number().int().min(1).max(365).default(30),

    /** argon2id cost. Benchmarked to roughly 50–100 ms on the production hardware (Phase 6 re-measures). */
    ARGON2_MEMORY_KIB: z.coerce.number().int().min(8_192).max(1_048_576).default(32_768),
    ARGON2_TIME_COST: z.coerce.number().int().min(1).max(10).default(2),
    /** Cap on concurrent password hashes per process (protects CPU during login bursts). */
    ARGON2_CONCURRENCY: z.coerce.number().int().min(1).max(64).default(4),

    FILE_STORAGE: z.enum(['fs', 's3']).default('fs'),
    UPLOAD_MAX_INFLIGHT: z.coerce.number().int().min(1).max(64).default(4),
    UPLOAD_PER_ACTOR_INFLIGHT: z.coerce.number().int().min(1).max(16).default(2),
    FILE_STORAGE_DIR: z.string().default('./.data/files'),
    S3_ENDPOINT: optionalUrl,
    S3_REGION: z.string().default('auto'),
    S3_BUCKET: z.string().optional(),
    S3_ACCESS_KEY_ID: z.string().optional(),
    S3_SECRET_ACCESS_KEY: z.string().optional(),
    /** Public origin where signed file URLs are served from (never the app origin). */
    FILES_PUBLIC_ORIGIN: optionalUrl,
  })
  .superRefine((env, ctx) => {
    const deployed = env.APP_ENV === 'staging' || env.APP_ENV === 'production'
    const issue = (path: string, message: string) =>
      ctx.addIssue({ code: 'custom', path: [path], message })
    try {
      fieldCipherOptionsFromEnv(env)
    } catch (error) {
      issue('DATA_ENCRYPTION_KEYS', (error as Error).message)
    }
    if (deployed && !env.PUBLIC_BASE_URL) issue('PUBLIC_BASE_URL', 'is required outside local/test')
    if (deployed && !env.PUBLIC_ORGANIZATION_ID)
      issue('PUBLIC_ORGANIZATION_ID', 'is required outside local/test')
    if (
      deployed &&
      env.EMAIL_DELIVERY === 'smtp' &&
      env.PUBLIC_BASE_URL &&
      new URL(env.PUBLIC_BASE_URL).protocol !== 'https:'
    )
      issue('PUBLIC_BASE_URL', 'must be HTTPS for automatic account emails outside local/test')
    if (deployed && env.FILE_STORAGE !== 's3') {
      issue(
        'FILE_STORAGE',
        'must be s3 outside local/test (files are never served from the app origin)',
      )
    }
    if (env.FILE_STORAGE === 's3') {
      for (const key of ['S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'] as const) {
        if (!env[key]) issue(key, 'is required when FILE_STORAGE=s3')
      }
    }
  })

export type Config = z.infer<typeof schema> & {
  /** Cookies carry Secure outside local/test. */
  cookieSecure: boolean
  /** Browser origins allowed to call cookie-authenticated endpoints. */
  allowedOrigins: string[]
}

/** Validates configuration at boot; throws (and the process exits) on any problem. */
export function loadConfig(source: Record<string, string | undefined> = process.env): Config {
  const parsed = parseEnv(schema, source)
  const local = parsed.APP_ENV === 'local' || parsed.APP_ENV === 'test'
  const allowedOrigins = [
    'https://future-project-jet.vercel.app',
    'https://future-kid-academy.vercel.app',
    'https://future-project-back.vercel.app',
    ...(parsed.PUBLIC_BASE_URL ? [new URL(parsed.PUBLIC_BASE_URL).origin] : []),
    ...(local ? ['http://localhost:3000', 'http://127.0.0.1:3000'] : []),
  ]
  return { ...parsed, cookieSecure: !local, allowedOrigins }
}
