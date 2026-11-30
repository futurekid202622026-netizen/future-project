import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import pg from 'pg'
import { requireResetTarget, type ResetOptions } from './test-target.mjs'

/**
 * Forward-only SQL migrations. Files `migrations/NNNN_name.sql` run in order,
 * each in its own transaction, under a database-wide advisory lock. Applied
 * files are checksummed: editing or deleting one that already ran is an error
 * (write a new migration instead). Each file documents its manual rollback in a
 * header comment; production never rolls back automatically.
 *
 * Runs as `app_owner` (MIGRATION_DATABASE_URL), never as the runtime role.
 */

const FILE_PATTERN = /^(\d{4})_([a-z0-9_]+)\.sql$/
const LOCK_KEY = 727_274_001

export type MigrationFile = { version: string; name: string; sql: string; checksum: string }

export type MigrationStatus = {
  applied: { version: string; name: string; appliedAt: Date }[]
  pending: string[]
}

export function defaultMigrationsDir(): string {
  return process.env.MIGRATIONS_DIR ?? fileURLToPath(new URL('../migrations/', import.meta.url))
}

export async function loadMigrations(dir = defaultMigrationsDir()): Promise<MigrationFile[]> {
  const names = (await readdir(dir)).filter((name) => name.endsWith('.sql')).sort()
  const files: MigrationFile[] = []
  const seen = new Set<string>()
  for (const fileName of names) {
    const match = FILE_PATTERN.exec(fileName)
    if (!match)
      throw new Error(`Migration file name must look like 0001_description.sql: ${fileName}`)
    const [, version, name] = match as unknown as [string, string, string]
    if (seen.has(version)) throw new Error(`Duplicate migration version ${version}`)
    seen.add(version)
    const sql = await readFile(`${dir}/${fileName}`, 'utf8')
    files.push({
      version,
      name,
      sql,
      checksum: createHash('sha256').update(sql).digest('hex'),
    })
  }
  return files
}

async function withOwnerClient<T>(url: string, fn: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: url, application_name: 'fk-migrate' })
  await client.connect()
  try {
    await client.query('SELECT pg_advisory_lock($1)', [LOCK_KEY])
    return await fn(client)
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [LOCK_KEY]).catch(() => undefined)
    await client.end()
  }
}

async function ensureTable(client: pg.Client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version    text PRIMARY KEY,
      name       text NOT NULL,
      checksum   text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now()
    )`)
}

type AppliedRow = { version: string; name: string; checksum: string; applied_at: Date }

async function readApplied(client: pg.Client): Promise<AppliedRow[]> {
  const result = await client.query<AppliedRow>(
    'SELECT version, name, checksum, applied_at FROM schema_migrations ORDER BY version',
  )
  return result.rows
}

function verifyApplied(files: MigrationFile[], applied: AppliedRow[]) {
  const byVersion = new Map(files.map((file) => [file.version, file]))
  for (const row of applied) {
    const file = byVersion.get(row.version)
    if (!file)
      throw new Error(
        `Applied migration ${row.version}_${row.name} is missing from the migrations folder`,
      )
    if (file.checksum !== row.checksum) {
      throw new Error(
        `Migration ${row.version}_${row.name} was modified after it was applied. Add a new migration instead.`,
      )
    }
  }
}

export async function migrate(
  url: string,
  options: { dir?: string; log?: (message: string) => void } = {},
): Promise<{ appliedNow: string[] }> {
  const log = options.log ?? (() => undefined)
  const files = await loadMigrations(options.dir)
  return withOwnerClient(url, async (client) => {
    await ensureTable(client)
    const applied = await readApplied(client)
    verifyApplied(files, applied)
    const done = new Set(applied.map((row) => row.version))
    const appliedNow: string[] = []
    for (const file of files) {
      if (done.has(file.version)) continue
      log(`applying ${file.version}_${file.name}`)
      try {
        await client.query('BEGIN')
        await client.query(file.sql)
        await client.query(
          'INSERT INTO schema_migrations (version, name, checksum) VALUES ($1, $2, $3)',
          [file.version, file.name, file.checksum],
        )
        await client.query('COMMIT')
      } catch (err) {
        await client.query('ROLLBACK').catch(() => undefined)
        throw new Error(
          `Migration ${file.version}_${file.name} failed: ${(err as Error).message}`,
          { cause: err },
        )
      }
      appliedNow.push(`${file.version}_${file.name}`)
    }
    return { appliedNow }
  })
}

export async function migrationStatus(url: string, dir?: string): Promise<MigrationStatus> {
  const files = await loadMigrations(dir)
  return withOwnerClient(url, async (client) => {
    await ensureTable(client)
    const applied = await readApplied(client)
    verifyApplied(files, applied)
    const done = new Set(applied.map((row) => row.version))
    return {
      applied: applied.map((row) => ({
        version: row.version,
        name: row.name,
        appliedAt: row.applied_at,
      })),
      pending: files
        .filter((file) => !done.has(file.version))
        .map((file) => `${file.version}_${file.name}`),
    }
  })
}

/**
 * Drops everything and leaves an empty database ready to migrate. Destructive:
 * the CLI only exposes it for APP_ENV=local|test, and tests call it directly.
 */
export async function resetDatabase(url: string, options: ResetOptions): Promise<void> {
  const database = requireResetTarget(url, options)
  await withOwnerClient(url, async (client) => {
    const actual = await client.query<{ name: string }>('SELECT current_database() AS name')
    if (actual.rows[0]?.name !== database) throw new Error('Reset target database did not match.')
    await client.query('DROP SCHEMA IF EXISTS app_foundation CASCADE')
    await client.query('DROP EXTENSION IF EXISTS pg_trgm CASCADE')
    await client.query('DROP SCHEMA IF EXISTS public CASCADE')
    await client.query('DROP SCHEMA IF EXISTS app CASCADE')
    await client.query('CREATE SCHEMA public AUTHORIZATION app_owner')
    await client.query('REVOKE ALL ON SCHEMA public FROM PUBLIC')
    await client.query('GRANT USAGE ON SCHEMA public TO app_user, app_readonly')
  })
}

/** Creates missing monthly partitions up to `monthsAhead` months from today. */
export async function ensurePartitions(url: string, monthsAhead = 24): Promise<number> {
  return withOwnerClient(url, async (client) => {
    let created = 0
    for (const table of ['student_attendance', 'staff_attendance', 'audit_logs', 'notifications']) {
      const result = await client.query<{ n: number }>(
        `SELECT app.ensure_month_partitions($1::regclass,
           (date_trunc('month', current_date) - interval '1 month')::date,
           (current_date + make_interval(months => $2))::date) AS n`,
        [table, monthsAhead],
      )
      created += result.rows[0]?.n ?? 0
    }
    return created
  })
}
