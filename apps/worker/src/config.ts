import { appEnvSchema, optionalUrl, parseEnv } from '@fk/shared'
import { z } from 'zod'
import { fieldCipherOptionsFromEnv } from '@fk/db'

const optionalText = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z.string().min(1).optional(),
)
const envBoolean = (fallback: boolean) =>
  z.preprocess(
    (value) => (value === '' || value === undefined ? String(fallback) : value),
    z.enum(['true', 'false']).transform((value) => value === 'true'),
  )
const schema = z
  .object({
    APP_ENV: appEnvSchema,
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/, message: 'must be a postgres:// URL' }),
    DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(50).default(5),
    REDIS_URL: z.url({ protocol: /^rediss?$/, message: 'must be a redis:// URL' }),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(64).default(4),
    NOTIFICATION_ORGANIZATION_IDS: z
      .preprocess((value) => (value === '' ? undefined : value), z.string().optional())
      .transform(
        (value) =>
          value
            ?.split(',')
            .map((id) => id.trim())
            .filter(Boolean) ?? [],
      )
      .pipe(z.array(z.uuid()).max(100)),
    PUBLIC_ORGANIZATION_ID: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.uuid().optional(),
    ),
    FILE_SCAN_ORGANIZATION_IDS: z
      .preprocess((value) => (value === '' ? undefined : value), z.string().optional())
      .transform(
        (value) =>
          value
            ?.split(',')
            .map((id) => id.trim())
            .filter(Boolean) ?? [],
      )
      .pipe(z.array(z.uuid()).max(100)),
    /** Small HTTP server for container health checks only (not exposed publicly). */
    WORKER_HEALTH_PORT: z.coerce.number().int().min(1).max(65_535).default(4100),
    SENTRY_DSN: optionalUrl,
    /** Must match the API's REDIS_KEY_PREFIX: both sides use the same queues. */
    REDIS_KEY_PREFIX: z
      .string()
      .regex(/^[a-z0-9:_-]{1,40}$/i)
      .default('fk'),
    FILE_STORAGE: z.enum(['fs', 's3']).default('fs'),
    FILE_STORAGE_DIR: z.string().default('./.data/files'),
    S3_ENDPOINT: optionalUrl,
    S3_REGION: z.string().default('auto'),
    S3_BUCKET: z.string().optional(),
    S3_ACCESS_KEY_ID: z.string().optional(),
    S3_SECRET_ACCESS_KEY: z.string().optional(),
    /** Optional ClamAV daemon; when set, every uploaded file is scanned by it. */
    CLAMAV_HOST: z.string().optional(),
    CLAMAV_PORT: z.coerce.number().int().min(1).max(65_535).default(3310),
    EMAIL_DELIVERY: z.enum(['manual', 'smtp']).default('manual'),
    DATA_ENCRYPTION_KEY: optionalText,
    DATA_ENCRYPTION_KEYS: optionalText,
    DATA_ENCRYPTION_CURRENT_VERSION: z.coerce.number().int().min(1).max(9999).default(1),
    SMTP_HOST: optionalText,
    SMTP_PORT: z.coerce.number().int().min(1).max(65_535).default(587),
    SMTP_SECURE: envBoolean(false),
    SMTP_REQUIRE_TLS: envBoolean(true),
    SMTP_USER: optionalText,
    SMTP_PASSWORD: optionalText,
    SMTP_FROM: z.preprocess((value) => (value === '' ? undefined : value), z.email().optional()),
  })
  .superRefine((env, ctx) => {
    const issue = (path: string, message: string) =>
      ctx.addIssue({ code: 'custom', path: [path], message })
    if (env.EMAIL_DELIVERY !== 'smtp') return
    for (const key of ['SMTP_HOST', 'SMTP_FROM'] as const) {
      if (!env[key]) issue(key, 'is required when EMAIL_DELIVERY=smtp')
    }
    try {
      fieldCipherOptionsFromEnv(env)
    } catch (error) {
      issue('DATA_ENCRYPTION_KEYS', (error as Error).message)
    }
    if (Boolean(env.SMTP_USER) !== Boolean(env.SMTP_PASSWORD))
      issue('SMTP_USER', 'and SMTP_PASSWORD must be provided together')
    if (env.APP_ENV === 'staging' || env.APP_ENV === 'production') {
      if (!env.SMTP_SECURE && !env.SMTP_REQUIRE_TLS)
        issue('SMTP_REQUIRE_TLS', 'must be true for STARTTLS outside local/test')
    }
  })

export type WorkerConfig = z.infer<typeof schema>

export function loadConfig(source: Record<string, string | undefined> = process.env): WorkerConfig {
  return parseEnv(schema, source)
}
