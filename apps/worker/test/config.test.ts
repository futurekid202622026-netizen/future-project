import { describe, expect, it } from 'vitest'
import { loadConfig } from '../src/config'

const valid = {
  APP_ENV: 'production',
  DATABASE_URL: 'postgres://app_user:x@pgbouncer:5432/futurekid',
  REDIS_URL: 'redis://redis:6379',
}

describe('worker config', () => {
  it('requires explicit valid notification organization scopes rather than discovering tenants', () => {
    expect(loadConfig(valid).NOTIFICATION_ORGANIZATION_IDS).toEqual([])
    expect(
      loadConfig({
        ...valid,
        NOTIFICATION_ORGANIZATION_IDS: '11111111-1111-4111-8111-111111111111',
      }).NOTIFICATION_ORGANIZATION_IDS,
    ).toHaveLength(1)
    expect(() => loadConfig({ ...valid, NOTIFICATION_ORGANIZATION_IDS: 'all' })).toThrow(
      /NOTIFICATION_ORGANIZATION_IDS/,
    )
  })
  it('starts with the exact environment Docker Compose provides (empty SENTRY_DSN)', () => {
    const config = loadConfig({ ...valid, SENTRY_DSN: '' })
    expect(config.SENTRY_DSN).toBeUndefined()
    expect(config.WORKER_CONCURRENCY).toBe(4)
  })

  it('refuses to start without Redis or the database', () => {
    expect(() => loadConfig({ APP_ENV: 'production' })).toThrow(/DATABASE_URL.*REDIS_URL/)
  })

  it('requires sender settings and encryption for SMTP, and rejects incomplete credentials', () => {
    expect(() => loadConfig({ ...valid, EMAIL_DELIVERY: 'smtp' })).toThrow(
      /SMTP_HOST.*SMTP_FROM.*DATA_ENCRYPTION_KEY/,
    )
    const smtp = {
      ...valid,
      EMAIL_DELIVERY: 'smtp',
      SMTP_HOST: 'smtp.example.com',
      SMTP_FROM: 'accounts@example.com',
      DATA_ENCRYPTION_KEY: Buffer.alloc(32, 5).toString('base64'),
    }
    expect(loadConfig(smtp).SMTP_REQUIRE_TLS).toBe(true)
    expect(() => loadConfig({ ...smtp, SMTP_USER: 'user' })).toThrow(/SMTP_PASSWORD/)
    expect(() => loadConfig({ ...smtp, SMTP_REQUIRE_TLS: 'false' })).toThrow(/STARTTLS/)
    expect(() => loadConfig({ ...smtp, DATA_ENCRYPTION_KEY: 'not-a-key' })).toThrow(/32 bytes/)
    expect(
      loadConfig({ ...smtp, SMTP_PORT: '465', SMTP_SECURE: 'true', SMTP_REQUIRE_TLS: 'false' })
        .SMTP_SECURE,
    ).toBe(true)
  })
})
