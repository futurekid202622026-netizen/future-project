import { z } from 'zod'
import mongoose from 'mongoose'
import {
  Attendance,
  ATTENDANCE_STATUSES,
  PERSON_TYPES,
} from './attendance.model.js'
import { Student } from '../students/student.model.js'
import { ClassRoom } from '../classes/class.model.js'
import { User } from '../users/user.model.js'
import type { AuthUser } from '../users/user.types.js'
import { HttpError } from '../users/user.types.js'
import { hasPermission } from '../users/permissions.js'

export const markOneSchema = z.object({
  personType: z.enum(PERSON_TYPES).default('student'),
  studentId: z.string().optional(),
  teacherId: z.string().optional(),
  date: z.coerce.date(),
  status: z.enum(ATTENDANCE_STATUSES),
  checkIn: z.coerce.date().nullable().optional(),
  checkOut: z.coerce.date().nullable().optional(),
  note: z.string().optional().default(''),
  classId: z.string().nullable().optional(),
})

export const markBatchSchema = z.object({
  date: z.coerce.date(),
  classId: z.string().min(1),
  records: z
    .array(
      z.object({
        studentId: z.string().min(1),
        status: z.enum(ATTENDANCE_STATUSES),
        checkIn: z.coerce.date().nullable().optional(),
        checkOut: z.coerce.date().nullable().optional(),
        note: z.string().optional().default(''),
      }),
    )
    .min(1),
})

export type AttendanceDto = {
  id: string
  personType: (typeof PERSON_TYPES)[number]
  studentId: string | null
  teacherId: string | null
  personName: string | null
  branchId: string
  classId: string | null
  className: string | null
  date: string
  status: (typeof ATTENDANCE_STATUSES)[number]
  checkIn: string | null
  checkOut: string | null
  note: string
  markedBy: string
  createdAt: string
  updatedAt: string
}

export type RosterItem = {
  studentId: string
  studentName: string
  attendance: AttendanceDto | null
}

export type AttendanceSummary = {
  present: number
  absent: number
  late: number
  total: number
  rate: number
}

function assertObjectId(id: string | null | undefined, field: string) {
  if (id == null || id === '') return null
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new HttpError(400, `Invalid ${field}`)
  }
  return id
}

/** Normalize to UTC midnight for the calendar day */
export function dayStart(date: Date): Date {
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  )
}

function resolveBranchScope(actor: AuthUser, requestedBranchId?: string | null) {
  if (actor.role === 'super_admin') return requestedBranchId ?? null
  if (!actor.branchId) throw new HttpError(403, 'No branch assigned')
  if (requestedBranchId && requestedBranchId !== actor.branchId) {
    throw new HttpError(403, 'Insufficient permissions')
  }
  return actor.branchId
}

async function teacherClassIds(teacherId: string): Promise<string[]> {
  const classes = await ClassRoom.find({
    teacherIds: teacherId,
    status: 'active',
  }).select('_id')
  return classes.map((c) => c._id.toString())
}

async function assertCanAccessClass(actor: AuthUser, classId: string) {
  const classroom = await ClassRoom.findById(classId)
  if (!classroom || classroom.status !== 'active') {
    throw new HttpError(404, 'Class not found')
  }
  resolveBranchScope(actor, classroom.branchId.toString())
  if (actor.role === 'teacher') {
    const ids = await teacherClassIds(actor.id)
    if (!ids.includes(classId)) {
      throw new HttpError(403, 'Insufficient permissions')
    }
  }
  return classroom
}

async function toAttendanceDto(doc: {
  _id: { toString(): string }
  personType: (typeof PERSON_TYPES)[number]
  studentId?: { toString(): string } | null
  teacherId?: { toString(): string } | null
  branchId: { toString(): string }
  classId?: { toString(): string } | null
  date: Date
  status: (typeof ATTENDANCE_STATUSES)[number]
  checkIn?: Date | null
  checkOut?: Date | null
  note?: string | null
  markedBy: { toString(): string }
  createdAt?: Date
  updatedAt?: Date
}): Promise<AttendanceDto> {
  const studentId = doc.studentId ? doc.studentId.toString() : null
  const teacherId = doc.teacherId ? doc.teacherId.toString() : null
  const classId = doc.classId ? doc.classId.toString() : null

  const [student, teacher, classroom] = await Promise.all([
    studentId ? Student.findById(studentId).select('name') : null,
    teacherId ? User.findById(teacherId).select('name') : null,
    classId ? ClassRoom.findById(classId).select('name') : null,
  ])

  return {
    id: doc._id.toString(),
    personType: doc.personType,
    studentId,
    teacherId,
    personName: student?.name ?? teacher?.name ?? null,
    branchId: doc.branchId.toString(),
    classId,
    className: classroom?.name ?? null,
    date: doc.date.toISOString(),
    status: doc.status,
    checkIn: doc.checkIn ? doc.checkIn.toISOString() : null,
    checkOut: doc.checkOut ? doc.checkOut.toISOString() : null,
    note: doc.note ?? '',
    markedBy: doc.markedBy.toString(),
    createdAt: (doc.createdAt ?? new Date()).toISOString(),
    updatedAt: (doc.updatedAt ?? new Date()).toISOString(),
  }
}

function defaultCheckIn(status: (typeof ATTENDANCE_STATUSES)[number], date: Date) {
  if (status === 'absent') return null
  const now = new Date()
  return new Date(
    Date.UTC(
      date.getUTCFullYear(),
      date.getUTCMonth(),
      date.getUTCDate(),
      now.getUTCHours(),
      now.getUTCMinutes(),
      now.getUTCSeconds(),
    ),
  )
}

export async function markOne(
  actor: AuthUser,
  input: z.infer<typeof markOneSchema>,
) {
  const date = dayStart(input.date)
  const personType = input.personType

  if (personType === 'student') {
    const studentId = assertObjectId(input.studentId, 'studentId')
    if (!studentId) throw new HttpError(400, 'studentId is required')

    const student = await Student.findById(studentId)
    if (!student || student.status !== 'active') {
      throw new HttpError(400, 'Student not found or inactive')
    }

    resolveBranchScope(actor, student.branchId.toString())

    const classId =
      assertObjectId(input.classId ?? null, 'classId') ??
      (student.classId ? student.classId.toString() : null)

    if (actor.role === 'teacher') {
      const ids = await teacherClassIds(actor.id)
      if (!classId || !ids.includes(classId)) {
        throw new HttpError(403, 'Insufficient permissions')
      }
    }

    const checkIn =
      input.checkIn === undefined
        ? defaultCheckIn(input.status, date)
        : input.checkIn
    const checkOut = input.checkOut === undefined ? undefined : input.checkOut

    const record = await Attendance.findOneAndUpdate(
      { personType: 'student', studentId, date },
      {
        $set: {
          personType: 'student',
          studentId,
          teacherId: null,
          branchId: student.branchId,
          classId,
          date,
          status: input.status,
          ...(checkIn !== undefined ? { checkIn } : {}),
          ...(checkOut !== undefined ? { checkOut } : {}),
          note: input.note ?? '',
          markedBy: actor.id,
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    )

    return toAttendanceDto(record)
  }

  // teacher attendance
  if (actor.role === 'teacher' && input.teacherId !== actor.id) {
    throw new HttpError(403, 'Teachers can only mark their own attendance')
  }
  if (!hasPermission(actor, 'attendance')) {
    throw new HttpError(403, 'Insufficient permissions')
  }

  const teacherId = assertObjectId(input.teacherId ?? actor.id, 'teacherId')
  if (!teacherId) throw new HttpError(400, 'teacherId is required')

  const teacher = await User.findById(teacherId)
  if (!teacher || teacher.role !== 'teacher' || teacher.status !== 'active') {
    throw new HttpError(400, 'Teacher not found or inactive')
  }

  resolveBranchScope(actor, teacher.branchId ? teacher.branchId.toString() : null)
  if (!teacher.branchId) throw new HttpError(400, 'Teacher has no branch')

  const checkIn =
    input.checkIn === undefined
      ? defaultCheckIn(input.status, date)
      : input.checkIn

  const record = await Attendance.findOneAndUpdate(
    { personType: 'teacher', teacherId, date },
    {
      $set: {
        personType: 'teacher',
        teacherId,
        studentId: null,
        branchId: teacher.branchId,
        classId: null,
        date,
        status: input.status,
        ...(checkIn !== undefined ? { checkIn } : {}),
        ...(input.checkOut !== undefined ? { checkOut: input.checkOut } : {}),
        note: input.note ?? '',
        markedBy: actor.id,
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  )

  return toAttendanceDto(record)
}

export async function markBatch(
  actor: AuthUser,
  input: z.infer<typeof markBatchSchema>,
) {
  if (!hasPermission(actor, 'attendance')) {
    throw new HttpError(403, 'Insufficient permissions')
  }

  const classroom = await assertCanAccessClass(actor, input.classId)
  const date = dayStart(input.date)
  const results: AttendanceDto[] = []

  for (const row of input.records) {
    const studentId = assertObjectId(row.studentId, 'studentId')
    if (!studentId) continue

    const student = await Student.findById(studentId)
    if (
      !student ||
      student.status !== 'active' ||
      student.branchId.toString() !== classroom.branchId.toString()
    ) {
      throw new HttpError(400, `Invalid student in roster: ${row.studentId}`)
    }
    if (student.classId?.toString() !== input.classId) {
      throw new HttpError(400, `Student not in selected class: ${row.studentId}`)
    }

    const checkIn =
      row.checkIn === undefined
        ? defaultCheckIn(row.status, date)
        : row.checkIn

    const record = await Attendance.findOneAndUpdate(
      { personType: 'student', studentId, date },
      {
        $set: {
          personType: 'student',
          studentId,
          teacherId: null,
          branchId: classroom.branchId,
          classId: input.classId,
          date,
          status: row.status,
          checkIn: row.status === 'absent' ? null : checkIn,
          ...(row.checkOut !== undefined ? { checkOut: row.checkOut } : {}),
          note: row.note ?? '',
          markedBy: actor.id,
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    )

    results.push(await toAttendanceDto(record))
  }

  return results
}

export async function getRoster(
  actor: AuthUser,
  classId: string,
  dateInput: Date,
) {
  await assertCanAccessClass(actor, classId)
  const date = dayStart(dateInput)

  const students = await Student.find({
    classId,
    status: 'active',
  }).sort({ name: 1 })

  const studentIds = students.map((s) => s._id)
  const records = await Attendance.find({
    personType: 'student',
    studentId: { $in: studentIds },
    date,
  })

  const byStudent = new Map(
    await Promise.all(
      records.map(async (r) => [r.studentId!.toString(), await toAttendanceDto(r)] as const),
    ),
  )

  const roster: RosterItem[] = students.map((s) => ({
    studentId: s._id.toString(),
    studentName: s.name,
    attendance: byStudent.get(s._id.toString()) ?? null,
  }))

  return { date: date.toISOString(), classId, roster }
}

export async function listAttendance(
  actor: AuthUser,
  query: {
    branchId?: string | null
    classId?: string | null
    studentId?: string | null
    teacherId?: string | null
    personType?: string | null
    date?: string | null
    dateFrom?: string | null
    dateTo?: string | null
    limit?: number
  },
) {
  const filter: Record<string, unknown> = {}

  if (query.personType === 'student' || query.personType === 'teacher') {
    filter.personType = query.personType
  }

  if (actor.role === 'teacher') {
    const classIds = await teacherClassIds(actor.id)
    if (query.classId) {
      if (!classIds.includes(query.classId)) {
        throw new HttpError(403, 'Insufficient permissions')
      }
      filter.classId = query.classId
    } else if (!query.studentId && !query.teacherId) {
      filter.$or = [
        { classId: { $in: classIds } },
        { personType: 'teacher', teacherId: actor.id },
      ]
    }
    if (actor.branchId) filter.branchId = actor.branchId
  } else {
    const branchId = resolveBranchScope(actor, query.branchId ?? null)
    if (branchId) filter.branchId = branchId
    if (query.classId) {
      assertObjectId(query.classId, 'classId')
      filter.classId = query.classId
    }
  }

  if (query.studentId) {
    assertObjectId(query.studentId, 'studentId')
    filter.studentId = query.studentId
    filter.personType = 'student'
  }
  if (query.teacherId) {
    assertObjectId(query.teacherId, 'teacherId')
    filter.teacherId = query.teacherId
    filter.personType = 'teacher'
  }

  if (query.date) {
    filter.date = dayStart(new Date(query.date))
  } else if (query.dateFrom || query.dateTo) {
    const range: Record<string, Date> = {}
    if (query.dateFrom) range.$gte = dayStart(new Date(query.dateFrom))
    if (query.dateTo) range.$lte = dayStart(new Date(query.dateTo))
    filter.date = range
  }

  const rows = await Attendance.find(filter)
    .sort({ date: -1, createdAt: -1 })
    .limit(Math.min(Math.max(query.limit ?? 500, 1), 5000))
  return Promise.all(rows.map((r) => toAttendanceDto(r)))
}

export async function getSummary(
  actor: AuthUser,
  query: {
    studentId?: string | null
    classId?: string | null
    branchId?: string | null
    month: string // YYYY-MM
    personType?: 'student' | 'teacher'
  },
): Promise<{
  month: string
  scope: string
  summary: AttendanceSummary
  byPerson?: Array<{ id: string; name: string; summary: AttendanceSummary }>
}> {
  const [yearStr, monthStr] = query.month.split('-')
  const year = Number(yearStr)
  const month = Number(monthStr)
  if (!year || !month || month < 1 || month > 12) {
    throw new HttpError(400, 'month must be YYYY-MM')
  }

  const from = new Date(Date.UTC(year, month - 1, 1))
  const to = new Date(Date.UTC(year, month, 0)) // last day of month

  const filter: Record<string, unknown> = {
    date: { $gte: from, $lte: to },
    personType: query.personType ?? 'student',
  }

  if (query.studentId) {
    assertObjectId(query.studentId, 'studentId')
    const student = await Student.findById(query.studentId)
    if (!student) throw new HttpError(404, 'Student not found')
    resolveBranchScope(actor, student.branchId.toString())
    if (actor.role === 'teacher') {
      const ids = await teacherClassIds(actor.id)
      const classId = student.classId?.toString()
      if (!classId || !ids.includes(classId)) {
        throw new HttpError(403, 'Insufficient permissions')
      }
    }
    filter.studentId = query.studentId
  } else if (query.classId) {
    await assertCanAccessClass(actor, query.classId)
    filter.classId = query.classId
  } else {
    const branchId = resolveBranchScope(actor, query.branchId ?? null)
    if (branchId) filter.branchId = branchId
    else if (actor.role !== 'super_admin') {
      throw new HttpError(400, 'branchId, classId, or studentId required')
    }
  }

  const rows = await Attendance.find(filter)
  const summary = summarize(rows.map((r) => r.status))

  if (query.classId && !query.studentId) {
    const byId = new Map<string, (typeof ATTENDANCE_STATUSES)[number][]>()
    const nameById = new Map<string, string>()
    for (const r of rows) {
      const sid = r.studentId?.toString()
      if (!sid) continue
      if (!byId.has(sid)) byId.set(sid, [])
      byId.get(sid)!.push(r.status)
    }
    const students = await Student.find({
      _id: { $in: [...byId.keys()] },
    }).select('name')
    for (const s of students) nameById.set(s._id.toString(), s.name)

    return {
      month: query.month,
      scope: `class:${query.classId}`,
      summary,
      byPerson: [...byId.entries()].map(([id, statuses]) => ({
        id,
        name: nameById.get(id) ?? id,
        summary: summarize(statuses),
      })),
    }
  }

  return {
    month: query.month,
    scope: query.studentId
      ? `student:${query.studentId}`
      : query.branchId
        ? `branch:${query.branchId}`
        : 'all',
    summary,
  }
}

function summarize(
  statuses: Array<(typeof ATTENDANCE_STATUSES)[number]>,
): AttendanceSummary {
  const present = statuses.filter((s) => s === 'present').length
  const absent = statuses.filter((s) => s === 'absent').length
  const late = statuses.filter((s) => s === 'late').length
  const total = statuses.length
  const attended = present + late
  return {
    present,
    absent,
    late,
    total,
    rate: total === 0 ? 0 : Math.round((attended / total) * 1000) / 10,
  }
}
