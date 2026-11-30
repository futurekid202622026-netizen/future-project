import { sql } from 'drizzle-orm'
import {
  bigint,
  date,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core'
import { auditColumns, id, organizationId } from './core'
export const timetablePlans = pgTable('timetable_plans', {
  id: id(),
  organizationId: organizationId(),
  branchId: uuid('branch_id').notNull(),
  targetKind: text('target_kind').notNull(),
  classId: uuid('class_id'),
  groupId: uuid('group_id'),
  title: text('title').notNull(),
  startsOn: date('starts_on').notNull(),
  endsOn: date('ends_on').notNull(),
  timezone: text('timezone').notNull().default(''),
  slots: jsonb('slots').notNull(),
  status: text('status').notNull().default('draft'),
  revision: bigint('revision', { mode: 'number' }).notNull().default(1),
  lastChangeKind: text('last_change_kind').notNull().default('template'),
  lastChangedWeek: date('last_changed_week'),
  lastPreviewHash: text('last_preview_hash'),
  lastProposalHash: text('last_proposal_hash'),
  ...auditColumns(),
})
export const timetablePlanHistory = pgTable('timetable_plan_history', {
  id: id(),
  organizationId: organizationId(),
  planId: uuid('plan_id').notNull(),
  revision: bigint('revision', { mode: 'number' }).notNull(),
  beforeState: jsonb('before_state'),
  afterState: jsonb('after_state').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  createdBy: uuid('created_by'),
})
export const timetablePlanWeeks = pgTable(
  'timetable_plan_weeks',
  {
    organizationId: organizationId(),
    planId: uuid('plan_id').notNull(),
    weekStart: date('week_start').notNull(),
    revision: bigint('revision', { mode: 'number' }).notNull(),
    changes: jsonb('changes').notNull(),
    transactionId: bigint('transaction_id', { mode: 'number' })
      .notNull()
      .default(sql`txid_current()`),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    createdBy: uuid('created_by'),
  },
  (t) => [primaryKey({ columns: [t.organizationId, t.planId, t.weekStart, t.revision] })],
)
