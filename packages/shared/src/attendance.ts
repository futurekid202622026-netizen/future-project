import { z } from 'zod'
import { dateSchema, shortText } from './common'
import { uuidSchema } from './ids'
import { cursorPageQuerySchema } from './pagination'

export const ATTENDANCE_STATUSES = ['present', 'absent', 'late'] as const
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number]

const timestamp = z.iso.datetime({ offset: true })
const monthKey = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Expected YYYY-MM')

const recordFields = {
  status: z.enum(ATTENDANCE_STATUSES),
  checkIn: timestamp.nullish(),
  checkOut: timestamp.nullish(),
  note: shortText(1000).default(''),
}

export const classDayParamsSchema = z.object({ classId: uuidSchema, date: dateSchema }).strict()
export const attendanceApprovalSchema = z
  .object({ expectedFingerprint: z.string().regex(/^[a-f0-9]{64}$/) })
  .strict()
export const attendanceCheckoutSchema = z
  .object({
    expectedAttendance: z
      .object({
        status: z.enum(ATTENDANCE_STATUSES),
        checkIn: timestamp.nullable(),
        checkOut: timestamp.nullable(),
        note: z.string().max(1000),
      })
      .strict(),
  })
  .strict()
export const notificationAttendanceSchema = z
  .object({
    notificationId: uuidSchema,
    studentName: z.string(),
    branchName: z.string(),
    className: z.string(),
    date: dateSchema,
    status: z.enum(ATTENDANCE_STATUSES),
    checkIn: timestamp.nullable(),
    checkOut: timestamp.nullable(),
    absenceApproved: z.boolean(),
    kind: z.enum([
      'attendance_arrived',
      'attendance_departed',
      'attendance_absent',
      'attendance_corrected',
    ]),
  })
  .strict()

const expectedAttendanceSchema = z
  .object({
    status: z.enum(ATTENDANCE_STATUSES),
    checkIn: timestamp.nullable(),
    checkOut: timestamp.nullable(),
    note: z.string().max(1000),
  })
  .strict()
  .nullable()
  .optional()

export const classDayBodySchema = z
  .object({
    records: z
      .array(
        z
          .object({
            studentId: uuidSchema,
            ...recordFields,
            expectedAttendance: expectedAttendanceSchema,
          })
          .strict(),
      )
      .min(1)
      .max(300),
  })
  .strict()
  .superRefine((value, ctx) => {
    const ids = value.records.map((record) => record.studentId)
    if (new Set(ids).size !== ids.length) {
      ctx.addIssue({ code: 'custom', path: ['records'], message: 'A child appears twice' })
    }
  })

export const rosterQuerySchema = z
  .object({ classId: uuidSchema, date: dateSchema.optional() })
  .strict()

const range = (value: { from?: string; to?: string }, ctx: z.RefinementCtx) => {
  if (value.from && value.to) {
    if (value.to < value.from) {
      ctx.addIssue({ code: 'custom', path: ['to'], message: 'to must not be before from' })
    } else if (Date.parse(value.to) - Date.parse(value.from) > 92 * 86_400_000) {
      ctx.addIssue({ code: 'custom', path: ['to'], message: 'A range can span at most 92 days' })
    }
  }
}

export const attendanceListQuerySchema = cursorPageQuerySchema
  .extend({
    branchId: uuidSchema.optional(),
    classId: uuidSchema.optional(),
    studentId: uuidSchema.optional(),
    date: dateSchema.optional(),
    from: dateSchema.optional(),
    to: dateSchema.optional(),
  })
  .strict()
  .superRefine(range)

export const attendanceSummaryQuerySchema = z
  .object({
    month: monthKey,
    branchId: uuidSchema.optional(),
    classId: uuidSchema.optional(),
    studentId: uuidSchema.optional(),
  })
  .strict()

export const staffDayParamsSchema = z.object({ date: dateSchema }).strict()

export const staffDayBodySchema = z
  .object({
    branchId: uuidSchema,
    records: z
      .array(z.object({ userId: uuidSchema, ...recordFields }).strict())
      .min(1)
      .max(200),
  })
  .strict()

export const staffAttendanceQuerySchema = cursorPageQuerySchema
  .extend({
    branchId: uuidSchema.optional(),
    userId: uuidSchema.optional(),
    from: dateSchema.optional(),
    to: dateSchema.optional(),
  })
  .strict()
  .superRefine(range)

export const studentDayParamsSchema = z.object({ studentId: uuidSchema, date: dateSchema }).strict()
