import { withTenant, type TenantTx } from '@fk/db'
import {
  ERROR_CODES,
  attendanceReportQuerySchema,
  financeReportQuerySchema,
  studentReportParamsSchema,
  studentsReportQuerySchema,
  canOperation,
} from '@fk/shared'
import { Router } from 'express'
import { requireRoleOrOperation } from '../auth/custom-access'
import { auditInTx, requestMeta } from '../auth/audit'
import {
  getAuth,
  requireAccess,
  requireFinanceOperation,
  requirePermission,
} from '../auth/middleware'
import { addTable, MAX_EXPORT_ROWS, newWorkbook, sendWorkbook, type Column } from '../exports/excel'
import { AppError } from '../http/errors'
import { inputOf, notFoundError, oneOrNotFound, orNull, SQL_TODAY } from '../http/kit'
import { validate } from '../http/validate'
import type { ModuleDeps } from './deps'
import { FINANCE_SUMMARY_SQL, SUMMARY_BY_EXPENSE, SUMMARY_BY_INCOME } from './finance'
import { attendanceSheetRouter } from './attendance-sheet'

const STUDENT_ROWS = `SELECT s.id, s.name, s.dob, b.name AS branch, coalesce(c.name, '') AS "className",
       coalesce(pg.name, '') AS guardian, coalesce(pg.phone, '') AS phone, s.status,
       s.enrollment_date AS "enrollmentDate"
  FROM students s
  JOIN branches b ON b.id = s.branch_id
  LEFT JOIN classes c ON c.id = s.class_id
  LEFT JOIN LATERAL (
    SELECT g.name, g.phone_e164 AS phone FROM student_guardians sg JOIN guardians g ON g.id = sg.guardian_id
     WHERE sg.student_id = s.id AND sg.active AND sg.is_primary LIMIT 1) pg ON true
 WHERE s.deleted_at IS NULL
   AND ($1::uuid IS NULL OR s.branch_id = $1) AND ($2::uuid IS NULL OR s.class_id = $2)
   AND ($3::text IS NULL OR s.status = $3)
   AND ($4::date IS NULL OR s.enrollment_date >= $4) AND ($5::date IS NULL OR s.enrollment_date <= $5)
 ORDER BY b.name, s.name_normalized, s.id
 LIMIT $6 OFFSET $7`

const STUDENT_TOTALS = `SELECT count(*) FILTER (WHERE s.status = 'active')::int AS active,
       count(*) FILTER (WHERE s.status = 'inactive')::int AS inactive,
       count(*) FILTER (WHERE s.status = 'withdrawn')::int AS withdrawn,
       count(*)::int AS total
  FROM students s
 WHERE s.deleted_at IS NULL
   AND ($1::uuid IS NULL OR s.branch_id = $1) AND ($2::uuid IS NULL OR s.class_id = $2)
   AND ($3::text IS NULL OR s.status = $3)
   AND ($4::date IS NULL OR s.enrollment_date >= $4) AND ($5::date IS NULL OR s.enrollment_date <= $5)`

// Evaluate the RLS-visible lookup sets once. Rechecking a dated staff scope for
// every candidate of a large report join can otherwise dominate a cold plan.
const ATTENDANCE_ROWS = `WITH report_attendance AS MATERIALIZED (
  SELECT id, student_id, class_id, date, status, note FROM student_attendance
   WHERE date >= $3::date AND date <= $4::date
     AND ($1::uuid IS NULL OR branch_id = $1) AND ($2::uuid IS NULL OR class_id = $2)
), report_identities AS MATERIALIZED (
  SELECT id, name FROM attendance_student_identities
), report_classes AS MATERIALIZED (
  SELECT id, name FROM classes
)
SELECT a.id AS "attendanceId", a.student_id AS "studentId", a.class_id AS "classId",
       a.date, s.name AS student, coalesce(c.name, '') AS "className", a.status, a.note
  FROM report_attendance a
  JOIN report_identities s ON s.id = a.student_id
  LEFT JOIN report_classes c ON c.id = a.class_id
 ORDER BY a.date DESC, c.name, app.normalize_arabic(s.name), a.id
 LIMIT $5 OFFSET $6`

const ATTENDANCE_BY_CLASS = `WITH report_classes AS MATERIALIZED (
  SELECT id, name FROM classes
)
SELECT a.class_id AS "classId", coalesce(c.name, '') AS "className",
       count(*) FILTER (WHERE a.status = 'present')::int AS present,
       count(*) FILTER (WHERE a.status = 'absent')::int AS absent,
       count(*) FILTER (WHERE a.status = 'late')::int AS late,
       count(*)::int AS total
  FROM student_attendance a LEFT JOIN report_classes c ON c.id = a.class_id
 WHERE a.date >= $3::date AND a.date <= $4::date
   AND ($1::uuid IS NULL OR a.branch_id = $1) AND ($2::uuid IS NULL OR a.class_id = $2)
 GROUP BY a.class_id, c.name ORDER BY c.name`

const AGING = `SELECT
  coalesce(sum(b.outstanding_minor) FILTER (WHERE b.due_on >= ${SQL_TODAY}), 0)::bigint AS "notDueMinor",
  coalesce(sum(b.outstanding_minor) FILTER (WHERE b.due_on < ${SQL_TODAY} AND b.due_on >= ${SQL_TODAY} - 30), 0)::bigint AS "days1to30Minor",
  coalesce(sum(b.outstanding_minor) FILTER (WHERE b.due_on < ${SQL_TODAY} - 30 AND b.due_on >= ${SQL_TODAY} - 60), 0)::bigint AS "days31to60Minor",
  coalesce(sum(b.outstanding_minor) FILTER (WHERE b.due_on < ${SQL_TODAY} - 60 AND b.due_on >= ${SQL_TODAY} - 90), 0)::bigint AS "days61to90Minor",
  coalesce(sum(b.outstanding_minor) FILTER (WHERE b.due_on < ${SQL_TODAY} - 90), 0)::bigint AS "over90Minor"
  FROM invoice_balances b WHERE b.outstanding_minor > 0 AND ($1::uuid IS NULL OR b.branch_id = $1)`

const TOP_DEBTORS = `SELECT a.id AS "accountId",
       CASE WHEN a.kind='nursery' THEN a.learner_id ELSE NULL END AS "studentId",
       a.learner_name AS "studentName",a.service_name AS "serviceName",a.currency,
       CASE WHEN a.kind='service' THEN a.id ELSE NULL END AS "serviceAccountId",
       sum(b.outstanding_minor)::bigint AS "outstandingMinor"
  FROM invoice_balances b JOIN invoice_ledger_accounts l ON l.invoice_id=b.invoice_id
  JOIN finance_ledger_accounts a ON a.id=l.account_id
 WHERE b.outstanding_minor > 0 AND ($1::uuid IS NULL OR b.branch_id = $1)
 GROUP BY a.id,a.kind,a.learner_id,a.learner_name,a.service_name,a.currency
 ORDER BY sum(b.outstanding_minor) DESC,a.learner_name,a.id LIMIT 10`

const STUDENT_REPORT = {
  base: `SELECT s.id, s.name, s.dob, s.gender, s.status, s.enrollment_date AS "enrollmentDate",
          (SELECT b.name FROM branches b WHERE b.id = s.branch_id) AS branch,
          (SELECT c.name FROM classes c WHERE c.id = s.class_id) AS "className"
     FROM students s WHERE s.id = $1 AND s.deleted_at IS NULL`,
  attendance: `SELECT count(*) FILTER (WHERE a.status = 'present')::int AS present,
          count(*) FILTER (WHERE a.status = 'absent')::int AS absent,
          count(*) FILTER (WHERE a.status = 'late')::int AS late, count(*)::int AS total
     FROM student_attendance a WHERE a.student_id = $1 AND a.date > ${SQL_TODAY} - 90`,
  evaluations: `SELECT e.id, e.period_month AS month, e.age_group AS "ageGroup", e.overall_note AS "overallNote",
          (SELECT round(avg(x.score)::numeric, 1) FROM evaluation_scores x WHERE x.evaluation_id = e.id) AS "averageScore",
          coalesce((SELECT jsonb_agg(jsonb_build_object('name', x.criterion, 'score', x.score, 'note', x.note) ORDER BY x.criterion)
                      FROM evaluation_scores x WHERE x.evaluation_id = e.id), '[]'::jsonb) AS criteria
     FROM evaluations e WHERE e.student_id = $1 AND e.deleted_at IS NULL ORDER BY e.period_month DESC LIMIT 12`,
  behaviorCounts: `SELECT count(*) FILTER (WHERE b.type = 'positive')::int AS positive,
          count(*) FILTER (WHERE b.type = 'negative')::int AS negative
     FROM behavior_notes b WHERE b.student_id = $1 AND b.deleted_at IS NULL AND b.occurred_on > ${SQL_TODAY} - 365`,
  behaviorLatest: `SELECT b.id, b.type, b.description, b.occurred_on AS "occurredOn"
     FROM behavior_notes b WHERE b.student_id = $1 AND b.deleted_at IS NULL ORDER BY b.occurred_on DESC, b.id DESC LIMIT 5`,
  finance: `SELECT coalesce(sum(b.billed_minor), 0)::bigint AS "billedMinor", coalesce(sum(b.paid_minor), 0)::bigint AS "paidMinor",
          coalesce(sum(b.outstanding_minor) FILTER (WHERE b.outstanding_minor > 0), 0)::bigint AS "outstandingMinor"
     FROM invoice_balances b WHERE b.student_id = $1`,
}

const students = { query: studentsReportQuerySchema }
const attendance = { query: attendanceReportQuerySchema }
const finance = { query: financeReportQuerySchema }
const oneStudent = { params: studentReportParamsSchema }

type StudentRow = {
  id: string
  name: string
  dob: string
  branch: string
  className: string
  guardian: string
  phone: string
  status: string
  enrollmentDate: string
}

export function reportsRouter({ db }: ModuleDeps): Router {
  const router = Router()
  router.use((req, res, next) => {
    const auth = getAuth(res)
    if (auth.user.role !== 'custom_staff') return next()
    const exportKey = req.path.includes('students')
      ? 'students.export'
      : req.path.includes('attendance')
        ? 'attendance.export'
        : 'finance.export'
    const allowed =
      canOperation(auth.user.role, auth.permissions, 'reports.read') &&
      (!req.path.endsWith('.xlsx') || canOperation(auth.user.role, auth.permissions, exportKey))
    next(
      allowed
        ? undefined
        : new AppError(403, ERROR_CODES.FORBIDDEN, 'You do not have permission to do this'),
    )
  })
  const reports = requirePermission('reports')
  router.use(attendanceSheetRouter({ db }))

  const studentArgs = (q: {
    branchId?: string
    classId?: string
    status?: string
    from?: string
    to?: string
  }) => [orNull(q.branchId), orNull(q.classId), orNull(q.status), orNull(q.from), orNull(q.to)]

  const loadStudents = async (
    tx: TenantTx,
    q: Parameters<typeof studentArgs>[0],
    limit: number,
    offset = 0,
  ) => ({
    totals: oneOrNotFound(
      (
        await tx.query<{ active: number; inactive: number; withdrawn: number; total: number }>(
          STUDENT_TOTALS,
          studentArgs(q),
        )
      ).rows,
    ),
    rows: (await tx.query<StudentRow>(STUDENT_ROWS, [...studentArgs(q), limit, offset])).rows,
  })

  router.get(
    '/students',
    reports,
    requireAccess('students', 'read'),
    validate(students),
    async (_req, res) => {
      const { query } = inputOf(res, students)
      const { context } = getAuth(res)
      const result = await withTenant(
        db,
        context,
        (tx) => loadStudents(tx, query, query.limit, query.offset),
        { readOnly: true },
      )
      res.json({
        generatedAt: new Date().toISOString(),
        totals: result.totals,
        rows: result.rows,
        totalRows: result.totals.total,
        nextOffset:
          result.rows.length > 0 && query.offset + result.rows.length < result.totals.total
            ? query.offset + result.rows.length
            : null,
        truncated: false,
      })
    },
  )

  router.get(
    '/students.xlsx',
    reports,
    requireAccess('students', 'read'),
    validate(students),
    async (req, res) => {
      const { query } = inputOf(res, students)
      const auth = getAuth(res)
      const result = await withTenant(
        db,
        auth.context,
        async (tx) => {
          // Export the entire filtered report, irrespective of the visible JSON page.
          const data = await loadStudents(tx, query, MAX_EXPORT_ROWS + 1)
          await auditInTx(
            tx,
            auth.context,
            { action: 'export.students', entity: 'report', after: { rows: data.rows.length } },
            requestMeta(req),
          )
          return data
        },
        {},
      )
      if (result.rows.length > MAX_EXPORT_ROWS)
        throw new AppError(413, ERROR_CODES.VALIDATION_FAILED, 'Too many rows: narrow the filters')
      const workbook = newWorkbook()
      const columns: Column<StudentRow>[] = [
        { header: 'الاسم', key: 'name', width: 28 },
        { header: 'تاريخ الميلاد', key: 'dob' },
        { header: 'الفرع', key: 'branch' },
        { header: 'الفصل', key: 'className' },
        { header: 'ولي الأمر', key: 'guardian', width: 24 },
        { header: 'الهاتف', key: 'phone' },
        { header: 'الحالة', key: 'status' },
        { header: 'تاريخ الالتحاق', key: 'enrollmentDate' },
      ]
      addTable(workbook, 'Students', columns, result.rows)
      await sendWorkbook(res, workbook, 'students.xlsx')
    },
  )

  const loadAttendance = async (
    tx: TenantTx,
    q: { branchId?: string; classId?: string; from: string; to: string },
    limit: number,
    offset = 0,
  ) => {
    const args = [orNull(q.branchId), orNull(q.classId), q.from, q.to]
    const byClass = (
      await tx.query<{ present: number; absent: number; late: number; total: number }>(
        ATTENDANCE_BY_CLASS,
        args,
      )
    ).rows
    const summary = byClass.reduce(
      (sum, row) => ({
        present: sum.present + row.present,
        absent: sum.absent + row.absent,
        late: sum.late + row.late,
        total: sum.total + row.total,
      }),
      { present: 0, absent: 0, late: 0, total: 0 },
    )
    const rows = (
      await tx.query<{
        attendanceId: string
        studentId: string
        classId: string
        date: string
        student: string
        className: string
        status: string
        note: string
      }>(ATTENDANCE_ROWS, [...args, limit, offset])
    ).rows
    return {
      summary: {
        ...summary,
        rate: summary.total
          ? Math.round(((summary.present + summary.late) / summary.total) * 1000) / 10
          : 0,
      },
      byClass,
      rows,
    }
  }

  router.get(
    '/attendance',
    reports,
    requireAccess('attendance', 'read'),
    validate(attendance),
    async (_req, res) => {
      const { query } = inputOf(res, attendance)
      const { context } = getAuth(res)
      const result = await withTenant(
        db,
        context,
        (tx) => loadAttendance(tx, query, query.limit, query.offset),
        { readOnly: true },
      )
      res.json({
        generatedAt: new Date().toISOString(),
        from: query.from,
        to: query.to,
        summary: result.summary,
        byClass: result.byClass,
        rows: result.rows,
        totalRows: result.summary.total,
        nextOffset:
          result.rows.length > 0 && query.offset + result.rows.length < result.summary.total
            ? query.offset + result.rows.length
            : null,
        truncated: false,
      })
    },
  )

  router.get(
    '/attendance.xlsx',
    reports,
    requireAccess('attendance', 'read'),
    validate(attendance),
    async (req, res) => {
      const { query } = inputOf(res, attendance)
      const auth = getAuth(res)
      const result = await withTenant(db, auth.context, async (tx) => {
        // Export the entire filtered report, irrespective of the visible JSON page.
        const data = await loadAttendance(tx, query, MAX_EXPORT_ROWS + 1)
        await auditInTx(
          tx,
          auth.context,
          { action: 'export.attendance', entity: 'report', after: { rows: data.rows.length } },
          requestMeta(req),
        )
        return data
      })
      if (result.rows.length > MAX_EXPORT_ROWS)
        throw new AppError(413, ERROR_CODES.VALIDATION_FAILED, 'Too many rows: narrow the filters')
      const workbook = newWorkbook()
      addTable(
        workbook,
        'Attendance',
        [
          { header: 'التاريخ', key: 'date' },
          { header: 'الطالب', key: 'student', width: 28 },
          { header: 'الفصل', key: 'className' },
          { header: 'الحالة', key: 'status' },
          { header: 'ملاحظة', key: 'note', width: 30 },
        ],
        result.rows,
      )
      await sendWorkbook(res, workbook, 'attendance.xlsx')
    },
  )

  router.get(
    '/finance',
    requireRoleOrOperation('finance.read', 'super_admin', 'branch_manager', 'accountant'),
    requirePermission('finance'),
    validate(finance),
    async (_req, res) => {
      const { query } = inputOf(res, finance)
      const { context } = getAuth(res)
      const args = [orNull(query.branchId), query.from, query.to]
      const result = await withTenant(
        db,
        context,
        async (tx) => {
          const totals = oneOrNotFound(
            (
              await tx.query<{
                revenue: number
                expenses: number
                payroll: number
                outstanding: number
                overdue: number
              }>(FINANCE_SUMMARY_SQL, args)
            ).rows,
          )
          return {
            summary: { ...totals, net: totals.revenue - totals.expenses - totals.payroll },
            revenueByType: (await tx.query(SUMMARY_BY_INCOME, args)).rows,
            expensesByCategory: (await tx.query(SUMMARY_BY_EXPENSE, args)).rows,
            aging: oneOrNotFound((await tx.query(AGING, [orNull(query.branchId)])).rows),
            topDebtors: (await tx.query(TOP_DEBTORS, [orNull(query.branchId)])).rows,
          }
        },
        { readOnly: true },
      )
      res.setHeader('Cache-Control', 'private, no-store')
      res.json({ generatedAt: new Date().toISOString(), from: query.from, to: query.to, ...result })
    },
  )

  router.get(
    '/finance.xlsx',
    requireRoleOrOperation('finance.read', 'super_admin', 'branch_manager', 'accountant'),
    requirePermission('finance'),
    requireFinanceOperation('finance.export'),
    validate(finance),
    async (req, res) => {
      const { query } = inputOf(res, finance)
      const auth = getAuth(res)
      const args = [orNull(query.branchId), query.from, query.to]
      const data = await withTenant(db, auth.context, async (tx) => {
        const totals = oneOrNotFound(
          (
            await tx.query<{
              revenue: number
              expenses: number
              payroll: number
              outstanding: number
              overdue: number
            }>(FINANCE_SUMMARY_SQL, args)
          ).rows,
        )
        await auditInTx(
          tx,
          auth.context,
          { action: 'export.finance', entity: 'report', after: { from: query.from, to: query.to } },
          requestMeta(req),
        )
        return {
          totals,
          income: (await tx.query<Record<string, unknown>>(SUMMARY_BY_INCOME, args)).rows,
          expenses: (await tx.query<Record<string, unknown>>(SUMMARY_BY_EXPENSE, args)).rows,
          debtors: (await tx.query<Record<string, unknown>>(TOP_DEBTORS, [orNull(query.branchId)]))
            .rows,
        }
      })
      const workbook = newWorkbook()
      const t = data.totals
      addTable(
        workbook,
        'Summary',
        [
          { header: 'البند', key: 'label', width: 26 },
          { header: 'المبلغ', key: 'amount', width: 18 },
        ],
        [
          { label: 'الإيرادات', amount: t.revenue / 100 },
          { label: 'المصروفات', amount: t.expenses / 100 },
          { label: 'المرتبات', amount: t.payroll / 100 },
          { label: 'الصافي', amount: (t.revenue - t.expenses - t.payroll) / 100 },
          { label: 'مستحق غير مدفوع', amount: t.outstanding / 100 },
          { label: 'متأخر', amount: t.overdue / 100 },
        ],
      )
      addTable(
        workbook,
        'Income',
        [
          { header: 'النوع', key: 'incomeType' },
          { header: 'المبلغ', key: 'amountMajor' },
        ],
        data.income.map((r) => ({
          incomeType: r.incomeType,
          amountMajor: Number(r.amountMinor) / 100,
        })),
      )
      addTable(
        workbook,
        'Expenses',
        [
          { header: 'الفئة', key: 'category' },
          { header: 'المبلغ', key: 'amountMajor' },
        ],
        data.expenses.map((r) => ({
          category: r.category,
          amountMajor: Number(r.amountMinor) / 100,
        })),
      )
      addTable(
        workbook,
        'Debtors',
        [
          { header: 'الطالب', key: 'studentName', width: 28 },
          { header: 'الخدمة', key: 'serviceName', width: 26 },
          { header: 'العملة', key: 'currency' },
          { header: 'المتبقي', key: 'amountMajor' },
        ],
        data.debtors.map((r) => ({
          studentName: r.studentName,
          serviceName: r.serviceName,
          currency: r.currency,
          amountMajor: Number(r.outstandingMinor) / 100,
        })),
      )
      await sendWorkbook(res, workbook, 'finance.xlsx')
    },
  )

  // The file of one child: attendance, evaluations, behavior, and (for finance staff) the account.
  router.get(
    '/students/:id',
    requireAccess('students', 'read'),
    validate(oneStudent),
    async (_req, res) => {
      const { params } = inputOf(res, oneStudent)
      const auth = getAuth(res)
      const canSeeMoney = auth.permissions.includes('finance') && auth.user.role !== 'teacher'
      const result = await withTenant(
        db,
        auth.context,
        async (tx) => {
          const student = await tx.query(STUDENT_REPORT.base, [params.id])
          if (!student.rows[0]) throw notFoundError('Student')
          return {
            student: student.rows[0],
            attendanceLast90Days: oneOrNotFound(
              (await tx.query(STUDENT_REPORT.attendance, [params.id])).rows,
            ),
            evaluations: (await tx.query(STUDENT_REPORT.evaluations, [params.id])).rows,
            behavior: {
              lastYear: oneOrNotFound(
                (await tx.query(STUDENT_REPORT.behaviorCounts, [params.id])).rows,
              ),
              latest: (await tx.query(STUDENT_REPORT.behaviorLatest, [params.id])).rows,
            },
            finance: canSeeMoney
              ? oneOrNotFound((await tx.query(STUDENT_REPORT.finance, [params.id])).rows)
              : null,
          }
        },
        { readOnly: true },
      )
      res.setHeader('Cache-Control', 'private, no-store')
      res.json({ generatedAt: new Date().toISOString(), ...result })
    },
  )

  return router
}
