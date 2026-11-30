import { z } from 'zod'
import { emailSchema, nameSchema, phoneSchema } from './common'
import { uuidSchema } from './ids'
import { GUARDIAN_RELATIONS } from './students'
import { guardianNurseryRightsRevisionSchema } from './guardian-nursery-rights'

const date = z.iso.date().refine((value) => value >= '0001-01-01', 'Invalid date')
export const familyGuardianSchema = z
  .object({ name: nameSchema, phone: phoneSchema, email: emailSchema.nullable() })
  .strict()
export const familyServiceScopeSchema = z
  .object({
    serviceId: uuidSchema,
    branchId: uuidSchema,
    education: z.boolean(),
    attendance: z.boolean(),
    meetings: z.boolean(),
    finance: z.literal(false),
    health: z.literal(false),
    submitWork: z.literal(false),
    pickup: z.literal(false),
  })
  .strict()
export const updateLearnerFamilySchema = z
  .object({
    expectedRevision: guardianNurseryRightsRevisionSchema,
    relation: z.enum(GUARDIAN_RELATIONS),
    active: z.boolean(),
    validFrom: date,
    validUntil: date.nullable(),
    reason: z.string().trim().min(1).max(1000),
    scopes: z.array(familyServiceScopeSchema).max(30),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.validUntil !== null && value.validUntil < value.validFrom)
      ctx.addIssue({
        code: 'custom',
        path: ['validUntil'],
        message: 'End date cannot precede start date',
      })
    if (!value.active && value.scopes.length)
      ctx.addIssue({
        code: 'custom',
        path: ['scopes'],
        message: 'A revoked link cannot grant service rights',
      })
    const keys = value.scopes.map(
      (scope) => `${scope.serviceId.toLowerCase()}:${scope.branchId.toLowerCase()}`,
    )
    if (new Set(keys).size !== keys.length)
      ctx.addIssue({ code: 'custom', path: ['scopes'], message: 'Duplicate service and branch' })
  })
export type FamilyGuardian = {
  id: string
  name: string
  phone: string
  email: string | null
  hasAccount: boolean
}
export type FamilyServiceScope = z.infer<typeof familyServiceScopeSchema>
export type LearnerFamilyInput = z.infer<typeof updateLearnerFamilySchema>
export type LearnerFamilyVersion = Omit<LearnerFamilyInput, 'expectedRevision'> & {
  revision: string
  createdAt: string
  createdBy: string
}
export type LearnerFamilyDetail = {
  learnerId: string
  guardian: FamilyGuardian
  today: string
  revision: string
  current: LearnerFamilyVersion | null
  history: LearnerFamilyVersion[]
  nextCursor: string | null
  linkInEffect: boolean
  configuredScopes: (FamilyServiceScope & {
    serviceName: string
    branchName: string
    available: boolean
  })[]
}
