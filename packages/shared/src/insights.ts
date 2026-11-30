import { z } from 'zod'
import { dateSchema, searchSchema } from './common'
import { uuidSchema } from './ids'
import { cursorPageQuerySchema } from './pagination'
import { STUDENT_STATUSES } from './students'

const window = (value: { from?: string; to?: string }, ctx: z.RefinementCtx) => {
  if (value.from && value.to && value.to < value.from) {
    ctx.addIssue({ code: 'custom', path: ['to'], message: 'to must not be before from' })
  }
}

const reportPage = {
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER).default(0),
}

export const dashboardQuerySchema = z.object({ branchId: uuidSchema.optional() }).strict()

export const teacherListQuerySchema = cursorPageQuerySchema
  .extend({ branchId: uuidSchema.optional(), q: searchSchema.optional() })
  .strict()

export const studentsReportQuerySchema = z
  .object({
    branchId: uuidSchema.optional(),
    classId: uuidSchema.optional(),
    status: z.enum(STUDENT_STATUSES).optional(),
    from: dateSchema.optional(),
    to: dateSchema.optional(),
    ...reportPage,
  })
  .strict()
  .superRefine(window)

export const attendanceReportQuerySchema = z
  .object({
    branchId: uuidSchema.optional(),
    classId: uuidSchema.optional(),
    from: dateSchema,
    to: dateSchema,
    ...reportPage,
  })
  .strict()
  .superRefine((value, ctx) => {
    window(value, ctx)
    if (value.to >= value.from && Date.parse(value.to) - Date.parse(value.from) > 92 * 86_400_000) {
      ctx.addIssue({ code: 'custom', path: ['to'], message: 'A range can span at most 92 days' })
    }
  })

export const financeReportQuerySchema = z
  .object({ branchId: uuidSchema.optional(), from: dateSchema, to: dateSchema })
  .strict()
  .superRefine(window)

export const studentReportParamsSchema = z.object({ id: uuidSchema }).strict()

export const attendanceSheetParamsSchema = z
  .object({ classId: uuidSchema, month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) })
  .strict()

export const auditListQuerySchema = cursorPageQuerySchema
  .extend({
    branchId: uuidSchema.optional(),
    actorUserId: uuidSchema.optional(),
    action: z.string().trim().min(1).max(100).optional(),
    entity: z.string().trim().min(1).max(100).optional(),
    entityId: uuidSchema.optional(),
    from: dateSchema.optional(),
    to: dateSchema.optional(),
  })
  .strict()
  .superRefine(window)
