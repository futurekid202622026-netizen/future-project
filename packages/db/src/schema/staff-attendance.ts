import { pgTable, primaryKey, date, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { auditColumns, createdColumns, deletedAt, id, organizationId } from './core'

/** Minimal, trigger-maintained identity; scanners never need the account directory. */
export const attendanceStaffIdentities = pgTable('attendance_staff_identities', {
  id: id(),
  organizationId: organizationId(),
  name: text('name').notNull(),
  role: text('role').notNull(),
  status: text('status').notNull(),
  deletedAt: deletedAt(),
  ...auditColumns(),
})
export const attendanceStaffBranches = pgTable(
  'attendance_staff_branches',
  {
    organizationId: organizationId(),
    userId: uuid('user_id').notNull(),
    branchId: uuid('branch_id').notNull(),
    ...createdColumns(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.branchId] })],
)
export const staffBadgeProfiles = pgTable('staff_badge_profiles', {
  organizationId: organizationId(),
  userId: uuid('user_id').primaryKey(),
  photoFileId: uuid('photo_file_id'),
  ...auditColumns(),
})
export const staffAttendanceCards = pgTable('staff_attendance_cards', {
  id: id(),
  organizationId: organizationId(),
  userId: uuid('user_id').notNull(),
  tokenHash: text('token_hash').notNull(),
  issuedAt: timestamp('issued_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  revokedAt: timestamp('revoked_at', { withTimezone: true, mode: 'date' }),
  ...auditColumns(),
})
/** Raw clock events are separate from approved attendance and payroll. */
export const staffAttendanceMovements = pgTable('staff_attendance_movements', {
  id: id(),
  organizationId: organizationId(),
  branchId: uuid('branch_id').notNull(),
  userId: uuid('user_id').notNull(),
  workDate: date('work_date', { mode: 'string' }).notNull(),
  direction: text('direction', { enum: ['check_in', 'check_out'] }).notNull(),
  recordedAt: timestamp('recorded_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  source: text('source', { enum: ['qr', 'nfc', 'usb', 'review'] }).notNull(),
  reviewReason: text('review_reason'),
  cardId: uuid('card_id').notNull(),
  sessionId: uuid('session_id').notNull(),
  actorId: uuid('actor_id').notNull(),
  ...createdColumns(),
})
export const staffAttendanceOpenSessions = pgTable('staff_attendance_open_sessions', {
  organizationId: organizationId(),
  userId: uuid('user_id').primaryKey(),
  sessionId: uuid('session_id').notNull(),
  branchId: uuid('branch_id').notNull(),
  workDate: date('work_date', { mode: 'string' }).notNull(),
  checkIn: timestamp('check_in', { withTimezone: true, mode: 'date' }).notNull(),
  ...createdColumns(),
})
