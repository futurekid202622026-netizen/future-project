import { z } from 'zod'
import { uuidSchema } from './ids'
import { serviceScopeRevisionSchema } from './service-scopes'

export const issueServiceInvoicesSchema = z
  .object({
    requestId: uuidSchema,
    expectedRevision: serviceScopeRevisionSchema.refine((v) => v !== '0'),
    dueOn: z.iso
      .date()
      .refine((v) => v >= '0001-01-01')
      .nullable(),
    reason: z.string().trim().min(1).max(1000),
  })
  .strict()

/** One immutable agreement issuance; financial totals come from the existing ledger. */
export type ServiceInvoiceIssue = {
  id: string
  requestId: string
  requestRevision: string
  accountId: string
  issuedOn: string
  dueOn: string | null
  reason: string
  invoices: Array<{
    id: string
    description: string
    amountMinor: number
    dueOn: string
    billedMinor: number
    paidMinor: number
    outstandingMinor: number
  }>
  totalMinor: number
  paidMinor: number
  outstandingMinor: number
}
