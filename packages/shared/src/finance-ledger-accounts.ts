import { z } from 'zod'
import { uuidSchema } from './ids'
import { cursorPageQuerySchema } from './pagination'
import { serviceScopeRevisionSchema } from './service-scopes'
export const LEDGER_ACCOUNT_KINDS = ['nursery', 'service', 'general'] as const
export const ledgerAccountListQuerySchema = cursorPageQuerySchema
  .extend({
    branchId: uuidSchema.optional(),
    kind: z.enum(LEDGER_ACCOUNT_KINDS).optional(),
    serviceId: uuidSchema.optional(),
    q: z.string().trim().max(100).optional(),
  })
  .strict()
export const openServiceLedgerAccountSchema = z
  .object({
    requestId: uuidSchema,
    expectedRevision: serviceScopeRevisionSchema.refine((v) => v !== '0'),
    reason: z.string().trim().min(1).max(1000),
  })
  .strict()
export type FinanceLedgerAccount = {
  id: string
  learnerId: string | null
  branchId: string
  branchName: string
  kind: (typeof LEDGER_ACCOUNT_KINDS)[number]
  serviceId: string | null
  serviceName: string
  learnerName: string | null
  currency: string
  sourceRequestId: string | null
  sourceRequestRevision: string | null
  reason: string
  createdAt: string
  createdBy: string | null
}
export type FinanceLedgerAccountTotals = {
  billedMinor: number
  paidMinor: number
  outstandingMinor: number
  receivedMinor: number
  unallocatedMinor: number
  invoiceCount: number
  paymentCount: number
}
export type FinanceLedgerAccountInvoice = {
  id: string
  description: string
  feeType: string
  dueOn: string
  billedMinor: number
  paidMinor: number
  outstandingMinor: number
  status: 'open' | 'overdue' | 'paid'
}
export type FinanceLedgerAccountPayment = {
  id: string
  paidAt: string
  amountMinor: number
  method: string
  reversesPaymentId: string | null
}
export type FinanceLedgerAccountDetail = {
  account: FinanceLedgerAccount
  totals: FinanceLedgerAccountTotals
  invoices: FinanceLedgerAccountInvoice[]
  payments: FinanceLedgerAccountPayment[]
  nextInvoiceCursor: string | null
  nextPaymentCursor: string | null
}
