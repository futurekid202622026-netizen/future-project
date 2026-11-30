import { withTenant, type TenantTx } from '@fk/db'
import {
  attendanceSheetParamsSchema,
  type AttendanceMonthSheet,
  type AttendanceStatus,
} from '@fk/shared'
import { Router } from 'express'
import { auditInTx, requestMeta } from '../auth/audit'
import { assertOperation } from '../auth/custom-access'
import { getAuth, requireAccess } from '../auth/middleware'
import { addTable, newWorkbook, sendWorkbook, type Column } from '../exports/excel'
import { AppError } from '../http/errors'
import { inputOf, invalidError, oneOrNotFound } from '../http/kit'
import { validate } from '../http/validate'
import { renderAttendanceSheetPdf } from '../pdf/attendance-sheet'
import type { ModuleDeps } from './deps'

const params = { params: attendanceSheetParamsSchema }
const MAX_MONTH_SHEET_STUDENTS = 1_000

// A monthly register includes its recorded history even if a child has since
// moved to another class or withdrawn. It also shows unmarked active children.
const STUDENTS = `SELECT s."studentId" AS id, s."studentName" AS name FROM app.attendance_students() s
 WHERE (
   (s."classId" = $1 AND s.status = 'active' AND s."deletedAt" IS NULL) OR EXISTS (
     SELECT 1 FROM student_attendance a WHERE a.student_id = s."studentId" AND a.class_id = $1
       AND a.date >= $2::date AND a.date < ($2::date + interval '1 month')))
 ORDER BY app.normalize_arabic(s."studentName"), s."studentId" LIMIT $3`

const MARKS = `SELECT a.student_id AS "studentId", extract(day FROM a.date)::int AS day, a.status
 FROM student_attendance a WHERE a.class_id = $1
   AND a.date >= $2::date AND a.date < ($2::date + interval '1 month')
   AND a.student_id = ANY($3::uuid[])`

export async function loadAttendanceMonthSheet(
  tx: TenantTx,
  classId: string,
  month: string,
): Promise<AttendanceMonthSheet> {
  if (month.startsWith('0000-')) throw invalidError('Expected a valid calendar month', 'month')
  const cls = oneOrNotFound(
    (
      await tx.query<AttendanceMonthSheet['class']>(
        `SELECT c.id, c.name, c.branch_id AS "branchId", b.name AS "branchName"
         FROM classes c JOIN branches b ON b.id = c.branch_id
         WHERE c.id = $1 AND c.deleted_at IS NULL`,
        [classId],
      )
    ).rows,
    'Class',
  )
  const organization = oneOrNotFound(
    (await tx.query<{ name: string }>('SELECT name FROM organizations WHERE id = app.org_id()'))
      .rows,
    'Organization',
  )
  const start = `${month}-01`
  const kids = (
    await tx.query<{ id: string; name: string }>(STUDENTS, [
      classId,
      start,
      MAX_MONTH_SHEET_STUDENTS + 1,
    ])
  ).rows
  if (kids.length > MAX_MONTH_SHEET_STUDENTS)
    throw new AppError(413, 'VALIDATION_FAILED', 'Too many rows for a monthly class register')
  const days = oneOrNotFound(
    (
      await tx.query<{ days: number }>(
        "SELECT extract(day FROM ($1::date + interval '1 month - 1 day'))::int AS days",
        [start],
      )
    ).rows,
  ).days
  const marks = (
    await tx.query<{ studentId: string; day: number; status: AttendanceStatus }>(MARKS, [
      classId,
      start,
      kids.map((kid) => kid.id),
    ])
  ).rows
  const byChild = new Map<string, Map<number, AttendanceStatus>>()
  for (const mark of marks) {
    if (!byChild.has(mark.studentId)) byChild.set(mark.studentId, new Map())
    byChild.get(mark.studentId)!.set(mark.day, mark.status)
  }
  const rows = kids.map((kid) => {
    const childMarks = byChild.get(kid.id)
    const statuses = Array.from({ length: days }, (_, day) => childMarks?.get(day + 1) ?? null)
    return {
      studentId: kid.id,
      studentName: kid.name,
      days: statuses,
      present: statuses.filter((status) => status === 'present').length,
      absent: statuses.filter((status) => status === 'absent').length,
      late: statuses.filter((status) => status === 'late').length,
      unrecorded: statuses.filter((status) => status === null).length,
    }
  })
  const totals = rows.reduce(
    (sum, row) => ({
      students: sum.students + 1,
      present: sum.present + row.present,
      absent: sum.absent + row.absent,
      late: sum.late + row.late,
      unrecorded: sum.unrecorded + row.unrecorded,
    }),
    { students: 0, present: 0, absent: 0, late: 0, unrecorded: 0 },
  )
  return {
    generatedAt: new Date().toISOString(),
    organizationName: organization.name,
    month,
    days,
    class: cls,
    rows,
    totals,
  }
}

export function attendanceSheetRouter({ db }: Pick<ModuleDeps, 'db'>): Router {
  const router = Router()
  const read = requireAccess('attendance', 'read')
  router.use('/attendance-sheet', (req, res, next) => {
    const auth = getAuth(res)
    if (auth.user.role === 'custom_staff') {
      assertOperation(auth, 'reports.read')
      if (req.path.endsWith('.pdf') || req.path.endsWith('.xlsx'))
        assertOperation(auth, 'attendance.export')
    }
    next()
  })
  router.get('/attendance-sheet/:classId/:month.pdf', read, validate(params), async (req, res) => {
    const { classId, month } = inputOf(res, params).params
    const auth = getAuth(res)
    const data = await withTenant(db, auth.context, async (tx) => {
      const result = await loadAttendanceMonthSheet(tx, classId, month)
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'export.attendance_sheet',
          entity: 'class',
          entityId: classId,
          branchId: result.class.branchId,
          after: { month, format: 'pdf', rows: result.rows.length },
        },
        requestMeta(req),
      )
      return result
    })
    const pdf = await renderAttendanceSheetPdf(data)
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `attachment; filename="attendance-${month}.pdf"`)
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.end(pdf)
  })
  router.get('/attendance-sheet/:classId/:month.xlsx', read, validate(params), async (req, res) => {
    const { classId, month } = inputOf(res, params).params
    const auth = getAuth(res)
    const data = await withTenant(db, auth.context, async (tx) => {
      const result = await loadAttendanceMonthSheet(tx, classId, month)
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'export.attendance_sheet',
          entity: 'class',
          entityId: classId,
          branchId: result.class.branchId,
          after: { month, format: 'xlsx', rows: result.rows.length },
        },
        requestMeta(req),
      )
      return result
    })
    const letters = { present: 'ح', absent: 'غ', late: 'م' }
    const rows = data.rows.map((row) => ({
      name: row.studentName,
      ...Object.fromEntries(
        row.days.map((status, index) => [`d${index + 1}`, status ? letters[status] : '']),
      ),
      present: row.present,
      absent: row.absent,
      late: row.late,
    }))
    const columns: Column<Record<string, unknown>>[] = [
      { header: 'الاسم', key: 'name', width: 28 },
      ...Array.from({ length: data.days }, (_, index) => ({
        header: String(index + 1),
        key: `d${index + 1}`,
        width: 4,
      })),
      { header: 'حاضر', key: 'present', width: 8 },
      { header: 'غائب', key: 'absent', width: 8 },
      { header: 'متأخر', key: 'late', width: 8 },
    ]
    const book = newWorkbook(data.organizationName)
    addTable(book, `${data.class.name} ${month}`, columns, rows)
    await sendWorkbook(res, book, `attendance-${month}.xlsx`)
  })
  // Place the unsuffixed route last so .pdf/.xlsx are not parsed as a month.
  router.get('/attendance-sheet/:classId/:month', read, validate(params), async (_req, res) => {
    const { classId, month } = inputOf(res, params).params
    const auth = getAuth(res)
    const data = await withTenant(
      db,
      auth.context,
      (tx) => loadAttendanceMonthSheet(tx, classId, month),
      {
        readOnly: true,
      },
    )
    res.setHeader('Cache-Control', 'private, no-store')
    res.json(data)
  })
  return router
}
