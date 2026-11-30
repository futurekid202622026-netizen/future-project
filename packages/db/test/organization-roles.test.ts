/** Custom-role boundaries tested against SQL directly, without API authorization. */
import { randomBytes } from 'node:crypto'
import type { Permission } from '@fk/shared'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { loadTenantContext, withTenant, type TenantContext } from '../src'
import {
  CHECK_VIOLATION,
  RLS_VIOLATION,
  adminCtx,
  buildWorld,
  countAs,
  insert,
  rowsAs,
  sqlState,
  type World,
} from './world'

let w: World
let sequence = 0
const academic: Permission[] = [
  'dashboard',
  'classes',
  'classes.read',
  'students',
  'students.read',
  'students.guardians.read',
  'students.health.read',
  'attendance',
  'attendance.read',
  'files.read',
]
const cash: Permission[] = [
  'dashboard',
  'finance',
  'finance.read',
  'finance.collect',
  'finance.receipts',
  'files.read',
  'files.write',
]

async function actor(
  key: string,
  permissions: Permission[],
  scopeMode: 'branches' | 'classes' = 'classes',
): Promise<TenantContext> {
  await withTenant(w.db, adminCtx(w.org.a), async (tx) => {
    w.id[`${key}Role`] = await insert(tx, 'organization_roles', {
      organization_id: w.org.a,
      name: `Custom SQL role ${++sequence}`,
      permissions,
      scope_mode: scopeMode,
    })
    w.id[key] = await insert(tx, 'users', {
      organization_id: w.org.a,
      role: 'custom_staff',
      custom_role_id: w.id[`${key}Role`],
      name: `Custom staff ${key}`,
      email: w.email(key).toLowerCase(),
    })
    await insert(tx, 'user_branches', {
      organization_id: w.org.a,
      user_id: w.id[key],
      branch_id: w.id.a1,
    })
    if (scopeMode === 'classes')
      await tx.query(
        `INSERT INTO user_class_scopes (organization_id, user_id, branch_id, class_id)
         VALUES ($1, $2, $3, $4)`,
        [w.org.a, w.id[key], w.id.a1, w.id.c1],
      )
  })
  const loaded = await loadTenantContext(w.db, w.id[key]!)
  if (!loaded) throw new Error('Custom fixture account was not resolvable')
  return loaded.context
}

const payment = (branch = w.id.a1!, student = w.id.s1!, amount = 10) => ({
  organization_id: w.org.a,
  branch_id: branch,
  student_id: student,
  income_type: 'tuition',
  amount_minor: amount,
})
const file = (purpose: string) => ({
  organization_id: w.org.a,
  branch_id: w.id.a1,
  purpose,
  storage_key: randomBytes(16).toString('hex'),
  mime: 'image/png',
  size_bytes: 10,
  sha256: 'c'.repeat(64),
})
const ids = (rows: { id: string }[]) => rows.map((row) => row.id).sort()

beforeAll(async () => {
  w = await buildWorld()
  await actor('reader', academic)
  await actor('cashier', cash, 'branches')
  await withTenant(w.db, adminCtx(w.org.a), (tx) =>
    insert(tx, 'student_health', {
      organization_id: w.org.a,
      student_id: w.id.s2,
      notes_encrypted: 'v1:a:b:c',
    }),
  )
  // Historical uploader ownership must not bypass the current class boundary.
  await withTenant(w.db, { ...adminCtx(w.org.a), userId: w.id.reader! }, async (tx) => {
    w.id.otherClassPhoto = await insert(tx, 'files', file('student_photo'))
    w.id.unlinkedPhoto = await insert(tx, 'files', file('student_photo'))
    await tx.query('UPDATE students SET photo_file_id = $1 WHERE id = $2', [
      w.id.otherClassPhoto,
      w.id.s2,
    ])
  })
})
afterAll(async () => {
  await w.close()
})

describe('custom-role SQL privacy and delegation boundaries', () => {
  it('restricts classes, children, guardian contacts and health to one class, including within the same branch', async () => {
    expect(ids(await rowsAs(w, 'reader', 'SELECT id FROM classes'))).toEqual([w.id.c1])
    expect(ids(await rowsAs(w, 'reader', 'SELECT id FROM students'))).toEqual([w.id.s1])
    expect(ids(await rowsAs(w, 'reader', 'SELECT id FROM guardians'))).toEqual(
      [w.id.g1!, w.id.g1b!].sort(),
    )
    expect(ids(await rowsAs(w, 'reader', 'SELECT student_id AS id FROM student_health'))).toEqual([
      w.id.s1,
    ])
    expect(await countAs(w, 'reader', 'student_guardians')).toBe(2)
    for (const id of [w.id.s2, w.id.s3, w.id.bStudent])
      expect(await countAs(w, 'reader', 'students', 'id = $1', [id])).toBe(0)
    for (const table of [
      'guardian_identity',
      'student_enrollment',
      'invoices',
      'payments',
      'expenses',
      'staff_profiles',
      'payroll_records',
    ])
      expect(await countAs(w, 'reader', table), table).toBe(0)
  })

  it('a read-only custom role cannot edit even its visible child, contacts, health or attendance', async () => {
    const ctx = await w.as('reader')
    for (const [sql, values] of [
      ['UPDATE students SET name = $1 WHERE id = $2', ['Changed', w.id.s1]],
      ['UPDATE guardians SET name = $1 WHERE id = $2', ['Changed', w.id.g1]],
      [
        'UPDATE student_health SET notes_encrypted = $1 WHERE student_id = $2',
        ['v1:a:b:c', w.id.s1],
      ],
      ["UPDATE student_attendance SET status = 'late' WHERE student_id = $1", [w.id.s1]],
    ] as const) {
      const result = await withTenant(w.db, ctx, (tx) => tx.query(sql, values))
      expect(result.rowCount, sql).toBe(0)
    }
    expect(
      await sqlState(
        withTenant(w.db, ctx, (tx) =>
          insert(tx, 'student_attendance', {
            organization_id: w.org.a,
            branch_id: w.id.a1,
            class_id: w.id.c1,
            student_id: w.id.s1,
            date: '2020-01-02',
            status: 'present',
          }),
        ),
      ),
    ).toBe(RLS_VIOLATION)
  })

  it('health write is independent of base student write and remains class-scoped', async () => {
    const ctx = await actor('healthWriter', [...academic, 'students.health.write'])
    const loaded = await loadTenantContext(w.db, w.id.healthWriter!)
    expect(loaded?.user.requireMfa).toBe(true)
    const own = await withTenant(w.db, ctx, (tx) =>
      tx.query('UPDATE student_health SET notes_encrypted = $1 WHERE student_id = $2', [
        'v1:health:writer:change',
        w.id.s1,
      ]),
    )
    expect(own.rowCount).toBe(1)
    for (const id of [w.id.s2, w.id.s3]) {
      const other = await withTenant(w.db, ctx, (tx) =>
        tx.query('UPDATE student_health SET notes_encrypted = $1 WHERE student_id = $2', [
          'v1:a:b:c',
          id,
        ]),
      )
      expect(other.rowCount).toBe(0)
    }
    expect(
      (
        await withTenant(w.db, ctx, (tx) =>
          tx.query('UPDATE students SET name=$1 WHERE id=$2', ['x', w.id.s1]),
        )
      ).rowCount,
    ).toBe(0)
  })

  it('file access requires a visible class reference and its purpose, even for a historical uploader', async () => {
    expect(await countAs(w, 'reader', 'files', 'id=$1', [w.id.fPhoto])).toBe(1)
    for (const id of [w.id.otherClassPhoto, w.id.unlinkedPhoto, w.id.fIdCard, w.id.fReceipt])
      expect(await countAs(w, 'reader', 'files', 'id=$1', [id])).toBe(0)
    const writer = await actor('fileWriter', [...academic, 'students.write', 'files.write'])
    expect(
      await sqlState(withTenant(w.db, writer, (tx) => insert(tx, 'files', file('student_photo')))),
    ).toBe(RLS_VIOLATION)
  })

  it('a custom cashier sees only its branch ledger and no private child or staff records', async () => {
    expect(ids(await rowsAs(w, 'cashier', 'SELECT id FROM invoices'))).toEqual([w.id.inv1])
    expect(ids(await rowsAs(w, 'cashier', 'SELECT id FROM payments'))).toEqual([w.id.pay1])
    expect(await countAs(w, 'cashier', 'invoices', 'id=$1', [w.id.inv3])).toBe(0)
    for (const table of [
      'guardians',
      'guardian_identity',
      'student_guardians',
      'student_health',
      'student_enrollment',
      'pickup_authorizations',
      'staff_profiles',
      'payroll_records',
    ])
      expect(await countAs(w, 'cashier', table), table).toBe(0)
    expect(await countAs(w, 'cashier', 'files', 'id=$1', [w.id.fReceipt])).toBe(1)
    expect(await countAs(w, 'cashier', 'files', 'id=$1', [w.id.fIdCard])).toBe(0)
  })

  it('collection permits payment and allocation while issue, expense, reversal and other branches remain blocked', async () => {
    const ctx = await w.as('cashier')
    const paymentId = await withTenant(w.db, ctx, async (tx) => {
      const id = await insert(tx, 'payments', payment())
      await insert(tx, 'payment_allocations', {
        organization_id: w.org.a,
        payment_id: id,
        invoice_id: w.id.inv1,
        amount_minor: 10,
      })
      return id
    })
    expect(paymentId).toBeTruthy()
    expect(
      await sqlState(
        withTenant(w.db, ctx, (tx) => insert(tx, 'payments', payment(w.id.a2!, w.id.s3!))),
      ),
    ).toBe(RLS_VIOLATION)
    expect(
      await sqlState(
        withTenant(w.db, ctx, (tx) =>
          insert(tx, 'invoices', {
            organization_id: w.org.a,
            branch_id: w.id.a1,
            student_id: w.id.s1,
            fee_type: 'tuition',
            amount_minor: 10,
            due_on: '2026-10-10',
          }),
        ),
      ),
    ).toBe(RLS_VIOLATION)
    expect(
      await sqlState(
        withTenant(w.db, ctx, (tx) =>
          insert(tx, 'expenses', {
            organization_id: w.org.a,
            branch_id: w.id.a1,
            category: 'supplies',
            amount_minor: 10,
          }),
        ),
      ),
    ).toBe(RLS_VIOLATION)
    expect(
      await sqlState(
        withTenant(w.db, ctx, (tx) =>
          insert(tx, 'payments', {
            ...payment(w.id.a1!, w.id.s1!, -10),
            reverses_payment_id: paymentId,
          }),
        ),
      ),
    ).toBe(RLS_VIOLATION)
    expect(
      await sqlState(
        withTenant(w.db, ctx, (tx) =>
          tx.query('UPDATE payments SET amount_minor=11 WHERE id=$1', [paymentId]),
        ),
      ),
    ).toBe(RLS_VIOLATION)
  })

  it('the current role definition bounds an old context after a permission is revoked', async () => {
    const stale = await actor('revokedCollector', cash, 'branches')
    expect(stale.permissions).toContain('finance.collect')
    await withTenant(w.db, adminCtx(w.org.a), (tx) =>
      tx.query('UPDATE organization_roles SET permissions=$1 WHERE id=$2', [
        cash.filter((permission) => permission !== 'finance.collect'),
        w.id.revokedCollectorRole,
      ]),
    )
    const current = await loadTenantContext(w.db, w.id.revokedCollector!)
    expect(current?.context.permissions).not.toContain('finance.collect')
    expect(await sqlState(withTenant(w.db, stale, (tx) => insert(tx, 'payments', payment())))).toBe(
      RLS_VIOLATION,
    )
    expect(
      (
        await withTenant(w.db, stale, (tx) =>
          tx.query<{ can: boolean }>("SELECT app.can_finance_operation('finance.collect') AS can"),
        )
      ).rows[0]?.can,
    ).toBe(false)
  })

  it('an inactive assigned role stops both fresh authentication and old SQL contexts', async () => {
    const stale = await actor('inactiveReader', academic)
    await withTenant(w.db, adminCtx(w.org.a), (tx) =>
      tx.query("UPDATE organization_roles SET status='inactive' WHERE id=$1", [
        w.id.inactiveReaderRole,
      ]),
    )
    expect(await loadTenantContext(w.db, w.id.inactiveReader!)).toBeNull()
    expect(
      (await withTenant(w.db, stale, (tx) => tx.query('SELECT id FROM students'))).rowCount,
    ).toBe(0)
    expect(
      await sqlState(
        withTenant(w.db, adminCtx(w.org.a), (tx) =>
          insert(tx, 'users', {
            organization_id: w.org.a,
            role: 'custom_staff',
            custom_role_id: w.id.inactiveReaderRole,
            name: 'Cannot assign inactive',
            email: w.email('inactiveAssignment'),
          }),
        ),
      ),
    ).toBe(CHECK_VIOLATION)
  })

  it('role definitions exclude administration, unknown grants and financial class scopes at the database boundary', async () => {
    for (const permissions of [
      ['users'],
      ['permissions'],
      ['branches'],
      ['roles.manage'],
      ['unknown.permission'],
      ['students', 'students'],
    ])
      expect(
        await sqlState(
          withTenant(w.db, adminCtx(w.org.a), (tx) =>
            insert(tx, 'organization_roles', {
              organization_id: w.org.a,
              name: `Invalid SQL role ${++sequence}`,
              permissions,
              scope_mode: 'branches',
            }),
          ),
        ),
      ).toBe(CHECK_VIOLATION)
    expect(
      await sqlState(
        withTenant(w.db, adminCtx(w.org.a), (tx) =>
          insert(tx, 'organization_roles', {
            organization_id: w.org.a,
            name: `Invalid class finance ${++sequence}`,
            permissions: cash,
            scope_mode: 'classes',
          }),
        ),
      ),
    ).toBe(CHECK_VIOLATION)
  })

  it('managers and custom staff cannot change role definitions; per-user custom overrides can only deny', async () => {
    for (const who of ['m1', 'reader']) {
      const result = await withTenant(w.db, await w.as(who), (tx) =>
        tx.query('UPDATE organization_roles SET name=$1 WHERE id=$2', [
          'Unauthorized',
          w.id.readerRole,
        ]),
      )
      expect(result.rowCount, who).toBe(0)
    }
    expect(
      await sqlState(
        withTenant(w.db, await w.as('m1'), (tx) =>
          insert(tx, 'organization_roles', {
            organization_id: w.org.a,
            name: 'Manager must not create role',
            permissions: academic,
            scope_mode: 'classes',
          }),
        ),
      ),
    ).toBe(RLS_VIOLATION)
    expect(
      await sqlState(
        withTenant(w.db, adminCtx(w.org.a), (tx) =>
          insert(tx, 'user_permission_overrides', {
            organization_id: w.org.a,
            user_id: w.id.reader,
            permission: 'students.identity.read',
            granted: true,
          }),
        ),
      ),
    ).toBe(RLS_VIOLATION)
    await withTenant(w.db, adminCtx(w.org.a), (tx) =>
      insert(tx, 'user_permission_overrides', {
        organization_id: w.org.a,
        user_id: w.id.reader,
        permission: 'students.health.read',
        granted: false,
      }),
    )
    const denied = await loadTenantContext(w.db, w.id.reader!)
    expect(denied?.context.permissions).not.toContain('students.health.read')
    expect(
      (
        await withTenant(w.db, denied!.context, (tx) =>
          tx.query('SELECT student_id FROM student_health'),
        )
      ).rowCount,
    ).toBe(0)
  })
})
