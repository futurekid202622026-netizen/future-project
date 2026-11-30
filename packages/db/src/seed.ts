/* eslint-disable no-console -- command-line tool */
/**
 * Local demo data (APP_ENV=local only): one organization, three branches, staff,
 * classes, children with guardians, two weeks of attendance and some money.
 * No passwords are created: accounts are activated through the one-time link
 * flow (Phase 3). Never runs against staging or production.
 *
 *   pnpm db:seed            (60 children)
 *   SEED_STUDENTS=300 pnpm db:seed
 */
import { createDatabase } from './database'
import { demoStudentIdentity, MAX_DEMO_STUDENTS } from './demo-student'
import { provisionOrganization } from './provision'
import { withTenant, type TenantContext, type TenantTx } from './tenant'

const BRANCHES = ['فرع المعادي', 'فرع التجمع الخامس', 'فرع مدينة نصر']

async function id(tx: TenantTx, sql: string, values: unknown[]): Promise<string> {
  const result = await tx.query<{ id: string }>(sql, values)
  return result.rows[0]!.id
}

async function main() {
  if (process.env.APP_ENV !== 'local') {
    console.error('Refusing to seed: APP_ENV must be "local".')
    process.exit(2)
  }
  const appUrl = process.env.DATABASE_URL
  const ownerUrl = process.env.MIGRATION_DATABASE_URL
  if (!appUrl || !ownerUrl) {
    console.error('DATABASE_URL and MIGRATION_DATABASE_URL are required (run `pnpm setup:local`).')
    process.exit(2)
  }
  const students = Math.min(Math.max(Number(process.env.SEED_STUDENTS ?? 60), 3), MAX_DEMO_STUDENTS)
  const db = createDatabase({ connectionString: appUrl, applicationName: 'fk-seed', max: 2 })

  let orgId: string
  try {
    orgId = (
      await provisionOrganization(ownerUrl, { name: 'أكاديمية فيوتشر كيد', slug: 'future-kid' })
    ).organizationId
  } catch (err) {
    if ((err as { code?: string }).code === '23505') {
      console.error(
        'Already seeded (organization "future-kid" exists). Run `pnpm db:reset && pnpm db:migrate` first.',
      )
      process.exit(1)
    }
    throw err
  }
  const admin: TenantContext = {
    orgId,
    userId: null,
    role: 'super_admin',
    branchIds: [],
    classIds: [],
    studentIds: [],
  }

  await withTenant(db, admin, async (tx) => {
    const branchIds: string[] = []
    for (const name of BRANCHES) {
      branchIds.push(
        await id(
          tx,
          'INSERT INTO branches (organization_id, name, capacity) VALUES ($1, $2, 150) RETURNING id',
          [orgId, name],
        ),
      )
    }
    await tx.query(
      `INSERT INTO users (organization_id, role, name, email, must_change_password)
       VALUES ($1, 'super_admin', 'مدير النظام', 'admin@futurekid.local', true)`,
      [orgId],
    )

    const classIds: { id: string; branchId: string }[] = []
    for (const [b, branchId] of branchIds.entries()) {
      const manager = await id(
        tx,
        `INSERT INTO users (organization_id, role, name, email, phone_e164, must_change_password)
         VALUES ($1, 'branch_manager', $2, $3, $4, true) RETURNING id`,
        [orgId, `مدير ${BRANCHES[b]}`, `manager${b + 1}@futurekid.local`, `+2010000010${b}0`],
      )
      await tx.query(
        'INSERT INTO user_branches (organization_id, user_id, branch_id) VALUES ($1, $2, $3)',
        [orgId, manager, branchId],
      )
      const accountant = await id(
        tx,
        `INSERT INTO users (organization_id, role, name, email, must_change_password)
         VALUES ($1, 'accountant', $2, $3, true) RETURNING id`,
        [orgId, `محاسب ${BRANCHES[b]}`, `accountant${b + 1}@futurekid.local`],
      )
      await tx.query(
        'INSERT INTO user_branches (organization_id, user_id, branch_id) VALUES ($1, $2, $3)',
        [orgId, accountant, branchId],
      )
      for (const level of ['KG1', 'KG2']) {
        const classId = await id(
          tx,
          'INSERT INTO classes (organization_id, branch_id, name) VALUES ($1, $2, $3) RETURNING id',
          [orgId, branchId, level],
        )
        classIds.push({ id: classId, branchId })
        const teacher = await id(
          tx,
          `INSERT INTO users (organization_id, role, name, email, must_change_password)
           VALUES ($1, 'teacher', $2, $3, true) RETURNING id`,
          [
            orgId,
            `معلمة ${level} ${BRANCHES[b]}`,
            `teacher${b + 1}${level.toLowerCase()}@futurekid.local`,
          ],
        )
        await tx.query(
          'INSERT INTO user_branches (organization_id, user_id, branch_id) VALUES ($1, $2, $3)',
          [orgId, teacher, branchId],
        )
        await tx.query(
          'INSERT INTO class_teachers (organization_id, class_id, user_id) VALUES ($1, $2, $3)',
          [orgId, classId, teacher],
        )
      }
    }

    const today = new Date()
    for (let n = 0; n < students; n++) {
      const cls = classIds[n % classIds.length]!
      const { name, guardianName, gender } = demoStudentIdentity(n)
      const studentId = await id(
        tx,
        `INSERT INTO students (organization_id, branch_id, class_id, name, dob, gender)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [orgId, cls.branchId, cls.id, name, `202${1 + (n % 3)}-0${1 + (n % 9)}-1${n % 9}`, gender],
      )
      const guardian = await id(
        tx,
        'INSERT INTO guardians (organization_id, name, phone_e164) VALUES ($1, $2, $3) RETURNING id',
        [orgId, guardianName, `+2011${String(10_000_000 + n).padStart(8, '0')}`],
      )
      await tx.query(
        `INSERT INTO student_guardians (organization_id, student_id, guardian_id, relation, is_primary)
         VALUES ($1, $2, $3, 'father', true)`,
        [orgId, studentId, guardian],
      )
      await tx.query(
        'INSERT INTO student_enrollment (organization_id, student_id, fee_cycle, monthly_fee_minor) VALUES ($1, $2, $3, $4)',
        [orgId, studentId, 'monthly', 150_000 + (n % 4) * 25_000],
      )
      const invoice = await id(
        tx,
        `INSERT INTO invoices (organization_id, branch_id, student_id, fee_type, amount_minor, due_on)
         VALUES ($1, $2, $3, 'tuition', $4, current_date + 5) RETURNING id`,
        [orgId, cls.branchId, studentId, 150_000 + (n % 4) * 25_000],
      )
      if (n % 3 !== 0) {
        const payment = await id(
          tx,
          `INSERT INTO payments (organization_id, branch_id, student_id, income_type, method, amount_minor)
           VALUES ($1, $2, $3, 'tuition', $4, $5) RETURNING id`,
          [orgId, cls.branchId, studentId, n % 2 ? 'cash' : 'transfer', 150_000 + (n % 4) * 25_000],
        )
        await tx.query(
          'INSERT INTO payment_allocations (organization_id, payment_id, invoice_id, amount_minor) VALUES ($1, $2, $3, $4)',
          [orgId, payment, invoice, 150_000 + (n % 4) * 25_000],
        )
      }
      for (let d = 0; d < 14; d++) {
        const day = new Date(today.getTime() - d * 86_400_000)
        if (day.getUTCDay() === 5 || day.getUTCDay() === 6) continue // Friday, Saturday
        await tx.query(
          `INSERT INTO student_attendance (organization_id, branch_id, class_id, student_id, date, status)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            orgId,
            cls.branchId,
            cls.id,
            studentId,
            day.toISOString().slice(0, 10),
            (n + d) % 11 === 0 ? 'absent' : (n + d) % 7 === 0 ? 'late' : 'present',
          ],
        )
      }
    }
  })

  console.log(
    `Seeded organization "future-kid": ${BRANCHES.length} branches, ${students} children.`,
  )
  console.log('Accounts have no password yet (activation arrives with Phase 3).')
  await db.close()
}

main().catch((err) => {
  console.error((err as Error).message)
  process.exit(1)
})
