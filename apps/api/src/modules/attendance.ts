import { createHash } from 'node:crypto'
import { withTenant, type TenantTx } from '@fk/db'
import {
  attendanceListQuerySchema,
  attendanceSummaryQuerySchema,
  classDayBodySchema,
  classDayParamsSchema,
  dateSchema,
  rosterQuerySchema,
  staffAttendanceQuerySchema,
  staffDayBodySchema,
  staffDayParamsSchema,
  studentDayParamsSchema,
  uuidSchema,
  attendanceApprovalSchema,
  attendanceCheckoutSchema,
} from '@fk/shared'
import { Router } from 'express'
import { z } from 'zod'
import { auditInTx, requestMeta } from '../auth/audit'
import {
  assertBranchAccess,
  getAuth,
  requireAccess,
  requireRole,
  requireOperation,
} from '../auth/middleware'
import {
  conflictError,
  decodeCursor,
  encodeCursor,
  inputOf,
  invalidError,
  notFoundError,
  oneOrNotFound,
  orNull,
  pageOf,
  ORG_TZ,
} from '../http/kit'
import { validate } from '../http/validate'
import type { ModuleDeps } from './deps'
import {
  attendanceCardsRouter,
  lockAttendanceClass,
  lockAttendanceStudent,
} from './attendance-cards'
import { staffAttendanceCardsRouter } from './staff-attendance-cards'

/** Today's date in the organization's time zone (UTC if it cannot be read). */
const TODAY = `(now() AT TIME ZONE coalesce((SELECT timezone FROM organizations WHERE id = app.org_id()), 'UTC'))::date`

const SELECT_TODAY = `SELECT ${TODAY} AS d`
const SELECT_TIMEZONE = `SELECT ${ORG_TZ} AS timezone`
const SELECT_BASELINE = `SELECT status, check_in AS "checkIn", check_out AS "checkOut", note
  FROM student_attendance WHERE student_id = $1 AND date = $2::date`

type AttendanceBaseline = {
  status: string
  checkIn?: string | Date | null
  checkOut?: string | Date | null
  note?: string | null
}
const attendanceTimestamp = (value: string | Date | null | undefined) =>
  value == null ? null : value instanceof Date ? value.getTime() : Date.parse(value)
function attendanceMatches(
  expected: any,
  current: any,
) {
  if (expected === null || current === null) return expected === current
  return (
    expected.status === current.status &&
    expected.note === current.note &&
    attendanceTimestamp(expected.checkIn) === attendanceTimestamp(current.checkIn) &&
    attendanceTimestamp(expected.checkOut) === attendanceTimestamp(current.checkOut)
  )
}

const UPSERT_STUDENT = `INSERT INTO student_attendance
    (organization_id, branch_id, class_id, student_id, date, status, check_in, check_out, note)
  VALUES ($1, $2, $3, $4, $5::date, $6,
          CASE WHEN $6 = 'absent' THEN NULL
               ELSE coalesce($7::timestamptz, CASE WHEN $5::date = ${TODAY} THEN now() END) END,
          CASE WHEN $6 = 'absent' THEN NULL ELSE $8::timestamptz END, $9)
  ON CONFLICT (organization_id, student_id, date) DO UPDATE SET
    branch_id = EXCLUDED.branch_id, class_id = EXCLUDED.class_id, status = EXCLUDED.status,
    check_in = CASE WHEN EXCLUDED.status = 'absent' THEN NULL
                    ELSE coalesce($7::timestamptz, student_attendance.check_in, EXCLUDED.check_in) END,
    check_out = CASE WHEN EXCLUDED.status = 'absent' THEN NULL
                     ELSE coalesce($8::timestamptz, student_attendance.check_out) END,
    note = EXCLUDED.note`

const UPSERT_STAFF = `INSERT INTO staff_attendance
    (organization_id, branch_id, user_id, date, status, check_in, check_out, note)
  VALUES ($1, $2, $3, $4::date, $5,
          CASE WHEN $5 = 'absent' THEN NULL ELSE $6::timestamptz END,
          CASE WHEN $5 = 'absent' THEN NULL ELSE $7::timestamptz END, $8)
  ON CONFLICT (organization_id, user_id, date) DO UPDATE SET
    branch_id = EXCLUDED.branch_id, status = EXCLUDED.status,
    check_in = EXCLUDED.check_in, check_out = EXCLUDED.check_out, note = EXCLUDED.note`

const ROSTER = `SELECT s.id AS "studentId", s.name AS "studentName",
       CASE WHEN a.id IS NULL THEN NULL ELSE jsonb_build_object(
         'status', a.status, 'checkIn', a.check_in, 'checkOut', a.check_out, 'note', a.note) END AS attendance
  FROM attendance_student_identities s
  LEFT JOIN student_attendance a ON a.student_id = s.id AND a.date = $2::date
 WHERE s.class_id = $1 AND s.status = 'active' AND s.deleted_at IS NULL
 ORDER BY app.normalize_arabic(s.name), s.id`

const LIST_STUDENT = `SELECT a.id, a.date, a.student_id AS "studentId", s.name AS "studentName",
       a.class_id AS "classId", a.branch_id AS "branchId", a.status,
       a.check_in AS "checkIn", a.check_out AS "checkOut", a.note
  FROM student_attendance a JOIN attendance_student_identities s ON s.id = a.student_id
 WHERE ($1::uuid IS NULL OR a.branch_id = $1)
   AND ($2::uuid IS NULL OR a.class_id = $2)
   AND ($3::uuid IS NULL OR a.student_id = $3)
   AND a.date >= $4::date AND a.date <= $5::date
   AND ($6::date IS NULL OR (a.date, a.id) < ($6::date, $7::uuid))
 ORDER BY a.date DESC, a.id DESC
 LIMIT $8`

const SUMMARY = `SELECT a.student_id AS "studentId", s.name AS "studentName",
       count(*) FILTER (WHERE a.status = 'present')::int AS present,
       count(*) FILTER (WHERE a.status = 'absent')::int AS absent,
       count(*) FILTER (WHERE a.status = 'late')::int AS late
  FROM student_attendance a JOIN attendance_student_identities s ON s.id = a.student_id
 WHERE a.date >= $1::date AND a.date < ($1::date + interval '1 month')::date
   AND ($2::uuid IS NULL OR a.branch_id = $2)
   AND ($3::uuid IS NULL OR a.class_id = $3)
   AND ($4::uuid IS NULL OR a.student_id = $4)
 GROUP BY a.student_id, s.name
 ORDER BY s.name`

const LIST_STAFF = `SELECT a.id, a.date, a.user_id AS "userId", u.name AS "userName", a.branch_id AS "branchId",
       a.status, a.check_in AS "checkIn", a.check_out AS "checkOut", a.note
  FROM staff_attendance a JOIN users u ON u.id = a.user_id
 WHERE ($1::uuid IS NULL OR a.branch_id = $1)
   AND ($2::uuid IS NULL OR a.user_id = $2)
   AND a.date >= $3::date AND a.date <= $4::date
   AND ($5::date IS NULL OR (a.date, a.id) < ($5::date, $6::uuid))
 ORDER BY a.date DESC, a.id DESC
 LIMIT $7`

const cursorSchema = z.object({ d: dateSchema, id: uuidSchema })

const roster = { query: rosterQuerySchema }
const classDay = { params: classDayParamsSchema, body: classDayBodySchema }
const list = { query: attendanceListQuerySchema }
const summary = { query: attendanceSummaryQuerySchema }
const staffDay = { params: staffDayParamsSchema, body: staffDayBodySchema }
const staffList = { query: staffAttendanceQuerySchema }
const studentDay = { params: studentDayParamsSchema }

const rate = (present: number, late: number, total: number) =>
  total === 0 ? 0 : Math.round(((present + late) / total) * 1000) / 10

export function attendanceRouter({ db, services }: ModuleDeps): Router {
  const router = Router()
  router.use(attendanceCardsRouter({ db, services }))
  router.use(staffAttendanceCardsRouter({ db, services }))
  const read = requireAccess('attendance', 'read')
  const write = requireAccess('attendance', 'write')
  const approval = { params: classDayParamsSchema, body: attendanceApprovalSchema },
    checkout = { params: studentDayParamsSchema, body: attendanceCheckoutSchema },
    approvalRead = { params: classDayParamsSchema }
  async function absenceReview(tx: TenantTx, classId: string, date: string) {
    oneOrNotFound(
      (
        await tx.query(
          "SELECT id FROM classes WHERE id=$1 AND status='active' AND deleted_at IS NULL",
          [classId],
        )
      ).rows,
      'Class',
    )
    await assertNotFuture(tx, date)
    if (date !== (await today(tx)))
      throw invalidError('اعتماد الغياب وإرسال تنبيهاته متاح ليوم اليوم فقط')
    const roster = (
      await tx.query<{
        studentId: string
        studentName: string
        status: string | null
        revision: string | null
        approved: boolean
        checkIn: string | null
        checkOut: string | null
        note: string | null
      }>(
        `SELECT s.id AS "studentId",s.name AS "studentName",a.status,a.attendance_notification_revision::text AS revision,coalesce(a.absence_approved_revision=a.attendance_notification_revision,false) AS approved,a.check_in AS "checkIn",a.check_out AS "checkOut",a.note FROM attendance_student_identities s LEFT JOIN student_attendance a ON a.organization_id=s.organization_id AND a.student_id=s.id AND a.date=$2::date WHERE s.organization_id=app.org_id() AND s.class_id=$1 AND s.status='active' AND s.deleted_at IS NULL ORDER BY s.id`,
        [classId, date],
      )
    ).rows
    const fingerprint = createHash('sha256')
      .update(
        JSON.stringify({
          classId,
          date,
          roster: roster.map(({ approved: _approved, ...row }) => row),
        }),
      )
      .digest('hex')
    return {
      fingerprint,
      missingCount: roster.filter((r) => !r.status).length,
      total: roster.length,
      absent: roster
        .filter((r) => r.status === 'absent')
        .map((r) => ({ studentId: r.studentId, studentName: r.studentName, approved: r.approved })),
    }
  }
  router.get(
    '/classes/:classId/days/:date/absence-review',
    read,
    requireOperation('attendance.approve'),
    validate(approvalRead),
    async (_req, res) => {
      const p = inputOf(res, approvalRead).params
      res.json(
        await withTenant(db, getAuth(res).context, (tx) => absenceReview(tx, p.classId, p.date), {
          readOnly: true,
        }),
      )
    },
  )
  router.post(
    '/classes/:classId/days/:date/approve-absence',
    read,
    requireOperation('attendance.approve'),
    validate(approval),
    async (req, res) => {
      const { params: p, body } = inputOf(res, approval),
        auth = getAuth(res)
      res.json(
        await withTenant(db, auth.context, async (tx) => {
          const initial = await absenceReview(tx, p.classId, p.date)
          // Same student→class ordering as scans and saved registers.
          const ids = (
            await tx.query<{ id: string }>(
              "SELECT id FROM attendance_student_identities WHERE class_id=$1 AND status='active' AND deleted_at IS NULL ORDER BY id",
              [p.classId],
            )
          ).rows
          for (const row of ids) await lockAttendanceStudent(tx, row.id)
          await lockAttendanceClass(tx, p.classId)
          const current = await absenceReview(tx, p.classId, p.date)
          if (
            initial.fingerprint !== current.fingerprint ||
            current.fingerprint !== body.expectedFingerprint
          )
            throw conflictError('الكشف تغير؛ أعد مراجعته قبل اعتماد الغياب')
          if (!current.total || current.missingCount)
            throw invalidError('أكمل تسجيل حالة كل الأطفال واحفظ الكشف قبل اعتماد الغياب')
          const changed = await tx.query(
            `UPDATE student_attendance SET absence_approved_revision=attendance_notification_revision WHERE class_id=$1 AND date=$2::date AND status='absent' AND absence_approved_revision IS DISTINCT FROM attendance_notification_revision AND student_id=ANY($3::uuid[]) RETURNING id`,
            [p.classId, p.date, current.absent.map((r) => r.studentId)],
          )
          if ((changed.rowCount ?? 0) !== current.absent.filter((r) => !r.approved).length)
            throw conflictError('تغير نطاق العمل أو سجل الغياب؛ أعد تحميل الكشف')
          await auditInTx(
            tx,
            auth.context,
            {
              action: 'attendance.absence.approve',
              entity: 'class',
              entityId: p.classId,
              after: { date: p.date, count: changed.rowCount },
            },
            requestMeta(req),
          )
          return { approved: changed.rowCount ?? 0 }
        }),
      )
    },
  )
  router.post(
    '/students/:studentId/days/:date/checkout',
    write,
    validate(checkout),
    async (req, res) => {
      const { params: p, body } = inputOf(res, checkout),
        auth = getAuth(res)
      res.json(
        await withTenant(db, auth.context, async (tx) => {
          await lockAttendanceStudent(tx, p.studentId)
          const row = oneOrNotFound(
            (
              await tx.query<{ class_id: string; branch_id: string }>(
                'SELECT class_id,branch_id FROM student_attendance WHERE student_id=$1 AND date=$2::date',
                [p.studentId, p.date],
              )
            ).rows,
            'Attendance',
          )
          await lockAttendanceClass(tx, row.class_id)
          oneOrNotFound(
            (
              await tx.query(
                "SELECT id FROM classes WHERE id=$1 AND status='active' AND deleted_at IS NULL",
                [row.class_id],
              )
            ).rows,
            'Active class',
          )
          if (p.date !== (await today(tx)))
            throw invalidError('تسجيل الانصراف المباشر متاح ليوم اليوم فقط')
          oneOrNotFound(
            (
              await tx.query(
                "SELECT id FROM attendance_student_identities WHERE id=$1 AND class_id=$2 AND branch_id=$3 AND status='active' AND deleted_at IS NULL",
                [p.studentId, row.class_id, row.branch_id],
              )
            ).rows,
            'Active child',
          )
          const current = oneOrNotFound(
            (await tx.query<AttendanceBaseline>(SELECT_BASELINE, [p.studentId, p.date])).rows,
            'Attendance',
          )
          if (current.status === 'absent' || !current.checkIn)
            throw invalidError('سجل وصول الطفل أولًا قبل تسجيل انصرافه')
          const withoutOut = { ...current, checkOut: body.expectedAttendance.checkOut }
          if (!attendanceMatches(body.expectedAttendance, withoutOut))
            throw conflictError('الحضور تغير؛ حدّث الكشف وراجع الحالة')
          if (current.checkOut) return { checkOut: current.checkOut }
          const result = (
            await tx.query<{ checkOut: string }>(
              'UPDATE student_attendance SET check_out=now() WHERE student_id=$1 AND date=$2::date RETURNING check_out AS "checkOut"',
              [p.studentId, p.date],
            )
          ).rows[0]!
          await auditInTx(
            tx,
            auth.context,
            {
              action: 'attendance.checkout',
              entity: 'student',
              entityId: p.studentId,
              branchId: row.branch_id,
              after: { date: p.date },
            },
            requestMeta(req),
          )
          return result
        }),
      )
    },
  )

  async function today(tx: TenantTx): Promise<string> {
    return (await tx.query<{ d: string }>(SELECT_TODAY)).rows[0]!.d
  }

  /** The day, range or (by default) today a list covers. */
  async function dateWindow(tx: TenantTx, query: { date?: string; from?: string; to?: string }) {
    if (query.date) return { lo: query.date, hi: query.date }
    if (query.from || query.to)
      return { lo: query.from ?? '2000-01-01', hi: query.to ?? '2999-12-31' }
    const day = await today(tx)
    return { lo: day, hi: day }
  }

  async function assertNotFuture(tx: TenantTx, date: string) {
    if (date > (await today(tx)))
      throw invalidError('Attendance cannot be recorded for a future date', 'date')
  }

  router.get('/roster', read, validate(roster), async (_req, res) => {
    const { query } = inputOf(res, roster)
    const { context } = getAuth(res)
    const result = await withTenant(db, context, async (tx) => {
      oneOrNotFound(
        (
          await tx.query('SELECT 1 FROM classes WHERE id = $1 AND deleted_at IS NULL', [
            query.classId,
          ])
        ).rows,
        'Class',
      )
      const date = query.date ?? (await today(tx))
      return {
        date,
        classId: query.classId,
        timezone: (await tx.query<{ timezone: string }>(SELECT_TIMEZONE)).rows[0]!.timezone,
        roster: (await tx.query(ROSTER, [query.classId, date])).rows,
      }
    })
    res.json(result)
  })

  // Records a whole class for one day (create or correct). Teachers: their classes only.
  router.put('/classes/:classId/days/:date', write, validate(classDay), async (req, res) => {
    const { params, body } = inputOf(res, classDay)
    const auth = getAuth(res)
    const result = await withTenant(db, auth.context, async (tx) => {
      const activeClass = async () =>
        oneOrNotFound(
          (
            await tx.query<{ branch_id: string }>(
              "SELECT branch_id FROM classes WHERE id = $1 AND status = 'active' AND deleted_at IS NULL",
              [params.classId],
            )
          ).rows,
          'Class',
        )
      await activeClass()
      await assertNotFuture(tx, params.date)
      const ids = body.records.map((record) => record.studentId)
      const assertActiveMembers = async () => {
        const inClass = await tx.query(
          `SELECT 1 FROM attendance_student_identities WHERE class_id = $1 AND status = 'active' AND deleted_at IS NULL AND id = ANY ($2::uuid[])`,
          [params.classId, ids],
        )
        if (inClass.rowCount !== ids.length)
          throw invalidError(
            'Some of these children are not active members of this class',
            'records',
          )
      }
      await assertActiveMembers()
      // Keep scans and manual edits serialized; a stable order avoids deadlocks between class saves.
      for (const studentId of [...ids].sort()) await lockAttendanceStudent(tx, studentId)
      await lockAttendanceClass(tx, params.classId)
      // A transfer or archival may have committed while those locks were pending.
      // Revalidate before any mark is written so a class save remains atomic.
      const cls = await activeClass()
      await assertActiveMembers()
      for (const record of body.records) {
        if (record.expectedAttendance === undefined) continue
        const current =
          (await tx.query<AttendanceBaseline>(SELECT_BASELINE, [record.studentId, params.date]))
            .rows[0] ?? null
        if (!attendanceMatches(record.expectedAttendance, current))
          throw conflictError(
            'Attendance changed since this register was loaded; reload before saving',
          )
      }
      for (const record of body.records) {
        await tx.query(UPSERT_STUDENT, [
          auth.context.orgId,
          cls.branch_id,
          params.classId,
          record.studentId,
          params.date,
          record.status,
          orNull(record.checkIn),
          orNull(record.checkOut),
          record.note,
        ])
      }
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'attendance.record',
          entity: 'class',
          entityId: params.classId,
          branchId: cls.branch_id,
          after: { date: params.date, count: body.records.length },
        },
        requestMeta(req),
      )
      return {
        date: params.date,
        classId: params.classId,
        timezone: (await tx.query<{ timezone: string }>(SELECT_TIMEZONE)).rows[0]!.timezone,
        roster: (await tx.query(ROSTER, [params.classId, params.date])).rows,
      }
    })
    res.json(result)
  })

  router.get('/students', read, validate(list), async (_req, res) => {
    const { query } = inputOf(res, list)
    const { context } = getAuth(res)
    const cursor = decodeCursor(query.cursor, cursorSchema)
    const rows = await withTenant(db, context, async (tx) => {
      const { lo: from, hi: to } = await dateWindow(tx, query)
      return (
        await tx.query<{ date: string; id: string }>(LIST_STUDENT, [
          orNull(query.branchId),
          orNull(query.classId),
          orNull(query.studentId),
          from,
          to,
          cursor?.d ?? null,
          cursor?.id ?? null,
          query.limit + 1,
        ])
      ).rows
    })
    const { items, more } = pageOf(rows, query.limit)
    const last = items[items.length - 1]
    res.json({
      items,
      nextCursor: more && last ? encodeCursor({ d: last.date, id: last.id }) : null,
    })
  })

  router.delete(
    '/students/:studentId/days/:date',
    requireRole('super_admin', 'branch_manager'),
    validate(studentDay),
    async (req, res) => {
      const { params } = inputOf(res, studentDay)
      const auth = getAuth(res)
      await withTenant(db, auth.context, async (tx) => {
        const removed = await tx.query(
          'DELETE FROM student_attendance WHERE student_id = $1 AND date = $2::date RETURNING branch_id',
          [params.studentId, params.date],
        )
        const row = removed.rows[0] as { branch_id: string } | undefined
        if (!row) throw notFoundError('Attendance record')
        await auditInTx(
          tx,
          auth.context,
          {
            action: 'attendance.delete',
            entity: 'student',
            entityId: params.studentId,
            branchId: row.branch_id,
            before: { date: params.date },
          },
          requestMeta(req),
        )
      })
      res.status(204).end()
    },
  )

  router.get('/summary', read, validate(summary), async (_req, res) => {
    const { query } = inputOf(res, summary)
    const { context } = getAuth(res)
    const rows = await withTenant(
      db,
      context,
      async (tx) =>
        (
          await tx.query<{
            studentId: string
            studentName: string
            present: number
            absent: number
            late: number
          }>(SUMMARY, [
            `${query.month}-01`,
            orNull(query.branchId),
            orNull(query.classId),
            orNull(query.studentId),
          ])
        ).rows,
    )
    const totals = rows.reduce(
      (sum, row) => ({
        present: sum.present + row.present,
        absent: sum.absent + row.absent,
        late: sum.late + row.late,
      }),
      { present: 0, absent: 0, late: 0 },
    )
    const total = totals.present + totals.absent + totals.late
    res.json({
      month: query.month,
      summary: { ...totals, total, rate: rate(totals.present, totals.late, total) },
      byStudent: rows.map((row) => {
        const rowTotal = row.present + row.absent + row.late
        return { ...row, total: rowTotal, rate: rate(row.present, row.late, rowTotal) }
      }),
    })
  })

  // ---- staff attendance (managers record it; each person reads their own) ----------------------

  router.put(
    '/staff/days/:date',
    requireRole('super_admin', 'branch_manager'),
    validate(staffDay),
    async (req, res) => {
      const { params, body } = inputOf(res, staffDay)
      const auth = getAuth(res)
      assertBranchAccess(auth, body.branchId)
      await withTenant(db, auth.context, async (tx) => {
        await assertNotFuture(tx, params.date)
        const ids = body.records.map((record) => record.userId)
        const works = await tx.query(
          `SELECT 1 FROM user_branches ub JOIN users u ON u.id = ub.user_id
          WHERE ub.branch_id = $1 AND ub.user_id = ANY ($2::uuid[]) AND u.status = 'active'
            AND u.deleted_at IS NULL AND u.role <> 'parent'`,
          [body.branchId, ids],
        )
        if (works.rowCount !== new Set(ids).size) {
          throw invalidError('Some of these people do not work in this branch', 'records')
        }
        for (const record of body.records) {
          await tx.query(UPSERT_STAFF, [
            auth.context.orgId,
            body.branchId,
            record.userId,
            params.date,
            record.status,
            orNull(record.checkIn),
            orNull(record.checkOut),
            record.note,
          ])
        }
        await auditInTx(
          tx,
          auth.context,
          {
            action: 'attendance.staff_record',
            entity: 'branch',
            entityId: body.branchId,
            branchId: body.branchId,
            after: { date: params.date, count: body.records.length },
          },
          requestMeta(req),
        )
      })
      res.status(204).end()
    },
  )

  router.get('/staff', read, validate(staffList), async (_req, res) => {
    const { query } = inputOf(res, staffList)
    const { context } = getAuth(res)
    const cursor = decodeCursor(query.cursor, cursorSchema)
    const rows = await withTenant(db, context, async (tx) => {
      const { lo: from, hi: to } = await dateWindow(tx, query)
      return (
        await tx.query<{ date: string; id: string }>(LIST_STAFF, [
          orNull(query.branchId),
          orNull(query.userId),
          from,
          to,
          cursor?.d ?? null,
          cursor?.id ?? null,
          query.limit + 1,
        ])
      ).rows
    })
    const { items, more } = pageOf(rows, query.limit)
    const last = items[items.length - 1]
    res.json({
      items,
      nextCursor: more && last ? encodeCursor({ d: last.date, id: last.id }) : null,
    })
  })

  return router
}
