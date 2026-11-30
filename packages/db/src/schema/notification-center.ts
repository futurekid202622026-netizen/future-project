import { bigint, boolean, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { auditColumns, id, organizationId } from './core'

export const notificationEvents = pgTable('notification_events', {
  id: id(),
  organizationId: organizationId(),
  eventKey: text('event_key').notNull(),
  kind: text('kind').notNull(),
  entityId: uuid('entity_id').notNull(),
  sourceVersion: text('source_version').notNull().default(''),
  stage: text('stage').notNull().default(''),
  dispatchedAt: timestamp('dispatched_at', { withTimezone: true, mode: 'date' }),
  supersededAt: timestamp('superseded_at', { withTimezone: true, mode: 'date' }),
  ...auditColumns(),
})
export const notificationInbox = pgTable('notification_inbox', {
  id: id(),
  organizationId: organizationId(),
  eventId: uuid('event_id').notNull(),
  userId: uuid('user_id').notNull(),
  studentId: uuid('student_id'),
  readAt: timestamp('read_at', { withTimezone: true, mode: 'date' }),
  ...auditColumns(),
})
export const notificationPreferences = pgTable('notification_preferences', {
  id: id(),
  organizationId: organizationId(),
  userId: uuid('user_id').notNull(),
  siteRequests: boolean('site_requests').notNull().default(true),
  homework: boolean('homework').notNull().default(true),
  billing: boolean('billing').notNull().default(true),
  meetings: boolean('meetings').notNull().default(true),
  registrations: boolean('registrations').notNull().default(true),
  announcements: boolean('announcements').notNull().default(true),
  timetable: boolean('timetable').notNull().default(true),
  attendance: boolean('attendance').notNull().default(true),
  evaluations: boolean('evaluations').notNull().default(true),
  pickup: boolean('pickup').notNull().default(true),
  ...auditColumns(),
})
export const organizationNotificationSettings = pgTable('organization_notification_settings', {
  id: id(),
  organizationId: organizationId(),
  billingReminders: boolean('billing_reminders').notNull().default(false),
  daysBefore: integer('days_before').notNull().default(3),
  overdueDays: integer('overdue_days').notNull().default(7),
  homeworkReminders: boolean('homework_reminders').notNull().default(false),
  homeworkHours: integer('homework_hours').notNull().default(24),
  sendHour: integer('send_hour').notNull().default(9),
  revision: bigint('revision', { mode: 'number' }).notNull().default(1),
  ...auditColumns(),
})
export const learnerBillingContacts = pgTable('learner_billing_contacts', {
  id: id(),
  organizationId: organizationId(),
  learnerId: uuid('learner_id').notNull(),
  guardianId: uuid('guardian_id'),
  revision: bigint('revision', { mode: 'number' }).notNull().default(1),
  ...auditColumns(),
})

export const announcements = pgTable('announcements', {
  id: id(),
  organizationId: organizationId(),
  branchId: uuid('branch_id').notNull(),
  targetKind: text('target_kind').notNull(),
  classId: uuid('class_id'),
  groupId: uuid('group_id'),
  audience: text('audience').notNull(),
  title: text('title').notNull(),
  body: text('body').notNull(),
  status: text('status').notNull().default('draft'),
  revision: bigint('revision', { mode: 'number' }).notNull().default(1),
  publishedAt: timestamp('published_at', { withTimezone: true, mode: 'date' }),
  ...auditColumns(),
})
