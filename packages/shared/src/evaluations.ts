import { z } from 'zod'
import { atLeastOne, dateSchema, monthSchema, nameSchema, shortText } from './common'
import { uuidSchema } from './ids'
import { cursorPageQuerySchema } from './pagination'

/** Default developmental criteria per age group (ported from the legacy platform). */
export const DEFAULT_CRITERIA: Record<string, readonly string[]> = {
  '2-3': [
    'التواصل اللغوي',
    'المهارات الحركية الكبرى',
    'المهارات الحركية الدقيقة',
    'التفاعل الاجتماعي',
    'الاستقلالية',
  ],
  '3-4': [
    'اللغة والتعبير',
    'الإدراك والتركيز',
    'المهارات الحركية',
    'التعاون مع الأقران',
    'الإبداع والخيال',
  ],
  '4-5': [
    'القراءة المبكرة',
    'العد والحساب البسيط',
    'المهارات الحركية',
    'السلوك والانضباط',
    'العمل الجماعي',
  ],
  general: ['التطور المعرفي', 'التطور الاجتماعي', 'التطور الحركي', 'اللغة والتواصل', 'الاستقلالية'],
}

const criterion = z
  .object({
    name: nameSchema.max(100),
    score: z.number().int().min(0).max(5),
    note: shortText(500).default(''),
  })
  .strict()

export const evaluationParamsSchema = z
  .object({ studentId: uuidSchema, month: monthSchema })
  .strict()

export const evaluationBodySchema = z
  .object({
    ageGroup: shortText(30).min(1).default('general'),
    criteria: z.array(criterion).min(1).max(30),
    overallNote: shortText(2000).default(''),
  })
  .strict()
  .superRefine((value, ctx) => {
    const names = value.criteria.map((entry) => entry.name.toLowerCase())
    if (new Set(names).size !== names.length) {
      ctx.addIssue({
        code: 'custom',
        path: ['criteria'],
        message: 'Each criterion can appear once',
      })
    }
  })

export const evaluationListQuerySchema = cursorPageQuerySchema
  .extend({
    studentId: uuidSchema.optional(),
    classId: uuidSchema.optional(),
    branchId: uuidSchema.optional(),
    month: monthSchema.optional(),
  })
  .strict()

export const criteriaQuerySchema = z.object({ ageGroup: shortText(30).optional() }).strict()

export const evaluationPublishSchema = z
  .object({
    expectedFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    expectedPublishedReportId: uuidSchema.nullable(),
    expectedPublicationRevision: z.string().regex(/^(0|[1-9]\d{0,17})$/),
  })
  .strict()

export const evaluationReportSchema = z
  .object({
    id: uuidSchema,
    studentName: z.string(),
    branchName: z.string(),
    month: monthSchema,
    ageGroup: z.string(),
    overallNote: z.string(),
    criteria: z.array(criterion),
    averageScore: z.number().min(0).max(5),
    publishedAt: z.iso.datetime({ offset: true }),
  })
  .strict()
export const notificationEvaluationSchema = evaluationReportSchema
  .extend({ notificationId: uuidSchema })
  .strict()

export const BEHAVIOR_TYPES = ['positive', 'negative'] as const

export const createBehaviorSchema = z
  .object({
    studentId: uuidSchema,
    type: z.enum(BEHAVIOR_TYPES),
    description: z.string().trim().min(3).max(2000),
    occurredOn: dateSchema.optional(),
  })
  .strict()

export const updateBehaviorSchema = atLeastOne(
  z
    .object({
      type: z.enum(BEHAVIOR_TYPES).optional(),
      description: z.string().trim().min(3).max(2000).optional(),
      occurredOn: dateSchema.optional(),
    })
    .strict(),
)

export const behaviorListQuerySchema = cursorPageQuerySchema
  .extend({
    studentId: uuidSchema.optional(),
    type: z.enum(BEHAVIOR_TYPES).optional(),
    from: dateSchema.optional(),
    to: dateSchema.optional(),
  })
  .strict()
