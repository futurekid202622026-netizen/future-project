import { z } from 'zod'
import { uuidSchema } from './ids'
import { ROLES } from './roles'
import { serviceScopeRevisionSchema } from './service-scopes'
const date = z.iso.date().refine((v) => v >= '0001-01-01', 'Invalid date')
export const supervisionRoleSchema = z
  .object({
    role: z.enum(ROLES).refine((v) => v !== 'parent'),
    customRoleId: uuidSchema.nullable(),
    scopeMode: z.enum(['branches', 'classes']),
  })
  .strict()
export const supervisionEntrySchema = z
  .object({
    domain: z.enum(['nursery', 'service']),
    branchId: uuidSchema,
    classId: uuidSchema.nullable(),
    serviceId: uuidSchema.nullable(),
    groupId: uuidSchema.nullable(),
    teacherId: uuidSchema.nullable(),
    validFrom: date,
    validUntil: date.nullable(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.validUntil !== null && v.validUntil < v.validFrom)
      ctx.addIssue({
        code: 'custom',
        path: ['validUntil'],
        message: 'End date cannot precede start date',
      })
    if (
      v.domain === 'nursery'
        ? !v.classId || v.serviceId !== null || v.groupId !== null
        : !v.serviceId || !v.groupId || v.classId !== null
    )
      ctx.addIssue({
        code: 'custom',
        path: ['domain'],
        message: 'Choose a single complete supervision scope',
      })
  })
export const updateSupervisionSchema = z
  .object({
    expectedRevision: serviceScopeRevisionSchema,
    expectedRole: supervisionRoleSchema,
    reason: z.string().trim().min(1).max(1000),
    entries: z.array(supervisionEntrySchema).max(100),
  })
  .strict()
  .superRefine((v, ctx) => {
    const seen = new Set<string>()
    v.entries.forEach((e, i) => {
      const key = [
        e.domain,
        e.branchId,
        e.classId,
        e.serviceId,
        e.groupId,
        e.teacherId,
        e.validFrom,
        e.validUntil,
      ]
        .map((v) => v?.toLowerCase() ?? '')
        .join(':')
      if (seen.has(key))
        ctx.addIssue({ code: 'custom', path: ['entries', i], message: 'Duplicate assignment' })
      seen.add(key)
    })
  })
export type SupervisionEntry = z.infer<typeof supervisionEntrySchema>
export type SupervisionRole = z.infer<typeof supervisionRoleSchema>
export type SupervisionEntryView = SupervisionEntry & {
  branchName: string
  scopeName: string
  teacherName: string | null
}
export type SupervisionVersion = SupervisionRole & {
  revision: string
  reason: string
  createdAt: string
  createdBy: string
  entries: SupervisionEntryView[]
}
export type SupervisionDetail = {
  user: { id: string; name: string; status: string } & SupervisionRole
  today: string
  revision: string
  configurationMatchesRole: boolean
  hasReadPermission: boolean
  current: SupervisionVersion | null
  history: SupervisionVersion[]
  nextCursor: string | null
  scheduledEntries: SupervisionEntryView[]
}
export function supervisionEntryInput({
  branchName: _b,
  scopeName: _s,
  teacherName: _t,
  ...entry
}: SupervisionEntryView): SupervisionEntry {
  return entry
}
