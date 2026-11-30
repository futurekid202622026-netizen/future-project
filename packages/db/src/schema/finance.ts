import { sql } from 'drizzle-orm'
import {
  bigint,
  char,
  date,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core'
import { auditColumns, createdColumns, id, organizationId } from './core'

const currency = () => char('currency', { length: 3 }).notNull().default('EGP')
const tstz = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' })

/**
 * Append-only: rows are inserted, never updated or deleted. A correction is a
 * reversing entry with a negative amount that points at the original.
 */
export const invoices = pgTable('invoices', {
  id: id(),
  organizationId: organizationId(),
  branchId: uuid('branch_id').notNull(),
  studentId: uuid('student_id'),
  serviceIssueId: uuid('service_issue_id'),
  serviceMonthlyPeriodId: uuid('service_monthly_period_id'),
  serviceLine: integer('service_line'),
  serviceAccountId: uuid('service_account_id'),
  feeType: text('fee_type', {
    enum: ['tuition', 'uniform', 'books', 'transport', 'other'],
  }).notNull(),
  description: text('description').notNull().default(''),
  source: text('source', { enum: ['legacy', 'manual', 'monthly'] })
    .notNull()
    .default('manual'),
  billingPeriod: date('billing_period', { mode: 'string' }),
  amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
  currency: currency(),
  issuedOn: date('issued_on', { mode: 'string' })
    .notNull()
    .default(sql`app.organization_today()`),
  dueOn: date('due_on', { mode: 'string' }).notNull(),
  reversesInvoiceId: uuid('reverses_invoice_id'),
  ...createdColumns(),
})

export const payments = pgTable('payments', {
  id: id(),
  organizationId: organizationId(),
  branchId: uuid('branch_id').notNull(),
  studentId: uuid('student_id'),
  serviceAccountId: uuid('service_account_id'),
  serviceInvoiceId: uuid('service_invoice_id'),
  incomeType: text('income_type', {
    enum: ['tuition', 'uniform', 'books', 'transport', 'canteen', 'other'],
  }).notNull(),
  method: text('method', { enum: ['cash', 'card', 'transfer', 'other'] })
    .notNull()
    .default('cash'),
  amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
  currency: currency(),
  paidAt: tstz('paid_at').notNull().defaultNow(),
  reference: text('reference').notNull().default(''),
  note: text('note').notNull().default(''),
  reversesPaymentId: uuid('reverses_payment_id'),
  ...createdColumns(),
})

export const paymentAllocations = pgTable('payment_allocations', {
  id: id(),
  organizationId: organizationId(),
  paymentId: uuid('payment_id').notNull(),
  invoiceId: uuid('invoice_id').notNull(),
  amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
  ...createdColumns(),
})

export const expenses = pgTable('expenses', {
  id: id(),
  organizationId: organizationId(),
  branchId: uuid('branch_id').notNull(),
  category: text('category', {
    enum: ['supplies', 'maintenance', 'utilities', 'rent', 'transport', 'other'],
  }).notNull(),
  amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
  currency: currency(),
  spentOn: date('spent_on', { mode: 'string' })
    .notNull()
    .default(sql`app.organization_today()`),
  description: text('description').notNull().default(''),
  attachmentFileId: uuid('attachment_file_id'),
  reversesExpenseId: uuid('reverses_expense_id'),
  ...createdColumns(),
})

export const payrollRecords = pgTable('payroll_records', {
  id: id(),
  organizationId: organizationId(),
  branchId: uuid('branch_id').notNull(),
  userId: uuid('user_id').notNull(),
  month: date('month', { mode: 'string' }).notNull(),
  baseSalaryMinor: bigint('base_salary_minor', { mode: 'number' }).notNull(),
  absenceDays: numeric('absence_days', { precision: 4, scale: 1 }).notNull().default('0'),
  deductionsMinor: bigint('deductions_minor', { mode: 'number' }).notNull().default(0),
  extraDeductionsMinor: bigint('extra_deductions_minor', { mode: 'number' }).notNull().default(0),
  bonusesMinor: bigint('bonuses_minor', { mode: 'number' }).notNull().default(0),
  currency: currency(),
  status: text('status', { enum: ['draft', 'finalized'] })
    .notNull()
    .default('draft'),
  finalizedAt: tstz('finalized_at'),
  notes: text('notes').notNull().default(''),
  ...auditColumns(),
})

export const payrollAdjustments = pgTable('payroll_adjustments', {
  id: id(),
  organizationId: organizationId(),
  recordId: uuid('record_id').notNull(),
  type: text('type', { enum: ['bonus', 'deduction'] }).notNull(),
  amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
  note: text('note').notNull().default(''),
  ...auditColumns(),
})

export const payrollPayouts = pgTable('payroll_payouts', {
  id: id(),
  organizationId: organizationId(),
  recordId: uuid('record_id').notNull(),
  amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
  paidAt: tstz('paid_at').notNull().defaultNow(),
  method: text('method', { enum: ['cash', 'transfer', 'other'] })
    .notNull()
    .default('cash'),
  reversesPayoutId: uuid('reverses_payout_id'),
  note: text('note').notNull().default(''),
  ...createdColumns(),
})

export const financialOperations = pgTable(
  'financial_operations',
  {
    organizationId: organizationId(),
    actorId: uuid('actor_id').notNull(),
    branchId: uuid('branch_id').notNull(),
    operation: text('operation').notNull(),
    operationKey: text('operation_key').notNull(),
    requestHash: text('request_hash').notNull(),
    response: jsonb('response').notNull(),
    ...createdColumns(),
  },
  (table) => [
    primaryKey({
      columns: [table.organizationId, table.actorId, table.operation, table.operationKey],
    }),
  ],
)
