import { z } from 'zod'
import { uuidSchema } from './ids'
import { serviceScopeRevisionSchema } from './service-scopes'
import type { ServiceAgreementDraft } from './service-requests'
const date = z.iso.date().refine((v) => v >= '0001-01-01')
const revision = serviceScopeRevisionSchema.refine((v) => v !== '0')
export const issueServiceMonthlyInvoicesSchema = z
  .object({
    requestId: uuidSchema,
    expectedRevision: revision,
    periodIndex: z.number().int().min(0).max(1200),
    dueOn: date,
    reason: z.string().trim().min(1).max(1000),
  })
  .strict()
export const monthlyInvoicePreviewQuerySchema = z
  .object({
    requestId: uuidSchema,
    expectedRevision: revision,
    periodIndex: z.coerce.number().int().min(0).max(1200),
  })
  .strict()
export type ServiceMonthlyPeriodCalculation = {
  canonicalStart: string
  canonicalEnd: string
  startsOn: string
  endsOn: string
  fullDays: number
  coveredDays: number
  amountMinor: number
  isPartial: boolean
}
export type ServiceMonthlyInvoicePeriod = {
  id: string
  periodIndex: number
  canonicalStart: string
  canonicalEnd: string
  startsOn: string
  endsOn: string
  amountMinor: number
  dueOn: string
  invoiceId: string
  billedMinor: number
  paidMinor: number
  outstandingMinor: number
}
export type ServiceMonthlyBilling = {
  agreementId: string
  requestRevision: string
  accountId: string
  periods: ServiceMonthlyInvoicePeriod[]
  periodCount: number
  nextPeriodIndex: number
  totalMinor: number
  paidMinor: number
  outstandingMinor: number
  firstInvoiceId: string
}

const leap = (y: number) => y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0)
const daysInMonth = (y: number, m: number) =>
  m === 2 ? (leap(y) ? 29 : 28) : [4, 6, 9, 11].includes(m) ? 30 : 31
function parts(value: string) {
  const parsed = date.parse(value)
  return parsed.split('-').map(Number) as [number, number, number]
}
function ymd(y: number, m: number, d: number) {
  if (y < 1 || y > 9999) throw new Error('Monthly period exceeds the supported date range')
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}
function dayNumber(value: string) {
  const [y, m, d] = parts(value),
    stamp = new Date(0)
  stamp.setUTCFullYear(y, m - 1, d)
  stamp.setUTCHours(0, 0, 0, 0)
  return stamp.getTime() / 86400000
}
function anniversary(anchor: [number, number, number], index: number, calendar: boolean) {
  const month = anchor[0] * 12 + anchor[1] - 1 + index,
    y = Math.floor(month / 12),
    m = (month % 12) + 1
  return ymd(y, m, calendar ? 1 : Math.min(anchor[2], daysInMonth(y, m)))
}
/** Inclusive coverage with original-anchor anniversaries and integer half-up rounding. */
export function calculateServiceMonthlyPeriod(
  agreement: ServiceAgreementDraft,
  startsOn: string,
  endsOn: string | null,
  periodIndex: number,
): ServiceMonthlyPeriodCalculation {
  if (
    agreement.billingModel !== 'monthly' ||
    agreement.paymentMode !== 'full' ||
    !agreement.monthlyPeriod ||
    !agreement.partialMonthBilling ||
    agreement.installments.length
  )
    throw new Error('Choose the monthly period and partial month billing rule before invoicing')
  if (
    !Number.isInteger(agreement.amountMinor) ||
    !agreement.amountMinor ||
    agreement.amountMinor < 1 ||
    agreement.amountMinor > 100000000000
  )
    throw new Error('Monthly invoicing requires a positive monthly price')
  if (!Number.isInteger(periodIndex) || periodIndex < 0 || periodIndex > 1200)
    throw new Error('Invalid monthly period index')
  const anchor = parts(startsOn)
  if (endsOn) {
    parts(endsOn)
    if (endsOn < startsOn) throw new Error('Subscription end precedes its start')
  }
  const calendar = agreement.monthlyPeriod === 'calendar',
    canonicalStart = anniversary(anchor, periodIndex, calendar),
    next = anniversary(anchor, periodIndex + 1, calendar)
  const endStamp = new Date((dayNumber(next) - 1) * 86400000),
    canonicalEnd = ymd(endStamp.getUTCFullYear(), endStamp.getUTCMonth() + 1, endStamp.getUTCDate())
  const coveredStart = startsOn > canonicalStart ? startsOn : canonicalStart,
    coveredEnd = endsOn && endsOn < canonicalEnd ? endsOn : canonicalEnd
  if (coveredEnd < coveredStart) throw new Error('Monthly period is outside the subscription dates')
  const fullDays = dayNumber(next) - dayNumber(canonicalStart),
    coveredDays = dayNumber(coveredEnd) - dayNumber(coveredStart) + 1,
    isPartial = coveredDays !== fullDays
  const amountMinor =
    agreement.partialMonthBilling === 'prorated' && isPartial
      ? Number(
          (2n * BigInt(agreement.amountMinor) * BigInt(coveredDays) + BigInt(fullDays)) /
            (2n * BigInt(fullDays)),
        )
      : agreement.amountMinor
  if (amountMinor < 1)
    throw new Error('Rounded monthly charge is below one minor unit; review the plan')
  return {
    canonicalStart,
    canonicalEnd,
    startsOn: coveredStart,
    endsOn: coveredEnd,
    fullDays,
    coveredDays,
    amountMinor,
    isPartial,
  }
}
