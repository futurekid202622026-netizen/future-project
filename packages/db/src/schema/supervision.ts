import { bigint, date, integer, pgTable, primaryKey, text, uuid } from 'drizzle-orm/pg-core'
import { createdColumns, organizationId } from './core'
export const supervisionAssignmentVersions = pgTable(
  'supervision_assignment_versions',
  {
    organizationId: organizationId(),
    userId: uuid('user_id').notNull(),
    revision: bigint('revision', { mode: 'bigint' }).notNull(),
    role: text('role').notNull(),
    customRoleId: uuid('custom_role_id'),
    scopeMode: text('scope_mode').notNull(),
    entryCount: integer('entry_count').notNull(),
    reason: text('reason').notNull(),
    ...createdColumns(),
    createdBy: uuid('created_by').notNull(),
  },
  (t) => [primaryKey({ columns: [t.organizationId, t.userId, t.revision] })],
)
export const supervisionAssignmentEntries = pgTable(
  'supervision_assignment_entries',
  {
    organizationId: organizationId(),
    userId: uuid('user_id').notNull(),
    revision: bigint('revision', { mode: 'bigint' }).notNull(),
    entryIndex: integer('entry_index').notNull(),
    domain: text('domain').notNull(),
    branchId: uuid('branch_id').notNull(),
    classId: uuid('class_id'),
    serviceId: uuid('service_id'),
    groupId: uuid('group_id'),
    teacherId: uuid('teacher_id'),
    validFrom: date('valid_from', { mode: 'string' }).notNull(),
    validUntil: date('valid_until', { mode: 'string' }),
    branchName: text('branch_name').notNull(),
    scopeName: text('scope_name').notNull(),
    teacherName: text('teacher_name'),
    ...createdColumns(),
    createdBy: uuid('created_by').notNull(),
  },
  (t) => [primaryKey({ columns: [t.organizationId, t.userId, t.revision, t.entryIndex] })],
)
