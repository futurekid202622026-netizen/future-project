import { bigint, date, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { id, organizationId, createdColumns } from './core'

/** Immutable confirmed registration and dated seat over one issued agreement. */
export const serviceEnrollments = pgTable('service_enrollments', {
  id: id(),
  organizationId: organizationId(),
  requestId: uuid('request_id').notNull(),
  requestRevision: bigint('request_revision', { mode: 'bigint' }).notNull(),
  invoiceIssueId: uuid('invoice_issue_id'),
  monthlyAgreementId: uuid('monthly_agreement_id'),
  learnerId: uuid('learner_id').notNull(),
  serviceId: uuid('service_id').notNull(),
  groupId: uuid('group_id'),
  branchId: uuid('branch_id').notNull(),
  startsOn: date('starts_on', { mode: 'string' }).notNull(),
  endsOn: date('ends_on', { mode: 'string' }),
  registrationRules: jsonb('registration_rules').notNull(),
  requiredInvoiceId: uuid('required_invoice_id').notNull(),
  requiredPaymentMinor: bigint('required_payment_minor', { mode: 'number' }).notNull(),
  capacityVersionId: uuid('capacity_version_id'),
  capacityLimit: integer('capacity_limit'),
  confirmedAt: timestamp('confirmed_at', { withTimezone: true, mode: 'date' })
    .notNull()
    .defaultNow(),
  confirmedBy: uuid('confirmed_by').notNull(),
  ...createdColumns(),
  createdBy: uuid('created_by').notNull(),
  reason: text('reason').notNull(),
})

export const serviceSubscriptionChanges = pgTable('service_subscription_changes', {
  id: id(),
  organizationId: organizationId(),
  requestId: uuid('request_id').notNull(),
  enrollmentId: uuid('enrollment_id'),
  requestRevision: bigint('request_revision', { mode: 'bigint' }).notNull(),
  revision: bigint('revision', { mode: 'bigint' }).notNull(),
  commandId: uuid('command_id').notNull(),
  learnerId: uuid('learner_id').notNull(),
  serviceId: uuid('service_id').notNull(),
  branchId: uuid('branch_id').notNull(),
  action: text('action').notNull(),
  effectiveOn: date('effective_on', { mode: 'string' }).notNull(),
  fromGroupId: uuid('from_group_id'),
  groupId: uuid('group_id'),
  fromGroupName: text('from_group_name'),
  groupName: text('group_name'),
  capacityVersionId: uuid('capacity_version_id'),
  capacityLimit: integer('capacity_limit'),
  previewHash: text('preview_hash').notNull(),
  reason: text('reason').notNull(),
  ...createdColumns(),
  createdBy: uuid('created_by').notNull(),
})
