import { withTenant } from '@fk/db'
import { canOperation, canResource, dashboardQuerySchema } from '@fk/shared'
import { Router } from 'express'
import { assertBranchAccess, getAuth, requireRole } from '../auth/middleware'
import { inputOf, oneOrNotFound, orNull, SQL_TODAY } from '../http/kit'
import { validate } from '../http/validate'
import type { ModuleDeps } from './deps'
import { FINANCE_SUMMARY_SQL } from './finance'

const TODAY_SQL = `SELECT ${SQL_TODAY} AS today, date_trunc('month', ${SQL_TODAY}::timestamp)::date AS "monthStart"`

const COUNTS = `SELECT
  CASE WHEN $2::boolean THEN (SELECT count(*) FROM students s WHERE s.status = 'active' AND s.deleted_at IS NULL
      AND ($1::uuid IS NULL OR s.branch_id = $1))::int ELSE 0 END AS "activeStudents",
  CASE WHEN $3::boolean THEN (SELECT count(*) FROM users u WHERE u.role = 'teacher' AND u.status = 'active' AND u.deleted_at IS NULL
      AND (NOT EXISTS (SELECT 1 FROM staff_nursery_assignment_markers m WHERE m.user_id = u.id)
        OR EXISTS (SELECT 1 FROM user_branches ub WHERE ub.user_id = u.id
          AND app.staff_nursery_user_in_branch(u.id, ub.branch_id)))
      AND ($1::uuid IS NULL OR EXISTS (SELECT 1 FROM user_branches ub WHERE ub.user_id = u.id AND ub.branch_id = $1
        AND (NOT EXISTS (SELECT 1 FROM staff_nursery_assignment_markers m WHERE m.user_id = u.id)
          OR app.staff_nursery_user_in_branch(u.id, ub.branch_id)))))::int ELSE 0 END AS "activeTeachers",
  CASE WHEN $4::boolean THEN (SELECT count(*) FROM classes c WHERE c.status = 'active' AND c.deleted_at IS NULL
      AND ($1::uuid IS NULL OR c.branch_id = $1))::int ELSE 0 END AS "activeClasses"`

const TODAY_ATTENDANCE = `SELECT
  count(*) FILTER (WHERE a.status = 'present')::int AS present,
  count(*) FILTER (WHERE a.status = 'absent')::int AS absent,
  count(*) FILTER (WHERE a.status = 'late')::int AS late
  FROM student_attendance a JOIN attendance_student_identities s ON s.id = a.student_id
 WHERE a.date = $2::date AND s.status = 'active' AND ($1::uuid IS NULL OR a.branch_id = $1)`

const TREND = `SELECT d::date AS date,
       count(a.id) FILTER (WHERE a.status = 'present')::int AS present,
       count(a.id) FILTER (WHERE a.status = 'absent')::int AS absent,
       count(a.id) FILTER (WHERE a.status = 'late')::int AS late
  FROM generate_series($2::date - 6, $2::date, interval '1 day') d
  LEFT JOIN student_attendance a ON a.date = d::date AND ($1::uuid IS NULL OR a.branch_id = $1)
 GROUP BY d ORDER BY d`

const FINANCE_COUNTS = `SELECT
  CASE WHEN $2::boolean THEN (SELECT count(*) FROM invoice_balances b WHERE b.overdue AND ($1::uuid IS NULL OR b.branch_id = $1))::int ELSE 0 END AS "overdueInvoices",
  CASE WHEN $3::boolean THEN (SELECT count(*) FROM payroll_statements p
    WHERE (p.status = 'draft' OR p.paid_minor < p.net_minor) AND ($1::uuid IS NULL OR p.branch_id = $1))::int ELSE 0 END AS "pendingPayroll"`

const RECENT = `SELECT s.id, s.name, c.name AS "className", s.created_at AS "createdAt"
  FROM students s LEFT JOIN classes c ON c.id = s.class_id
 WHERE s.status = 'active' AND s.deleted_at IS NULL AND ($1::uuid IS NULL OR s.branch_id = $1)
 ORDER BY s.created_at DESC, s.id DESC LIMIT 6`

const query = { query: dashboardQuerySchema }

type Alert = { type: 'danger' | 'warning' | 'info'; code: string; count: number; href: string }

export function dashboardRouter({ db }: ModuleDeps): Router {
  const router = Router()

  // Every number is computed under the caller's own row-level security, so it can only describe what they may see.
  router.get(
    '/overview',
    requireRole('super_admin', 'branch_manager', 'teacher', 'accountant', 'custom_staff'),
    validate(query),
    async (_req, res) => {
      const { query: input } = inputOf(res, query)
      const auth = getAuth(res)
      if (input.branchId) assertBranchAccess(auth, input.branchId)
      const branch = orNull(input.branchId)
      const canViewStudents = canResource(auth.user.role, auth.permissions, 'students', 'read')
      const canViewAttendance = canResource(auth.user.role, auth.permissions, 'attendance', 'read')
      const canViewClasses = canResource(auth.user.role, auth.permissions, 'classes', 'read')
      const canViewTeachers =
        auth.permissions.includes('teachers') &&
        (auth.user.role !== 'custom_staff' ||
          canOperation(auth.user.role, auth.permissions, 'teachers.read'))
      const canViewPayroll = canResource(auth.user.role, auth.permissions, 'payroll', 'read')
      const canViewFinance =
        auth.permissions.includes('finance') &&
        auth.user.role !== 'teacher' &&
        (auth.user.role !== 'custom_staff' ||
          canOperation(auth.user.role, auth.permissions, 'finance.read'))

      const result = await withTenant(
        db,
        auth.context,
        async (tx) => {
          const { today, monthStart } = oneOrNotFound(
            (await tx.query<{ today: string; monthStart: string }>(TODAY_SQL)).rows,
          )
          const counts = oneOrNotFound(
            (
              await tx.query<{
                activeStudents: number
                activeTeachers: number
                activeClasses: number
              }>(COUNTS, [
                branch,
                canViewStudents || canViewAttendance,
                canViewTeachers && auth.user.role !== 'teacher',
                canViewClasses,
              ])
            ).rows,
          )
          const attendance = canViewAttendance
            ? oneOrNotFound(
                (
                  await tx.query<{ present: number; absent: number; late: number }>(
                    TODAY_ATTENDANCE,
                    [branch, today],
                  )
                ).rows,
              )
            : { present: 0, absent: 0, late: 0 }
          const trend = canViewAttendance ? (await tx.query(TREND, [branch, today])).rows : []
          const recent = canViewStudents ? (await tx.query(RECENT, [branch])).rows : []
          const branchName = branch
            ? ((
                await tx.query<{ name: string }>('SELECT name FROM branches WHERE id = $1', [
                  branch,
                ])
              ).rows[0]?.name ?? null)
            : null
          let finance: {
            revenue: number
            expenses: number
            payroll: number
            outstanding: number
            overdue: number
            net: number
          } | null = null
          let financeCounts = { overdueInvoices: 0, pendingPayroll: 0 }
          if (canViewFinance) {
            const summary = oneOrNotFound(
              (
                await tx.query<{
                  revenue: number
                  expenses: number
                  payroll: number
                  outstanding: number
                  overdue: number
                }>(FINANCE_SUMMARY_SQL, [branch, monthStart, today])
              ).rows,
            )
            finance = { ...summary, net: summary.revenue - summary.expenses - summary.payroll }
          }
          if (canViewFinance || canViewPayroll) {
            financeCounts = oneOrNotFound(
              (
                await tx.query<{ overdueInvoices: number; pendingPayroll: number }>(
                  FINANCE_COUNTS,
                  [branch, canViewFinance, canViewPayroll],
                )
              ).rows,
            )
          }
          return { today, counts, attendance, trend, recent, branchName, finance, financeCounts }
        },
        { readOnly: true },
      )

      const { counts, attendance, finance, financeCounts } = result
      const marked = attendance.present + attendance.absent + attendance.late
      const unmarked = canViewAttendance ? Math.max(0, counts.activeStudents - marked) : 0
      const rate =
        canViewAttendance && counts.activeStudents
          ? Math.round(((attendance.present + attendance.late) / counts.activeStudents) * 1000) / 10
          : 0

      const alerts: Alert[] = []
      if (financeCounts.overdueInvoices > 0) {
        alerts.push({
          type: 'danger',
          code: 'overdue_invoices',
          count: financeCounts.overdueInvoices,
          href: '/finance',
        })
      }
      if (financeCounts.pendingPayroll > 0) {
        alerts.push({
          type: 'warning',
          code: 'pending_payroll',
          count: financeCounts.pendingPayroll,
          href: '/payroll',
        })
      }
      if (canViewAttendance) {
        if (unmarked > 0)
          alerts.push({
            type: 'info',
            code: 'attendance_unmarked',
            count: unmarked,
            href: '/attendance',
          })
        if (attendance.absent > 0)
          alerts.push({
            type: 'warning',
            code: 'absent_today',
            count: attendance.absent,
            href: '/attendance',
          })
      }

      res.setHeader('Cache-Control', 'private, no-store')
      res.json({
        generatedAt: new Date().toISOString(),
        date: result.today,
        canViewFinance,
        scope: { branchId: input.branchId ?? null, branchName: result.branchName },
        kpis: {
          activeStudents: counts.activeStudents,
          activeTeachers: auth.user.role === 'teacher' ? 0 : counts.activeTeachers,
          activeClasses: counts.activeClasses,
          todayPresent: attendance.present,
          todayAbsent: attendance.absent,
          todayLate: attendance.late,
          todayUnmarked: unmarked,
          todayRate: rate,
          monthRevenueMinor: finance?.revenue ?? 0,
          monthNetMinor: finance?.net ?? 0,
          outstandingMinor: finance?.outstanding ?? 0,
          pendingPayroll: financeCounts.pendingPayroll,
          overdueInvoices: financeCounts.overdueInvoices,
        },
        attendanceTrend: result.trend,
        finance,
        recentStudents: result.recent,
        alerts,
      })
    },
  )

  return router
}
