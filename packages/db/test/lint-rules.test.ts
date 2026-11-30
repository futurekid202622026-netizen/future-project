/**
 * The repository-wide lint rules that protect the data layer (Section 2.4 / 3):
 * only @fk/db may import a raw PostgreSQL client, and SQL is never string-built.
 */
import { resolve } from 'node:path'
import { ESLint } from 'eslint'
import { describe, expect, it } from 'vitest'
import config from '@fk/config/eslint'

const eslint = new ESLint({
  overrideConfigFile: true,
  overrideConfig: config,
  cwd: resolve(import.meta.dirname, '..'),
})

async function messages(code: string) {
  const [result] = await eslint.lintText(code, {
    filePath: resolve(import.meta.dirname, '../src/__probe__.ts'),
  })
  return result!.messages.map((m) => `${m.ruleId}: ${m.message}`)
}

describe('raw database clients', () => {
  it.each([
    ["import pg from 'pg'", /no-restricted-imports/],
    ["import { Pool } from 'pg'", /no-restricted-imports/],
    ["import postgres from 'postgres'", /no-restricted-imports/],
    ["import { drizzle } from 'drizzle-orm/node-postgres'", /no-restricted-imports/],
  ])('forbids %s outside @fk/db', async (code, expected) => {
    expect((await messages(`${code}\nexport {}`)).join('\n')).toMatch(expected)
  })

  it('allows the safe packages', async () => {
    expect(await messages("import { withTenant } from '@fk/db'\nexport { withTenant }")).toEqual([])
  })
})

describe('string-built SQL', () => {
  const bad: [string, string][] = [
    [
      'template literal with interpolation',
      'export const f = (db: any, id: string) => db.query(`SELECT * FROM students WHERE id = ${id}`)',
    ],
    [
      'string concatenation',
      "export const f = (db: any, id: string) => db.query('SELECT * FROM students WHERE id = ' + id)",
    ],
    [
      'tx.query with interpolation',
      'export const f = (tx: any, t: string) => tx.query(`DELETE FROM ${t}`)',
    ],
    ['unsafe()', 'export const f = (c: any, s: string) => c.unsafe(`select ${s}`)'],
    ['execute()', 'export const f = (db: any, s: string) => db.execute(`select ${s}`)'],
    [
      'sql.raw',
      'declare const sql: { raw: (s: string) => unknown }\nexport const f = (s: string) => sql.raw(s)',
    ],
  ]
  it.each(bad)('forbids %s', async (_name, code) => {
    expect((await messages(code)).join('\n')).toMatch(/Never build SQL from strings/)
  })

  const declareDb = 'declare const db: { query: (...a: unknown[]) => unknown }\n'
  const good: [string, string][] = [
    [
      'parameters',
      declareDb +
        "export const f = (id: string) => db.query('SELECT * FROM students WHERE id = $1', [id])",
    ],
    ['a constant template literal', declareDb + 'export const f = () => db.query(`SELECT 1`)'],
    [
      'a constant multi-line statement',
      declareDb + 'export const f = () => db.query(`SELECT\n  1,\n  2`)',
    ],
    ['an unrelated template literal', 'export const msg = (n: number) => `${n} students`'],
  ]
  it.each(good)('allows %s', async (_name, code) => {
    expect(await messages(code)).toEqual([])
  })
})
