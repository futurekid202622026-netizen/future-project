import { bigint, char, pgTable, primaryKey, text, uuid } from 'drizzle-orm/pg-core'
import { id, organizationId, createdColumns } from './core'
export const financeLedgerAccounts = pgTable('finance_ledger_accounts', {
  id: id(),
  organizationId: organizationId(),
  learnerId: uuid('learner_id'),
  branchId: uuid('branch_id').notNull(),
  kind: text('kind').notNull(),
  serviceId: uuid('service_id'),
  currency: char('currency', { length: 3 }).notNull(),
  learnerName: text('learner_name'),
  serviceName: text('service_name').notNull(),
  branchName: text('branch_name').notNull(),
  sourceRequestId: uuid('source_request_id'),
  sourceRequestRevision: bigint('source_request_revision', { mode: 'bigint' }),
  reason: text('reason').notNull(),
  ...createdColumns(),
})
export const invoiceLedgerAccounts = pgTable(
  'invoice_ledger_accounts',
  {
    organizationId: organizationId(),
    invoiceId: uuid('invoice_id').notNull(),
    accountId: uuid('account_id').notNull(),
    ...createdColumns(),
  },
  (t) => [primaryKey({ columns: [t.organizationId, t.invoiceId] })],
)
export const paymentLedgerAccounts = pgTable(
  'payment_ledger_accounts',
  {
    organizationId: organizationId(),
    paymentId: uuid('payment_id').notNull(),
    accountId: uuid('account_id').notNull(),
    ...createdColumns(),
  },
  (t) => [primaryKey({ columns: [t.organizationId, t.paymentId] })],
)
