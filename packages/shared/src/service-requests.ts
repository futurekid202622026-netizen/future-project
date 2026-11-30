import type { ServiceLifecycleState } from './service-lifecycle'
import { z } from 'zod'
import { uuidSchema } from './ids'
import { moneySchema } from './common'
import { serviceScopeRevisionSchema } from './service-scopes'
import type { CourseRegistrationRules } from './service-policies'
import type { ServiceOfferSnapshot, ServiceOfferEvaluation } from './service-offers'
import type { ServiceInvoiceIssue } from './service-invoices'
import type { ServiceEnrollment, ServiceConfirmation } from './service-enrollments'
import type { ServiceMonthlyBilling } from './service-monthly-invoices'
import type { ServiceGroupAssignment } from './service-group-assignments'
const date = z.iso.date().refine((v) => v >= '0001-01-01')
export const serviceAgreementDraftSchema = z
  .object({
    billingModel: z.enum(['fixed_total', 'monthly']).nullable(),
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .nullable(),
    amountMinor: moneySchema.nullable(),
    paymentMode: z.enum(['full', 'installments']).nullable(),
    monthlyPeriod: z.enum(['calendar', 'subscription_date']).nullable(),
    partialMonthBilling: z.enum(['full', 'prorated']).nullable().optional(),
    installments: z
      .array(
        z
          .object({
            dueOn: date.nullable(),
            amountMinor: moneySchema.refine((v) => v > 0).nullable(),
          })
          .strict(),
      )
      .max(24),
    terms: z.string().max(5000),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (
      (v.paymentMode !== 'installments' && v.installments.length) ||
      (v.billingModel === 'monthly' && v.paymentMode === 'installments') ||
      (v.billingModel !== 'monthly' && v.monthlyPeriod !== null) ||
      (v.billingModel !== 'monthly' && v.partialMonthBilling != null)
    )
      ctx.addIssue({ code: 'custom', message: 'Inconsistent draft agreement choices' })
  })
export type ServiceAgreementDraft = z.infer<typeof serviceAgreementDraftSchema>
export function blankServiceAgreement(): ServiceAgreementDraft {
  return {
    billingModel: null,
    currency: null,
    amountMinor: null,
    paymentMode: null,
    monthlyPeriod: null,
    installments: [],
    terms: '',
  }
}
export function serviceAgreementDraftGaps(v: ServiceAgreementDraft): string[] {
  const gaps: string[] = []
  if (!v.billingModel) gaps.push('billingModel')
  if (!v.currency) gaps.push('currency')
  if (v.amountMinor === null) gaps.push('amountMinor')
  if (!v.paymentMode) gaps.push('paymentMode')
  if (v.billingModel === 'monthly' && !v.monthlyPeriod) gaps.push('monthlyPeriod')
  if (v.billingModel === 'monthly' && !v.partialMonthBilling) gaps.push('partialMonthBilling')
  if (v.paymentMode === 'installments') {
    if (
      !v.installments.length ||
      v.installments.some((i) => i.amountMinor === null || i.dueOn === null)
    )
      gaps.push('installments')
    else if (
      v.amountMinor !== null &&
      v.installments.reduce((n, i) => n + i.amountMinor!, 0) !== v.amountMinor
    )
      gaps.push('installmentTotal')
  }
  return gaps
}
const reason = z.string().trim().min(1).max(1000)
export const createServiceRequestSchema = z
  .object({ requestKey: uuidSchema, serviceId: uuidSchema, branchId: uuidSchema, reason })
  .strict()
export const serviceRequestDraftSchema = z
  .object({
    expectedRevision: serviceScopeRevisionSchema,
    reason,
    groupId: uuidSchema.nullable(),
    policyId: uuidSchema.nullable(),
    policyVersionId: uuidSchema.nullable(),
    levelName: z.string().trim().max(100),
    startsOn: date.nullable(),
    endsOn: date.nullable(),
    agreement: serviceAgreementDraftSchema,
    // Older clients retain the approved reference; explicit null detaches it.
    offerVersionId: uuidSchema.nullable().optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if ((v.policyId === null) !== (v.policyVersionId === null))
      ctx.addIssue({ code: 'custom', message: 'Choose a policy and its version together' })
    if (v.startsOn && v.endsOn && v.endsOn < v.startsOn)
      ctx.addIssue({
        code: 'custom',
        path: ['endsOn'],
        message: 'End date cannot precede start date',
      })
  })
export type ServiceRequestVersion = Omit<
  z.infer<typeof serviceRequestDraftSchema>,
  'expectedRevision'
> & {
  revision: string
  createdAt: string
  createdBy: string
  groupName: string | null
  offerSnapshot: ServiceOfferSnapshot | null
  policySnapshot: {
    id: string
    name: string
    versionId: string
    versionNumber: number
    revision: string
    status: string
    effectiveFrom: string | null
    content: string
    registrationRules: CourseRegistrationRules | null
  } | null
}
export type ServiceRequest = {
  id: string
  learnerId: string
  serviceId: string
  branchId: string
  serviceName: string
  branchName: string
  createdAt: string
  createdBy: string
}
export type ServiceRequestDetail = {
  lifecycle?: ServiceLifecycleState | null
  request: ServiceRequest
  today: string
  revision: string
  current: ServiceRequestVersion
  history: ServiceRequestVersion[]
  nextCursor: string | null
  policyCurrent: boolean
  financeAccountId: string | null
  financialAccess: boolean
  invoiceIssued: boolean
  invoiceIssue: ServiceInvoiceIssue | null
  monthlyBilling: ServiceMonthlyBilling | null
  enrollment: ServiceEnrollment | null
  groupAssignment: ServiceGroupAssignment | null
  confirmation: ServiceConfirmation
  offerEvaluation: ServiceOfferEvaluation | null
  agreementGaps: string[]
  states: {
    registration: 'draft' | 'confirmed' | 'cancelled' | 'ended'
    seat: 'unreserved' | 'reserved' | 'awaiting_assignment' | 'unavailable' | 'released'
    payment: 'not_issued' | 'unpaid' | 'partial' | 'paid' | 'settled' | 'unavailable'
  }
}
