import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { PERMISSIONS, resolvePermissions } from '@fk/shared'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { loadTenantContext, withTenant, type TenantContext } from '../src'
import { adminCtx, buildWorld, env, insert, sqlState, type World } from './world'

let w: World

async function ownerTransaction<T>(
  org: string | null,
  fn: (client: pg.Client) => Promise<T>,
  rollback = false,
): Promise<T> {
  const client = new pg.Client({ connectionString: w.ownerUrl })
  await client.connect()
  try {
    await client.query('BEGIN')
    await client.query(
      `SELECT set_config('app.org_id', $1, true), set_config('app.role', 'super_admin', true),
        set_config('app.permissions', $2, true)`,
      [org ?? '', JSON.stringify(resolvePermissions('super_admin', null))],
    )
    const value = await fn(client)
    await client.query(rollback ? 'ROLLBACK' : 'COMMIT')
    return value
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    await client.end()
  }
}

const identity = (id: string) =>
  withTenant(
    w.db,
    adminCtx(w.org.a),
    async (tx) =>
      (
        await tx.query(
          `SELECT id, origin, registration_branch_id, name, dob::text, gender, address,
          photo_file_id, revision::text FROM learners WHERE id = $1`,
          [id],
        )
      ).rows[0],
  )

const nursery = (id: string) =>
  withTenant(
    w.db,
    adminCtx(w.org.a),
    async (tx) =>
      (
        await tx.query(
          `SELECT id, learner_id, legacy_student_id, branch_id, class_id, status,
          enrollment_date::text, withdrawn_on::text, deleted_at::text, revision::text
          FROM nursery_enrollments WHERE learner_id = $1`,
          [id],
        )
      ).rows[0],
  )

/** JSON stays text: monetary bigint values never pass through a JS number. */
const legacyRows = () =>
  withTenant(
    w.db,
    adminCtx(w.org.a),
    async (tx) =>
      (
        await tx.query<{ source: string; value: string }>(
          `SELECT 'student_enrollment' AS source, to_jsonb(e)::text AS value FROM student_enrollment e
         UNION ALL SELECT 'student_guardians', to_jsonb(g)::text FROM student_guardians g
         UNION ALL SELECT 'guardians', to_jsonb(g)::text FROM guardians g
         UNION ALL SELECT 'student_attendance', to_jsonb(a)::text FROM student_attendance a
         UNION ALL SELECT 'invoices', to_jsonb(i)::text FROM invoices i
         UNION ALL SELECT 'payments', to_jsonb(p)::text FROM payments p
         UNION ALL SELECT 'payment_allocations', to_jsonb(a)::text FROM payment_allocations a
         UNION ALL SELECT 'invoice_balances', to_jsonb(b)::text FROM invoice_balances b
         ORDER BY source, value`,
        )
      ).rows,
  )

async function independent(overrides: Record<string, unknown> = {}): Promise<string> {
  return withTenant(w.db, adminCtx(w.org.a), (tx) =>
    insert(tx, 'learners', {
      organization_id: w.org.a,
      origin: 'independent',
      registration_branch_id: w.id.a1,
      name: 'متعلم مستقل',
      dob: '2010-01-01',
      ...overrides,
    }),
  )
}

beforeAll(async () => {
  w = await buildWorld()
  await withTenant(w.db, adminCtx(w.org.a), async (tx) => {
    await tx.query(
      'UPDATE student_enrollment SET monthly_fee_minor = 9007199254740993 WHERE student_id = $1',
      [w.id.s1],
    )
    await tx.query(
      "UPDATE students SET status = 'withdrawn', withdrawn_on = current_date WHERE id = $1",
      [w.id.s2],
    )
    await tx.query('UPDATE students SET deleted_at = now() WHERE id = $1', [w.id.s3])
    const customRoleId = await insert(tx, 'organization_roles', {
      organization_id: w.org.a,
      name: 'كاتب بيانات فصل واحد',
      scope_mode: 'classes',
      permissions: ['dashboard', 'students', 'students.read', 'students.write'],
    })
    w.id.custom = await insert(tx, 'users', {
      organization_id: w.org.a,
      role: 'custom_staff',
      custom_role_id: customRoleId,
      name: 'كاتب الفصل',
      email: w.email('custom'),
    })
    await insert(tx, 'user_branches', {
      organization_id: w.org.a,
      user_id: w.id.custom,
      branch_id: w.id.a1,
    })
    await tx.query(
      'INSERT INTO user_class_scopes (organization_id, user_id, branch_id, class_id) VALUES ($1, $2, $3, $4)',
      [w.org.a, w.id.custom, w.id.a1, w.id.c1],
    )
  })
})
afterAll(async () => w.close())

describe('phase 0B canonical learner identity', () => {
  it('rehearses the migration against populated legacy data for every tenant without source or ledger changes', async () => {
    const beforeLedger = await legacyRows()
    const migration = await readFile(
      new URL('../migrations/0147_learner_identity.sql', import.meta.url),
      'utf8',
    )
    await ownerTransaction(
      w.org.a,
      async (client) => {
        // Rehearse pre-0147 -> 0147 inside one rollback-only owner transaction.
        // The outer isolated database remains on the accepted latest migration.
        await client.query(`
        DROP TRIGGER trg_canonical_learner_identity ON students;
        DROP POLICY student_identity_bridge_read ON students;
        DROP POLICY student_identity_bridge_update ON students;
        DROP TRIGGER trg_zz_attach_finance_account ON invoices;
        DROP TRIGGER trg_zz_attach_finance_account ON payments;
        ALTER TABLE invoices DROP CONSTRAINT invoices_service_issue_fk, DROP CONSTRAINT invoices_service_account_fk, DROP CONSTRAINT invoices_monthly_period_fk;
        ALTER TABLE payments DROP CONSTRAINT payments_service_account_fk;
        DROP POLICY invoices_service_insert ON invoices;
        DROP VIEW service_enrollment_periods;
        DROP TABLE service_subscription_changes;
        DROP TABLE service_group_assignments;
        DROP FUNCTION app.notification_registration_access(uuid,service_enrollments);
        DROP TABLE service_enrollments;
        DROP TABLE service_monthly_invoice_periods, service_monthly_agreements;
        DROP TABLE service_invoice_issues;
        DROP TABLE invoice_ledger_accounts, payment_ledger_accounts, finance_ledger_accounts;
        DROP TABLE service_registration_request_versions, service_registration_requests;
        DROP TABLE learner_identity_commands, nursery_enrollments, learners CASCADE;
        DROP FUNCTION app.guard_learner_identity(), app.guard_nursery_projection(),
          app.sync_guarded_student_learner(), app.sync_guarded_learner_student(),
          app.learner_identity_write(), app.learner_identity_read();
        ALTER TABLE students NO FORCE ROW LEVEL SECURITY;
      `)
        const before = await client.query<{ value: string }>(
          'SELECT to_jsonb(s)::text AS value FROM students s ORDER BY id',
        )
        await client.query('ALTER TABLE students FORCE ROW LEVEL SECURITY')
        await client.query(migration)
        expect(
          (
            await client.query(
              "SELECT relforcerowsecurity FROM pg_class WHERE oid = 'students'::regclass",
            )
          ).rows[0]?.relforcerowsecurity,
        ).toBe(true)
        await client.query(
          'ALTER TABLE students NO FORCE ROW LEVEL SECURITY; ALTER TABLE learners NO FORCE ROW LEVEL SECURITY; ALTER TABLE nursery_enrollments NO FORCE ROW LEVEL SECURITY',
        )
        expect(
          (
            await client.query<{ value: string }>(
              'SELECT to_jsonb(s)::text AS value FROM students s ORDER BY id',
            )
          ).rows,
        ).toEqual(before.rows)
        expect(
          (
            await client.query(`SELECT s.id FROM students s LEFT JOIN learners l ON l.id = s.id AND l.organization_id = s.organization_id
        LEFT JOIN nursery_enrollments n ON n.learner_id = s.id AND n.organization_id = s.organization_id
        WHERE l.id IS NULL OR n.id IS NULL OR l.origin <> 'legacy_nursery' OR l.registration_branch_id IS NOT NULL
          OR ROW(l.name, l.dob, l.gender, l.address, l.photo_file_id, l.created_at, l.updated_at, l.created_by, l.updated_by)
            IS DISTINCT FROM ROW(s.name, s.dob, s.gender, s.address, s.photo_file_id, s.created_at, s.updated_at, s.created_by, s.updated_by)
          OR ROW(n.id, n.legacy_student_id, n.branch_id, n.class_id, n.status, n.enrollment_date, n.withdrawn_on, n.deleted_at)
            IS DISTINCT FROM ROW(s.id, s.id, s.branch_id, s.class_id, s.status, s.enrollment_date, s.withdrawn_on, s.deleted_at)`)
          ).rows,
        ).toEqual([])
        expect(
          (await client.query('SELECT count(*)::int AS count FROM learners')).rows[0]?.count,
        ).toBe(before.rows.length)
        expect(
          (await client.query('SELECT count(*)::int AS count FROM nursery_enrollments')).rows[0]
            ?.count,
        ).toBe(before.rows.length)
        expect(
          (
            await client.query(
              'SELECT origin, registration_branch_id FROM learners WHERE id = $1',
              [w.id.bStudent],
            )
          ).rows[0],
        ).toEqual({ origin: 'legacy_nursery', registration_branch_id: null })
        expect(
          (
            await client.query(
              'SELECT status, deleted_at IS NOT NULL AS deleted FROM nursery_enrollments WHERE id = ANY($1::uuid[]) ORDER BY id',
              [[w.id.s2, w.id.s3]],
            )
          ).rows,
        ).toEqual(
          expect.arrayContaining([
            { status: 'withdrawn', deleted: false },
            { status: 'active', deleted: true },
          ]),
        )
      },
      true,
    )
    expect(await legacyRows()).toEqual(beforeLedger)
  })

  it('keeps legacy UUIDs, nullable creation metadata and separate nursery state', async () => {
    for (const id of [w.id.s1!, w.id.s2!, w.id.s3!]) {
      expect(await identity(id)).toMatchObject({
        id,
        origin: 'legacy_nursery',
        registration_branch_id: null,
      })
      expect(await nursery(id)).toMatchObject({ id, learner_id: id, legacy_student_id: id })
    }
    expect(await nursery(w.id.s2!)).toMatchObject({ status: 'withdrawn' })
    expect((await nursery(w.id.s3!))?.deleted_at).not.toBeNull()
  })

  it('creates independent identities without a legacy student, nursery, attendance, family or ledger row', async () => {
    const before = await legacyRows()
    const id = await independent()
    expect(await identity(id)).toMatchObject({
      id,
      origin: 'independent',
      registration_branch_id: w.id.a1,
      revision: '1',
      photo_file_id: null,
    })
    expect(await nursery(id)).toBeUndefined()
    await withTenant(w.db, adminCtx(w.org.a), async (tx) => {
      expect(
        (
          await tx.query(
            `SELECT id FROM students WHERE id = $1
        UNION ALL SELECT id FROM attendance_student_identities WHERE id = $1
        UNION ALL SELECT student_id FROM student_guardians WHERE student_id = $1
        UNION ALL SELECT student_id FROM invoices WHERE student_id = $1
        UNION ALL SELECT student_id FROM payments WHERE student_id = $1`,
            [id],
          )
        ).rows,
      ).toEqual([])
    })
    expect(await legacyRows()).toEqual(before)
  })

  it('preserves equal names and birth dates as distinct identities and accepts older independent learners', async () => {
    const [first, second] = await Promise.all([
      independent({ name: 'نفس الاسم', dob: '0001-01-01' }),
      independent({ name: 'نفس الاسم', dob: '0001-01-01' }),
    ])
    expect(first).not.toBe(second)
    expect((await identity(first))?.dob).toBe('0001-01-01')
    expect((await identity(second))?.dob).toBe('0001-01-01')
  })

  it('requires tenant-bound creation branch metadata and denies an independent legacy photo', async () => {
    expect(await sqlState(independent({ registration_branch_id: null }))).toBe('23514')
    expect(await sqlState(independent({ registration_branch_id: w.id.bBranch }))).toBe('23503')
    expect(await sqlState(independent({ photo_file_id: w.id.fPhoto }))).toBe('23514')
    expect(await sqlState(independent({ organization_id: w.org.b }))).toBe('42501')
  })

  it('cannot forge legacy provenance or change immutable identity and creation metadata', async () => {
    expect(
      await sqlState(independent({ origin: 'legacy_nursery', registration_branch_id: null })),
    ).toBe('42501')
    const id = await independent()
    expect(
      await sqlState(
        withTenant(w.db, adminCtx(w.org.a), (tx) =>
          tx.query('UPDATE learners SET registration_branch_id = $2 WHERE id = $1', [id, w.id.a2]),
        ),
      ),
    ).toBe('23514')
    expect(
      await sqlState(
        withTenant(w.db, adminCtx(w.org.a), (tx) =>
          tx.query(
            "UPDATE learners SET origin = 'legacy_nursery', registration_branch_id = NULL WHERE id = $1",
            [id],
          ),
        ),
      ),
    ).toBe('23514')
    expect(
      await sqlState(
        withTenant(w.db, adminCtx(w.org.a), (tx) =>
          tx.query('UPDATE learners SET id = $2 WHERE id = $1', [id, randomUUID()]),
        ),
      ),
    ).toBe('23514')
    expect(
      await sqlState(
        withTenant(w.db, adminCtx(w.org.a), (tx) =>
          tx.query('UPDATE nursery_enrollments SET status = status WHERE learner_id = $1', [
            w.id.s1,
          ]),
        ),
      ),
    ).toBe('42501')
  })

  it.each(['m1', 'acc1', 't1', 'p1', 'custom'])(
    'denies canonical reads and writes to %s even with forged grants',
    async (who) => {
      const ctx = { ...(await w.as(who)), permissions: [...PERMISSIONS] }
      await withTenant(w.db, ctx, async (tx) => {
        expect((await tx.query('SELECT id FROM learners')).rows).toEqual([])
        expect((await tx.query('SELECT id FROM nursery_enrollments')).rows).toEqual([])
        expect((await tx.query('UPDATE learners SET name = name RETURNING id')).rows).toEqual([])
      })
      expect(
        await sqlState(
          withTenant(w.db, ctx, (tx) =>
            insert(tx, 'learners', {
              organization_id: w.org.a,
              origin: 'independent',
              registration_branch_id: w.id.a1,
              name: 'Forbidden',
              dob: '2010-01-01',
            }),
          ),
        ),
      ).toBe('42501')
    },
  )

  it('requires registry section/read/write capabilities independently of legacy student grants', async () => {
    const base = adminCtx(w.org.a)
    for (const permissions of [
      [],
      ['students', 'students.read', 'students.write'],
      ['learners', 'learners.write'],
    ] as const) {
      const ctx: TenantContext = { ...base, permissions }
      expect(
        await withTenant(w.db, ctx, async (tx) => (await tx.query('SELECT id FROM learners')).rows),
      ).toEqual([])
    }
    const read: TenantContext = { ...base, permissions: ['learners', 'learners.read'] }
    expect(
      await withTenant(
        w.db,
        read,
        async (tx) => (await tx.query('SELECT id FROM learners')).rows.length,
      ),
    ).toBeGreaterThanOrEqual(3)
    expect(
      await withTenant(
        w.db,
        read,
        async (tx) => (await tx.query('UPDATE learners SET name = name RETURNING id')).rows,
      ),
    ).toEqual([])
    expect(
      await sqlState(
        withTenant(w.db, read, (tx) =>
          insert(tx, 'learners', {
            organization_id: w.org.a,
            origin: 'independent',
            registration_branch_id: w.id.a1,
            name: 'Forbidden',
            dob: '2010-01-01',
          }),
        ),
      ),
    ).toBe('42501')
  })

  it('keeps legacy branch and custom class writers working without exposing the canonical registry', async () => {
    for (const who of ['m1', 'custom']) {
      const name = `اسم ${who}`
      await withTenant(w.db, await w.as(who), async (tx) => {
        expect(
          (
            await tx.query('UPDATE students SET name = $2 WHERE id = $1 RETURNING id', [
              w.id.s1,
              name,
            ])
          ).rows,
        ).toHaveLength(1)
        expect(
          (
            await tx.query('UPDATE students SET name = $2 WHERE id = $1 RETURNING id', [
              w.id.s3,
              name,
            ])
          ).rows,
        ).toEqual([])
        expect((await tx.query('SELECT id FROM learners')).rows).toEqual([])
      })
      expect((await identity(w.id.s1!))?.name).toBe(name)
    }
    expect(
      await withTenant(
        w.db,
        await w.as('custom'),
        async (tx) =>
          (
            await tx.query('UPDATE students SET name = $2 WHERE id = $1 RETURNING id', [
              w.id.s2,
              'Other class',
            ])
          ).rows,
      ),
    ).toEqual([])
    const loaded = (await loadTenantContext(w.db, w.id.custom!))!.context
    expect(loaded.permissions).not.toContain('learners.read')
  })

  it('mirrors only changed identity fields in either direction and advances identity revision exactly once', async () => {
    const before = await identity(w.id.s1!)
    const enrollment = await nursery(w.id.s1!)
    await withTenant(w.db, adminCtx(w.org.a), async (tx) => {
      await tx.query('SELECT id FROM students WHERE id = $1 FOR UPDATE', [w.id.s1])
      await tx.query('UPDATE learners SET name = $2 WHERE id = $1', [
        w.id.s1,
        'الاسم المشترك الجديد',
      ])
    })
    expect(await identity(w.id.s1!)).toMatchObject({
      name: 'الاسم المشترك الجديد',
      address: before?.address,
      revision: (BigInt(before!.revision) + 1n).toString(),
    })
    await withTenant(w.db, adminCtx(w.org.a), async (tx) => {
      expect(
        (await tx.query('SELECT name, address FROM students WHERE id = $1', [w.id.s1])).rows[0],
      ).toEqual({ name: 'الاسم المشترك الجديد', address: before?.address })
      expect(
        (await tx.query('SELECT name FROM attendance_student_identities WHERE id = $1', [w.id.s1]))
          .rows[0]?.name,
      ).toBe('الاسم المشترك الجديد')
      await tx.query('UPDATE students SET address = $2 WHERE id = $1', [w.id.s1, 'العنوان الجديد'])
    })
    expect(await identity(w.id.s1!)).toMatchObject({
      name: 'الاسم المشترك الجديد',
      address: 'العنوان الجديد',
      revision: (BigInt(before!.revision) + 2n).toString(),
    })
    expect(await nursery(w.id.s1!)).toEqual(enrollment)
  })

  it('does not advance identity revision for no-ops, caller-supplied revision or nursery changes', async () => {
    const before = await identity(w.id.s1!)
    const projection = await nursery(w.id.s1!)
    await withTenant(w.db, adminCtx(w.org.a), async (tx) => {
      await tx.query('UPDATE learners SET name = name, revision = 999 WHERE id = $1', [w.id.s1])
      await tx.query(
        'UPDATE students SET class_id = $2, enrollment_date = enrollment_date - 1 WHERE id = $1',
        [w.id.s1, w.id.c2],
      )
    })
    expect(await identity(w.id.s1!)).toEqual(before)
    expect(await nursery(w.id.s1!)).toMatchObject({
      class_id: w.id.c2,
      revision: (BigInt(projection!.revision) + 1n).toString(),
    })
    await withTenant(w.db, adminCtx(w.org.a), (tx) =>
      tx.query('UPDATE students SET class_id = $2 WHERE id = $1', [w.id.s1, w.id.c1]),
    )
  })

  it('serializes compatible legacy/canonical writers with student-first locks without clobbering different fields', async () => {
    const before = await identity(w.id.s1!)
    await Promise.all([
      withTenant(w.db, adminCtx(w.org.a), async (tx) => {
        await tx.query('SELECT id FROM students WHERE id = $1 FOR UPDATE', [w.id.s1])
        await tx.query('UPDATE students SET name = $2 WHERE id = $1', [
          w.id.s1,
          'تعديل قديم متزامن',
        ])
      }),
      withTenant(w.db, adminCtx(w.org.a), async (tx) => {
        await tx.query('SELECT id FROM students WHERE id = $1 FOR UPDATE', [w.id.s1])
        await tx.query('SELECT id FROM learners WHERE id = $1 FOR UPDATE', [w.id.s1])
        await tx.query('UPDATE learners SET address = $2 WHERE id = $1', [
          w.id.s1,
          'تعديل الهوية المتزامن',
        ])
      }),
    ])
    expect(await identity(w.id.s1!)).toMatchObject({
      name: 'تعديل قديم متزامن',
      address: 'تعديل الهوية المتزامن',
      revision: (BigInt(before!.revision) + 2n).toString(),
    })
    expect(
      await withTenant(
        w.db,
        adminCtx(w.org.a),
        async (tx) =>
          (await tx.query('SELECT name, address FROM students WHERE id = $1', [w.id.s1])).rows[0],
      ),
    ).toEqual({ name: 'تعديل قديم متزامن', address: 'تعديل الهوية المتزامن' })
  })

  it('rolls back canonical, legacy and attendance identity writes when legacy validation rejects the mirror', async () => {
    const before = await identity(w.id.s1!)
    const ledger = await legacyRows()
    expect(
      await sqlState(
        withTenant(w.db, adminCtx(w.org.a), async (tx) => {
          await tx.query('SELECT id FROM students WHERE id = $1 FOR UPDATE', [w.id.s1])
          await tx.query(
            "UPDATE learners SET name = 'Rolled back', dob = '1999-12-31' WHERE id = $1",
            [w.id.s1],
          )
        }),
      ),
    ).toBe('23514')
    expect(await identity(w.id.s1!)).toEqual(before)
    expect(
      await withTenant(
        w.db,
        adminCtx(w.org.a),
        async (tx) =>
          (await tx.query('SELECT name, dob::text FROM students WHERE id = $1', [w.id.s1])).rows[0],
      ),
    ).toEqual({ name: before?.name, dob: before?.dob })
    expect(await legacyRows()).toEqual(ledger)
  })

  it('preserves exact monetary bigint values and rejects overflow without partially mutating an identity', async () => {
    expect(
      await withTenant(
        w.db,
        adminCtx(w.org.a),
        async (tx) =>
          (
            await tx.query(
              'SELECT monthly_fee_minor::text AS fee FROM student_enrollment WHERE student_id = $1',
              [w.id.s1],
            )
          ).rows[0]?.fee,
      ),
    ).toBe('9007199254740993')
    const id = await independent()
    await ownerTransaction(
      w.org.a,
      async (client) => {
        // Owner-only corrupted-high-revision rehearsal; rollback restores the normal guard.
        await client.query('ALTER TABLE learners DISABLE TRIGGER trg_learner_identity_guard')
        await client.query('UPDATE learners SET revision = 9223372036854775807 WHERE id = $1', [id])
        await client.query('ALTER TABLE learners ENABLE TRIGGER trg_learner_identity_guard')
        await client.query('SAVEPOINT overflow_probe')
        expect(
          await sqlState(client.query("UPDATE learners SET name = 'Overflow' WHERE id = $1", [id])),
        ).toBe('22003')
        await client.query('ROLLBACK TO SAVEPOINT overflow_probe')
        expect(
          (await client.query('SELECT name, revision::text FROM learners WHERE id = $1', [id]))
            .rows[0],
        ).toEqual({ name: 'متعلم مستقل', revision: '9223372036854775807' })
      },
      true,
    )
    expect((await identity(id))?.revision).toBe('1')
  })

  it('forces tenant isolation even for the table owner and blocks reporting-role profile access', async () => {
    await ownerTransaction(null, async (client) => {
      expect((await client.query('SELECT id FROM learners')).rows).toEqual([])
      expect((await client.query('SELECT id FROM nursery_enrollments')).rows).toEqual([])
    })
    await ownerTransaction(w.org.a, async (client) => {
      expect(
        (await client.query('SELECT id FROM learners WHERE id = $1', [w.id.bStudent])).rows,
      ).toEqual([])
      const flags = await client.query(
        'SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class WHERE oid = ANY($1::regclass[])',
        [['learners', 'nursery_enrollments', 'learner_identity_commands']],
      )
      expect(flags.rows).toHaveLength(3)
      expect(flags.rows.every((row) => row.relrowsecurity && row.relforcerowsecurity)).toBe(true)
    })
    const readonly = new pg.Client({ connectionString: env('TEST_READONLY_DATABASE_URL') })
    await readonly.connect()
    try {
      expect(await sqlState(readonly.query('SELECT * FROM learners'))).toBe('42501')
      expect(await sqlState(readonly.query('SELECT * FROM nursery_enrollments'))).toBe('42501')
      expect(await sqlState(readonly.query('SELECT * FROM learner_identity_commands'))).toBe(
        '42501',
      )
    } finally {
      await readonly.end()
    }
  })

  it('pins bridge execution to the real owner, source relations and fixed search path with no runtime execute grant', async () => {
    await ownerTransaction(
      w.org.a,
      async (client) => {
        const functions = await client.query(
          `SELECT p.proname, p.prosecdef, r.rolname AS owner, p.proconfig,
        has_function_privilege('app_user', p.oid, 'EXECUTE') AS runtime,
        has_function_privilege('app_readonly', p.oid, 'EXECUTE') AS readonly
        FROM pg_proc p JOIN pg_roles r ON r.oid = p.proowner
        WHERE p.oid = ANY($1::regprocedure[]) ORDER BY p.proname`,
          [['app.sync_guarded_student_learner()', 'app.sync_guarded_learner_student()']],
        )
        expect(functions.rows).toHaveLength(2)
        for (const fn of functions.rows)
          expect(fn).toMatchObject({
            prosecdef: true,
            owner: 'app_owner',
            proconfig: ['search_path=pg_catalog, public, pg_temp'],
            runtime: false,
            readonly: false,
          })
        expect(
          (
            await client.query(
              "SELECT roles::text[] AS roles FROM pg_policies WHERE schemaname = 'public' AND policyname IN ('learner_trigger_bridge', 'nursery_trigger_bridge', 'student_identity_bridge_read', 'student_identity_bridge_update')",
            )
          ).rows,
        ).toEqual(expect.arrayContaining([{ roles: ['app_owner'] }]))
        // Even an owner attaching a bridge to a lookalike relation hits TG_RELID.
        await client.query(
          'CREATE TEMP TABLE learner_identity_bridge_probe (LIKE students INCLUDING DEFAULTS)',
        )
        await client.query(
          'CREATE TRIGGER bad_source AFTER INSERT ON learner_identity_bridge_probe FOR EACH ROW EXECUTE FUNCTION app.sync_guarded_student_learner()',
        )
        await client.query('SAVEPOINT wrong_source')
        expect(
          await sqlState(
            client.query(
              "INSERT INTO learner_identity_bridge_probe (organization_id, branch_id, name, dob) VALUES ($1, $2, 'Wrong source', '2020-01-01')",
              [w.org.a, w.id.a1],
            ),
          ),
        ).toBe('42501')
        await client.query('ROLLBACK TO SAVEPOINT wrong_source')
      },
      true,
    )
    expect(
      await sqlState(
        withTenant(w.db, adminCtx(w.org.a), (tx) =>
          tx.query('SELECT app.sync_guarded_student_learner()'),
        ),
      ),
    ).toBe('42501')
    expect(
      await sqlState(
        withTenant(w.db, adminCtx(w.org.a), (tx) =>
          tx.query('SELECT app.sync_guarded_learner_student()'),
        ),
      ),
    ).toBe('42501')
  })

  it('uses UUID actor-scoped append-only creation receipts with tenant-bound references', async () => {
    const id = await independent()
    const actor = await w.as('admin')
    const key = randomUUID()
    await withTenant(w.db, actor, (tx) =>
      tx.query(
        'INSERT INTO learner_identity_commands (organization_id, actor_id, operation_key, payload_hash, learner_id) VALUES ($1, $2, $3, $4, $5)',
        [w.org.a, w.id.admin, key, 'a'.repeat(64), id],
      ),
    )
    expect(
      await withTenant(
        w.db,
        actor,
        async (tx) =>
          (
            await tx.query(
              'SELECT operation_key, learner_id FROM learner_identity_commands WHERE operation_key = $1',
              [key],
            )
          ).rows[0],
      ),
    ).toEqual({ operation_key: key, learner_id: id })
    expect(
      await withTenant(
        w.db,
        adminCtx(w.org.a),
        async (tx) =>
          (
            await tx.query(
              'SELECT operation_key FROM learner_identity_commands WHERE operation_key = $1',
              [key],
            )
          ).rows,
      ),
    ).toEqual([])
    expect(
      await sqlState(
        withTenant(w.db, actor, (tx) =>
          tx.query(
            'UPDATE learner_identity_commands SET payload_hash = payload_hash WHERE operation_key = $1',
            [key],
          ),
        ),
      ),
    ).toBe('42501')
    expect(
      await sqlState(
        withTenant(w.db, actor, (tx) =>
          tx.query(
            'INSERT INTO learner_identity_commands (organization_id, actor_id, operation_key, payload_hash, learner_id) VALUES ($1, $2, $3, $4, $5)',
            [w.org.a, w.id.admin, 'not-a-uuid', 'a'.repeat(64), id],
          ),
        ),
      ),
    ).toBe('22P02')
    expect(
      await sqlState(
        withTenant(w.db, actor, (tx) =>
          tx.query(
            'INSERT INTO learner_identity_commands (organization_id, actor_id, operation_key, payload_hash, learner_id) VALUES ($1, $2, $3, $4, $5)',
            [w.org.a, w.id.bAdmin, randomUUID(), 'a'.repeat(64), id],
          ),
        ),
      ),
    ).toBe('42501')
    expect(
      await sqlState(
        withTenant(w.db, actor, (tx) =>
          tx.query(
            'INSERT INTO learner_identity_commands (organization_id, actor_id, operation_key, payload_hash, learner_id) VALUES ($1, $2, $3, $4, $5)',
            [w.org.a, w.id.admin, randomUUID(), 'a'.repeat(64), w.id.s1],
          ),
        ),
      ),
    ).toBe('42501')
  })
})
