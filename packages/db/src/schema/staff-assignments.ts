import { bigint, date, integer, pgTable, primaryKey, text, uuid } from 'drizzle-orm/pg-core'
import { createdColumns, organizationId } from './core'

export const staffNurseryAssignmentVersions = pgTable(
  'staff_nursery_assignment_versions',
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

export const staffNurseryAssignmentEntries = pgTable(
  'staff_nursery_assignment_entries',
  {
    organizationId: organizationId(),
    userId: uuid('user_id').notNull(),
    revision: bigint('revision', { mode: 'bigint' }).notNull(),
    entryIndex: integer('entry_index').notNull(),
    branchId: uuid('branch_id').notNull(),
    classId: uuid('class_id'),
    validFrom: date('valid_from', { mode: 'string' }).notNull(),
    validUntil: date('valid_until', { mode: 'string' }),
    role: text('role', {
      enum: ['branch_manager', 'teacher', 'accountant', 'custom_staff'],
    }).notNull(),
    customRoleId: uuid('custom_role_id'),
    scopeMode: text('scope_mode', { enum: ['branches', 'classes'] }).notNull(),
    ...createdColumns(),
    createdBy: uuid('created_by').notNull(),
  },
  (t) => [primaryKey({ columns: [t.organizationId, t.userId, t.revision, t.entryIndex] })],
)

export const staffNurseryAssignmentMarkers = pgTable(
  'staff_nursery_assignment_markers',
  {
    organizationId: organizationId(),
    userId: uuid('user_id').notNull(),
    revision: bigint('revision', { mode: 'bigint' }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.organizationId, t.userId, t.revision] })],
)
