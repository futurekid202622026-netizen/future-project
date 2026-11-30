import { bigint, date, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { id, organizationId, auditColumns } from './core'
export const serviceOffers = pgTable('service_offers', {
  id: id(),
  organizationId: organizationId(),
  serviceId: uuid('service_id').notNull(),
  groupId: uuid('group_id').notNull(),
  branchId: uuid('branch_id').notNull(),
  name: text('name').notNull(),
  groupName: text('group_name').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  createdBy: uuid('created_by').notNull(),
})
export const serviceOfferVersions = pgTable('service_offer_versions', {
  id: id(),
  organizationId: organizationId(),
  offerId: uuid('offer_id').notNull(),
  versionNumber: integer('version_number').notNull(),
  revision: bigint('revision', { mode: 'bigint' }).notNull().default(1n),
  status: text('status').notNull().default('draft'),
  definition: jsonb('definition').notNull(),
  policyId: uuid('policy_id'),
  policyVersionId: uuid('policy_version_id'),
  policySnapshot: jsonb('policy_snapshot'),
  effectiveFrom: date('effective_from', { mode: 'string' }),
  reason: text('reason').notNull(),
  approvedAt: timestamp('approved_at', { withTimezone: true, mode: 'date' }),
  approvedBy: uuid('approved_by'),
  ...auditColumns(),
  createdBy: uuid('created_by').notNull(),
  updatedBy: uuid('updated_by').notNull(),
})
