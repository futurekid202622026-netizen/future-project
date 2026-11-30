import { bigint, date, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { id, organizationId, createdColumns } from './core'

/** Immutable first group assignment over an already confirmed agreement. */
export const serviceGroupAssignments = pgTable('service_group_assignments', {
  id: id(),
  organizationId: organizationId(),
  enrollmentId: uuid('enrollment_id').notNull(),
  requestId: uuid('request_id').notNull(),
  requestRevision: bigint('request_revision', { mode: 'bigint' }).notNull(),
  learnerId: uuid('learner_id').notNull(),
  serviceId: uuid('service_id').notNull(),
  branchId: uuid('branch_id').notNull(),
  groupId: uuid('group_id').notNull(),
  groupName: text('group_name').notNull(),
  deliveryMode: text('delivery_mode').notNull(),
  startsOn: date('starts_on', { mode: 'string' }).notNull(),
  endsOn: date('ends_on', { mode: 'string' }),
  capacityVersionId: uuid('capacity_version_id').notNull(),
  capacityLimit: integer('capacity_limit').notNull(),
  assignedAt: timestamp('assigned_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  assignedBy: uuid('assigned_by').notNull(),
  reason: text('reason').notNull(),
  ...createdColumns(),
  createdBy: uuid('created_by').notNull(),
})
