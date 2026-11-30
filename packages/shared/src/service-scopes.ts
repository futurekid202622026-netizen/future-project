import { z } from 'zod'
import { nameSchema, searchSchema, statusSchema } from './common'
import { uuidSchema } from './ids'
import { cursorPageQuerySchema } from './pagination'
import type { Role } from './roles'

/** Revisions remain lossless, canonical bigint strings through every client. */
export const serviceScopeRevisionSchema = z
  .string()
  .regex(/^(0|[1-9]\d{0,18})$/)
  .refine((value) => value.length < 19 || value <= '9223372036854775807', 'Invalid revision')
const catalogRevision = serviceScopeRevisionSchema.refine((value) => value !== '0')
export const createEducationServiceSchema = z
  .object({ name: nameSchema, status: statusSchema.default('active') })
  .strict()
export const updateEducationServiceSchema = z
  .object({
    name: nameSchema.optional(),
    status: statusSchema.optional(),
    expectedRevision: catalogRevision,
  })
  .strict()
  .refine((value) => value.name !== undefined || value.status !== undefined, 'Provide a change')
export const serviceListQuerySchema = cursorPageQuerySchema.extend({
  q: searchSchema.optional(),
  status: statusSchema.optional(),
})
export const createServiceGroupSchema = z
  .object({
    branchId: uuidSchema,
    name: nameSchema,
    deliveryMode: z.enum(['in_person', 'online']),
    status: statusSchema.default('active'),
  })
  .strict()
export const updateServiceGroupSchema = updateEducationServiceSchema
export const serviceGroupListQuerySchema = serviceListQuerySchema.extend({
  branchId: uuidSchema.optional(),
})

export type EducationService = {
  id: string
  name: string
  status: 'active' | 'inactive'
  revision: string
}
export type ServiceGroup = EducationService & {
  serviceId: string
  branchId: string
  branchName: string | null
  deliveryMode: 'in_person' | 'online'
}

const date = z.iso.date().refine((value) => value >= '0001-01-01', 'Invalid date')
export const staffServiceAssignmentEntrySchema = z
  .object({
    serviceId: uuidSchema,
    branchId: uuidSchema,
    groupId: uuidSchema.nullable(),
    validFrom: date,
    validUntil: date.nullable(),
  })
  .strict()
  .refine((value) => value.validUntil === null || value.validUntil >= value.validFrom, {
    path: ['validUntil'],
    message: 'End date cannot precede start date',
  })
export const updateStaffServiceAssignmentsSchema = z
  .object({
    expectedRevision: serviceScopeRevisionSchema,
    expectedRole: z
      .object({
        role: z.enum(['branch_manager', 'teacher', 'accountant', 'custom_staff']),
        customRoleId: uuidSchema.nullable(),
        scopeMode: z.enum(['branches', 'classes']),
      })
      .strict(),
    reason: z.string().trim().min(1).max(1000),
    entries: z.array(staffServiceAssignmentEntrySchema).max(100),
  })
  .strict()
  .superRefine((value, ctx) => {
    const seen = new Set<string>()
    value.entries.forEach((entry, index) => {
      const key = [
        entry.serviceId.toLowerCase(),
        entry.branchId.toLowerCase(),
        entry.groupId?.toLowerCase() ?? '',
        entry.validFrom,
        entry.validUntil ?? '',
      ].join(':')
      if (seen.has(key))
        ctx.addIssue({ code: 'custom', path: ['entries', index], message: 'Duplicate assignment' })
      seen.add(key)
    })
  })
export type StaffServiceAssignmentEntry = z.infer<typeof staffServiceAssignmentEntrySchema>
export type UpdateStaffServiceAssignments = z.infer<typeof updateStaffServiceAssignmentsSchema>
export type StaffServiceAssignmentVersion = {
  revision: string
  role: Role
  customRoleId: string | null
  scopeMode: 'branches' | 'classes'
  entries: StaffServiceAssignmentEntry[]
  reason: string
  createdAt: string
  createdBy: string
}
export type StaffServiceAssignmentsDetail = {
  userId: string
  revision: string
  assignmentConfigured: boolean
  configurationMatchesRole: boolean
  role: Role
  customRoleId: string | null
  scopeMode: 'branches' | 'classes'
  today: string
  hasServicePermission: boolean
  effectiveEntries: StaffServiceAssignmentEntry[]
  current: StaffServiceAssignmentVersion | null
  history: StaffServiceAssignmentVersion[]
}
