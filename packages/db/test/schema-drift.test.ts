/** The typed Drizzle schema must describe exactly what the migrations built. */
import { getTableConfig } from 'drizzle-orm/pg-core'
import { is } from 'drizzle-orm'
import { PgTable } from 'drizzle-orm/pg-core'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import * as schema from '../src/schema'
import { env } from './world'

let client: pg.Client
beforeAll(async () => {
  client = new pg.Client({ connectionString: env('TEST_MIGRATION_DATABASE_URL') })
  await client.connect()
})
afterAll(async () => {
  await client.end()
})

const normalizeType = (sqlType: string): string => {
  const base = sqlType.toLowerCase().split('(')[0]!.trim()
  const aliases: Record<string, string> = {
    'timestamp with time zone': 'timestamp with time zone',
    timestamp: 'timestamp with time zone',
    char: 'character',
    numeric: 'numeric',
    int: 'integer',
  }
  return aliases[base] ?? base
}

const tables = Object.values(schema).filter((value): value is InstanceType<typeof PgTable> =>
  is(value, PgTable),
)

describe('Drizzle schema matches the database', () => {
  it('describes every base table (and nothing that does not exist)', async () => {
    const rows = await client.query<{ relname: string }>(
      `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relispartition AND c.relname <> 'schema_migrations'`,
    )
    expect(tables.map((t) => getTableConfig(t).name).sort()).toEqual(
      rows.rows.map((r) => r.relname).sort(),
    )
  })

  for (const table of tables) {
    const config = getTableConfig(table)
    it(`${config.name}: same columns, nullability and types`, async () => {
      const result = await client.query<{
        column_name: string
        is_nullable: string
        data_type: string
        udt_name: string
        is_generated: string
      }>(
        `SELECT column_name, is_nullable, data_type, udt_name, is_generated FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = $1 ORDER BY ordinal_position`,
        [config.name],
      )
      const db = new Map(result.rows.map((r) => [r.column_name, r]))
      expect(config.columns.map((c) => c.name).sort()).toEqual([...db.keys()].sort())
      for (const column of config.columns) {
        const actual = db.get(column.name)!
        const generated = actual.is_generated === 'ALWAYS'
        expect(actual.is_nullable === 'NO', `${config.name}.${column.name} NOT NULL`).toBe(
          column.notNull || (generated && !column.notNull ? false : column.notNull),
        )
        expect(
          normalizeType(
            actual.data_type === 'ARRAY' ? `${actual.udt_name.slice(1)}[]` : actual.data_type,
          ),
          `${config.name}.${column.name} type`,
        ).toBe(normalizeType(column.getSQLType()))
      }
    })
  }
})
