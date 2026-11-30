import { z } from 'zod'
import { nameSchema } from './common'
import { uuidSchema } from './ids'
import { serviceScopeRevisionSchema } from './service-scopes'
import {
  blankServiceAgreement,
  serviceAgreementDraftSchema,
  serviceAgreementDraftGaps,
} from './service-requests'
import type { ServicePolicyVersion } from './service-policies'
const date = z.iso.date().refine((v) => v >= '0001-01-01')
export const serviceOfferDefinitionSchema = z
  .object({
    levelName: z.string().trim().max(100),
    startsOn: date.nullable(),
    endsOn: date.nullable(),
    ageOn: date.nullable(),
    minAgeMonths: z.number().int().min(0).max(1200).nullable(),
    ageMaxMode: z.enum(['unbounded', 'bounded']).nullable(),
    maxAgeMonths: z.number().int().min(0).max(1200).nullable(),
    capacity: z.number().int().min(1).max(10000).nullable(),
    paymentOptions: z.enum(['full_only', 'installments_only', 'full_or_installments']).nullable(),
    agreement: serviceAgreementDraftSchema,
  })
  .strict()
  .superRefine((v, ctx) => {
    if (
      (v.startsOn && v.endsOn && v.endsOn < v.startsOn) ||
      (v.ageMaxMode !== 'bounded' && v.maxAgeMonths !== null) ||
      (v.minAgeMonths !== null && v.maxAgeMonths !== null && v.maxAgeMonths < v.minAgeMonths)
    )
      ctx.addIssue({ code: 'custom', message: 'Invalid offer dates or age limits' })
  })
export type ServiceOfferDefinition = z.infer<typeof serviceOfferDefinitionSchema>
export function blankServiceOffer(): ServiceOfferDefinition {
  return {
    levelName: '',
    startsOn: null,
    endsOn: null,
    ageOn: null,
    minAgeMonths: null,
    ageMaxMode: null,
    maxAgeMonths: null,
    capacity: null,
    paymentOptions: null,
    agreement: blankServiceAgreement(),
  }
}
export function serviceOfferGaps(v: ServiceOfferDefinition): string[] {
  const gaps = serviceAgreementDraftGaps(v.agreement)
  for (const key of [
    'levelName',
    'startsOn',
    'ageOn',
    'ageMaxMode',
    'capacity',
    'paymentOptions',
  ] as const)
    if (!v[key]) gaps.push(key)
  if (v.minAgeMonths === null) gaps.push('minAgeMonths')
  if (v.ageMaxMode === 'bounded' && v.maxAgeMonths === null) gaps.push('maxAgeMonths')
  if (v.agreement.billingModel === 'fixed_total' && !v.endsOn) gaps.push('endsOn')
  if (
    (v.paymentOptions === 'full_only' && v.agreement.paymentMode !== 'full') ||
    (v.paymentOptions &&
      v.paymentOptions !== 'full_only' &&
      v.agreement.paymentMode !== 'installments') ||
    (v.agreement.billingModel === 'monthly' && v.paymentOptions !== 'full_only')
  )
    gaps.push('paymentOptionsMatch')
  return gaps
}
/** Selects only a payment mode authorized by this offer; never changes its price. */
export function serviceOfferAgreement(v: ServiceOfferDefinition, mode: 'full' | 'installments') {
  if (
    !v.paymentOptions ||
    (mode === 'full' && v.paymentOptions === 'installments_only') ||
    (mode === 'installments' && v.paymentOptions === 'full_only')
  )
    throw new Error('Payment mode is not offered')
  return {
    ...v.agreement,
    paymentMode: mode,
    installments: mode === 'full' ? [] : v.agreement.installments,
  }
}
const reason = z.string().trim().min(1).max(1000)
export const createServiceOfferSchema = z.object({ name: nameSchema, reason }).strict()
export const serviceOfferDraftSchema = z
  .object({
    expectedRevision: serviceScopeRevisionSchema,
    definition: serviceOfferDefinitionSchema,
    policyId: uuidSchema.nullable(),
    policyVersionId: uuidSchema.nullable(),
    effectiveFrom: date.nullable(),
    reason,
  })
  .strict()
  .refine(
    (v) => (v.policyId === null) === (v.policyVersionId === null),
    'Choose a policy and version together',
  )
export type ServiceOffer = {
  id: string
  serviceId: string
  groupId: string
  branchId: string
  name: string
  groupName: string
  createdAt: string
  createdBy: string
}
export type ServiceOfferVersion = Omit<
  z.infer<typeof serviceOfferDraftSchema>,
  'expectedRevision'
> & {
  id: string
  versionNumber: number
  revision: string
  status: ServicePolicyVersion['status']
  policySnapshot: {
    name: string
    content: string
    registrationRules: ServicePolicyVersion['registrationRules']
  } | null
  createdAt: string
  createdBy: string
  updatedAt: string
  updatedBy: string
  approvedAt: string | null
  approvedBy: string | null
}
export type ServiceOfferDetail = {
  offer: ServiceOffer | null
  today: string
  currency: string
  versions: ServiceOfferVersion[]
  effectiveVersion: ServiceOfferVersion | null
  nextCursor: string | null
}
export type ServiceOfferSnapshot = {
  sourceGroupId?: string
  sourceGroupName?: string
  deliveryMode?: 'in_person' | 'online'
  id: string
  name: string
  versionId: string
  versionNumber: number
  definition: ServiceOfferDefinition
  effectiveFrom: string
}
export type ServiceOfferEvaluation = {
  current: boolean
  ageMonths: number
  ageEligible: boolean
  periodEligible: boolean
  capacity: number
  capacityAllocated: false
}
