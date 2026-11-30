import { z } from 'zod'
import { uuidSchema } from './ids'
import { dateSchema } from './common'
import { serviceScopeRevisionSchema } from './service-scopes'
export const guardianCardIssueSchema = z.object({ guardianId: uuidSchema }).strict()
export const guardianCardResolveSchema = z
  .object({
    code: z
      .string()
      .trim()
      .regex(/^FKP1:[A-Za-z0-9_-]{43}$/),
  })
  .strict()
export const pickupReasonSchema = z.object({ reason: z.string().trim().min(1).max(1000) }).strict()
export const pickupDelegationSchema = z
  .object({
    commandId: uuidSchema,
    name: z.string().trim().min(3).max(150),
    relation: z.string().trim().max(100).default(''),
    validFrom: dateSchema,
    validUntil: dateSchema,
    reason: z.string().trim().min(1).max(1000),
  })
  .strict()
  .refine((v) => v.validUntil >= v.validFrom, {
    path: ['validUntil'],
    message: 'Delegation expiry precedes its start',
  })
export const pickupDelegationDecisionSchema = z
  .object({
    decision: z.enum(['approve', 'reject']),
    expectedRevision: serviceScopeRevisionSchema,
    reviewed: z.boolean(),
    reason: z.string().trim().min(1).max(1000),
  })
  .strict()
  .refine((v) => v.decision !== 'approve' || v.reviewed, {
    path: ['reviewed'],
    message: 'Review the guardian request before approving',
  })
export const pickupHandoverSchema = z
  .object({
    commandId: uuidSchema,
    recipientKind: z.enum(['guardian', 'delegation', 'authorization']),
    recipientId: uuidSchema,
    expectedFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    identityVerified: z.literal(true),
    reason: z.string().trim().min(1).max(1000),
  })
  .strict()
export type PickupRecipient = {
  id: string
  kind: 'guardian' | 'delegation' | 'authorization'
  name: string
  relation: string
}
export type PickupReview = {
  studentId: string
  studentName: string
  classId: string
  date: string
  attendanceId: string | null
  status: string | null
  checkIn: string | null
  checkOut: string | null
  handoverId: string | null
  recipients: PickupRecipient[]
  fingerprint: string
}
export type GuardianCardStatus = {
  id: string | null
  guardianId: string
  guardianName: string
  organizationName: string
  createdAt: string | null
  active: boolean
}
export type GuardianCardIssue = GuardianCardStatus & { payload: string }
export type PickupDelegation = {
  id: string
  revision: string
  guardianId: string
  name: string
  relation: string
  validFrom: string
  validUntil: string
  status: 'pending' | 'approved' | 'rejected'
  decisionReason: string | null
  revoked: boolean
  active: boolean
  createdAt: string
}
export type PickupDelegationRequest = Pick<
  PickupDelegation,
  'id' | 'revision' | 'name' | 'relation' | 'validFrom' | 'validUntil' | 'createdAt'
> & {
  studentId: string
  studentName: string
  guardianName: string
  reason: string
  authorityValid: boolean
}
export type PickupReceipt = {
  id: string
  studentName: string
  recipientName: string
  relation: string
  handedOverAt: string
  corrected: boolean
  recordedBy: string | null
  correctedBy: string | null
}

export const notificationPickupDelegationSchema = z
  .object({
    notificationId: uuidSchema,
    studentId: uuidSchema,
    studentName: z.string(),
    guardianName: z.string(),
    delegateName: z.string(),
    relation: z.string(),
    validFrom: dateSchema,
    validUntil: dateSchema,
    status: z.enum(['pending', 'approved', 'rejected']),
    revoked: z.boolean(),
    decisionReason: z.string().nullable(),
    authorityValid: z.boolean(),
  })
  .strict()
