import { describe, expect, it } from 'vitest'
import { loadConfig } from '../src/config'

const valid = {
  APP_ENV: 'local',
  DATABASE_URL: 'postgres://app_user:x@127.0.0.1:5432/futurekid',
  REDIS_URL: 'redis://127.0.0.1:6379',
  JWT_ACCESS_SECRET: 'unit-test-signing-key-0123456789abcdefghijklmnop',
  DATA_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
}

describe('config validation', () => {
  it('accepts a complete local configuration with defaults', () => {
    const config = loadConfig(valid)
    expect(config.PORT).toBe(4000)
    expect(config.APP_ENV).toBe('local')
  })

  it('refuses to start without a database or Redis URL', () => {
    expect(() => loadConfig({ APP_ENV: 'local' })).toThrow(/DATABASE_URL.*REDIS_URL/)
  })

  it('rejects non-postgres / non-redis URLs', () => {
    expect(() => loadConfig({ ...valid, DATABASE_URL: 'mysql://x@y/z' })).toThrow(/postgres/)
    expect(() => loadConfig({ ...valid, REDIS_URL: 'http://x' })).toThrow(/redis/)
  })

  it('treats empty optional settings as unset (Docker Compose passes ${VAR:-} as "")', () => {
    const config = loadConfig({ ...valid, SENTRY_DSN: '', PUBLIC_BASE_URL: '' })
    expect(config.SENTRY_DSN).toBeUndefined()
    expect(config.PUBLIC_BASE_URL).toBeUndefined()
    // …but an empty value still does not satisfy a required setting.
    expect(() => loadConfig({ ...valid, APP_ENV: 'production', PUBLIC_BASE_URL: '' })).toThrow(
      /PUBLIC_BASE_URL is required/,
    )
    expect(() => loadConfig({ ...valid, SENTRY_DSN: 'not a url' })).toThrow(/SENTRY_DSN/)
  })

  it('missing APP_ENV means production, which requires PUBLIC_BASE_URL', () => {
    const { APP_ENV: _omit, ...rest } = valid
    expect(() => loadConfig(rest)).toThrow(/PUBLIC_BASE_URL is required/)
    const deployed = {
      ...rest,
      PUBLIC_BASE_URL: 'https://futurekid.example',
      PUBLIC_ORGANIZATION_ID: '11111111-1111-4111-8111-111111111111',
      FILE_STORAGE: 's3',
      S3_BUCKET: 'files',
      S3_ACCESS_KEY_ID: 'key-id',
      S3_SECRET_ACCESS_KEY: 'key-secret',
    }
    expect(loadConfig(deployed).APP_ENV).toBe('production')
    // files are never served from the application disk when deployed
    expect(() => loadConfig({ ...deployed, FILE_STORAGE: 'fs' })).toThrow(/FILE_STORAGE must be s3/)
    expect(() => loadConfig({ ...deployed, PUBLIC_ORGANIZATION_ID: '' })).toThrow(
      /PUBLIC_ORGANIZATION_ID/,
    )
  })

  it('defaults to manual handover and accepts an explicit SMTP queue mode', () => {
    expect(loadConfig(valid).EMAIL_DELIVERY).toBe('manual')
    expect(loadConfig({ ...valid, EMAIL_DELIVERY: 'smtp' }).EMAIL_DELIVERY).toBe('smtp')
    expect(() => loadConfig({ ...valid, EMAIL_DELIVERY: 'pretend' })).toThrow(/EMAIL_DELIVERY/)
  })

  it('requires strong secrets and refuses placeholders', () => {
    expect(() => loadConfig({ ...valid, JWT_ACCESS_SECRET: 'short' })).toThrow(/JWT_ACCESS_SECRET/)
    expect(() =>
      loadConfig({ ...valid, JWT_ACCESS_SECRET: 'change-me-change-me-change-me-change-me' }),
    ).toThrow(/placeholder/)
    const { JWT_ACCESS_SECRET: _omit, ...without } = valid
    expect(() => loadConfig(without)).toThrow(/JWT_ACCESS_SECRET/)
  })
})
