import { z } from 'zod'
import { nameSchema, searchSchema, shortText } from './common'
import { uuidSchema } from './ids'
import { cursorPageQuerySchema } from './pagination'
import type { CustomRoleScopeMode, Permission, Role } from './roles'
import { canOperation } from './permissions'
import { STUDENT_STATUSES, studentRegistrationDetailsSchema } from './students'

/** Canonical identity is independent of admission, nursery status, fees and family rights. */
export const LEARNER_IDENTITY_ORIGINS = ['legacy_nursery', 'independent'] as const
export const learnerIdentityOriginSchema = z.enum(LEARNER_IDENTITY_ORIGINS)
export const learnerIdentityRevisionSchema = z
  .string()
  .regex(/^[1-9]\d{0,18}$/)
  .refine((value) => value.length < 19 || value <= '9223372036854775807', 'Invalid revision')
const birthDate = z.iso.date().refine((value) => value >= '0001-01-01', 'Invalid date of birth')
const gender = z.enum(['boy', 'girl']).nullable()

/** Future dates are also checked by the API against the organization's calendar date. */
export const createLearnerIdentitySchema = z
  .object({
    registrationBranchId: uuidSchema,
    name: nameSchema,
    dob: birthDate,
    gender: gender.optional(),
    address: shortText(500).default(''),
  })
  .strict()

export const updateLearnerIdentitySchema = z
  .object({
    expectedRevision: learnerIdentityRevisionSchema,
    name: nameSchema.optional(),
    dob: birthDate.optional(),
    gender: gender.optional(),
    address: shortText(500).optional(),
  })
  .strict()
  .refine(
    (value) =>
      ['name', 'dob', 'gender', 'address'].some(
        (key) => value[key as keyof typeof value] !== undefined,
      ),
    { message: 'Provide at least one identity field to change' },
  )

export const learnerIdentityListQuerySchema = cursorPageQuerySchema
  .extend({
    // Arabic identity names plus the filter fingerprint can exceed the generic cursor bound.
    cursor: z.string().max(2048).optional(),
    q: searchSchema.optional(),
    branchId: uuidSchema.optional(),
    origin: learnerIdentityOriginSchema.optional(),
  })
  .strict()

export const learnerIdentitySchema = z
  .object({
    id: uuidSchema,
    name: nameSchema,
    dob: z.iso.date(),
    gender,
    address: z.string(),
    photoFileId: uuidSchema.nullable(),
    revision: learnerIdentityRevisionSchema,
    origin: learnerIdentityOriginSchema,
    registrationBranchId: uuidSchema.nullable(),
    registrationBranchName: z.string().nullable(),
    createdAt: z.iso.datetime({ offset: true }),
    updatedAt: z.iso.datetime({ offset: true }),
  })
  .strict()

export const learnerNurseryEnrollmentSchema = z
  .object({
    id: uuidSchema,
    branchId: uuidSchema,
    branchName: z.string(),
    classId: uuidSchema.nullable(),
    className: z.string().nullable(),
    status: z.enum(STUDENT_STATUSES),
    enrollmentDate: z.iso.date(),
    withdrawnOn: z.iso.date().nullable(),
    deletedAt: z.iso.datetime({ offset: true }).nullable(),
  })
  .strict()

export const learnerIdentityDetailSchema = learnerIdentitySchema
  .extend({ nurseryEnrollment: learnerNurseryEnrollmentSchema.nullable() })
  .strict()

/** Scoped teaching views never contain canonical birth dates, addresses or photo identifiers. */
export const learnerRegistryBasicSchema = z
  .object({
    accessLevel: z.literal('basic'),
    id: uuidSchema,
    name: nameSchema,
    ageYears: z.number().int().min(0),
    gender,
    canEdit: z.literal(false),
    editRestriction: z.literal('read_only_role'),
    nurseryEnrollment: z.null(),
  })
  .strict()

export const learnerRegistryIdentitySchema = learnerIdentityDetailSchema
  .extend({
    accessLevel: z.literal('identity'),
    ageYears: z.number().int().min(0),
    canEdit: z.boolean(),
    editRestriction: z
      .enum(['missing_permission', 'shared_branches', 'outside_edit_scope'])
      .nullable(),
  })
  .strict()

export const learnerRegistryRecordSchema = z.discriminatedUnion('accessLevel', [
  learnerRegistryBasicSchema,
  learnerRegistryIdentitySchema,
])

export const learnerRegistryBranchSchema = z
  .object({ id: uuidSchema, name: nameSchema, canCreate: z.boolean() })
  .strict()

/** Attaches nursery registration to the locked identity; clients cannot duplicate or replace it. */
export const createLearnerNurseryAdmissionSchema = studentRegistrationDetailsSchema.safeExtend({
  expectedRevision: learnerIdentityRevisionSchema,
  branchId: uuidSchema,
  classId: uuidSchema.nullish(),
  enrollmentDate: z.iso
    .date()
    .refine((value) => value >= '0001-01-01')
    .optional(),
})

/** Administrator-wide identity operations retain their ceiling for existing downstream features. */
export function canLearnerOperation(
  role: Role,
  permissions: readonly Permission[],
  action: 'read' | 'write',
): boolean {
  return (
    role === 'super_admin' &&
    permissions.includes('learners') &&
    permissions.includes('learners.read') &&
    (action === 'read' || permissions.includes('learners.write'))
  )
}

/** Explicit registry grants; row scope and projection are resolved again by the database. */
export function canScopedLearnerOperation(
  role: Role,
  permissions: readonly Permission[],
  action: 'read' | 'create' | 'write',
  scopeMode?: CustomRoleScopeMode | null,
): boolean {
  if (!['super_admin', 'branch_manager', 'teacher', 'custom_staff'].includes(role)) return false
  if (!permissions.includes('learners') || !permissions.includes('learners.read')) return false
  if (role === 'custom_staff' && !scopeMode) return false
  if (action === 'read') return true
  if (role === 'teacher' || (role === 'custom_staff' && scopeMode !== 'branches')) return false
  return permissions.includes(action === 'create' ? 'learners.create' : 'learners.write')
}

/** Admission requires both registry and nursery capabilities until service assignments exist. */
export function canAdmitLearner(role: Role, permissions: readonly Permission[]): boolean {
  return (
    canLearnerOperation(role, permissions, 'write') &&
    canOperation(role, permissions, 'students.read') &&
    canOperation(role, permissions, 'students.write')
  )
}

export type LearnerIdentity = z.infer<typeof learnerIdentitySchema>
export type LearnerIdentityDetail = z.infer<typeof learnerIdentityDetailSchema>
export type LearnerRegistryRecord = z.infer<typeof learnerRegistryRecordSchema>
export type LearnerRegistryBranch = z.infer<typeof learnerRegistryBranchSchema>
export type LearnerNurseryEnrollment = z.infer<typeof learnerNurseryEnrollmentSchema>
export type CreateLearnerIdentity = z.infer<typeof createLearnerIdentitySchema>
export type UpdateLearnerIdentity = z.infer<typeof updateLearnerIdentitySchema>
export type CreateLearnerNurseryAdmission = z.infer<typeof createLearnerNurseryAdmissionSchema>
