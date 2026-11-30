import { z } from 'zod'
import { uuidSchema } from './ids'
import { dateSchema } from './common'
import { serviceScopeRevisionSchema } from './service-scopes'
export const serviceLifecycleActionSchema = z
  .object({
    action: z.enum(['cancel', 'terminate', 'transfer']),
    effectiveOn: dateSchema,
    groupId: uuidSchema.nullable(),
    reason: z.string().trim().min(1).max(1000),
  })
  .strict()
  .refine((v) => (v.action === 'transfer' ? v.groupId !== null : v.groupId === null), {
    path: ['groupId'],
    message: 'Choose a destination only for a transfer',
  })
export const serviceLifecycleCommitSchema = serviceLifecycleActionSchema
  .safeExtend({
    commandId: uuidSchema,
    expectedRevision: serviceScopeRevisionSchema,
    expectedFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict()
export type ServiceLifecycleAction = z.infer<typeof serviceLifecycleActionSchema>
export type ServiceLifecycleState = {
  revision: string
  cutoff: string | null
  closingAction: 'cancel' | 'terminate' | null
  state: 'draft' | 'confirmed' | 'cancelled' | 'ended'
  groupId: string | null
  groupName: string | null
}
export type ServiceLifecycleReview = ServiceLifecycleAction & {
  revision: string
  requestRevision: string
  sourceGroupId: string | null
  sourceGroupName: string | null
  groupName: string | null
  capacityVersionId: string | null
  capacity: number | null
  occupied: number | null
  eligible: boolean
  blockers: string[]
  fingerprint: string
  financial: {
    currency: string | null
    invoiceCount: number
    billedMinor: string
    paidMinor: string
    outstandingMinor: string
  }
  today: string
  endsOn: string | null
}
export type ServiceLifecycleChange = {
  id: string
  revision: string
  action: ServiceLifecycleAction['action']
  effectiveOn: string
  groupId: string | null
  sourceGroupName: string | null
  groupName: string | null
  reason: string
  createdAt: string
  superseded: boolean
}
export type ServiceLifecycleDetail = {
  state: ServiceLifecycleState
  history: ServiceLifecycleChange[]
  groups: { id: string; name: string; deliveryMode: string }[]
  today: string
  nextCursor?: string | null
  groupsTruncated?: boolean
}
export const notificationSubscriptionChangeSchema = z
  .object({
    notificationId: uuidSchema,
    learnerName: z.string(),
    serviceName: z.string(),
    branchName: z.string(),
    action: z.enum(['cancel', 'terminate', 'transfer']),
    effectiveOn: dateSchema,
    sourceGroupName: z.string().nullable(),
    groupName: z.string().nullable(),
    scheduled: z.boolean(),
  })
  .strict()
