import { z } from 'zod'

export const GUARDIAN_NURSERY_RIGHTS = [
  'education',
  'attendance',
  'meetings',
  'pickup',
  'finance',
  'health',
  'submitWork',
] as const

/** Finance and health remain reserved. */
export const guardianNurseryRightsSchema = z
  .object({
    education: z.boolean(),
    attendance: z.boolean(),
    meetings: z.boolean(),
    pickup: z.boolean(),
    finance: z.literal(false),
    health: z.literal(false),
    submitWork: z.boolean(),
  })
  .strict()

/** Zero describes an unchanged legacy link; bigint revisions remain strings end to end. */
export const guardianNurseryRightsRevisionSchema = z
  .string()
  .regex(/^(0|[1-9]\d{0,18})$/)
  .refine((value) => value.length < 19 || value <= '9223372036854775807', 'Invalid revision')

const date = z.iso.date().refine((value) => value >= '0001-01-01', 'Invalid date')

export const updateGuardianNurseryRightsSchema = z
  .object({
    expectedRevision: guardianNurseryRightsRevisionSchema,
    validFrom: date,
    validUntil: date.nullable(),
    rights: guardianNurseryRightsSchema,
    reason: z.string().trim().min(1).max(1000),
  })
  .strict()
  .refine((value) => value.validUntil === null || value.validUntil >= value.validFrom, {
    path: ['validUntil'],
    message: 'End date cannot precede start date',
  })
  .refine((value) => !value.rights.submitWork || value.rights.education, {
    path: ['rights', 'submitWork'],
    message: 'Homework submission requires education access',
  })

export type GuardianNurseryRights = z.infer<typeof guardianNurseryRightsSchema>
export type UpdateGuardianNurseryRights = z.infer<typeof updateGuardianNurseryRightsSchema>

export type GuardianNurseryRightsVersion = {
  revision: string
  validFrom: string
  validUntil: string | null
  rights: GuardianNurseryRights
  reason: string
  createdAt: string
  createdBy: string
}

export type GuardianNurseryRightsDetail = {
  studentId: string
  guardianId: string
  revision: string
  mode: 'legacy' | 'explicit'
  today: string
  linkActive: boolean
  legacyCanPickup: boolean
  effectiveRights: GuardianNurseryRights
  current: GuardianNurseryRightsVersion | null
  history: GuardianNurseryRightsVersion[]
}
