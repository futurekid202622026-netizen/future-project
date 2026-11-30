import { z } from 'zod'
import { uuidSchema } from './ids'
import { timetableManagedSchema } from './timetable'

const uuid = uuidSchema.transform((v) => v.toLowerCase())
const revision = z.string().regex(/^[1-9]\d{0,17}$/)
const hash = z.string().regex(/^[a-f0-9]{64}$/)
const clock = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)
export const weeklySlotSchema = z
  .object({
    id: uuid,
    weekday: z.number().int().min(0).max(6),
    title: z.string().trim().min(1).max(200),
    teacherId: uuid,
    startTime: clock,
    endTime: clock,
  })
  .strict()
  .refine((v) => v.endTime > v.startTime, {
    message: 'نهاية الحصة يجب أن تلي بدايتها في نفس اليوم',
  })
export const weeklyDefinitionSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    startsOn: z.iso.date(),
    endsOn: z.iso.date(),
    slots: z.array(weeklySlotSchema).min(1).max(70),
  })
  .strict()
  .refine(
    (v) =>
      Date.parse(v.endsOn) >= Date.parse(v.startsOn) &&
      Date.parse(v.endsOn) - Date.parse(v.startsOn) <= 365 * 86400000,
    { message: 'اختر فترة صحيحة لا تتجاوز سنة واحدة' },
  )
  .refine((v) => new Set(v.slots.map((s) => s.id)).size === v.slots.length, {
    message: 'كل حصة في النموذج لها معرّف مستقل',
  })
const scope = z.object({
  branchId: uuid,
  targetKind: z.enum(['class', 'group']),
  classId: uuid.nullable(),
  groupId: uuid.nullable(),
})
export const weeklyCreateSchema = scope
  .extend(weeklyDefinitionSchema.shape)
  .strict()
  .refine((v) =>
    v.targetKind === 'class'
      ? v.classId !== null && v.groupId === null
      : v.groupId !== null && v.classId === null,
  )
  .refine(
    (v) =>
      weeklyDefinitionSchema.safeParse({
        title: v.title,
        startsOn: v.startsOn,
        endsOn: v.endsOn,
        slots: v.slots,
      }).success,
  )
export const weeklyEditSchema = z
  .object({ expectedRevision: revision, definition: weeklyDefinitionSchema })
  .strict()
export const weeklyPreviewRequestSchema = z
  .object({ expectedRevision: revision, definition: weeklyDefinitionSchema.optional() })
  .strict()
export const weeklyApplySchema = weeklyPreviewRequestSchema.extend({ previewHash: hash }).strict()
export const weeklyPatchSchema = z
  .object({
    id: uuid,
    expectedRevision: revision,
    title: z.string().trim().min(1).max(200),
    teacherId: uuid,
    startsAt: z.iso.datetime({ offset: true }),
    endsAt: z.iso.datetime({ offset: true }),
    status: z.enum(['scheduled', 'cancelled']),
  })
  .strict()
export const weeklyWeekQuerySchema = z.object({ date: z.iso.date() }).strict()
export const weeklyWeekPreviewSchema = z
  .object({
    expectedRevision: revision,
    weekStart: z.iso.date(),
    changes: z.array(weeklyPatchSchema).min(1).max(100),
  })
  .strict()
  .refine((v) => new Set(v.changes.map((p) => p.id)).size === v.changes.length)
export const weeklyWeekApplySchema = weeklyWeekPreviewSchema
  .safeExtend({ previewHash: hash })
  .strict()
export const weeklyTeacherQuerySchema = z
  .object({
    branchId: uuid,
    classId: uuid.optional(),
    groupId: uuid.optional(),
    startsOn: z.iso.date(),
    endsOn: z.iso.date(),
    weekday: z.coerce.number().int().min(0).max(6),
  })
  .strict()
  .refine((v) => !!v.classId !== !!v.groupId)
  .refine(
    (v) =>
      Date.parse(v.endsOn) >= Date.parse(v.startsOn) &&
      Date.parse(v.endsOn) - Date.parse(v.startsOn) <= 365 * 86400000,
  )
export const weeklyListQuerySchema = z
  .object({
    branchId: uuid.optional(),
    cursor: uuid.optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict()
export const weeklyPlanSchema = scope
  .extend(weeklyDefinitionSchema.shape)
  .extend({
    id: uuid,
    timezone: z.string(),
    status: z.enum(['draft', 'active']),
    revision,
    branchName: z.string(),
    targetName: z.string(),
    exceptionCount: z.number().int().nonnegative(),
    protectedWeekCount: z.number().int().nonnegative(),
    futureCount: z.number().int().nonnegative(),
  })
  .strict()
export const weeklyFeedSchema = z
  .object({ items: z.array(weeklyPlanSchema), nextCursor: uuid.nullable() })
  .strict()
export const weeklyWeekSchema = z
  .object({
    plan: weeklyPlanSchema,
    weekStart: z.iso.date(),
    protected: z.boolean(),
    items: z.array(timetableManagedSchema),
  })
  .strict()
export const weeklyPreviewSchema = z
  .object({
    requiresCancellation: z.boolean().default(false),
    previewHash: hash,
    mode: z.enum(['template', 'week']),
    timezone: z.string(),
    newCount: z.number().int().nonnegative(),
    replaceCount: z.number().int().nonnegative(),
    changedCount: z.number().int().nonnegative(),
    preservedExceptions: z.number().int().nonnegative(),
    preservedWeeks: z.number().int().nonnegative(),
    skippedPast: z.number().int().nonnegative(),
    noOp: z.boolean(),
    issueCount: z.number().int().nonnegative(),
    issues: z.array(z.object({ date: z.string(), message: z.string() }).strict()),
    examples: z.array(
      z
        .object({
          date: z.iso.date(),
          title: z.string(),
          teacherName: z.string(),
          action: z.enum(['scheduled', 'cancelled']).default('scheduled'),
          startsAt: z.iso.datetime({ offset: true }),
          endsAt: z.iso.datetime({ offset: true }),
        })
        .strict(),
    ),
  })
  .strict()
export const notificationWeeklyPlanSchema = z
  .object({
    notificationId: uuid,
    planId: uuid,
    title: z.string(),
    branchName: z.string(),
    targetName: z.string(),
    timezone: z.string(),
    weekOf: z.iso.date(),
    availableFrom: z.iso.date(),
    availableUntil: z.iso.date(),
    sessionCount: z.number().int().nonnegative(),
    removedCount: z.number().int().nonnegative(),
  })
  .strict()
export type WeeklySlot = z.infer<typeof weeklySlotSchema>
export type WeeklyDefinition = z.infer<typeof weeklyDefinitionSchema>
export type WeeklyPlan = z.infer<typeof weeklyPlanSchema>
export type WeeklyPreview = z.infer<typeof weeklyPreviewSchema>
export type WeeklyPatch = z.infer<typeof weeklyPatchSchema>
