import { z } from 'zod'
import { uuidSchema } from './ids'
const fields = z.object({
  branchId: uuidSchema,
  targetKind: z.enum(['class', 'group']),
  classId: uuidSchema.nullable(),
  groupId: uuidSchema.nullable(),
  teacherId: uuidSchema,
  title: z.string().trim().min(1).max(200),
  startsAt: z.iso.datetime({ offset: true }),
  endsAt: z.iso.datetime({ offset: true }),
})
const scope = (v: z.infer<typeof fields>) =>
  v.targetKind === 'class'
    ? v.classId !== null && v.groupId === null
    : v.groupId !== null && v.classId === null
const times = (v: z.infer<typeof fields>) =>
  Date.parse(v.endsAt) > Date.parse(v.startsAt) &&
  Date.parse(v.endsAt) - Date.parse(v.startsAt) <= 86400000
export const timetableDraftSchema = fields
  .strict()
  .refine(scope, { message: 'اختر فصلًا أو مجموعة' })
  .refine(times, { message: 'اختر بداية ونهاية صحيحتين خلال 24 ساعة' })
const revision = z.string().regex(/^[1-9]\d{0,17}$/)
export const timetableEditSchema = fields
  .extend({ expectedRevision: revision })
  .strict()
  .refine(scope)
  .refine(times)
export const timetableTransitionSchema = z.object({ expectedRevision: revision }).strict()
export const timetableWeekQuerySchema = z
  .object({
    weekOf: z.iso.date().optional(),
    branchId: uuidSchema.optional(),
    planId: uuidSchema.optional(),
  })
  .strict()
export const timetableTeacherQuerySchema = z
  .object({
    branchId: uuidSchema,
    classId: uuidSchema.optional(),
    groupId: uuidSchema.optional(),
    startsAt: z.iso.datetime({ offset: true }),
    endsAt: z.iso.datetime({ offset: true }),
  })
  .strict()
  .refine((v) => !!v.classId !== !!v.groupId)
export const timetablePublicSchema = z
  .object({
    id: uuidSchema,
    title: z.string(),
    status: z.enum(['scheduled', 'cancelled']),
    branchName: z.string(),
    targetKind: z.enum(['class', 'group']),
    targetName: z.string(),
    teacherName: z.string().nullable(),
    startsAt: z.iso.datetime({ offset: true }),
    endsAt: z.iso.datetime({ offset: true }),
    previousStartsAt: z.iso.datetime({ offset: true }).nullable(),
    previousEndsAt: z.iso.datetime({ offset: true }).nullable(),
  })
  .strict()
export const timetableManagedSchema = fields
  .extend({
    id: uuidSchema,
    revision,
    planId: uuidSchema.nullable().default(null),
    planWeekStart: z.iso.date().nullable().default(null),
    planException: z.boolean().default(false),
    status: z.enum(['draft', 'scheduled', 'cancelled']),
    branchName: z.string(),
    targetName: z.string(),
    teacherName: z.string().nullable(),
    previousStartsAt: z.iso.datetime({ offset: true }).nullable(),
    previousEndsAt: z.iso.datetime({ offset: true }).nullable(),
  })
  .strict()
export const timetableFeedSchema = z
  .object({ weekOf: z.iso.date(), items: z.array(timetablePublicSchema) })
  .strict()
export const timetableManagedFeedSchema = z
  .object({ weekOf: z.iso.date(), items: z.array(timetableManagedSchema) })
  .strict()
export const notificationSessionSchema = timetablePublicSchema
  .extend({
    notificationId: uuidSchema,
    assignmentStatus: z.enum(['assigned', 'removed']).nullable().optional(),
  })
  .strict()
export type TimetableDraft = z.infer<typeof timetableDraftSchema>
export type TimetableManaged = z.infer<typeof timetableManagedSchema>
export type TimetablePublic = z.infer<typeof timetablePublicSchema>
