import { z } from 'zod'
import { nameSchema } from './common'
import { uuidSchema } from './ids'
import { serviceScopeRevisionSchema } from './service-scopes'

export const SERVICE_POLICY_CATEGORIES = [
  'registration',
  'billing',
  'attendance',
  'family_access',
  'report_publishing',
  'documents',
  'other',
] as const
export const SERVICE_POLICY_STATUSES = ['draft', 'submitted', 'returned', 'approved'] as const
const reason = z.string().trim().min(1).max(1000)
export const courseRegistrationRulesSchema = z
  .object({
    schemaVersion: z.literal(1),
    groupSelection: z.enum(['family_choice', 'staff_assignment']).nullable(),
    seatConfirmation: z.enum(['before_payment', 'after_payment']).nullable(),
    learnerAccess: z.enum(['family_only', 'learner_allowed']).nullable(),
  })
  .strict()
export type CourseRegistrationRules = z.infer<typeof courseRegistrationRulesSchema>
/** Choice completeness only; this is neither approval nor enrollment readiness. */
export function registrationRulesComplete(value: unknown): value is CourseRegistrationRules {
  const parsed = courseRegistrationRulesSchema.safeParse(value)
  return parsed.success && Object.values(parsed.data).every((field) => field !== null)
}
/** One explicit activation action; institutional choices still have no defaults. */
export const quickRegistrationPolicySchema = z
  .object({
    policyId: uuidSchema,
    name: nameSchema,
    branchId: uuidSchema.nullable(),
    expectedVersionId: uuidSchema.nullable(),
    expectedRevision: serviceScopeRevisionSchema.nullable(),
    content: z.string().max(20000),
    registrationRules: courseRegistrationRulesSchema.refine(
      registrationRulesComplete,
      'Choose all three registration rules',
    ),
  })
  .strict()
  .refine(
    (v) => (v.expectedVersionId === null) === (v.expectedRevision === null),
    'Expected version and revision must be provided together',
  )
const fields = {
  content: z.string().max(20000),
  ownerUserId: uuidSchema.nullable(),
  effectiveFrom: z.iso
    .date()
    .refine((value) => value >= '0001-01-01')
    .nullable(),
}
export const createServicePolicySchema = z
  .object({
    name: nameSchema,
    category: z.enum(SERVICE_POLICY_CATEGORIES),
    branchId: uuidSchema.nullable(),
    reason,
  })
  .strict()
export const servicePolicyDraftSchema = z
  .object({
    ...fields,
    expectedRevision: serviceScopeRevisionSchema,
    // Omission preserves saved rules, including when older clients edit text.
    registrationRules: courseRegistrationRulesSchema.nullable().optional(),
    reason,
  })
  .strict()
export const servicePolicyActionSchema = z
  .object({
    action: z.enum(['submit', 'return', 'approve']),
    expectedRevision: serviceScopeRevisionSchema,
    reason,
  })
  .strict()
export const newServicePolicyVersionSchema = z
  .object({
    expectedLatestVersion: z.number().int().min(0).max(2147483646),
    reason,
  })
  .strict()
export type ServicePolicyVersion = {
  id: string
  versionNumber: number
  revision: string
  status: (typeof SERVICE_POLICY_STATUSES)[number]
  content: string
  registrationRules: CourseRegistrationRules | null
  ownerUserId: string | null
  effectiveFrom: string | null
  reason: string
  createdAt: string
  createdBy: string
  updatedAt: string
  updatedBy: string
  approvedAt: string | null
  approvedBy: string | null
}
export type ServicePolicy = {
  id: string
  serviceId: string
  branchId: string | null
  name: string
  category: (typeof SERVICE_POLICY_CATEGORIES)[number]
  createdAt: string
  createdBy: string
}
export type ServicePolicyDetail = {
  policy: ServicePolicy
  today: string
  effectiveVersionId: string | null
  effectiveRegistrationRulesVersionId: string | null
  versions: ServicePolicyVersion[]
  nextCursor: string | null
}
