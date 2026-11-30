import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { parseEnv } from 'node:util'
import { createDatabase, withTenant } from '../../../packages/db/src'
import { requireTestTargets } from '../../../packages/db/src/test-target.mjs'
import { accounts } from './helpers'

/** Adds only two acceptance invoices to the disposable browser-test database. */
export async function financeInvoicePair(studentId: string, branchId: string) {
  const apiEnv = path.resolve(import.meta.dirname, '../../api/.env.local')
  const env = {
    ...(existsSync(apiEnv) ? parseEnv(readFileSync(apiEnv, 'utf8')) : {}),
    ...process.env,
  }
  const target = requireTestTargets(env, 'e2e')
  const url = new URL(target.database)
  if (
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
    decodeURIComponent(url.pathname) !== '/futurekid_e2e'
  )
    throw new Error('Finance acceptance fixtures require the loopback futurekid_e2e database.')
  const db = createDatabase({
    connectionString: target.database,
    applicationName: 'fk-finance-browser-fixture',
    max: 1,
  })
  const tag = Date.now().toString(36)
  try {
    return await withTenant(
      db,
      {
        orgId: accounts.organizationId,
        userId: null,
        role: 'super_admin',
        branchIds: [],
        classIds: [],
        studentIds: [],
      },
      async (tx) => {
        const student = (
          await tx.query<{ branchId: string }>(
            'SELECT branch_id AS "branchId" FROM students WHERE id = $1 AND deleted_at IS NULL',
            [studentId],
          )
        ).rows[0]
        if (!student || student.branchId !== branchId)
          throw new Error(
            'Finance fixture child must belong to the current E2E organization and selected accountant branch.',
          )
        const insert = async (description: string, amount: number, due: string) =>
          (
            await tx.query<{ id: string }>(
              `INSERT INTO invoices (organization_id, branch_id, student_id, fee_type, description, amount_minor, issued_on, due_on)
        VALUES ($1,$2,$3,'tuition',$4,$5,'2026-10-01',$6) RETURNING id`,
              [accounts.organizationId, branchId, studentId, description, amount, due],
            )
          ).rows[0]!.id
        const olderDescription = `قبول الفاتورة الأقدم ${tag}`
        const selectedDescription = `قبول التحصيل المختار ${tag}`
        const olderId = await insert(olderDescription, 30_000, '2026-10-01')
        const selectedId = await insert(selectedDescription, 50_000, '2026-10-09')
        return { olderId, selectedId, olderDescription, selectedDescription }
      },
    )
  } finally {
    await db.close()
  }
}
