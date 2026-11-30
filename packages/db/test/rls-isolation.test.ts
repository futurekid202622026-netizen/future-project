/**
 * Row-level security: tenant, branch and role isolation, tested at the DATABASE.
 * Every statement here is raw SQL with no application checks in between, so a
 * pass means the database itself refuses — even if the application were wrong.
 */
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { validateTenantContext, withTenant } from '../src'
import {
  APPEND_ONLY,
  FK_VIOLATION,
  RLS_VIOLATION,
  adminCtx,
  buildWorld,
  countAs,
  env,
  insert,
  rowsAs,
  sqlState,
  type World,
} from './world'

let w: World
beforeAll(async () => {
  w = await buildWorld()
})
afterAll(async () => {
  await w.close()
})

describe('organization boundary', () => {
  it('each organization sees only its own rows', async () => {
    expect(await countAs(w, 'adminA', 'students')).toBe(3)
    expect(await countAs(w, 'adminA', 'branches')).toBe(2)
    const b = adminCtx(w.org.b)
    const counts = await withTenant(w.db, b, async (tx) => ({
      students: Number(
        (await tx.query<{ n: string }>('SELECT count(*) AS n FROM students')).rows[0]!.n,
      ),
      branches: Number(
        (await tx.query<{ n: string }>('SELECT count(*) AS n FROM branches')).rows[0]!.n,
      ),
      users: Number((await tx.query<{ n: string }>('SELECT count(*) AS n FROM users')).rows[0]!.n),
    }))
    expect(counts).toEqual({ students: 1, branches: 1, users: 1 })
  })

  it('cannot read another organization by id, even as its super admin', async () => {
    const rows = await withTenant(
      w.db,
      adminCtx(w.org.b),
      async (tx) => (await tx.query('SELECT id FROM students WHERE id = $1', [w.id.s1])).rows,
    )
    expect(rows).toEqual([])
  })

  it('cannot write into another organization (WITH CHECK)', async () => {
    const code = await sqlState(
      withTenant(w.db, adminCtx(w.org.b), (tx) =>
        insert(tx, 'students', {
          organization_id: w.org.a,
          branch_id: w.id.a1,
          name: 'x',
          dob: '2022-01-01',
        }),
      ),
    )
    expect(code).toBe(RLS_VIOLATION)
  })

  it('cannot reference another organization even where policies pass (composite foreign keys)', async () => {
    // user_branches has no visibility check in the admin policy, so only the
    // composite key (organization_id, branch_id) stands between the two tenants.
    const code = await sqlState(
      withTenant(w.db, adminCtx(w.org.a), (tx) =>
        insert(tx, 'user_branches', {
          organization_id: w.org.a,
          user_id: w.id.t1,
          branch_id: w.id.bBranch,
        }),
      ),
    )
    expect(code).toBe(FK_VIOLATION)
  })

  it('and money cannot be booked against another organization’s child (policy check)', async () => {
    const code = await sqlState(
      withTenant(w.db, adminCtx(w.org.a), (tx) =>
        insert(tx, 'invoices', {
          organization_id: w.org.a,
          branch_id: w.id.a1,
          student_id: w.id.bStudent,
          fee_type: 'tuition',
          amount_minor: 1000,
          due_on: '2030-01-01',
        }),
      ),
    )
    expect(code).toBe(RLS_VIOLATION)
  })

  it('with no context at all every table is empty', async () => {
    const pool = new pg.Pool({ connectionString: env('TEST_DATABASE_URL'), max: 1 })
    try {
      for (const table of [
        'students',
        'users',
        'branches',
        'payments',
        'guardians',
        'organizations',
        'audit_logs',
      ]) {
        // eslint-disable-next-line no-restricted-syntax -- table names come from the literal list above
        const result = await pool.query(`SELECT count(*)::int AS n FROM ${table}`)
        expect(result.rows[0].n, table).toBe(0)
      }
    } finally {
      await pool.end()
    }
  })

  it('a malformed context is rejected before it reaches the database', () => {
    expect(() =>
      validateTenantContext({
        orgId: 'x',
        userId: null,
        role: 'teacher',
        branchIds: [],
        classIds: [],
        studentIds: [],
      }),
    ).toThrow(/orgId/)
    expect(() =>
      validateTenantContext({
        orgId: w.org.a,
        userId: null,
        role: 'root' as never,
        branchIds: [],
        classIds: [],
        studentIds: [],
      }),
    ).toThrow(/role/)
    expect(() =>
      validateTenantContext({
        orgId: w.org.a,
        userId: null,
        role: 'teacher',
        branchIds: ["x'); drop table users;--"],
        classIds: [],
        studentIds: [],
      }),
    ).toThrow(/branchIds/)
  })
})

describe('branch isolation (branch manager)', () => {
  it('sees only their own branch, classes, students and staff', async () => {
    expect(await countAs(w, 'm1', 'branches')).toBe(1)
    expect(await countAs(w, 'm1', 'classes')).toBe(2)
    expect(await countAs(w, 'm1', 'students')).toBe(2)
    expect(await countAs(w, 'm1', 'students', 'id = $1', [w.id.s3])).toBe(0)
    const users = await rowsAs<{ email: string }>(
      w,
      'm1',
      'SELECT email FROM users ORDER BY email NULLS LAST',
    )
    // own teachers and accountant + parent accounts of children in the branch; never the admin or the other manager
    expect(users.map((u) => u.email).filter(Boolean)).not.toContain(w.email('admin'))
    expect(users.map((u) => u.email).filter(Boolean)).not.toContain(w.email('m2'))
    expect(users.map((u) => u.email).filter(Boolean)).not.toContain(w.email('t2'))
    expect(users.map((u) => u.email).filter(Boolean)).toEqual(
      expect.arrayContaining([w.email('t1'), w.email('t1b'), w.email('acc1')]),
    )
  })

  it('cannot create a student, class or payment in another branch', async () => {
    const student = await sqlState(
      withTenant(w.db, await w.as('m1'), (tx) =>
        insert(tx, 'students', {
          organization_id: w.org.a,
          branch_id: w.id.a2,
          name: 'x',
          dob: '2022-01-01',
        }),
      ),
    )
    expect(student).toBe(RLS_VIOLATION)
    const payment = await sqlState(
      withTenant(w.db, await w.as('m1'), (tx) =>
        insert(tx, 'payments', {
          organization_id: w.org.a,
          branch_id: w.id.a2,
          student_id: w.id.s3,
          income_type: 'tuition',
          amount_minor: 1,
        }),
      ),
    )
    expect(payment).toBe(RLS_VIOLATION)
  })

  it('cannot change or move another branch’s rows (UPDATE silently matches nothing)', async () => {
    const result = await withTenant(w.db, await w.as('m1'), (tx) =>
      tx.query(`UPDATE students SET name = 'hacked' WHERE id = $1`, [w.id.s3]),
    )
    expect(result.rowCount).toBe(0)
    const [row] = await rowsAs<{ name: string }>(
      w,
      'adminA',
      'SELECT name FROM students WHERE id = $1',
      [w.id.s3],
    )
    expect(row!.name).toBe('عمر خالد')
  })

  it('cannot move their own student into another branch', async () => {
    const code = await sqlState(
      withTenant(w.db, await w.as('m1'), (tx) =>
        tx.query('UPDATE students SET branch_id = $1, class_id = NULL WHERE id = $2', [
          w.id.a2,
          w.id.s1,
        ]),
      ),
    )
    expect(code).toBe(RLS_VIOLATION)
  })

  it('the other branch’s manager is isolated the same way', async () => {
    expect(await countAs(w, 'm2', 'students')).toBe(1)
    expect(await countAs(w, 'm2', 'students', 'id = $1', [w.id.s1])).toBe(0)
    expect(await countAs(w, 'm2', 'invoices')).toBe(1)
    expect(await countAs(w, 'm2', 'expenses')).toBe(1)
  })
})

describe('H4 — money cannot be moved or rewritten', () => {
  it('an accountant cannot move a payment to another branch (no UPDATE privilege)', async () => {
    const code = await sqlState(
      withTenant(w.db, await w.as('acc1'), (tx) =>
        tx.query('UPDATE payments SET branch_id = $1 WHERE id = $2', [w.id.a2, w.id.pay1]),
      ),
    )
    expect(code).toBe(RLS_VIOLATION)
  })

  it('a branch manager cannot either, and no one can delete a payment', async () => {
    for (const who of ['m1', 'adminA']) {
      const update = await sqlState(
        withTenant(w.db, await w.as(who), (tx) =>
          tx.query('UPDATE payments SET amount_minor = 1 WHERE id = $1', [w.id.pay1]),
        ),
      )
      const del = await sqlState(
        withTenant(w.db, await w.as(who), (tx) =>
          tx.query('DELETE FROM payments WHERE id = $1', [w.id.pay1]),
        ),
      )
      expect(update, `${who} update`).toBe(RLS_VIOLATION)
      expect(del, `${who} delete`).toBe(RLS_VIOLATION)
    }
  })

  it('an accountant can book money only for their own branch and only for children they can see', async () => {
    const own = await sqlState(
      withTenant(w.db, await w.as('acc1'), (tx) =>
        insert(tx, 'payments', {
          organization_id: w.org.a,
          branch_id: w.id.a1,
          student_id: w.id.s2,
          income_type: 'books',
          amount_minor: 5000,
        }),
      ),
    )
    expect(own).toBe('')
    const otherBranch = await sqlState(
      withTenant(w.db, await w.as('acc1'), (tx) =>
        insert(tx, 'payments', {
          organization_id: w.org.a,
          branch_id: w.id.a2,
          student_id: w.id.s3,
          income_type: 'books',
          amount_minor: 5000,
        }),
      ),
    )
    expect(otherBranch).toBe(RLS_VIOLATION)
    // right branch on paper, but a child of the other branch: the child is not visible to them
    const foreignChild = await sqlState(
      withTenant(w.db, await w.as('acc1'), (tx) =>
        insert(tx, 'payments', {
          organization_id: w.org.a,
          branch_id: w.id.a1,
          student_id: w.id.s3,
          income_type: 'books',
          amount_minor: 5000,
        }),
      ),
    )
    expect(foreignChild).toBe(RLS_VIOLATION)
  })

  it('even the table owner cannot rewrite or delete ledger rows', async () => {
    const owner = new pg.Client({ connectionString: w.ownerUrl })
    await owner.connect()
    const asOwner = async (statements: string[], sql: string, values: unknown[] = []) => {
      await owner.query('BEGIN')
      try {
        await owner.query(
          `SELECT set_config('app.org_id', $1, true), set_config('app.role', 'super_admin', true)`,
          [w.org.a],
        )
        for (const statement of statements) await owner.query(statement)
        const result = await owner.query(sql, values).then(
          (r) => ({ code: '', rows: r.rowCount }),
          (err: { code?: string }) => ({ code: err.code ?? 'no-code', rows: -1 }),
        )
        return result
      } finally {
        await owner.query('ROLLBACK')
      }
    }
    try {
      // Layer 1 — row-level security has no UPDATE/DELETE policy, so nothing matches.
      expect(
        (await asOwner([], 'UPDATE payments SET amount_minor = 1 WHERE id = $1', [w.id.pay1])).rows,
      ).toBe(0)
      expect((await asOwner([], 'DELETE FROM invoices WHERE id = $1', [w.id.inv1])).rows).toBe(0)
      // Layer 2 — the trigger, proven independently by switching RLS off for the transaction.
      const noRls = [
        'ALTER TABLE payments DISABLE ROW LEVEL SECURITY',
        'ALTER TABLE invoices DISABLE ROW LEVEL SECURITY',
      ]
      expect(
        (await asOwner(noRls, 'UPDATE payments SET amount_minor = 1 WHERE id = $1', [w.id.pay1]))
          .code,
      ).toBe(APPEND_ONLY)
      expect((await asOwner(noRls, 'DELETE FROM invoices WHERE id = $1', [w.id.inv1])).code).toBe(
        APPEND_ONLY,
      )
      // TRUNCATE ignores RLS entirely; only the trigger (or, for referenced tables, a foreign key) stops it.
      expect((await asOwner([], 'TRUNCATE payment_allocations')).code).toBe(APPEND_ONLY)
      expect([APPEND_ONLY, '0A000']).toContain((await asOwner([], 'TRUNCATE payments')).code)
    } finally {
      await owner.end()
    }
  })
})

describe('C2 — a branch manager cannot take over accounts', () => {
  it('cannot change the password, e-mail or status of an admin, another manager or another branch’s teacher', async () => {
    for (const target of ['admin', 'm2', 't2', 'p3']) {
      const result = await withTenant(w.db, await w.as('m1'), (tx) =>
        tx.query(
          `UPDATE users SET password_hash = 'attacker', email = 'x@evil.test', status = 'inactive' WHERE id = $1`,
          [w.id[target]],
        ),
      )
      expect(result.rowCount, target).toBe(0)
    }
    const [row] = await rowsAs<{ password_hash: string | null; email: string }>(
      w,
      'adminA',
      'SELECT password_hash, email FROM users WHERE id = $1',
      [w.id.admin],
    )
    expect(row).toMatchObject({ password_hash: null, email: w.email('admin') })
  })

  it('can manage the parent account of a child in their own branch', async () => {
    const result = await withTenant(w.db, await w.as('m1'), (tx) =>
      tx.query(`UPDATE users SET name = 'أحمد علي (محدّث)' WHERE id = $1`, [w.id.p2]),
    )
    expect(result.rowCount).toBe(1)
  })

  it('can manage a teacher of their own branch', async () => {
    const result = await withTenant(w.db, await w.as('m1'), (tx) =>
      tx.query(`UPDATE users SET name = 'سارة الجديدة' WHERE id = $1`, [w.id.t1]),
    )
    expect(result.rowCount).toBe(1)
  })

  it('cannot promote anyone or create managers / super admins', async () => {
    const promote = await sqlState(
      withTenant(w.db, await w.as('m1'), (tx) =>
        tx.query(`UPDATE users SET role = 'branch_manager' WHERE id = $1`, [w.id.t1]),
      ),
    )
    expect([RLS_VIOLATION, APPEND_ONLY]).toContain(promote) // the guard trigger or the policy, whichever fires first
    for (const role of ['branch_manager', 'super_admin']) {
      const code = await sqlState(
        withTenant(w.db, await w.as('m1'), (tx) =>
          insert(tx, 'users', {
            organization_id: w.org.a,
            role,
            name: 'x',
            email: `new-${role}@fk.test`,
          }),
        ),
      )
      expect(code, role).toBe(RLS_VIOLATION)
    }
  })

  it('can onboard a new teacher end to end (create, attach to own branch, assign a class)', async () => {
    await withTenant(w.db, await w.as('m1'), async (tx) => {
      const teacher = await insert(tx, 'users', {
        organization_id: w.org.a,
        role: 'teacher',
        name: 'معلمة جديدة',
        email: 'new-teacher@fk.test',
      })
      await insert(tx, 'user_branches', {
        organization_id: w.org.a,
        user_id: teacher,
        branch_id: w.id.a1,
      })
      await insert(tx, 'class_teachers', {
        organization_id: w.org.a,
        class_id: w.id.c1,
        user_id: teacher,
      })
    })
    expect(await countAs(w, 'm1', 'users', `email = 'new-teacher@fk.test'`)).toBe(1)
  })

  it('cannot "adopt" a teacher of another branch by attaching them to their own', async () => {
    const code = await sqlState(
      withTenant(w.db, await w.as('m1'), (tx) =>
        insert(tx, 'user_branches', {
          organization_id: w.org.a,
          user_id: w.id.t2,
          branch_id: w.id.a1,
        }),
      ),
    )
    expect(code).toBe(RLS_VIOLATION)
    // …and consequently cannot see or edit that teacher
    expect(await countAs(w, 'm1', 'users', 'id = $1', [w.id.t2])).toBe(0)
  })

  it('cannot attach staff to a branch that is not theirs', async () => {
    const code = await sqlState(
      withTenant(w.db, await w.as('m1'), (tx) =>
        insert(tx, 'user_branches', {
          organization_id: w.org.a,
          user_id: w.id.t1,
          branch_id: w.id.a2,
        }),
      ),
    )
    expect(code).toBe(RLS_VIOLATION)
  })

  it('cannot unlock the permission keys that are reserved for the super admin', async () => {
    const locked = await sqlState(
      withTenant(w.db, await w.as('m1'), (tx) =>
        insert(tx, 'user_permission_overrides', {
          organization_id: w.org.a,
          user_id: w.id.t1,
          permission: 'users',
          granted: true,
        }),
      ),
    )
    expect(locked).toBe(RLS_VIOLATION)
    const allowed = await sqlState(
      withTenant(w.db, await w.as('m1'), (tx) =>
        insert(tx, 'user_permission_overrides', {
          organization_id: w.org.a,
          user_id: w.id.t1,
          permission: 'reports',
          granted: true,
        }),
      ),
    )
    expect(allowed).toBe('')
  })

  it('nobody can change their own role, not even the super admin', async () => {
    const attempts: [string, string][] = [
      ['t1', 'accountant'],
      ['m1', 'teacher'],
      ['adminA', 'teacher'],
    ]
    for (const [who, newRole] of attempts) {
      const ctx = await w.as(who)
      const userId = who === 'adminA' ? w.id.admin : ctx.userId!
      const target = who === 'adminA' ? { ...ctx, userId: w.id.admin } : ctx
      const code = await sqlState(
        withTenant(w.db, target, (tx) =>
          tx.query('UPDATE users SET role = $2 WHERE id = $1', [userId, newRole]),
        ),
      )
      expect([RLS_VIOLATION, APPEND_ONLY], who).toContain(code)
    }
  })
})
