import { z } from 'zod'
import { uuidSchema } from './ids'
import type { Role } from './roles'

/** Zero is the legacy configuration. PostgreSQL bigint revisions stay lossless strings. */
export const staffNurseryAssignmentRevisionSchema = z
  .string()
  .regex(/^(0|[1-9]\d{0,18})$/)
  .refine((value) => value.length < 19 || value <= '9223372036854775807', 'Invalid revision')

const date = z.iso.date().refine((value) => value >= '0001-01-01', 'Invalid date')

export const staffNurseryAssignmentEntrySchema = z
  .object({
    branchId: uuidSchema,
    classId: uuidSchema.nullable(),
    validFrom: date,
    validUntil: date.nullable(),
  })
  .strict()
  .refine((value) => value.validUntil === null || value.validUntil >= value.validFrom, {
    path: ['validUntil'],
    message: 'End date cannot precede start date',
  })

/** Each save replaces the complete schedule; an empty schedule explicitly revokes all scopes. */
export const updateStaffNurseryAssignmentsSchema = z
  .object({
    expectedRevision: staffNurseryAssignmentRevisionSchema,
    reason: z.string().trim().min(1).max(1000),
    entries: z.array(staffNurseryAssignmentEntrySchema).max(100),
  })
  .strict()
  .superRefine((value, ctx) => {
    const seen = new Set<string>()
    value.entries.forEach((entry, index) => {
      const key = [
        entry.branchId.toLowerCase(),
        entry.classId?.toLowerCase() ?? '',
        entry.validFrom,
        entry.validUntil ?? '',
      ].join(':')
      if (seen.has(key))
        ctx.addIssue({ code: 'custom', path: ['entries', index], message: 'Duplicate assignment' })
      seen.add(key)
    })
  })

export type StaffNurseryAssignmentEntry = z.infer<typeof staffNurseryAssignmentEntrySchema>
export type UpdateStaffNurseryAssignments = z.infer<typeof updateStaffNurseryAssignmentsSchema>

export type StaffNurseryAssignmentVersion = {
  revision: string
  role: Role
  customRoleId: string | null
  scopeMode: 'branches' | 'classes'
  entries: StaffNurseryAssignmentEntry[]
  reason: string
  createdAt: string
  createdBy: string
}

export type StaffNurseryAssignmentsDetail = {
  userId: string
  revision: string
  mode: 'legacy' | 'explicit'
  assignmentConfigured: boolean
  configurationMatchesRole: boolean
  role: Role
  customRoleId: string | null
  scopeMode: 'branches' | 'classes'
  today: string
  legacyBindings: { branchIds: string[]; classIds: string[] }
  effectiveBindings: { branchIds: string[]; classIds: string[] }
  legacyEntries: { branchId: string; classId: string | null }[]
  current: StaffNurseryAssignmentVersion | null
  history: StaffNurseryAssignmentVersion[]
}
