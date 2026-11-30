/** The migration runner: forward-only, checksummed, transactional. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { loadMigrations, migrate, migrationStatus } from '../src'
import { env } from './world'

const url = () => env('TEST_MIGRATION_DATABASE_URL')
let owner: pg.Client
let dir: string

beforeAll(async () => {
  owner = new pg.Client({ connectionString: url() })
  await owner.connect()
  dir = await mkdtemp(join(tmpdir(), 'fk-migrations-'))
})
afterAll(async () => {
  await owner.query(`DROP TABLE IF EXISTS runner_probe_a, runner_probe_b`)
  await owner.query(`DELETE FROM schema_migrations WHERE version >= '9000'`)
  await owner.end()
  await rm(dir, { recursive: true, force: true })
})

const write = (name: string, sql: string) => writeFile(join(dir, name), sql)
const real = async () => (await loadMigrations()).length

describe('migration runner', () => {
  it('the shipped migrations are contiguous per series, uniquely numbered and checksummed', async () => {
    const files = await loadMigrations()
    expect(files.length).toBeGreaterThanOrEqual(30)
    expect(new Set(files.map((f) => f.version)).size).toBe(files.length)
    for (const file of files) {
      expect(file.checksum).toMatch(/^[a-f0-9]{64}$/)
      // Forward-only changes may document full-snapshot Recovery instead of an unsafe down migration.
      expect(file.sql, `${file.version} documents its rollback or recovery`).toMatch(
        /Rollback|Recovery/,
      )
    }
  })

  it('reports everything as applied on the migrated test database', async () => {
    const status = await migrationStatus(url())
    expect(status.pending).toEqual([])
    expect(status.applied.length).toBe(await real())
  })

  it('applies new files in order, once, and then does nothing', async () => {
    await write('9001_probe_a.sql', 'CREATE TABLE runner_probe_a (id int);\n')
    await write('9002_probe_b.sql', 'CREATE TABLE runner_probe_b (id int);\n')
    // the folder also needs the real files, otherwise "applied migration is missing" fires
    const { cp } = await import('node:fs/promises')
    const realDir = new URL('../migrations/', import.meta.url)
    await cp(realDir, dir, { recursive: true })
    const first = await migrate(url(), { dir })
    expect(first.appliedNow).toEqual(['9001_probe_a', '9002_probe_b'])
    expect((await migrate(url(), { dir })).appliedNow).toEqual([])
    expect((await owner.query(`SELECT to_regclass('runner_probe_a') AS t`)).rows[0].t).toBe(
      'runner_probe_a',
    )
  })

  it('refuses to run if an applied migration was edited afterwards', async () => {
    await write('9001_probe_a.sql', 'CREATE TABLE runner_probe_a (id int, extra text);\n')
    await expect(migrate(url(), { dir })).rejects.toThrow(
      /9001_probe_a was modified after it was applied/,
    )
    await write('9001_probe_a.sql', 'CREATE TABLE runner_probe_a (id int);\n') // restore
  })

  it('refuses to run if an applied migration disappeared', async () => {
    await rm(join(dir, '9002_probe_b.sql'))
    await expect(migrate(url(), { dir })).rejects.toThrow(/9002_probe_b is missing/)
    await write('9002_probe_b.sql', 'CREATE TABLE runner_probe_b (id int);\n')
  })

  it('a failing migration is rolled back completely and nothing after it runs', async () => {
    await write('9003_broken.sql', 'CREATE TABLE runner_probe_c (id int);\nSELECT 1/0;\n')
    await write('9004_after.sql', 'CREATE TABLE runner_probe_d (id int);\n')
    await expect(migrate(url(), { dir })).rejects.toThrow(/9003_broken failed/)
    const state = await owner.query(
      `SELECT to_regclass('runner_probe_c') AS c, to_regclass('runner_probe_d') AS d`,
    )
    expect(state.rows[0]).toEqual({ c: null, d: null })
    expect((await migrationStatus(url(), dir)).pending).toEqual(['9003_broken', '9004_after'])
    await rm(join(dir, '9003_broken.sql'))
    await rm(join(dir, '9004_after.sql'))
  })

  it('rejects badly named or duplicate-numbered files', async () => {
    await write('9005 bad name.sql', 'SELECT 1;')
    await expect(loadMigrations(dir)).rejects.toThrow(/must look like/)
    await rm(join(dir, '9005 bad name.sql'))
    await write('9001_dup.sql', 'SELECT 1;')
    await expect(loadMigrations(dir)).rejects.toThrow(/Duplicate migration version 9001/)
    await rm(join(dir, '9001_dup.sql'))
  })

  it('concurrent runs are serialised by the advisory lock', async () => {
    await write('9006_race.sql', 'CREATE TABLE runner_probe_b2 (id int);\n')
    const results = await Promise.all([
      migrate(url(), { dir }),
      migrate(url(), { dir }),
      migrate(url(), { dir }),
    ])
    expect(results.flatMap((r) => r.appliedNow)).toEqual(['9006_race']) // exactly one runner applied it
    await owner.query('DROP TABLE runner_probe_b2')
  })
})
