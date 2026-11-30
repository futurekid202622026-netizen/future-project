/* eslint-disable no-restricted-syntax -- test fixture helpers: SQL text is assembled from literal column names written in this file, never from input */
import { randomBytes } from 'node:crypto'
import {
  createDatabase,
  loadTenantContext,
  provisionOrganization,
  withTenant,
  type Database,
  type TenantContext,
  type TenantTx,
} from '../src'

export type Role = TenantContext['role']

export function env(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`${name} is not set (run \`pnpm setup:local\`)`)
  return value
}

/** Tables whose primary key is not a single "id" column. */
const NO_ID = new Set([
  'staff_profiles',
  'class_teachers',
  'user_branches',
  'guardian_identity',
  'student_health',
  'student_enrollment',
  'student_guardians',
  'evaluation_scores',
  'transport_route_students',
  'user_permission_overrides',
])

/** Insert one row from a plain object; returns the new id ('' for tables without one). Column names are literals in this file. */
export async function insert(
  tx: TenantTx,
  table: string,
  row: Record<string, unknown>,
  /** RETURNING needs SELECT visibility of the new row: turn it off for write-only tables (audit_logs, others' notifications). */
  returning = true,
): Promise<string> {
  const columns = Object.keys(row)
  const returningSql = NO_ID.has(table) || !returning ? '' : ' RETURNING id'
  const result = await tx.query<{ id: string }>(
    `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')})${returningSql}`,
    columns.map((c) => row[c]),
  )
  return result.rows[0]?.id ?? ''
}

export const adminCtx = (orgId: string): TenantContext => ({
  orgId,
  userId: null,
  role: 'super_admin',
  branchIds: [],
  classIds: [],
  studentIds: [],
})

export type World = {
  db: Database
  ownerUrl: string
  org: { a: string; b: string }
  id: Record<string, string>
  /** E-mail of a staff user key (unique per world, so several worlds can share one database). */
  email: (key: string) => string
  /** Context of a user as resolved from the database (what the API would use). */
  as: (key: string) => Promise<TenantContext>
  close: () => Promise<void>
}

/** Two organizations; organization A has two branches with staff, classes, children, parents, money. */
export async function buildWorld(): Promise<World> {
  const ownerUrl = env('TEST_MIGRATION_DATABASE_URL')
  const db = createDatabase({
    connectionString: env('TEST_DATABASE_URL'),
    applicationName: 'fk-db-test',
    max: 8,
  })
  const a = (
    await provisionOrganization(ownerUrl, {
      name: 'Future Kid',
      slug: `fk-a-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    })
  ).organizationId
  const b = (
    await provisionOrganization(ownerUrl, {
      name: 'Other Nursery',
      slug: `fk-b-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    })
  ).organizationId
  const id: Record<string, string> = {}
  const tag = randomBytes(3).toString('hex')
  const email = (key: string) => `${key}-${tag}@fk.test`

  await withTenant(db, adminCtx(a), async (tx) => {
    const day = (await tx.query<{ day: string }>('SELECT app.organization_today()::text AS day'))
      .rows[0]!.day
    const today = () => day
    const org = a
    // Branches
    id.a1 = await insert(tx, 'branches', {
      organization_id: org,
      name: 'فرع المعادي',
      capacity: 120,
    })
    id.a2 = await insert(tx, 'branches', { organization_id: org, name: 'فرع التجمع', capacity: 80 })

    // Staff and parents
    const user = (key: string, role: Role, name: string, phone: string) =>
      insert(tx, 'users', {
        organization_id: org,
        role,
        name,
        email: role === 'parent' ? null : email(key),
        phone_e164: phone,
      }).then((value) => (id[key] = value))
    await user('admin', 'super_admin', 'مدير النظام', '+201000000100')
    await user('m1', 'branch_manager', 'مدير المعادي', '+201000000101')
    await user('m2', 'branch_manager', 'مدير التجمع', '+201000000102')
    await user('acc1', 'accountant', 'محاسب المعادي', '+201000000103')
    await user('t1', 'teacher', 'المعلمة سارة', '+201000000104')
    await user('t1b', 'teacher', 'المعلمة منى', '+201000000105')
    await user('t2', 'teacher', 'المعلمة هالة', '+201000000106')
    await user('p1', 'parent', 'محمد العتيبي', '+201000000201')
    await user('p2', 'parent', 'أحمد علي', '+201000000202')
    await user('p3', 'parent', 'خالد حسن', '+201000000203')
    for (const [u, br] of [
      ['m1', 'a1'],
      ['acc1', 'a1'],
      ['t1', 'a1'],
      ['t1b', 'a1'],
      ['m2', 'a2'],
      ['t2', 'a2'],
    ] as const) {
      await insert(tx, 'user_branches', { organization_id: org, user_id: id[u], branch_id: id[br] })
    }
    await insert(tx, 'staff_profiles', {
      organization_id: org,
      user_id: id.t1,
      base_salary_minor: 600000,
    })

    // Classes
    id.c1 = await insert(tx, 'classes', { organization_id: org, branch_id: id.a1, name: 'KG1' })
    id.c2 = await insert(tx, 'classes', { organization_id: org, branch_id: id.a1, name: 'KG2' })
    id.c3 = await insert(tx, 'classes', { organization_id: org, branch_id: id.a2, name: 'KG1' })
    for (const [c, t] of [
      ['c1', 't1'],
      ['c2', 't1b'],
      ['c3', 't2'],
    ] as const) {
      await insert(tx, 'class_teachers', { organization_id: org, class_id: id[c], user_id: id[t] })
    }

    // Children
    const student = async (key: string, name: string, branch: string, cls: string) =>
      (id[key] = await insert(tx, 'students', {
        organization_id: org,
        branch_id: id[branch],
        class_id: id[cls],
        name,
        dob: '2022-03-01',
        gender: 'boy',
      }))
    await student('s1', 'يوسف محمد', 'a1', 'c1')
    await student('s2', 'ليلى أحمد', 'a1', 'c2')
    await student('s3', 'عمر خالد', 'a2', 'c3')

    // Guardians (g1/g2 have portal logins; g1b is the other parent of s1)
    const guardian = async (key: string, name: string, phone: string, userKey?: string) =>
      (id[key] = await insert(tx, 'guardians', {
        organization_id: org,
        name,
        phone_e164: phone,
        user_id: userKey ? id[userKey] : null,
      }))
    await guardian('g1', 'محمد العتيبي', '+201000000201', 'p1')
    await guardian('g1b', 'منى السيد', '+201000000211')
    await guardian('g2', 'أحمد علي', '+201000000202', 'p2')
    await guardian('g3', 'خالد حسن', '+201000000203', 'p3')
    const link = (s: string, g: string, relation: string, primary: boolean) =>
      insert(tx, 'student_guardians', {
        organization_id: org,
        student_id: id[s],
        guardian_id: id[g],
        relation,
        is_primary: primary,
      })
    await link('s1', 'g1', 'father', true)
    await link('s1', 'g1b', 'mother', false)
    await link('s2', 'g2', 'father', true)
    await link('s3', 'g3', 'father', true)

    // Files and the rows that reference them
    const file = async (key: string, branch: string, purpose: string) =>
      (id[key] = await insert(tx, 'files', {
        organization_id: org,
        branch_id: id[branch],
        purpose,
        storage_key: randomBytes(16).toString('hex'),
        mime: 'image/png',
        size_bytes: 1024,
        sha256: 'a'.repeat(64),
      }))
    await file('fPhoto', 'a1', 'student_photo')
    await file('fReceipt', 'a1', 'payment_receipt')
    await file('fIdCard', 'a1', 'guardian_id')
    await file('fLesson', 'a1', 'lms_lesson')
    await file('fExpense', 'a1', 'expense_attachment')
    await tx.query('UPDATE students SET photo_file_id = $1 WHERE id = $2', [id.fPhoto, id.s1])
    await insert(tx, 'guardian_identity', {
      organization_id: org,
      guardian_id: id.g1,
      national_id_encrypted: 'v1:aXY:dGFn:Y2lwaGVy',
      id_front_file_id: id.fIdCard,
    })
    await insert(tx, 'student_health', {
      organization_id: org,
      student_id: id.s1,
      allergies_encrypted: 'v1:aXY:dGFn:Y2lwaGVy',
    })
    await insert(tx, 'student_health', {
      organization_id: org,
      student_id: id.s3,
      allergies_encrypted: 'v1:aXY:dGFn:Y2lwaGVy',
    })
    await insert(tx, 'student_enrollment', {
      organization_id: org,
      student_id: id.s1,
      monthly_fee_minor: 150000,
      payment_receipt_file_id: id.fReceipt,
    })
    await insert(tx, 'pickup_authorizations', {
      organization_id: org,
      student_id: id.s1,
      name: 'العم سامي',
      relation: 'عم',
    })

    // Daily activity
    for (const [s, c, br] of [
      ['s1', 'c1', 'a1'],
      ['s2', 'c2', 'a1'],
      ['s3', 'c3', 'a2'],
    ] as const) {
      await insert(tx, 'student_attendance', {
        organization_id: org,
        branch_id: id[br],
        class_id: id[c],
        student_id: id[s],
        date: today(),
        status: 'present',
      })
    }
    await insert(tx, 'staff_attendance', {
      organization_id: org,
      branch_id: id.a1,
      user_id: id.t1,
      date: today(),
      status: 'present',
    })
    id.ev1 = await insert(tx, 'evaluations', {
      organization_id: org,
      branch_id: id.a1,
      student_id: id.s1,
      period_month: today().slice(0, 8) + '01',
    })
    await tx.query(
      `INSERT INTO evaluation_scores (organization_id, evaluation_id, criterion, score) VALUES ($1, $2, 'اللغة', 4)`,
      [org, id.ev1],
    )
    await insert(tx, 'behavior_notes', {
      organization_id: org,
      branch_id: id.a1,
      student_id: id.s1,
      type: 'positive',
      description: 'ساعد زميله',
    })

    // Curriculum, meetings, transport
    id.sub1 = await insert(tx, 'lms_subjects', {
      organization_id: org,
      branch_id: id.a1,
      class_id: id.c1,
      name: 'لغة عربية',
    })
    id.lessonPub = await insert(tx, 'lms_lessons', {
      organization_id: org,
      branch_id: id.a1,
      class_id: id.c1,
      subject_id: id.sub1,
      title: 'حرف الألف',
      published: true,
      pdf_file_id: id.fLesson,
    })
    id.lessonDraft = await insert(tx, 'lms_lessons', {
      organization_id: org,
      branch_id: id.a1,
      class_id: id.c1,
      subject_id: id.sub1,
      title: 'حرف الباء',
      published: false,
    })
    id.mtBoth = await insert(tx, 'meetings', {
      organization_id: org,
      branch_id: id.a1,
      title: 'اجتماع عام',
      audience: 'both',
      starts_at: new Date(Date.now() + 86_400_000),
    })
    id.mtTeachers = await insert(tx, 'meetings', {
      organization_id: org,
      branch_id: id.a1,
      title: 'اجتماع المعلمات',
      audience: 'teachers',
      starts_at: new Date(Date.now() + 86_400_000),
    })
    id.mtOther = await insert(tx, 'meetings', {
      organization_id: org,
      branch_id: id.a2,
      title: 'اجتماع التجمع',
      audience: 'both',
      starts_at: new Date(Date.now() + 86_400_000),
    })
    id.route1 = await insert(tx, 'transport_routes', {
      organization_id: org,
      branch_id: id.a1,
      name: 'خط 1',
    })
    await tx.query(
      'INSERT INTO transport_route_students (organization_id, route_id, student_id) VALUES ($1, $2, $3)',
      [org, id.route1, id.s1],
    )

    // Money
    const invoice = (key: string, s: string, br: string, amount: number) =>
      insert(tx, 'invoices', {
        organization_id: org,
        branch_id: id[br],
        student_id: id[s],
        fee_type: 'tuition',
        amount_minor: amount,
        due_on: today(),
      }).then((v) => (id[key] = v))
    await invoice('inv1', 's1', 'a1', 150000)
    await invoice('inv3', 's3', 'a2', 120000)
    id.pay1 = await insert(tx, 'payments', {
      organization_id: org,
      branch_id: id.a1,
      student_id: id.s1,
      income_type: 'tuition',
      amount_minor: 100000,
    })
    id.pay3 = await insert(tx, 'payments', {
      organization_id: org,
      branch_id: id.a2,
      student_id: id.s3,
      income_type: 'tuition',
      amount_minor: 120000,
    })
    await insert(tx, 'payment_allocations', {
      organization_id: org,
      payment_id: id.pay1,
      invoice_id: id.inv1,
      amount_minor: 100000,
    })
    id.exp1 = await insert(tx, 'expenses', {
      organization_id: org,
      branch_id: id.a1,
      category: 'supplies',
      amount_minor: 25000,
      attachment_file_id: id.fExpense,
    })
    id.exp2 = await insert(tx, 'expenses', {
      organization_id: org,
      branch_id: id.a2,
      category: 'rent',
      amount_minor: 800000,
    })
    id.payroll1 = await insert(tx, 'payroll_records', {
      organization_id: org,
      branch_id: id.a1,
      user_id: id.t1,
      month: today().slice(0, 8) + '01',
      base_salary_minor: 600000,
    })
  })

  // A second organization that must stay invisible to everyone in the first.
  await withTenant(db, adminCtx(b), async (tx) => {
    id.bBranch = await insert(tx, 'branches', { organization_id: b, name: 'فرع آخر' })
    id.bAdmin = await insert(tx, 'users', {
      organization_id: b,
      role: 'super_admin',
      name: 'مدير آخر',
      email: `b-admin-${tag}@other.test`,
    })
    id.bClass = await insert(tx, 'classes', {
      organization_id: b,
      branch_id: id.bBranch,
      name: 'KG1',
    })
    id.bStudent = await insert(tx, 'students', {
      organization_id: b,
      branch_id: id.bBranch,
      class_id: id.bClass,
      name: 'طالب آخر',
      dob: '2022-01-01',
    })
  })

  // Shared meetings represent a pre-existing baseline, as on a migrated preview.
  // Consume only their seed outbox events; feature tests create their own live events.
  const baselineOwner = createDatabase({ connectionString: ownerUrl, max: 1 })
  try {
    await withTenant(baselineOwner, adminCtx(a), (tx) =>
      tx.query(
        "UPDATE notification_events SET dispatched_at=now() WHERE organization_id=$1 AND kind LIKE 'meeting_%' AND entity_id=ANY($2::uuid[])",
        [a, [id.mtBoth, id.mtTeachers, id.mtOther]],
      ),
    )
  } finally {
    await baselineOwner.close()
  }

  const cache = new Map<string, TenantContext>()
  return {
    db,
    ownerUrl,
    org: { a, b },
    id,
    email,
    as: async (key) => {
      if (key === 'adminA') return adminCtx(a)
      let ctx = cache.get(key)
      if (!ctx) {
        const loaded = await loadTenantContext(db, id[key]!)
        if (!loaded) throw new Error(`cannot load context of ${key}`)
        ctx = loaded.context
        cache.set(key, ctx)
      }
      return ctx
    },
    close: () => db.close(),
  }
}

/** Runs one statement as a user and returns the rows (errors propagate). */
export async function rowsAs<R extends Record<string, unknown>>(
  world: World,
  who: string,
  sql: string,
  values: unknown[] = [],
): Promise<R[]> {
  return withTenant(
    world.db,
    await world.as(who),
    async (tx) => (await tx.query<R>(sql, values)).rows,
  )
}

export async function countAs(
  world: World,
  who: string,
  table: string,
  where = 'true',
  values: unknown[] = [],
) {
  const rows = await rowsAs<{ n: string }>(
    world,
    who,
    `SELECT count(*) AS n FROM ${table} WHERE ${where}`,
    values,
  )
  return Number(rows[0]!.n)
}

/** The SQLSTATE of a rejected promise ('' if it resolved). */
export async function sqlState(promise: Promise<unknown>): Promise<string> {
  try {
    await promise
    return ''
  } catch (err) {
    return (err as { code?: string }).code ?? `no-code:${(err as Error).message}`
  }
}

export const RLS_VIOLATION = '42501' // new row violates row-level security policy / permission denied
export const APPEND_ONLY = '23001' // restrict_violation (our trigger)
export const CHECK_VIOLATION = '23514'
export const FK_VIOLATION = '23503'
export const UNIQUE_VIOLATION = '23505'
