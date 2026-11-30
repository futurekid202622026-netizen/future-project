import { z } from 'zod'
import { atLeastOne, nameSchema, shortText, statusSchema } from './common'
import { uuidSchema } from './ids'

/** Links to outside material must be https (no javascript:, data:, http:). */
export const httpsUrlSchema = z
  .string()
  .trim()
  .max(2000)
  .refine((value) => {
    try {
      return new URL(value).protocol === 'https:'
    } catch {
      return false
    }
  }, 'Must be an https:// link')

const sortOrder = z.number().int().min(0).max(100_000)

export const classSubjectsParamsSchema = z.object({ classId: uuidSchema }).strict()
export const subjectChildrenParamsSchema = z.object({ subjectId: uuidSchema }).strict()

export const createSubjectSchema = z
  .object({ name: nameSchema.max(100), sortOrder: sortOrder.default(0) })
  .strict()
export const updateSubjectSchema = atLeastOne(
  z
    .object({
      name: nameSchema.max(100).optional(),
      sortOrder: sortOrder.optional(),
      status: statusSchema.optional(),
    })
    .strict(),
)

const lessonFields = {
  title: nameSchema.max(200),
  sortOrder: sortOrder.default(0),
  published: z.boolean().default(false),
  pdfFileId: uuidSchema.nullish(),
  videoUrl: httpsUrlSchema.nullish(),
  quizUrl: httpsUrlSchema.nullish(),
  meetingUrl: httpsUrlSchema.nullish(),
  homeworkText: shortText(5000).default(''),
  homeworkDueAt: z.iso.datetime({ offset: true }).nullish(),
  textbookId: uuidSchema.nullish(),
  pageFrom: z.number().int().min(0).max(10_000).nullish(),
  pageTo: z.number().int().min(0).max(10_000).nullish(),
}

const pages = (
  value: { pageFrom?: number | null; pageTo?: number | null },
  ctx: z.RefinementCtx,
) => {
  if (value.pageFrom != null && value.pageTo != null && value.pageTo < value.pageFrom) {
    ctx.addIssue({
      code: 'custom',
      path: ['pageTo'],
      message: 'pageTo must not be before pageFrom',
    })
  }
}

export const createLessonSchema = z.object(lessonFields).strict().superRefine(pages)

export const updateLessonSchema = atLeastOne(
  z
    .object({
      title: lessonFields.title.optional(),
      sortOrder: sortOrder.optional(),
      published: z.boolean().optional(),
      pdfFileId: uuidSchema.nullable().optional(),
      videoUrl: httpsUrlSchema.nullable().optional(),
      quizUrl: httpsUrlSchema.nullable().optional(),
      meetingUrl: httpsUrlSchema.nullable().optional(),
      homeworkText: shortText(5000).optional(),
      homeworkDueAt: z.iso.datetime({ offset: true }).nullable().optional(),
      textbookId: uuidSchema.nullable().optional(),
      pageFrom: z.number().int().min(0).max(10_000).nullable().optional(),
      pageTo: z.number().int().min(0).max(10_000).nullable().optional(),
    })
    .strict()
    .superRefine(pages),
)

export const createTextbookSchema = z
  .object({
    title: nameSchema.max(200),
    fileId: uuidSchema.nullish(),
    notes: shortText(2000).default(''),
  })
  .strict()

export const updateTextbookSchema = atLeastOne(
  z
    .object({
      title: nameSchema.max(200).optional(),
      fileId: uuidSchema.nullable().optional(),
      notes: shortText(2000).optional(),
    })
    .strict(),
)
