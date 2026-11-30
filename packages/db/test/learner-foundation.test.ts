import { createHash, randomUUID } from 'node:crypto'
import { resolvePermissions } from '@fk/shared'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { withTenant } from '../src'
import {
  captureFoundationSnapshot,
  FoundationSnapshotDriftError,
  requireFoundationSnapshotTarget,
  type FoundationSnapshotReport,
} from '../src/foundation-snapshot'
import { adminCtx, buildWorld, env, insert, sqlState, type World } from './world'

let w: World
let accepted: FoundationSnapshotReport

async function ownerTransaction<T>(
  world: World,
  orgId: string | null,
  fn: (client: pg.Client) => Promise<T>,
  rollback = false,
): Promise<T> {
  const client = new pg.Client({ connectionString: world.ownerUrl })
  await client.connect()
  try {
    await client.query('BEGIN')
    await client.query(
      `SELECT set_config('app.org_id', $1, true), set_config('app.role', 'super_admin', true),
         set_config('app.permissions', $2, true)`,
      [orgId ?? '', JSON.stringify(resolvePermissions('super_admin', null))],
    )
    const result = await fn(client)
    await client.query(rollback ? 'ROLLBACK' : 'COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    await client.end()
  }
}

/** Entire row JSON stays text, so even money beyond 2^53 is compared exactly. */
async function sourceIntegrity(world: World) {
  return withTenant(world.db, adminCtx(world.org.a), async (tx) => {
    const rows = await tx.query<{ source: string; value: string }>(
      `SELECT 'students' AS source, to_jsonb(s)::text AS value FROM students s
       UNION ALL SELECT 'student_enrollment', to_jsonb(e)::text FROM student_enrollment e
       UNION ALL SELECT 'student_guardians', to_jsonb(sg)::text FROM student_guardians sg
       UNION ALL SELECT 'guardians', to_jsonb(g)::text FROM guardians g
       UNION ALL SELECT 'student_attendance', to_jsonb(a)::text FROM student_attendance a
       UNION ALL SELECT 'attendance_student_identities', to_jsonb(a)::text FROM attendance_student_identities a
       UNION ALL SELECT 'invoices', to_jsonb(i)::text FROM invoices i
       UNION ALL SELECT 'payments', to_jsonb(p)::text FROM payments p
       UNION ALL SELECT 'payment_allocations', to_jsonb(a)::text FROM payment_allocations a
       UNION ALL SELECT 'invoice_balances', to_jsonb(b)::text FROM invoice_balances b`,
    )
    const groups = new Map<string, string[]>()
    for (const row of rows.rows) {
      const group = groups.get(row.source) ?? []
      group.push(row.value)
      groups.set(row.source, group)
    }
    return Object.fromEntries(
      [...groups].map(([source, values]) => [
        source,
        {
          count: values.length,
          fingerprint: createHash('sha256').update(JSON.stringify(values.sort())).digest('hex'),
        },
      ]),
    )
  })
}

beforeAll(async () => {
  w = await buildWorld()
  await withTenant(w.db, adminCtx(w.org.a), async (tx) => {
    // Same name/DOB and shared guardian are not identity merge instructions.
    await tx.query(
      'UPDATE students SET name = (SELECT name FROM students WHERE id = $1) WHERE id = $2',
      [w.id.s1, w.id.s2],
    )
    await tx.query(
      `INSERT INTO student_guardians (organization_id, student_id, guardian_id, relation)
       VALUES ($1, $2, $3, 'father')`,
      [w.org.a, w.id.s2, w.id.g1],
    )
    await tx.query(
      "UPDATE students SET status = 'withdrawn', withdrawn_on = current_date WHERE id = $1",
      [w.id.s2],
    )
    await tx.query('UPDATE students SET deleted_at = now() WHERE id = $1', [w.id.s3])
    await tx.query(
      `UPDATE student_guardians SET active = false, ended_at = now(), ended_reason = 'Fixture ended link'
       WHERE student_id = $1 AND guardian_id = $2`,
      [w.id.s1, w.id.g1b],
    )
    await tx.query(
      'UPDATE student_enrollment SET monthly_fee_minor = 9007199254740993 WHERE student_id = $1',
      [w.id.s1],
    )
  })
})
afterAll(async () => w.close())

describe('phase 0A owner-only isolated learner snapshots', () => {
  it('rejects unsafe connection targets and malformed organization IDs before connecting', async () => {
    const valid = 'postgres://app_owner:unused@127.0.0.1:5432/futurekid_test'
    expect(() => requireFoundationSnapshotTarget(valid)).not.toThrow()
    expect(() => requireFoundationSnapshotTarget(valid.replace('127.0.0.1', '[::1]'))).not.toThrow()
    for (const target of [
      valid.replace('/futurekid_test', '/futurekid'),
      valid.replace('/futurekid_test', '/futurekid_preview_20261007'),
      valid.replace('/futurekid_test', '/futurekid_e2e'),
      valid.replace('127.0.0.1', 'remote.example'),
      valid.replace('app_owner', 'app_user'),
      valid + '?options=-c%20role%3Dapp_owner',
      'not a connection URL',
    ]) {
      expect(() => requireFoundationSnapshotTarget(target)).toThrow(
        'isolated loopback futurekid_test',
      )
    }
    await expect(captureFoundationSnapshot(valid, 'not-an-organization')).rejects.toThrow(
      'valid organization',
    )
  })

  it('captures every legacy child and link without merging names or mutating source/ledger rows', async () => {
    const before = await sourceIntegrity(w)
    accepted = await captureFoundationSnapshot(w.ownerUrl, w.org.a)
    expect(accepted.learners).toMatchObject({ sourceCount: 3, snapshotCount: 3, insertedCount: 3 })
    expect(accepted.nurseryEnrollments).toMatchObject({
      sourceCount: 3,
      snapshotCount: 3,
      insertedCount: 3,
    })
    expect(accepted.guardianLinks).toMatchObject({
      sourceCount: 5,
      snapshotCount: 5,
      insertedCount: 5,
    })
    expect(await sourceIntegrity(w)).toEqual(before)
    for (const group of ['learners', 'nurseryEnrollments', 'guardianLinks'] as const) {
      expect(accepted[group].fingerprint).toMatch(/^[0-9a-f]{64}$/)
    }
    const report = JSON.stringify(accepted)
    expect(report).not.toContain(w.id.s1)
    expect(report).not.toContain('يوسف')
    expect(Object.keys(accepted).sort()).toEqual(
      ['source', 'learners', 'nurseryEnrollments', 'guardianLinks'].sort(),
    )
    await ownerTransaction(w, w.org.a, async (client) => {
      const learners = await client.query<{ id: string; legacy_student_id: string }>(
        'SELECT id, legacy_student_id FROM app_foundation.learners ORDER BY id',
      )
      expect(learners.rows.map((row) => row.id).sort()).toEqual([w.id.s1, w.id.s2, w.id.s3].sort())
      expect(learners.rows.every((row) => row.id === row.legacy_student_id)).toBe(true)
      const retained = await client.query<{ status: string; deleted: string | null }>(
        `SELECT legacy_snapshot->>'status' AS status,
           legacy_snapshot->>'legacyDeletedAt' AS deleted
         FROM app_foundation.nursery_enrollments WHERE id = $1`,
        [w.id.s2],
      )
      expect(retained.rows[0]).toMatchObject({ status: 'withdrawn' })
      expect(
        (
          await client.query(
            "SELECT identity_snapshot->>'legacyDeletedAt' AS deleted FROM app_foundation.learners WHERE id = $1",
            [w.id.s3],
          )
        ).rows[0]?.deleted,
      ).not.toBeNull()
      expect(
        (
          await client.query(
            'SELECT count(*)::int AS count FROM app_foundation.guardian_links WHERE legacy_guardian_id = $1',
            [w.id.g1],
          )
        ).rows[0]?.count,
      ).toBe(2)
    })
  })

  it('preserves absent facts, exact bigint fee metadata and ended links without inventing rights', async () => {
    await ownerTransaction(w, w.org.a, async (client) => {
      expect(
        (
          await client.query(
            "SELECT legacy_snapshot->'enrollment' AS enrollment FROM app_foundation.nursery_enrollments WHERE id = $1",
            [w.id.s2],
          )
        ).rows[0]?.enrollment,
      ).toBeNull()
      expect(
        (
          await client.query(
            "SELECT legacy_snapshot->'enrollment'->>'monthly_fee_minor' AS fee FROM app_foundation.nursery_enrollments WHERE id = $1",
            [w.id.s1],
          )
        ).rows[0]?.fee,
      ).toBe('9007199254740993')
      const row = (
        await client.query<{ active: string; ended: string; rights: boolean }>(
          `SELECT legacy_snapshot->>'active' AS active, legacy_snapshot->>'ended_at' AS ended,
           legacy_snapshot ? 'rights' AS rights FROM app_foundation.guardian_links
         WHERE learner_id = $1 AND legacy_guardian_id = $2`,
          [w.id.s1, w.id.g1b],
        )
      ).rows[0]!
      expect(row.active).toBe('false')
      expect(row.ended).not.toBeNull()
      expect(row.rights).toBe(false)
      expect(
        (
          await client.query(
            "SELECT count(*)::int AS count FROM app_foundation.nursery_enrollments WHERE legacy_snapshot ? 'periodEnd' OR legacy_snapshot ? 'agreementAcceptedAt'",
          )
        ).rows[0]?.count,
      ).toBe(0)
    })
  })

  it('retries and concurrent captures are idempotent and preserve the capture timestamps', async () => {
    const before = await ownerTransaction(w, w.org.a, (client) =>
      client.query('SELECT id, captured_at::text FROM app_foundation.learners ORDER BY id'),
    )
    const retries = await Promise.all([
      captureFoundationSnapshot(w.ownerUrl, w.org.a),
      captureFoundationSnapshot(w.ownerUrl, w.org.a),
    ])
    for (const report of retries) {
      for (const group of ['learners', 'nurseryEnrollments', 'guardianLinks'] as const) {
        expect(report[group]).toEqual({ ...accepted[group], insertedCount: 0 })
      }
    }
    const after = await ownerTransaction(w, w.org.a, (client) =>
      client.query('SELECT id, captured_at::text FROM app_foundation.learners ORDER BY id'),
    )
    expect(after.rows).toEqual(before.rows)
  })

  it('serializes first concurrent captures for lowercase and uppercase organization UUIDs', async () => {
    const cold = await buildWorld()
    try {
      const reports = await Promise.all([
        captureFoundationSnapshot(cold.ownerUrl, cold.org.a.toLowerCase()),
        captureFoundationSnapshot(cold.ownerUrl, cold.org.a.toUpperCase()),
      ])
      for (const group of ['learners', 'nurseryEnrollments', 'guardianLinks'] as const) {
        expect(reports.map((report) => report[group].insertedCount).sort((a, b) => a - b)).toEqual([
          0,
          reports[0]![group].sourceCount,
        ])
        expect(reports[0]![group].fingerprint).toBe(reports[1]![group].fingerprint)
      }
      await ownerTransaction(cold, cold.org.a, async (client) => {
        expect(
          (await client.query('SELECT count(*)::int AS count FROM app_foundation.learners')).rows[0]
            ?.count,
        ).toBe(3)
      })
    } finally {
      await cold.close()
    }
  })

  it('forces tenant isolation for the owner and pins every internal learner reference to the tenant', async () => {
    await captureFoundationSnapshot(w.ownerUrl, w.org.b)
    await ownerTransaction(w, null, async (client) => {
      expect((await client.query('SELECT id FROM app_foundation.learners')).rows).toEqual([])
    })
    await ownerTransaction(w, w.org.a, async (client) => {
      expect(
        (
          await client.query('SELECT id FROM app_foundation.learners WHERE id = $1', [
            w.id.bStudent,
          ])
        ).rows,
      ).toEqual([])
    })
    const id = randomUUID()
    expect(
      await sqlState(
        ownerTransaction(w, w.org.a, (client) =>
          client.query(
            `INSERT INTO app_foundation.learners (id, organization_id, legacy_student_id, identity_snapshot, source_fingerprint)
       VALUES ($1, $2, $1, '{}', $3)`,
            [id, w.org.b, 'a'.repeat(64)],
          ),
        ),
      ),
    ).toBe('42501')
    expect(
      await sqlState(
        ownerTransaction(w, w.org.a, (client) =>
          client.query(
            `INSERT INTO app_foundation.guardian_links (organization_id, learner_id, legacy_guardian_id, legacy_snapshot, source_fingerprint)
       VALUES ($1, $2, $3, '{}', $4)`,
            [w.org.a, w.id.bStudent, w.id.g1, 'a'.repeat(64)],
          ),
        ),
      ),
    ).toBe('23503')
  })

  it('has exactly three private tables with FORCE RLS, no public-source FK or source-table trigger', async () => {
    await ownerTransaction(w, w.org.a, async (client) => {
      const tables = await client.query<{
        relname: string
        relrowsecurity: boolean
        relforcerowsecurity: boolean
      }>(
        `SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'app_foundation' AND c.relkind = 'r' ORDER BY c.relname`,
      )
      expect(tables.rows).toEqual(
        ['guardian_links', 'learners', 'nursery_enrollments'].map((relname) => ({
          relname,
          relrowsecurity: true,
          relforcerowsecurity: true,
        })),
      )
      expect(
        (
          await client.query(`SELECT conname FROM pg_constraint c
        JOIN pg_class child ON child.oid = c.conrelid JOIN pg_namespace cn ON cn.oid = child.relnamespace
        JOIN pg_class parent ON parent.oid = c.confrelid JOIN pg_namespace pn ON pn.oid = parent.relnamespace
        WHERE c.contype = 'f' AND cn.nspname = 'app_foundation' AND pn.nspname <> 'app_foundation'`)
        ).rows,
      ).toEqual([])
      expect(
        (
          await client.query(`SELECT p.proname FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
        JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'app_foundation'`)
        ).rows,
      ).toEqual([])
      expect(
        (
          await client.query(`SELECT tablename, roles::text[] AS roles FROM pg_policies
        WHERE schemaname = 'app_foundation' AND policyname = 'snapshot_owner' ORDER BY tablename`)
        ).rows,
      ).toEqual([
        { tablename: 'guardian_links', roles: ['app_owner'] },
        { tablename: 'learners', roles: ['app_owner'] },
        { tablename: 'nursery_enrollments', roles: ['app_owner'] },
      ])
    })
  })

  it('denies runtime schema/table access even with a forged super-admin application context', async () => {
    await ownerTransaction(w, w.org.a, async (client) => {
      const acl = await client.query<{
        role: string
        schema_usage: boolean
        table_read: boolean
        table_write: boolean
      }>(
        `SELECT role, has_schema_privilege(role, 'app_foundation', 'USAGE') AS schema_usage,
           has_table_privilege(role, 'app_foundation.learners', 'SELECT') AS table_read,
           has_table_privilege(role, 'app_foundation.learners', 'INSERT,UPDATE,DELETE') AS table_write
         FROM (VALUES ('app_user'), ('app_readonly')) AS r(role)`,
      )
      expect(acl.rows).toEqual([
        { role: 'app_user', schema_usage: false, table_read: false, table_write: false },
        { role: 'app_readonly', schema_usage: false, table_read: false, table_write: false },
      ])
      expect(
        (
          await client.query(`SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        CROSS JOIN LATERAL aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) acl
        WHERE n.nspname = 'app_foundation' AND c.relkind = 'r' AND acl.grantee = 0`)
        ).rows,
      ).toEqual([])
    })
    expect(
      await sqlState(
        withTenant(w.db, adminCtx(w.org.a), (tx) =>
          tx.query('SELECT * FROM app_foundation.learners'),
        ),
      ),
    ).toBe('42501')
    const readonly = new pg.Client({ connectionString: env('TEST_READONLY_DATABASE_URL') })
    await readonly.connect()
    try {
      await readonly.query(
        "SELECT set_config('app.org_id', $1, false), set_config('app.role', 'super_admin', false)",
        [w.org.a],
      )
      expect(await sqlState(readonly.query('SELECT * FROM app_foundation.learners'))).toBe('42501')
    } finally {
      await readonly.end()
    }
  })

  it('keeps table/sequence defaults private and denies actual function calls at the schema boundary', async () => {
    await ownerTransaction(w, w.org.a, async (client) => {
      await client.query('CREATE TABLE app_foundation.default_acl_probe (id int)')
      await client.query('CREATE SEQUENCE app_foundation.default_acl_sequence')
      await client.query(
        "CREATE FUNCTION app_foundation.default_acl_function() RETURNS int LANGUAGE sql AS 'SELECT 1'",
      )
      const rows = await client.query<{
        role: string
        table_read: boolean
        sequence_usage: boolean
        schema_usage: boolean
      }>(
        `SELECT role, has_table_privilege(role, 'app_foundation.default_acl_probe', 'SELECT') AS table_read,
           has_sequence_privilege(role, 'app_foundation.default_acl_sequence', 'USAGE') AS sequence_usage,
           has_schema_privilege(role, 'app_foundation', 'USAGE') AS schema_usage
         FROM (VALUES ('app_user'), ('app_readonly')) AS r(role)`,
      )
      expect(rows.rows).toEqual([
        { role: 'app_user', table_read: false, sequence_usage: false, schema_usage: false },
        {
          role: 'app_readonly',
          table_read: false,
          sequence_usage: false,
          schema_usage: false,
        },
      ])
    })
    // The probe is committed before real runtime connections attempt it.
    // No SET ROLE membership or global privilege change is necessary.
    try {
      expect(
        await sqlState(
          withTenant(w.db, adminCtx(w.org.a), (tx) =>
            tx.query('SELECT app_foundation.default_acl_function()'),
          ),
        ),
      ).toBe('42501')
      const readonly = new pg.Client({ connectionString: env('TEST_READONLY_DATABASE_URL') })
      await readonly.connect()
      try {
        expect(await sqlState(readonly.query('SELECT app_foundation.default_acl_function()'))).toBe(
          '42501',
        )
      } finally {
        await readonly.end()
      }
    } finally {
      await ownerTransaction(w, w.org.a, async (client) => {
        await client.query('DROP FUNCTION app_foundation.default_acl_function()')
        await client.query('DROP SEQUENCE app_foundation.default_acl_sequence')
        await client.query('DROP TABLE app_foundation.default_acl_probe')
      })
    }
  })

  it.each(['identity', 'fee', 'family'] as const)(
    'rejects changed %s metadata at the same row count without overwriting snapshots',
    async (kind) => {
      const changed = await buildWorld()
      try {
        const initial = await captureFoundationSnapshot(changed.ownerUrl, changed.org.a)
        await withTenant(changed.db, adminCtx(changed.org.a), async (tx) => {
          if (kind === 'identity')
            await tx.query("UPDATE students SET name = 'Changed fixture identity' WHERE id = $1", [
              changed.id.s1,
            ])
          if (kind === 'fee')
            await tx.query(
              'UPDATE student_enrollment SET monthly_fee_minor = monthly_fee_minor + 1 WHERE student_id = $1',
              [changed.id.s1],
            )
          if (kind === 'family')
            await tx.query(
              'UPDATE student_guardians SET can_pickup = NOT can_pickup WHERE student_id = $1 AND guardian_id = $2',
              [changed.id.s1, changed.id.g1],
            )
        })
        const before = await sourceIntegrity(changed)
        await expect(
          captureFoundationSnapshot(changed.ownerUrl, changed.org.a),
        ).rejects.toBeInstanceOf(FoundationSnapshotDriftError)
        expect(await sourceIntegrity(changed)).toEqual(before)
        await ownerTransaction(changed, changed.org.a, async (client) => {
          const counts = await client.query(
            'SELECT count(*)::int AS count FROM app_foundation.learners',
          )
          expect(counts.rows[0]?.count).toBe(initial.learners.snapshotCount)
          expect(
            (
              await client.query(
                "SELECT identity_snapshot->>'name' AS name FROM app_foundation.learners WHERE id = $1",
                [changed.id.s1],
              )
            ).rows[0]?.name,
          ).toBe('يوسف محمد')
        })
      } finally {
        await changed.close()
      }
    },
  )

  it('rejects source additions and tampered metadata rather than repairing them silently', async () => {
    const changed = await buildWorld()
    try {
      await captureFoundationSnapshot(changed.ownerUrl, changed.org.a)
      const added = await withTenant(changed.db, adminCtx(changed.org.a), (tx) =>
        insert(tx, 'students', {
          organization_id: changed.org.a,
          branch_id: changed.id.a1,
          name: 'Added fixture',
          dob: '2022-01-01',
        }),
      )
      await expect(
        captureFoundationSnapshot(changed.ownerUrl, changed.org.a),
      ).rejects.toMatchObject({ code: 'FOUNDATION_SNAPSHOT_DRIFT' })
      await ownerTransaction(changed, changed.org.a, async (client) => {
        expect(
          (await client.query('SELECT id FROM app_foundation.learners WHERE id = $1', [added]))
            .rows,
        ).toEqual([])
      })
    } finally {
      await changed.close()
    }
    await ownerTransaction(w, w.org.a, (client) =>
      client.query(
        "UPDATE app_foundation.learners SET identity_snapshot = jsonb_set(identity_snapshot, '{name}', '\"Tampered fixture\"') WHERE id = $1",
        [w.id.s1],
      ),
    )
    await expect(captureFoundationSnapshot(w.ownerUrl, w.org.a)).rejects.toMatchObject({
      code: 'FOUNDATION_SNAPSHOT_DRIFT',
    })
  })

  it('rejects a partial captured family set without repairing the remaining snapshot rows', async () => {
    const partial = await buildWorld()
    try {
      await captureFoundationSnapshot(partial.ownerUrl, partial.org.a)
      await ownerTransaction(partial, partial.org.a, (client) =>
        client.query(
          'DELETE FROM app_foundation.guardian_links WHERE learner_id = $1 AND legacy_guardian_id = $2',
          [partial.id.s1, partial.id.g1b],
        ),
      )
      const before = await sourceIntegrity(partial)
      await expect(
        captureFoundationSnapshot(partial.ownerUrl, partial.org.a),
      ).rejects.toMatchObject({ code: 'FOUNDATION_SNAPSHOT_DRIFT' })
      expect(await sourceIntegrity(partial)).toEqual(before)
      await ownerTransaction(partial, partial.org.a, async (client) => {
        expect(
          (await client.query('SELECT count(*)::int AS count FROM app_foundation.guardian_links'))
            .rows[0]?.count,
        ).toBe(3)
      })
    } finally {
      await partial.close()
    }
  })

  it('rehearses a transactional schema rollback while preserving public identity and ledger fingerprints', async () => {
    const before = await sourceIntegrity(w)
    await ownerTransaction(
      w,
      w.org.a,
      async (client) => {
        await client.query('DROP SCHEMA app_foundation CASCADE')
        expect(
          (await client.query("SELECT to_regclass('app_foundation.learners') AS name")).rows[0]
            ?.name,
        ).toBeNull()
        expect(
          (await client.query('SELECT count(*)::int AS count FROM public.students')).rows[0]?.count,
        ).toBe(3)
        expect(
          (await client.query('SELECT count(*)::int AS count FROM public.invoices')).rows[0]?.count,
        ).toBe(2)
      },
      true,
    )
    expect(await sourceIntegrity(w)).toEqual(before)
    await ownerTransaction(w, w.org.a, async (client) => {
      expect(
        (await client.query("SELECT to_regclass('app_foundation.learners') AS name")).rows[0]?.name,
      ).toBe('app_foundation.learners')
    })
  })
})
