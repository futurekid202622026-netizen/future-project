/**
 * Row-level security by role (teacher, parent, accountant, reporting) plus the
 * sign-in helpers. Raw SQL against the database: no application layer involved.
 */
import { randomBytes } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabase, findLoginCandidates, loadTenantContext, withTenant } from '../src'
import {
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

const ids = (rows: { id: string }[]) => rows.map((r) => r.id).sort()
const sorted = (...keys: string[]) => keys.map((k) => w.id[k]!).sort()

describe('M1 — a teacher only ever sees their own classes', () => {
  it('sees their own children and nobody else’s', async () => {
    expect(ids(await rowsAs(w, 't1', 'SELECT id FROM students'))).toEqual(sorted('s1'))
    expect(ids(await rowsAs(w, 't1b', 'SELECT id FROM students'))).toEqual(sorted('s2'))
    expect(ids(await rowsAs(w, 't2', 'SELECT id FROM students'))).toEqual(sorted('s3'))
    expect(await countAs(w, 't1', 'students', 'id = $1', [w.id.s2])).toBe(0)
    expect(ids(await rowsAs(w, 't1', 'SELECT id FROM classes'))).toEqual(sorted('c1'))
  })

  it('sees guardian contact rows only for children of their classes (no other parents’ phones)', async () => {
    expect(ids(await rowsAs(w, 't1', 'SELECT id FROM guardians'))).toEqual(sorted('g1', 'g1b'))
    const phones = await rowsAs<{ phone_e164: string }>(w, 't1', 'SELECT phone_e164 FROM guardians')
    expect(phones.map((p) => p.phone_e164)).not.toContain('+201000000202')
    expect(await countAs(w, 't1', 'student_guardians')).toBe(2)
  })

  it('has no access to fees, money, identity documents or other staff', async () => {
    for (const table of [
      'student_enrollment',
      'guardian_identity',
      'invoices',
      'payments',
      'payment_allocations',
      'expenses',
      'payroll_adjustments',
    ]) {
      expect(await countAs(w, 't1', table), table).toBe(0)
    }
    expect(await countAs(w, 't1', 'users')).toBe(1) // themselves
    expect(await countAs(w, 't1', 'staff_profiles')).toBe(1) // own contract only
    expect(await countAs(w, 't1', 'payroll_records')).toBe(1) // own payslip only
  })

  it('reads the health notes of children they teach and no others', async () => {
    expect(ids(await rowsAs(w, 't1', 'SELECT student_id AS id FROM student_health'))).toEqual(
      sorted('s1'),
    )
    expect(await countAs(w, 't2', 'student_health')).toBe(1) // s3, their own
  })

  it('takes attendance for their classes, corrects it, and cannot delete it', async () => {
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)
    const ctx = await w.as('t1')
    const inserted = await sqlState(
      withTenant(w.db, ctx, (tx) =>
        insert(tx, 'student_attendance', {
          organization_id: w.org.a,
          branch_id: w.id.a1,
          class_id: w.id.c1,
          student_id: w.id.s1,
          date: yesterday,
          status: 'late',
        }),
      ),
    )
    expect(inserted).toBe('')
    const corrected = await withTenant(w.db, ctx, (tx) =>
      tx.query(
        `UPDATE student_attendance SET status = 'present' WHERE student_id = $1 AND date = $2`,
        [w.id.s1, yesterday],
      ),
    )
    expect(corrected.rowCount).toBe(1)
    const deleted = await withTenant(w.db, ctx, (tx) =>
      tx.query('DELETE FROM student_attendance WHERE student_id = $1', [w.id.s1]),
    )
    expect(deleted.rowCount).toBe(0)
  })

  it('cannot record attendance for another class’s child or in another branch', async () => {
    const otherClass = await sqlState(
      withTenant(w.db, await w.as('t1'), (tx) =>
        insert(tx, 'student_attendance', {
          organization_id: w.org.a,
          branch_id: w.id.a1,
          class_id: w.id.c2,
          student_id: w.id.s2,
          date: '2020-01-05',
          status: 'absent',
        }),
      ),
    )
    expect(otherClass).toBe(RLS_VIOLATION)
    // own class, but a child who is not theirs
    const foreignChild = await sqlState(
      withTenant(w.db, await w.as('t1'), (tx) =>
        insert(tx, 'student_attendance', {
          organization_id: w.org.a,
          branch_id: w.id.a1,
          class_id: w.id.c1,
          student_id: w.id.s2,
          date: '2020-01-05',
          status: 'absent',
        }),
      ),
    )
    expect(foreignChild).toBe(RLS_VIOLATION)
  })

  it('cannot write students, guardians or health records', async () => {
    const ctx = await w.as('t1')
    expect(
      await sqlState(
        withTenant(w.db, ctx, (tx) =>
          insert(tx, 'students', {
            organization_id: w.org.a,
            branch_id: w.id.a1,
            name: 'x',
            dob: '2022-01-01',
          }),
        ),
      ),
    ).toBe(RLS_VIOLATION)
    const upd = await withTenant(w.db, ctx, (tx) =>
      tx.query(`UPDATE guardians SET phone_e164 = '+201999999999' WHERE id = $1`, [w.id.g1]),
    )
    expect(upd.rowCount).toBe(0)
    const health = await withTenant(w.db, ctx, (tx) =>
      tx.query(`UPDATE student_health SET notes_encrypted = 'v1:a:b:c' WHERE student_id = $1`, [
        w.id.s1,
      ]),
    )
    expect(health.rowCount).toBe(0)
  })

  it('evaluates and notes behavior of their own children only', async () => {
    const ctx = await w.as('t1')
    const own = await sqlState(
      withTenant(w.db, ctx, (tx) =>
        insert(tx, 'behavior_notes', {
          organization_id: w.org.a,
          branch_id: w.id.a1,
          student_id: w.id.s1,
          type: 'positive',
          description: 'ممتاز',
        }),
      ),
    )
    const other = await sqlState(
      withTenant(w.db, ctx, (tx) =>
        insert(tx, 'behavior_notes', {
          organization_id: w.org.a,
          branch_id: w.id.a1,
          student_id: w.id.s2,
          type: 'positive',
          description: 'x',
        }),
      ),
    )
    expect(own).toBe('')
    expect(other).toBe(RLS_VIOLATION)
    expect(
      ids(await rowsAs(w, 't1', 'SELECT student_id AS id FROM behavior_notes')).every(
        (v) => v === w.id.s1,
      ),
    ).toBe(true)
  })

  it('manages curriculum for their own classes and sees only meetings meant for teachers', async () => {
    const own = await sqlState(
      withTenant(w.db, await w.as('t1'), (tx) =>
        insert(tx, 'lms_lessons', {
          organization_id: w.org.a,
          branch_id: w.id.a1,
          class_id: w.id.c1,
          subject_id: w.id.sub1,
          title: 'درس جديد',
        }),
      ),
    )
    const other = await sqlState(
      withTenant(w.db, await w.as('t1b'), (tx) =>
        insert(tx, 'lms_lessons', {
          organization_id: w.org.a,
          branch_id: w.id.a1,
          class_id: w.id.c1,
          subject_id: w.id.sub1,
          title: 'x',
        }),
      ),
    )
    expect(own).toBe('')
    expect(other).toBe(RLS_VIOLATION)
    expect(ids(await rowsAs(w, 't1', 'SELECT id FROM meetings'))).toEqual(
      sorted('mtBoth', 'mtTeachers'),
    )
  })
})

describe('parents see only their own children', () => {
  it('own children, own guardian row, own link — never the co-parent', async () => {
    expect(ids(await rowsAs(w, 'p1', 'SELECT id FROM students'))).toEqual(sorted('s1'))
    expect(ids(await rowsAs(w, 'p1', 'SELECT id FROM guardians'))).toEqual(sorted('g1'))
    expect(await countAs(w, 'p1', 'student_guardians')).toBe(1)
    expect(ids(await rowsAs(w, 'p2', 'SELECT id FROM students'))).toEqual(sorted('s2'))
    expect(await countAs(w, 'p1', 'students', 'id = $1', [w.id.s2])).toBe(0)
  })

  it('reads the child’s attendance, evaluations and behavior but not fees, health, identity or money', async () => {
    expect(await countAs(w, 'p1', 'student_attendance')).toBeGreaterThanOrEqual(1)
    expect(await countAs(w, 'p1', 'evaluations')).toBe(0)
    expect(await countAs(w, 'p1', 'evaluation_scores')).toBe(0)
    expect(await countAs(w, 'p1', 'behavior_notes')).toBeGreaterThanOrEqual(1)
    for (const table of [
      'student_health',
      'student_enrollment',
      'guardian_identity',
      'invoices',
      'payments',
      'expenses',
      'payroll_records',
      'audit_logs',
    ]) {
      expect(await countAs(w, 'p1', table), table).toBe(0)
    }
    expect(await countAs(w, 'p2', 'student_attendance', 'student_id = $1', [w.id.s1])).toBe(0)
  })

  it('sees only published lessons of their child’s class, and meetings meant for parents of their branch', async () => {
    expect(ids(await rowsAs(w, 'p1', 'SELECT id FROM lms_lessons'))).toEqual(sorted('lessonPub'))
    expect(ids(await rowsAs(w, 'p2', 'SELECT id FROM lms_lessons'))).toEqual([]) // other class
    expect(ids(await rowsAs(w, 'p1', 'SELECT id FROM meetings'))).toEqual(sorted('mtBoth'))
    expect(ids(await rowsAs(w, 'p1', 'SELECT id FROM branches'))).toEqual(sorted('a1'))
  })

  it('can write nothing and delete nothing', async () => {
    const ctx = await w.as('p1')
    expect(
      await sqlState(
        withTenant(w.db, ctx, (tx) =>
          insert(tx, 'student_attendance', {
            organization_id: w.org.a,
            branch_id: w.id.a1,
            class_id: w.id.c1,
            student_id: w.id.s1,
            date: '2020-02-02',
            status: 'present',
          }),
        ),
      ),
    ).toBe(RLS_VIOLATION)
    const upd = await withTenant(w.db, ctx, (tx) =>
      tx.query(`UPDATE students SET name = 'x' WHERE id = $1`, [w.id.s1]),
    )
    const del = await withTenant(w.db, ctx, (tx) =>
      tx.query('DELETE FROM student_attendance WHERE student_id = $1', [w.id.s1]),
    )
    const delScore = await withTenant(w.db, ctx, (tx) => tx.query('DELETE FROM evaluation_scores'))
    expect([upd.rowCount, del.rowCount, delScore.rowCount]).toEqual([0, 0, 0])
  })

  it('M5 — once a guardian link ends, access to the child ends with it (and a new guardian takes over)', async () => {
    let childId = ''
    await withTenant(w.db, adminCtx(w.org.a), async (tx) => {
      childId = await insert(tx, 'students', {
        organization_id: w.org.a,
        branch_id: w.id.a1,
        class_id: w.id.c1,
        name: 'طفل الانفصال',
        dob: '2022-05-05',
      })
      await insert(tx, 'student_guardians', {
        organization_id: w.org.a,
        student_id: childId,
        guardian_id: w.id.g2,
        relation: 'father',
        is_primary: true,
      })
    })
    expect((await loadTenantContext(w.db, w.id.p2))!.context.studentIds).toContain(childId)
    expect(
      await countAs(
        { ...w, as: async () => (await loadTenantContext(w.db, w.id.p2))!.context } as World,
        'x',
        'students',
        'id = $1',
        [childId],
      ),
    ).toBe(1)

    // The manager ends the link (custody change); a new guardian row with the new phone is linked instead.
    await withTenant(w.db, await w.as('m1'), async (tx) => {
      const r = await tx.query(
        `UPDATE student_guardians SET active = false, is_primary = false, ended_at = now(), ended_reason = 'custody change' WHERE student_id = $1 AND guardian_id = $2`,
        [childId, w.id.g2],
      )
      expect(r.rowCount).toBe(1)
      const newGuardian = await insert(tx, 'guardians', {
        organization_id: w.org.a,
        name: 'الأم الجديدة',
        phone_e164: '+201000000777',
      })
      await insert(tx, 'student_guardians', {
        organization_id: w.org.a,
        student_id: childId,
        guardian_id: newGuardian,
        relation: 'mother',
        is_primary: true,
      })
    })

    const reloaded = (await loadTenantContext(w.db, w.id.p2))!.context
    expect(reloaded.studentIds).not.toContain(childId)
    expect(reloaded.studentIds).toContain(w.id.s2) // their other child is unaffected
    const visible = await withTenant(
      w.db,
      reloaded,
      async (tx) => (await tx.query('SELECT id FROM students WHERE id = $1', [childId])).rows,
    )
    expect(visible).toEqual([])
    // History is kept: the ended link is still there for staff.
    expect(
      await countAs(w, 'm1', 'student_guardians', 'student_id = $1 AND NOT active', [childId]),
    ).toBe(1)
  })
})

describe('accountant', () => {
  it('reads students, their guardians and fees of their branch, but not health, identity or attendance', async () => {
    const students = ids(await rowsAs(w, 'acc1', 'SELECT id FROM students'))
    expect(students).toEqual(expect.arrayContaining(sorted('s1', 's2')))
    expect(students).not.toContain(w.id.s3)
    expect(await countAs(w, 'acc1', 'guardians')).toBeGreaterThanOrEqual(3)
    expect(await countAs(w, 'acc1', 'student_enrollment')).toBe(1)
    for (const table of [
      'student_health',
      'guardian_identity',
      'student_attendance',
      'evaluations',
      'behavior_notes',
    ]) {
      expect(await countAs(w, 'acc1', table), table).toBe(0)
    }
  })

  it('reads the money of their branch only', async () => {
    expect(ids(await rowsAs(w, 'acc1', 'SELECT id FROM invoices'))).toEqual(sorted('inv1'))
    expect(await countAs(w, 'acc1', 'expenses', 'branch_id = $1', [w.id.a2])).toBe(0)
    expect(await countAs(w, 'acc1', 'payroll_records')).toBe(1)
  })

  it('cannot change students, classes or staff', async () => {
    const ctx = await w.as('acc1')
    expect(
      await sqlState(
        withTenant(w.db, ctx, (tx) =>
          insert(tx, 'students', {
            organization_id: w.org.a,
            branch_id: w.id.a1,
            name: 'x',
            dob: '2022-01-01',
          }),
        ),
      ),
    ).toBe(RLS_VIOLATION)
    const r = await withTenant(w.db, ctx, (tx) =>
      tx.query(`UPDATE users SET name = 'x' WHERE id = $1`, [w.id.t1]),
    )
    expect(r.rowCount).toBe(0)
  })
})

describe('files follow the rows that reference them', () => {
  const visible = async (who: string) => ids(await rowsAs(w, who, 'SELECT id FROM files'))

  it('branch manager sees their branch’s files', async () => {
    expect(await visible('m1')).toEqual(
      sorted('fPhoto', 'fReceipt', 'fIdCard', 'fLesson', 'fExpense'),
    )
    expect(await visible('m2')).toEqual([])
  })

  it('teacher: the photo of their child and lesson files — not receipts, ID cards or expense attachments', async () => {
    expect(await visible('t1')).toEqual(sorted('fPhoto', 'fLesson'))
    expect(await visible('t1b')).toEqual(sorted('fLesson').filter(() => false)) // other class, no lessons → nothing
  })

  it('accountant: receipts and expense attachments — never photos or ID cards', async () => {
    expect(await visible('acc1')).toEqual(sorted('fReceipt', 'fExpense'))
  })

  it('parent: their child’s photo and published lesson files only', async () => {
    expect(await visible('p1')).toEqual(sorted('fPhoto', 'fLesson'))
    expect(await visible('p2')).toEqual([])
  })

  it('an uploader sees their own upload before it is attached, others do not', async () => {
    let fileId = ''
    await withTenant(w.db, await w.as('t1'), async (tx) => {
      fileId = await insert(tx, 'files', {
        organization_id: w.org.a,
        branch_id: w.id.a1,
        purpose: 'lms_lesson',
        storage_key: randomBytes(16).toString('hex'),
        mime: 'application/pdf',
        size_bytes: 10,
        sha256: 'b'.repeat(64),
      })
    })
    expect(await countAs(w, 't1', 'files', 'id = $1', [fileId])).toBe(1)
    expect(await countAs(w, 't1b', 'files', 'id = $1', [fileId])).toBe(0)
    expect(await countAs(w, 'p1', 'files', 'id = $1', [fileId])).toBe(0)
  })

  it('staff cannot upload into another branch', async () => {
    const code = await sqlState(
      withTenant(w.db, await w.as('t1'), (tx) =>
        insert(tx, 'files', {
          organization_id: w.org.a,
          branch_id: w.id.a2,
          purpose: 'lms_lesson',
          storage_key: randomBytes(16).toString('hex'),
          mime: 'application/pdf',
          size_bytes: 10,
          sha256: 'b'.repeat(64),
        }),
      ),
    )
    expect(code).toBe(RLS_VIOLATION)
  })
})

describe('guardian identity and health are tightly held', () => {
  it('only admin and the branch manager read ID data', async () => {
    expect(await countAs(w, 'adminA', 'guardian_identity')).toBe(1)
    expect(await countAs(w, 'm1', 'guardian_identity')).toBe(1)
    expect(await countAs(w, 'm2', 'guardian_identity')).toBe(0)
    for (const who of ['acc1', 't1', 'p1'])
      expect(await countAs(w, who, 'guardian_identity'), who).toBe(0)
  })
})

describe('audit log and notifications', () => {
  it('anyone can append an entry about themselves; nobody can append as someone else', async () => {
    const own = await sqlState(
      withTenant(w.db, await w.as('t1'), (tx) =>
        insert(
          tx,
          'audit_logs',
          {
            organization_id: w.org.a,
            actor_user_id: w.id.t1,
            actor_role: 'teacher',
            branch_id: w.id.a1,
            action: 'student.view',
            entity: 'student',
            entity_id: w.id.s1,
          },
          false,
        ),
      ),
    )
    const forged = await sqlState(
      withTenant(w.db, await w.as('t1'), (tx) =>
        insert(
          tx,
          'audit_logs',
          {
            organization_id: w.org.a,
            actor_user_id: w.id.m1,
            action: 'student.delete',
            entity: 'student',
          },
          false,
        ),
      ),
    )
    expect(own).toBe('')
    expect(forged).toBe(RLS_VIOLATION)
    // an anonymous event (failed sign-in) has no actor
    const anonymous = await sqlState(
      withTenant(w.db, adminCtx(w.org.a), (tx) =>
        insert(
          tx,
          'audit_logs',
          { organization_id: w.org.a, action: 'login.failed', entity: 'user' },
          false,
        ),
      ),
    )
    expect(anonymous).toBe('')
  })

  it('only the super admin (all) and managers (their branch) can read it', async () => {
    await withTenant(w.db, await w.as('m2'), (tx) =>
      insert(
        tx,
        'audit_logs',
        {
          organization_id: w.org.a,
          actor_user_id: w.id.m2,
          branch_id: w.id.a2,
          action: 'x',
          entity: 'x',
        },
        false,
      ),
    )
    expect(await countAs(w, 'adminA', 'audit_logs')).toBeGreaterThanOrEqual(3)
    expect(await countAs(w, 'm1', 'audit_logs', 'branch_id = $1', [w.id.a2])).toBe(0)
    expect(await countAs(w, 'm1', 'audit_logs')).toBeGreaterThanOrEqual(1)
    for (const who of ['t1', 'acc1', 'p1']) expect(await countAs(w, who, 'audit_logs'), who).toBe(0)
  })

  it('it is append-only', async () => {
    for (const who of ['adminA', 'm1']) {
      const upd = await sqlState(
        withTenant(w.db, await w.as(who), (tx) => tx.query(`UPDATE audit_logs SET action = 'x'`)),
      )
      const del = await sqlState(
        withTenant(w.db, await w.as(who), (tx) => tx.query('DELETE FROM audit_logs')),
      )
      expect([upd, del], who).toEqual([RLS_VIOLATION, RLS_VIOLATION])
    }
  })

  it('notifications are private to their recipient', async () => {
    // Staff can send (write-only: they cannot read it back); the recipient reads it, others do not.
    await withTenant(w.db, await w.as('m1'), (tx) =>
      insert(
        tx,
        'notifications',
        {
          organization_id: w.org.a,
          user_id: w.id.p1,
          kind: 'announcement',
          payload: JSON.stringify({ t: 1 }),
        },
        false,
      ),
    )
    // A parent cannot push notifications to anyone.
    const forged = await sqlState(
      withTenant(w.db, await w.as('p1'), (tx) =>
        insert(
          tx,
          'notifications',
          { organization_id: w.org.a, user_id: w.id.p2, kind: 'x' },
          false,
        ),
      ),
    )
    expect(forged).toBe(RLS_VIOLATION)
    expect(await countAs(w, 'p1', 'notifications')).toBe(1)
    expect(await countAs(w, 'p2', 'notifications')).toBe(0)
    expect(await countAs(w, 'm1', 'notifications')).toBe(0)
  })
})

describe('reporting role (app_readonly)', () => {
  it('reads under row-level security, cannot write, and never sees credentials or storage keys', async () => {
    const readonly = createDatabase({
      connectionString: env('TEST_READONLY_DATABASE_URL'),
      applicationName: 'fk-readonly-test',
    })
    try {
      const asAdmin = adminCtx(w.org.a)
      const students = await withTenant(
        readonly,
        asAdmin,
        async (tx) => (await tx.query('SELECT count(*)::int AS n FROM students')).rows[0]!.n,
        { readOnly: true },
      )
      expect(students).toBeGreaterThanOrEqual(3)
      const write = await sqlState(
        withTenant(readonly, asAdmin, (tx) =>
          insert(tx, 'students', {
            organization_id: w.org.a,
            branch_id: w.id.a1,
            name: 'x',
            dob: '2022-01-01',
          }),
        ),
      )
      expect([RLS_VIOLATION, '25006']).toContain(write) // read-only transaction (role default) or missing privilege
      expect(
        await sqlState(
          withTenant(readonly, asAdmin, (tx) => tx.query('SELECT password_hash FROM users')),
        ),
      ).toBe(RLS_VIOLATION)
      expect(
        await sqlState(
          withTenant(readonly, asAdmin, (tx) => tx.query('SELECT storage_key FROM files')),
        ),
      ).toBe(RLS_VIOLATION)
      expect(
        await sqlState(
          withTenant(readonly, asAdmin, (tx) => tx.query('SELECT * FROM student_health')),
        ),
      ).toBe(RLS_VIOLATION)
      expect(
        await sqlState(
          withTenant(readonly, asAdmin, (tx) => tx.query('SELECT * FROM guardian_identity')),
        ),
      ).toBe(RLS_VIOLATION)
    } finally {
      await readonly.close()
    }
  })
})

describe('sign-in helpers', () => {
  it('finds exactly the matching live account by e-mail or phone, and nothing else', async () => {
    const byEmail = await findLoginCandidates(w.db, w.email('m1').toUpperCase() + ' ')
    expect(byEmail).toHaveLength(1)
    expect(byEmail[0]).toMatchObject({ id: w.id.m1, role: 'branch_manager', status: 'active' })
    // a phone number unique to this world (other worlds in the same database reuse the fixture numbers)
    const unique = '+2012' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0')
    await withTenant(w.db, adminCtx(w.org.a), (tx) =>
      tx.query('UPDATE users SET phone_e164 = $1 WHERE id = $2', [unique, w.id.p1]),
    )
    const byPhone = await findLoginCandidates(w.db, unique)
    // other test worlds in the same database reuse these phone numbers in their own organizations
    expect(byPhone.filter((c) => c.organizationId === w.org.a).map((c) => c.id)).toEqual([w.id.p1])
    expect(await findLoginCandidates(w.db, 'nobody@fk.test')).toEqual([])
    expect(await findLoginCandidates(w.db, "' OR 1=1 --")).toEqual([])
    expect(await findLoginCandidates(w.db, '')).toEqual([])
  })

  it('does not return soft-deleted accounts', async () => {
    await withTenant(w.db, adminCtx(w.org.a), (tx) =>
      tx.query(`UPDATE users SET deleted_at = now() WHERE id = $1`, [w.id.t1b]),
    )
    expect(await findLoginCandidates(w.db, w.email('t1b'))).toEqual([])
    await withTenant(w.db, adminCtx(w.org.a), (tx) =>
      tx.query(`UPDATE users SET deleted_at = NULL WHERE id = $1`, [w.id.t1b]),
    )
  })

  it('loads the full context from the database, and refuses inactive or unknown users', async () => {
    const t = (await loadTenantContext(w.db, w.id.t1))!
    expect(t.context).toMatchObject({
      orgId: w.org.a,
      role: 'teacher',
      branchIds: [w.id.a1],
      classIds: [w.id.c1],
      studentIds: [],
    })
    const p = (await loadTenantContext(w.db, w.id.p1))!
    expect(p.context).toMatchObject({
      role: 'parent',
      studentIds: [w.id.s1],
      classIds: [],
      branchIds: [],
    })
    const m = (await loadTenantContext(w.db, w.id.m1))!
    expect(m.context.branchIds).toEqual([w.id.a1])
    await withTenant(w.db, adminCtx(w.org.a), (tx) =>
      tx.query(`UPDATE users SET status = 'inactive' WHERE id = $1`, [w.id.t1b]),
    )
    expect(await loadTenantContext(w.db, w.id.t1b)).toBeNull()
    await withTenant(w.db, adminCtx(w.org.a), (tx) =>
      tx.query(`UPDATE users SET status = 'active' WHERE id = $1`, [w.id.t1b]),
    )
    expect(await loadTenantContext(w.db, '0192f1c2-7b3a-7c4d-8e5f-0a1b2c3d4e5f')).toBeNull()
  })
})

describe('ambiguous sign-in identifiers', () => {
  it('the same e-mail in two organizations yields two candidates, so the caller must refuse it', async () => {
    const shared = `shared-${Date.now()}@fk.test`
    for (const org of [w.org.a, w.org.b]) {
      await withTenant(w.db, adminCtx(org), (tx) =>
        insert(tx, 'users', {
          organization_id: org,
          role: 'teacher',
          name: 'مشترك',
          email: shared,
        }),
      )
    }
    const found = await findLoginCandidates(w.db, shared)
    expect(found.map((c) => c.organizationId).sort()).toEqual([w.org.a, w.org.b].sort())
  })
})
