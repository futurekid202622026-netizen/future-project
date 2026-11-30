import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { loadTenantContext, withTenant, type TenantContext } from '../src'
import { adminCtx, buildWorld, insert, sqlState, type World } from './world'

let w: World
let scanner: TenantContext
beforeAll(async () => {
  w = await buildWorld()
  await withTenant(w.db, adminCtx(w.org.a), async (tx) => {
    const role = await insert(tx, 'organization_roles', {
      organization_id: w.org.a,
      name: 'Scoped scan only',
      scope_mode: 'classes',
      permissions: ['dashboard', 'attendance', 'attendance.scan', 'classes', 'classes.read'],
    })
    const user = await insert(tx, 'users', {
      organization_id: w.org.a,
      role: 'custom_staff',
      custom_role_id: role,
      name: 'Scanner',
      email: w.email('scanner'),
    })
    w.id.scanner = user
    w.id.scanRole = role
    await insert(tx, 'user_branches', {
      organization_id: w.org.a,
      user_id: user,
      branch_id: w.id.a1,
    })
    await tx.query(
      `INSERT INTO user_class_scopes (organization_id,user_id,branch_id,class_id) VALUES ($1,$2,$3,$4)`,
      [w.org.a, user, w.id.a1, w.id.c1],
    )
  })
  scanner = (await loadTenantContext(w.db, w.id.scanner!))!.context
})
afterAll(async () => w.close())

describe('attendance identity privacy in SQL', () => {
  it('scan-only gets scoped minimal identity but no student profiles, private sections or card writes', async () => {
    await withTenant(w.db, scanner, async (tx) => {
      const identities = (await tx.query(`SELECT * FROM app.attendance_students()`)).rows
      expect(identities.map((row) => row.studentId)).toEqual([w.id.s1])
      expect(Object.keys(identities[0]!).sort()).toEqual(
        [
          'studentId',
          'studentName',
          'branchId',
          'classId',
          'className',
          'status',
          'deletedAt',
        ].sort(),
      )
      expect((await tx.query('SELECT * FROM students')).rows).toEqual([])
      expect((await tx.query('SELECT * FROM student_health')).rows).toEqual([])
      expect((await tx.query('SELECT * FROM payments')).rows).toEqual([])
    })
    expect(
      await sqlState(
        withTenant(w.db, scanner, (tx) =>
          tx.query(`UPDATE attendance_student_identities SET name='Changed' WHERE id=$1`, [
            w.id.s1,
          ]),
        ),
      ),
    ).toBe('')
    const state = await sqlState(
      withTenant(w.db, scanner, (tx) =>
        tx.query(
          `INSERT INTO student_attendance_cards (organization_id,student_id,token_hash) VALUES ($1,$2,$3)`,
          [w.org.a, w.id.s1, 'a'.repeat(64)],
        ),
      ),
    )
    expect(state).toBe('42501')
  })
  it('student renames and status changes update minimal identity in the same transaction', async () => {
    await withTenant(w.db, adminCtx(w.org.a), async (tx) => {
      await tx.query(`UPDATE students SET name='اسم حضور جديد', status='inactive' WHERE id=$1`, [
        w.id.s1,
      ])
      expect(
        (
          await tx.query(`SELECT name,status FROM attendance_student_identities WHERE id=$1`, [
            w.id.s1,
          ])
        ).rows[0],
      ).toEqual({ name: 'اسم حضور جديد', status: 'inactive' })
      await tx.query(`UPDATE students SET name='يوسف محمد', status='active' WHERE id=$1`, [w.id.s1])
    })
    await withTenant(w.db, scanner, async (tx) =>
      expect(
        (await tx.query(`SELECT "studentName" FROM app.attendance_students()`)).rows[0]
          ?.studentName,
      ).toBe('يوسف محمد'),
    )
  })
  it('historical teacher reports retain moved student identity but cards obey the current class scope', async () => {
    const teacher = await w.as('t1')
    await withTenant(w.db, adminCtx(w.org.a), async (tx) => {
      await tx.query(
        `INSERT INTO student_attendance (organization_id,branch_id,class_id,student_id,date,status) VALUES ($1,$2,$3,$4,'2026-01-20','present') ON CONFLICT DO NOTHING`,
        [w.org.a, w.id.a1, w.id.c1, w.id.s1],
      )
      await tx.query(
        `INSERT INTO student_attendance_cards (organization_id,student_id,token_hash) VALUES ($1,$2,$3)`,
        [w.org.a, w.id.s1, 'b'.repeat(64)],
      )
      await tx.query('UPDATE students SET class_id=$1 WHERE id=$2', [w.id.c2, w.id.s1])
    })
    await withTenant(w.db, teacher, async (tx) => {
      expect(
        (await tx.query(`SELECT "studentId" FROM app.attendance_students()`)).rows,
      ).toContainEqual({ studentId: w.id.s1 })
      expect((await tx.query('SELECT * FROM student_attendance_cards')).rows).toEqual([])
      expect((await tx.query('SELECT * FROM students WHERE id=$1', [w.id.s1])).rows).toEqual([])
    })
    await withTenant(w.db, adminCtx(w.org.a), (tx) =>
      tx.query('UPDATE students SET class_id=$1 WHERE id=$2', [w.id.c1, w.id.s1]),
    )
  })
  it('role revocation bounds a stale scanner context at the database', async () => {
    await withTenant(w.db, adminCtx(w.org.a), (tx) =>
      tx.query(
        `UPDATE organization_roles SET permissions=array_remove(permissions,'attendance.scan') WHERE id=$1`,
        [w.id.scanRole],
      ),
    )
    await withTenant(w.db, scanner, async (tx) => {
      expect((await tx.query(`SELECT * FROM app.attendance_students()`)).rows).toEqual([])
      expect((await tx.query('SELECT * FROM student_attendance_cards')).rows).toEqual([])
    })
  })
})
