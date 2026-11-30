import { bigint, date, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { id, organizationId, auditColumns } from './core'
export const servicePolicies = pgTable('service_policies', {
  id: id(),
  organizationId: organizationId(),
  serviceId: uuid('service_id').notNull(),
  branchId: uuid('branch_id'),
  name: text('name').notNull(),
  category: text('category').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  createdBy: uuid('created_by').notNull(),
})
export const servicePolicyVersions = pgTable('service_policy_versions', {
  id: id(),
  organizationId: organizationId(),
  policyId: uuid('policy_id').notNull(),
  versionNumber: integer('version_number').notNull(),
  revision: bigint('revision', { mode: 'bigint' }).notNull().default(1n),
  status: text('status').notNull().default('draft'),
  content: text('content').notNull().default(''),
  registrationRules: jsonb('registration_rules'),
  ownerUserId: uuid('owner_user_id'),
  effectiveFrom: date('effective_from', { mode: 'string' }),
  reason: text('reason').notNull(),
  approvedAt: timestamp('approved_at', { withTimezone: true, mode: 'date' }),
  approvedBy: uuid('approved_by'),
  ...auditColumns(),
  createdBy: uuid('created_by').notNull(),
  updatedBy: uuid('updated_by').notNull(),
})
