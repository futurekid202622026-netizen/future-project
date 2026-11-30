import { z } from 'zod'
import { serviceScopeRevisionSchema } from './service-scopes'

export const confirmServiceRequestSchema = z
  .object({
    expectedRevision: serviceScopeRevisionSchema.refine((v) => v !== '0'),
    reason: z.string().trim().min(1).max(1000),
  })
  .strict()

export type ServiceEnrollment = {
  id: string
  requestId: string
  requestRevision: string
  invoiceIssueId: string | null
  monthlyAgreementId: string | null
  learnerId: string
  serviceId: string
  groupId: string | null
  branchId: string
  startsOn: string
  endsOn: string | null
  seatCondition: 'before_payment' | 'after_payment'
  requiredInvoiceId: string
  requiredMinor: number
  capacityVersionId: string | null
  capacity: number | null
  confirmedAt: string
  confirmedBy: string
  reason: string
}
export type ServiceConfirmationBlocker =
  | 'invoice_required'
  | 'fixed_total_required'
  | 'group_required'
  | 'inactive_context'
  | 'age_ineligible'
  | 'period_ineligible'
  | 'period_ended'
  | 'capacity_unavailable'
  | 'group_full'
  | 'duplicate_registration'
  | 'payment_required'
  | 'already_confirmed'
  | 'rules_incomplete'
  | 'financial_access_required'
export type ServiceConfirmation = {
  eligible: boolean
  blockers: ServiceConfirmationBlocker[]
  seatCondition: 'before_payment' | 'after_payment' | null
  requiredMinor: number | null
  paidMinor: number
  capacity: number | null
  occupied: number | null
  available: number | null
  capacityVersionId: string | null
  paymentFollowup: boolean
}
