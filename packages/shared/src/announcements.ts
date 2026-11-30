import { z } from 'zod'
import { uuidSchema } from './ids'

export const announcementTargetSchema = z.enum(['branch', 'class', 'group'])
export const announcementAudienceSchema = z.enum(['parents', 'staff', 'both'])
export const announcementStatusSchema = z.enum(['draft', 'published', 'withdrawn'])
const fields = z.object({
  branchId: uuidSchema,
  targetKind: announcementTargetSchema,
  classId: uuidSchema.nullable(),
  groupId: uuidSchema.nullable(),
  audience: announcementAudienceSchema,
  title: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(5000),
})
const scopeMatches = (v: z.infer<typeof fields>) =>
  v.targetKind === 'branch'
    ? v.classId === null && v.groupId === null
    : v.targetKind === 'class'
      ? v.classId !== null && v.groupId === null
      : v.groupId !== null && v.classId === null
const revision = z.string().regex(/^[1-9]\d{0,17}$/)
export const announcementDraftSchema = fields
  .strict()
  .refine(scopeMatches, { message: 'اختر نطاق الإعلان الصحيح' })
export const announcementEditSchema = fields
  .extend({ expectedRevision: revision })
  .strict()
  .refine(scopeMatches, { message: 'اختر نطاق الإعلان الصحيح' })
export const announcementTransitionSchema = z.object({ expectedRevision: revision }).strict()
export const announcementListQuerySchema = z
  .object({
    branchId: uuidSchema.optional(),
    status: announcementStatusSchema.optional(),
    cursor: uuidSchema.optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict()
export const announcementTargetsQuerySchema = z
  .object({ branchId: uuidSchema, kind: announcementTargetSchema })
  .strict()
export const announcementSchema = fields
  .extend({
    id: uuidSchema,
    status: announcementStatusSchema,
    revision,
    branchName: z.string(),
    targetName: z.string(),
    targetAvailable: z.boolean(),
    publishedAt: z.iso.datetime({ offset: true }).nullable(),
  })
  .strict()
export const announcementFeedSchema = z
  .object({ items: z.array(announcementSchema), nextCursor: uuidSchema.nullable() })
  .strict()
export const notificationAnnouncementSchema = z
  .object({
    notificationId: uuidSchema,
    announcementId: uuidSchema,
    title: z.string(),
    body: z.string(),
    branchName: z.string(),
    targetKind: announcementTargetSchema,
    targetName: z.string(),
    publishedAt: z.iso.datetime({ offset: true }),
  })
  .strict()
export type AnnouncementDraft = z.infer<typeof announcementDraftSchema>
export type Announcement = z.infer<typeof announcementSchema>
