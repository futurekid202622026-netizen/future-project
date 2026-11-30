/** withTenant semantics (identity must never leak between requests) and field encryption. */
import { randomBytes } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabase, createFieldCipher, keyFromBase64, withTenant } from '../src'
import { adminCtx, buildWorld, env, insert, sqlState, type World } from './world'

let w: World
beforeAll(async () => {
  w = await buildWorld()
})
afterAll(async () => {
  await w.close()
})

describe('withTenant', () => {
  it('sets the identity for the transaction and clears it afterwards (no leakage via pooled connections)', async () => {
    // A pool of ONE connection: every call reuses the same session.
    const single = createDatabase({
      connectionString: env('TEST_DATABASE_URL'),
      applicationName: 'fk-single',
      max: 1,
    })
    try {
      const ctxA = await w.as('t1')
      const inside = await withTenant(
        single,
        ctxA,
        async (tx) =>
          (
            await tx.query<{ org: string; role: string; classes: string }>(
              `SELECT current_setting('app.org_id') AS org, current_setting('app.role') AS role, current_setting('app.class_ids') AS classes`,
            )
          ).rows[0]!,
      )
      expect(inside).toEqual({ org: w.org.a, role: 'teacher', classes: w.id.c1 })
      // Same physical connection, next transaction, other identity: nothing of the first one remains.
      const second = await withTenant(
        single,
        adminCtx(w.org.b),
        async (tx) =>
          (
            await tx.query<{ role: string; classes: string; students: string }>(
              `SELECT current_setting('app.role') AS role, current_setting('app.class_ids') AS classes, current_setting('app.student_ids') AS students`,
            )
          ).rows[0]!,
      )
      expect(second).toEqual({ role: 'super_admin', classes: '', students: '' })
    } finally {
      await single.close()
    }
  })

  it('concurrent requests with different identities never see each other’s data', async () => {
    const contexts = await Promise.all(
      ['t1', 't1b', 't2', 'm1', 'm2', 'p1', 'p2', 'acc1'].map((k) => w.as(k)),
    )
    const expected = new Map<string, number>()
    for (const i of contexts.keys()) {
      expected.set(
        `${i}`,
        await withTenant(w.db, contexts[i]!, async (tx) =>
          Number((await tx.query<{ n: string }>('SELECT count(*) AS n FROM students')).rows[0]!.n),
        ),
      )
    }
    // 200 interleaved transactions on a pool of 8 connections
    const results = await Promise.all(
      Array.from({ length: 200 }, async (_, n) => {
        const i = n % contexts.length
        const count = await withTenant(w.db, contexts[i]!, async (tx) => {
          await tx.query('SELECT pg_sleep(0.001)')
          return Number(
            (await tx.query<{ n: string }>('SELECT count(*) AS n FROM students')).rows[0]!.n,
          )
        })
        return { i, count }
      }),
    )
    for (const { i, count } of results) expect(count, `identity #${i}`).toBe(expected.get(`${i}`))
  })

  it('rolls back everything when the callback throws, and the connection stays usable', async () => {
    const before = await countStudents()
    await expect(
      withTenant(w.db, adminCtx(w.org.a), async (tx) => {
        await insert(tx, 'students', {
          organization_id: w.org.a,
          branch_id: w.id.a1,
          name: 'سيُلغى',
          dob: '2022-01-01',
        })
        throw new Error('boom')
      }),
    ).rejects.toThrow('boom')
    expect(await countStudents()).toBe(before)
  })

  it('a failed statement aborts the transaction (no half-applied work)', async () => {
    const before = await countStudents()
    const code = await sqlState(
      withTenant(w.db, adminCtx(w.org.a), async (tx) => {
        await insert(tx, 'students', {
          organization_id: w.org.a,
          branch_id: w.id.a1,
          name: 'ينجح ثم يفشل',
          dob: '2022-01-01',
        })
        await tx.query('INSERT INTO students (organization_id) VALUES ($1)', [w.org.a]) // violates NOT NULL
      }),
    )
    expect(code).toBe('23502')
    expect(await countStudents()).toBe(before)
  })

  it('read-only mode refuses writes', async () => {
    const code = await sqlState(
      withTenant(w.db, adminCtx(w.org.a), (tx) => tx.query(`UPDATE students SET name = 'x'`), {
        readOnly: true,
      }),
    )
    expect(code).toBe('25006')
  })

  it('the typed query builder runs inside the same row-level-security transaction', async () => {
    const { students } = await import('../src').then((m) => m.schema)
    const rows = await withTenant(w.db, await w.as('t1'), (tx) =>
      tx.orm.select({ id: students.id, name: students.name }).from(students),
    )
    expect(rows.map((r) => r.id)).toEqual([w.id.s1])
  })

  it('values are bound parameters: a hostile string is just data', async () => {
    const hostile = `x'; DROP TABLE students; --`
    const rows = await withTenant(
      w.db,
      adminCtx(w.org.a),
      async (tx) => (await tx.query('SELECT $1::text AS v', [hostile])).rows,
    )
    expect(rows[0]).toEqual({ v: hostile })
    expect(await countStudents()).toBeGreaterThan(0)
  })

  it('statements are cancelled after 15 seconds by the role setting (no runaway queries)', async () => {
    const [row] = await withTenant(
      w.db,
      adminCtx(w.org.a),
      async (tx) =>
        (await tx.query<{ t: string }>("SELECT current_setting('statement_timeout') AS t")).rows,
    )
    expect(row!.t).toBe('15s')
  })

  async function countStudents() {
    return withTenant(w.db, adminCtx(w.org.a), async (tx) =>
      Number((await tx.query<{ n: string }>('SELECT count(*) AS n FROM students')).rows[0]!.n),
    )
  }
})

describe('column encryption (AES-256-GCM)', () => {
  const key1 = randomBytes(32)
  const key2 = randomBytes(32)
  const v1 = createFieldCipher({ currentVersion: 1, keys: { 1: key1 } })

  it('round-trips Arabic text and produces a different ciphertext every time', () => {
    const plain = 'حساسية من الفول السوداني'
    const a = v1.encrypt(plain, 'student_health.allergies:1')
    const b = v1.encrypt(plain, 'student_health.allergies:1')
    expect(a).not.toBe(b)
    expect(a).toMatch(/^v1:[\w-]+:[\w-]+:[\w-]+$/)
    expect(a).not.toContain(plain)
    expect(v1.decrypt(a, 'student_health.allergies:1')).toBe(plain)
  })

  it('refuses a ciphertext moved to another row or column (authenticated context)', () => {
    const stored = v1.encrypt('29801011234567', 'guardian_identity.national_id:guardian-1')
    expect(() => v1.decrypt(stored, 'guardian_identity.national_id:guardian-2')).toThrow(
      'Could not decrypt value',
    )
    expect(() => v1.decrypt(stored, 'student_health.notes:guardian-1')).toThrow(
      'Could not decrypt value',
    )
  })

  it('detects tampering and wrong keys without saying which', () => {
    const stored = v1.encrypt('secret', 'ctx')
    const parts = stored.split(':')
    const flipped = [
      parts[0],
      parts[1],
      parts[2],
      Buffer.from(randomBytes(6)).toString('base64url'),
    ].join(':')
    expect(() => v1.decrypt(flipped, 'ctx')).toThrow('Could not decrypt value')
    const other = createFieldCipher({ currentVersion: 1, keys: { 1: key2 } })
    expect(() => other.decrypt(stored, 'ctx')).toThrow('Could not decrypt value')
    expect(() => v1.decrypt('not-encrypted', 'ctx')).toThrow('Malformed encrypted value')
  })

  it('supports key rotation: old values stay readable, new ones use the new key', () => {
    const old = v1.encrypt('before rotation', 'ctx')
    const rotated = createFieldCipher({ currentVersion: 2, keys: { 1: key1, 2: key2 } })
    expect(rotated.decrypt(old, 'ctx')).toBe('before rotation')
    expect(rotated.needsRotation(old)).toBe(true)
    const fresh = rotated.encrypt('after rotation', 'ctx')
    expect(fresh.startsWith('v2:')).toBe(true)
    expect(rotated.needsRotation(fresh)).toBe(false)
    expect(() => v1.decrypt(fresh, 'ctx')).toThrow('not available')
  })

  it('rejects missing or short keys at start-up', () => {
    expect(() => keyFromBase64(undefined)).toThrow('is not set')
    expect(() => keyFromBase64(Buffer.alloc(16).toString('base64'))).toThrow('32 bytes')
    expect(() => createFieldCipher({ currentVersion: 3, keys: { 1: key1 } })).toThrow(
      'not configured',
    )
  })

  it('the stored ciphertext satisfies the database constraint and never reveals the plaintext', async () => {
    const cipher = createFieldCipher({
      currentVersion: 1,
      keys: { 1: keyFromBase64(env('DATA_ENCRYPTION_KEY')) },
    })
    const aad = `student_health.allergies:${w.id.s2}`
    await withTenant(w.db, adminCtx(w.org.a), (tx) =>
      tx.query(
        'INSERT INTO student_health (organization_id, student_id, allergies_encrypted) VALUES ($1, $2, $3)',
        [w.org.a, w.id.s2, cipher.encrypt('حساسية من البيض', aad)],
      ),
    )
    const [row] = await withTenant(
      w.db,
      adminCtx(w.org.a),
      async (tx) =>
        (
          await tx.query<{ allergies_encrypted: string }>(
            'SELECT allergies_encrypted FROM student_health WHERE student_id = $1',
            [w.id.s2],
          )
        ).rows,
    )
    expect(row!.allergies_encrypted).not.toContain('البيض')
    expect(cipher.decrypt(row!.allergies_encrypted, aad)).toBe('حساسية من البيض')
  })
})
