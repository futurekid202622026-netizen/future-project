import { z } from 'zod'
import { atLeastOne, nameSchema, searchSchema, statusSchema } from './common'
import { uuidSchema } from './ids'

const ageRange = (value: { ageMin?: number; ageMax?: number }, ctx: z.RefinementCtx) => {
  if (value.ageMin !== undefined && value.ageMax !== undefined && value.ageMax < value.ageMin) {
    ctx.addIssue({ code: 'custom', path: ['ageMax'], message: 'ageMax must be at least ageMin' })
  }
}

export const createClassSchema = z
  .object({
    branchId: uuidSchema,
    name: nameSchema.max(100),
    stageId: uuidSchema.nullable().optional(),
    capacity: z.number().int().min(1).max(500).default(20),
    ageMin: z.number().int().min(0).max(18).default(2),
    ageMax: z.number().int().min(0).max(18).default(5),
    teacherIds: z.array(uuidSchema).max(20).default([]),
  })
  .strict()
  .superRefine(ageRange)

export const updateClassSchema = atLeastOne(
  z
    .object({
      name: nameSchema.max(100).optional(),
      // Omitted retains the stage; null intentionally removes the association.
      stageId: uuidSchema.nullable().optional(),
      capacity: z.number().int().min(1).max(500).optional(),
      ageMin: z.number().int().min(0).max(18).optional(),
      ageMax: z.number().int().min(0).max(18).optional(),
      status: statusSchema.optional(),
      // Omitted keeps the current teachers; [] intentionally clears them.
      teacherIds: z.array(uuidSchema).max(20).optional(),
    })
    .strict()
    .superRefine(ageRange),
)

export const classTeachersSchema = z.object({ teacherIds: z.array(uuidSchema).max(20) }).strict()

export const classListQuerySchema = z
  .object({
    branchId: uuidSchema.optional(),
    status: statusSchema.optional(),
    q: searchSchema.optional(),
  })
  .strict()

const stageAge = z.number().int().min(0).max(18).nullable()
const stageFields = {
  name: nameSchema.max(80),
  ageMin: stageAge,
  ageMax: stageAge,
  status: statusSchema,
  sortOrder: z.number().int().min(0).max(10_000),
}
const stageRange = (
  value: { ageMin: number | null; ageMax: number | null },
  ctx: z.RefinementCtx,
) => {
  if ((value.ageMin === null) !== (value.ageMax === null)) {
    ctx.addIssue({
      code: 'custom',
      path: ['ageMax'],
      message: 'Provide both ages or leave both empty',
    })
  } else if (value.ageMin !== null && value.ageMax !== null && value.ageMax < value.ageMin) {
    ctx.addIssue({ code: 'custom', path: ['ageMax'], message: 'ageMax must be at least ageMin' })
  }
}

export const createEducationStageSchema = z
  .object({
    ...stageFields,
    ageMin: stageAge.default(null),
    ageMax: stageAge.default(null),
    status: statusSchema.default('active'),
    sortOrder: stageFields.sortOrder.default(0),
  })
  .strict()
  .superRefine(stageRange)

// A catalog PATCH includes its reviewed revision and at least one editable field.
export const updateEducationStageSchema = z
  .object({
    name: stageFields.name.optional(),
    ageMin: stageFields.ageMin.optional(),
    ageMax: stageFields.ageMax.optional(),
    status: stageFields.status.optional(),
    sortOrder: stageFields.sortOrder.optional(),
    expectedRevision: z.string().regex(/^[1-9]\d{0,18}$/),
  })
  .strict()
  .refine(
    (value) =>
      Object.entries(value).some(
        ([key, entry]) => key !== 'expectedRevision' && entry !== undefined,
      ),
    {
      message: 'Provide at least one field to change',
    },
  )
  .superRefine((value, ctx) => {
    if (value.ageMin !== undefined && value.ageMax !== undefined)
      stageRange({ ageMin: value.ageMin, ageMax: value.ageMax }, ctx)
  })

export const deleteEducationStageSchema = z
  .object({ expectedRevision: z.string().regex(/^[1-9]\d{0,18}$/) })
  .strict()

export const educationStageListQuerySchema = z.object({ status: statusSchema.optional() }).strict()

export type EducationStage = {
  id: string
  name: string
  ageMin: number | null
  ageMax: number | null
  status: 'active' | 'inactive'
  sortOrder: number
  revision: string
}
