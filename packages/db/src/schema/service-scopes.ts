import { bigint, date, integer, pgTable, primaryKey, text, uuid } from 'drizzle-orm/pg-core'
import { auditColumns, createdColumns, id, organizationId } from './core'

export const educationServices = pgTable('education_services', {
  id: id(),
  organizationId: organizationId(),
  name: text('name').notNull(),
  status: text('status', { enum: ['active', 'inactive'] })
    .notNull()
    .default('active'),
  revision: bigint('revision', { mode: 'bigint' }).notNull().default(1n),
  ...auditColumns(),
})
export const serviceGroups = pgTable('service_groups', {
  id: id(),
  organizationId: organizationId(),
  serviceId: uuid('service_id').notNull(),
  branchId: uuid('branch_id').notNull(),
  name: text('name').notNull(),
  deliveryMode: text('delivery_mode', { enum: ['in_person', 'online'] }).notNull(),
  status: text('status', { enum: ['active', 'inactive'] })
    .notNull()
    .default('active'),
  revision: bigint('revision', { mode: 'bigint' }).notNull().default(1n),
  ...auditColumns(),
})
export const staffServiceAssignmentVersions = pgTable(
  'staff_service_assignment_versions',
  {
    organizationId: organizationId(),
    userId: uuid('user_id').notNull(),
    revision: bigint('revision', { mode: 'bigint' }).notNull(),
    role: text('role', {
      enum: ['branch_manager', 'teacher', 'accountant', 'custom_staff'],
    }).notNull(),
    customRoleId: uuid('custom_role_id'),
    scopeMode: text('scope_mode', { enum: ['branches', 'classes'] }).notNull(),
    entryCount: integer('entry_count').notNull(),
    reason: text('reason').notNull(),
    ...createdColumns(),
    createdBy: uuid('created_by').notNull(),
  },
  (t) => [primaryKey({ columns: [t.organizationId, t.userId, t.revision] })],
)
export const staffServiceAssignmentEntries = pgTable(
  'staff_service_assignment_entries',
  {
    organizationId: organizationId(),
    userId: uuid('user_id').notNull(),
    revision: bigint('revision', { mode: 'bigint' }).notNull(),
    entryIndex: integer('entry_index').notNull(),
    serviceId: uuid('service_id').notNull(),
    branchId: uuid('branch_id').notNull(),
    groupId: uuid('group_id'),
    validFrom: date('valid_from', { mode: 'string' }).notNull(),
    validUntil: date('valid_until', { mode: 'string' }),
    ...createdColumns(),
    createdBy: uuid('created_by').notNull(),
  },
  (t) => [primaryKey({ columns: [t.organizationId, t.userId, t.revision, t.entryIndex] })],
)
