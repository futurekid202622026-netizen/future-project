import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { stagingComposeEnv, stagingOverrides, validateStaging } from './preflight.mjs'

const profile = {
  COMPOSE_PROJECT_NAME: 'futurekid-staging',
  APP_ENV: 'staging',
  REDIS_KEY_PREFIX: 'fk-staging',
  EMAIL_DELIVERY: 'manual',
  PUBLIC_BASE_URL: 'https://staging.futurekid.example.org',
  SITE_ADDRESS: 'staging.futurekid.example.org',
  PUBLIC_ORGANIZATION_ID: 'a67c72ae-0d9e-4d4c-9b29-d11a05247e11',
  POSTGRES_PASSWORD: 'a1'.repeat(24),
  APP_OWNER_PASSWORD: 'b2'.repeat(24),
  APP_USER_PASSWORD: 'c3'.repeat(24),
  APP_READONLY_PASSWORD: 'd4'.repeat(24),
  JWT_ACCESS_SECRET: Buffer.alloc(48, 7).toString('base64url'),
  DATA_ENCRYPTION_KEY: Buffer.alloc(32, 8).toString('base64'),
  S3_ENDPOINT: 'https://objects.example.org',
  S3_BUCKET: 'futurekid-staging-private',
  S3_ACCESS_KEY_ID: 'fixture-id',
  S3_SECRET_ACCESS_KEY: 'fixture-secret',
  FILES_PUBLIC_ORIGIN: 'https://objects.example.org',
}

test('validates ready and first-bootstrap profiles separately', () => {
  assert.deepEqual(validateStaging(profile), [])
  const bootstrap = { ...profile, PUBLIC_ORGANIZATION_ID: '' }
  assert.deepEqual(validateStaging(bootstrap, { bootstrap: true }), [])
  assert.match(validateStaging(bootstrap).join(), /PUBLIC_ORGANIZATION_ID/)
})

test('rejects shared settings, local storage and unsafe first-stage delivery', () => {
  const issues = validateStaging({
    ...profile,
    APP_ENV: 'production',
    COMPOSE_PROJECT_NAME: 'futurekid',
    REDIS_KEY_PREFIX: 'fk',
    EMAIL_DELIVERY: 'smtp',
    PUBLIC_BASE_URL: 'http://localhost',
    SITE_ADDRESS: 'localhost',
    S3_ENDPOINT: 'http://s3:9090',
    S3_BUCKET: 'futurekid-files',
    MIGRATION_DB_HOST: 'production-db',
    PGBOUNCER_DB_HOST: 'production-db',
    APP_USER_PASSWORD: profile.APP_OWNER_PASSWORD,
  }).join('\n')
  for (const key of [
    'APP_ENV',
    'COMPOSE_PROJECT_NAME',
    'REDIS_KEY_PREFIX',
    'EMAIL_DELIVERY',
    'PUBLIC_BASE_URL',
    'S3_ENDPOINT',
    'S3_BUCKET',
    'MIGRATION_DB_HOST',
    'PGBOUNCER_DB_HOST',
    'database passwords',
  ])
    assert.ok(issues.includes(key))
  assert.ok(!issues.includes(profile.APP_OWNER_PASSWORD))
})

test('accepts the versioned encryption ring only when its active key is present', () => {
  const ring = {
    ...profile,
    DATA_ENCRYPTION_KEY: '',
    DATA_ENCRYPTION_KEYS: JSON.stringify({ 1: profile.DATA_ENCRYPTION_KEY }),
  }
  assert.deepEqual(validateStaging(ring), [])
  assert.match(
    validateStaging({ ...ring, DATA_ENCRYPTION_CURRENT_VERSION: '2' }).join(),
    /DATA_ENCRYPTION_KEYS/,
  )
})

test('removes ambient Compose and interpolation overrides but preserves PATH', () => {
  const env = stagingComposeEnv({
    PATH: 'fixture-path',
    Compose_File: 'other.yml',
    APP_ENV: 'production',
    REDIS_KEY_PREFIX: 'fk',
    s3_bucket: 'production',
    APP_USER_PASSWORD: 'secret',
  })
  assert.deepEqual(env, { PATH: 'fixture-path' })
  assert.deepEqual(
    stagingOverrides(
      { APP_ENV: 'staging', S3_BUCKET: 'production', Compose_File: 'other.yml' },
      profile,
    ),
    ['S3_BUCKET', 'COMPOSE_*'],
  )
})

test('CLI checks a file without printing profile credentials', () => {
  const folder = mkdtempSync(join(tmpdir(), 'fk-staging-preflight-'))
  const config = join(folder, 'compose.env')
  const preflight = fileURLToPath(new URL('./preflight.mjs', import.meta.url))
  const call = (env) => {
    writeFileSync(
      config,
      Object.entries(env)
        .map(([key, value]) => `${key}=${value}\n`)
        .join(''),
    )
    return spawnSync(process.execPath, [preflight, config], {
      encoding: 'utf8',
      env: stagingComposeEnv(process.env),
    })
  }
  try {
    const valid = call(profile)
    assert.equal(valid.status, 0)
    assert.match(valid.stdout, /No services started/)
    const invalid = call({
      ...profile,
      S3_SECRET_ACCESS_KEY: 'fixture-${MISSING}',
      DOCKER_HOST: 'remote',
    })
    assert.equal(invalid.status, 1)
    assert.match(invalid.stderr, /S3_SECRET_ACCESS_KEY/)
    assert.doesNotMatch(valid.stdout + invalid.stderr, /fixture-secret|fixture-\$|remote/)
  } finally {
    rmSync(config, { force: true })
    rmdirSync(folder)
  }
})
