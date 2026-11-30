import { bigint, date, pgTable, text, uuid } from 'drizzle-orm/pg-core'
import { id, organizationId, createdColumns } from './core'

/** One immutable financial issuance of an agreed fixed-total service request. */
export const serviceInvoiceIssues = pgTable('service_invoice_issues', {
  id: id(),
  organizationId: organizationId(),
  requestId: uuid('request_id').notNull(),
  requestRevision: bigint('request_revision', { mode: 'bigint' }).notNull(),
  accountId: uuid('account_id').notNull(),
  dueOn: date('due_on', { mode: 'string' }),
  reason: text('reason').notNull(),
  ...createdColumns(),
  createdBy: uuid('created_by').notNull(),
})
