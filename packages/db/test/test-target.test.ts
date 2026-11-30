import { describe, expect, it, vi } from 'vitest'
import { requireResetTarget, requireTestTargets } from '../src/test-target.mjs'

const client = vi.hoisted(() => vi.fn())
vi.mock('pg', () => ({ default: { Client: client } }))
import { resetDatabase } from '../src/migrate'

const env = {
  TEST_DATABASE_URL: 'postgres://app_user:secret@localhost/futurekid_test',
  TEST_MIGRATION_DATABASE_URL: 'postgres://app_owner:secret@localhost/futurekid_test',
  TEST_READONLY_DATABASE_URL: 'postgres://app_readonly:secret@localhost/futurekid_test',
  E2E_DATABASE_URL: 'postgres://app_user:secret@localhost/futurekid_e2e',
  E2E_MIGRATION_DATABASE_URL: 'postgres://app_owner:secret@localhost/futurekid_e2e',
}

describe('disposable database barrier', () => {
  it('allows the matching local runtime, migration and readonly targets', () => {
    expect(requireTestTargets(env).database).toBe(env.TEST_DATABASE_URL)
    expect(requireTestTargets(env, 'e2e').migration).toBe(env.E2E_MIGRATION_DATABASE_URL)
  })

  it.each([
    { TEST_DATABASE_URL: undefined, DATABASE_URL: env.TEST_DATABASE_URL },
    { TEST_DATABASE_URL: env.TEST_DATABASE_URL.replace('futurekid_test', 'futurekid') },
    { TEST_DATABASE_URL: env.TEST_DATABASE_URL.replace('futurekid_test', 'production_test') },
    { TEST_DATABASE_URL: env.TEST_DATABASE_URL.replace('app_user', 'postgres') },
    {
      TEST_MIGRATION_DATABASE_URL: env.TEST_MIGRATION_DATABASE_URL.replace(
        'localhost',
        '127.0.0.1',
      ),
    },
    {
      TEST_MIGRATION_DATABASE_URL: env.TEST_MIGRATION_DATABASE_URL.replace(
        'localhost',
        'localhost:5433',
      ),
    },
    {
      TEST_READONLY_DATABASE_URL: env.TEST_READONLY_DATABASE_URL.replace(
        'futurekid_test',
        'futurekid',
      ),
    },
    { TEST_DATABASE_URL: env.TEST_DATABASE_URL.replace('localhost', 'production.example.com') },
    { TEST_DATABASE_URL: env.TEST_DATABASE_URL + '?database=futurekid' },
    { TEST_DATABASE_URL: env.TEST_DATABASE_URL + '?host=production.example.com' },
    { TEST_DATABASE_URL: env.TEST_DATABASE_URL + '?user=postgres' },
    { TEST_DATABASE_URL: env.TEST_DATABASE_URL + '?options=-c%20search_path=public' },
  ])('rejects missing, live, remote, mismatched and overridden targets', (overrides) => {
    expect(() => requireTestTargets({ ...env, ...overrides })).toThrow()
  })

  it('permits a deliberately allowlisted CI host with both roles matched', () => {
    const remote = {
      TEST_DATABASE_URL: env.TEST_DATABASE_URL.replace('localhost', 'test-postgres'),
      TEST_MIGRATION_DATABASE_URL: env.TEST_MIGRATION_DATABASE_URL.replace(
        'localhost',
        'test-postgres',
      ),
      TEST_DATABASE_HOSTS: 'test-postgres',
    }
    expect(requireTestTargets(remote).database).toBe(remote.TEST_DATABASE_URL)
  })

  it('validates e2e roles and both URLs, not just the suffix', () => {
    expect(() =>
      requireTestTargets({ ...env, E2E_DATABASE_URL: env.TEST_DATABASE_URL }, 'e2e'),
    ).toThrow()
  })

  it('refuses reset before constructing any PostgreSQL client', async () => {
    await expect(
      resetDatabase('postgres://app_owner:secret@localhost/futurekid', {
        purpose: 'test',
        env,
      }),
    ).rejects.toThrow()
    await expect(
      resetDatabase(env.TEST_MIGRATION_DATABASE_URL, {
        purpose: 'test',
        env: { ...env, TEST_DATABASE_URL: undefined },
      }),
    ).rejects.toThrow()
    expect(client).not.toHaveBeenCalled()
  })

  it('requires the exact local database and local environment for a manual reset', () => {
    const url = 'postgres://app_owner:secret@localhost/futurekid'
    expect(() =>
      requireResetTarget(url, {
        purpose: 'local',
        env: { APP_ENV: 'test' },
        confirmDatabase: 'futurekid',
      }),
    ).toThrow()
    expect(() =>
      requireResetTarget(url, { purpose: 'local', env: { APP_ENV: 'local' }, confirmDatabase: '' }),
    ).toThrow()
    expect(
      requireResetTarget(url, {
        purpose: 'local',
        env: { APP_ENV: 'local' },
        confirmDatabase: 'futurekid',
      }),
    ).toBe('futurekid')
    expect(() =>
      requireResetTarget(url.replace('futurekid', 'postgres'), {
        purpose: 'local',
        env: { APP_ENV: 'local' },
        confirmDatabase: 'postgres',
      }),
    ).toThrow()
  })
})
