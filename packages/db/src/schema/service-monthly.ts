import { bigint, date, integer, pgTable, text, uuid } from 'drizzle-orm/pg-core'
import { id, organizationId, createdColumns } from './core'

export const serviceMonthlyAgreements = pgTable('service_monthly_agreements', {
  id: id(),
  organizationId: organizationId(),
  requestId: uuid('request_id').notNull(),
  requestRevision: bigint('request_revision', { mode: 'bigint' }).notNull(),
  accountId: uuid('account_id').notNull(),
  reason: text('reason').notNull(),
  ...createdColumns(),
  createdBy: uuid('created_by').notNull(),
})
export const serviceMonthlyInvoicePeriods = pgTable('service_monthly_invoice_periods', {
  id: id(),
  organizationId: organizationId(),
  agreementId: uuid('agreement_id').notNull(),
  periodIndex: integer('period_index').notNull(),
  canonicalStart: date('canonical_start', { mode: 'string' }).notNull(),
  canonicalEnd: date('canonical_end', { mode: 'string' }).notNull(),
  startsOn: date('starts_on', { mode: 'string' }).notNull(),
  endsOn: date('ends_on', { mode: 'string' }).notNull(),
  amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
  dueOn: date('due_on', { mode: 'string' }).notNull(),
  reason: text('reason').notNull(),
  ...createdColumns(),
  createdBy: uuid('created_by').notNull(),
})
