import { z } from 'zod'
import { uuidSchema } from './ids'
import { serviceScopeRevisionSchema } from './service-scopes'

/** The destination never supplies a new financial agreement. */
export const assignServiceGroupSchema = z
  .object({
    expectedRevision: serviceScopeRevisionSchema.refine((v) => v !== '0'),
    groupId: uuidSchema,
    expectedCapacityVersionId: uuidSchema,
    reason: z.string().trim().min(1).max(1000),
  })
  .strict()

export type ServiceGroupAssignment = {
  id: string
  enrollmentId: string
  requestId: string
  requestRevision: string
  groupId: string
  groupName: string
  deliveryMode: 'in_person' | 'online'
  startsOn: string
  endsOn: string | null
  capacityVersionId: string
  capacity: number
  assignedAt: string
  assignedBy: string
  reason: string
}
export type ServiceGroupAssignmentBlocker =
  | 'inactive_context'
  | 'level_mismatch'
  | 'delivery_mismatch'
  | 'age_ineligible'
  | 'period_ineligible'
  | 'period_ended'
  | 'capacity_unavailable'
  | 'group_full'
  | 'payment_required'
export type ServiceGroupAssignmentOption = {
  groupId: string
  groupName: string
  deliveryMode: 'in_person' | 'online'
  levelName: string | null
  capacityVersionId: string | null
  capacity: number | null
  occupied: number | null
  available: number | null
  ageEligible: boolean
  periodEligible: boolean
  eligible: boolean
  blockers: ServiceGroupAssignmentBlocker[]
}
export type ServiceGroupAssignmentOptions = {
  items: ServiceGroupAssignmentOption[]
  nextCursor: string | null
  requestRevision: string
  today: string
}
