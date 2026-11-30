import {
  bigint,
  boolean,
  date,
  integer,
  pgTable,
  primaryKey,
  text,
  uuid,
} from 'drizzle-orm/pg-core'
import { createdColumns, organizationId } from './core'
export const learnerFamilyVersions = pgTable(
  'learner_family_versions',
  {
    organizationId: organizationId(),
    learnerId: uuid('learner_id').notNull(),
    guardianId: uuid('guardian_id').notNull(),
    revision: bigint('revision', { mode: 'bigint' }).notNull(),
    relation: text('relation').notNull(),
    active: boolean('active').notNull(),
    validFrom: date('valid_from', { mode: 'string' }).notNull(),
    validUntil: date('valid_until', { mode: 'string' }),
    entryCount: integer('entry_count').notNull(),
    reason: text('reason').notNull(),
    ...createdColumns(),
    createdBy: uuid('created_by').notNull(),
  },
  (t) => [primaryKey({ columns: [t.organizationId, t.learnerId, t.guardianId, t.revision] })],
)
export const learnerFamilyServiceEntries = pgTable(
  'learner_family_service_entries',
  {
    organizationId: organizationId(),
    learnerId: uuid('learner_id').notNull(),
    guardianId: uuid('guardian_id').notNull(),
    revision: bigint('revision', { mode: 'bigint' }).notNull(),
    entryIndex: integer('entry_index').notNull(),
    serviceId: uuid('service_id').notNull(),
    branchId: uuid('branch_id').notNull(),
    education: boolean('education').notNull(),
    attendance: boolean('attendance').notNull(),
    meetings: boolean('meetings').notNull(),
    finance: boolean('finance').notNull().default(false),
    health: boolean('health').notNull().default(false),
    submitWork: boolean('submit_work').notNull().default(false),
    pickup: boolean('pickup').notNull().default(false),
    ...createdColumns(),
    createdBy: uuid('created_by').notNull(),
  },
  (t) => [
    primaryKey({
      columns: [t.organizationId, t.learnerId, t.guardianId, t.revision, t.entryIndex],
    }),
  ],
)
