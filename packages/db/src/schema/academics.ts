import { sql } from 'drizzle-orm'
import {
  bigint,
  char,
  date,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uuid,
  boolean,
} from 'drizzle-orm/pg-core'
import { auditColumns, createdColumns, deletedAt, id, organizationId } from './core'

const attendanceStatus = ['present', 'absent', 'late'] as const

export const attendanceStudentIdentities = pgTable('attendance_student_identities', {
  id: id(),
  organizationId: organizationId(),
  branchId: uuid('branch_id').notNull(),
  classId: uuid('class_id'),
  name: text('name').notNull(),
  status: text('status').notNull(),
  deletedAt: deletedAt(),
  ...auditColumns(),
})

export const studentAttendanceCards = pgTable('student_attendance_cards', {
  id: id(),
  organizationId: organizationId(),
  studentId: uuid('student_id').notNull(),
  tokenHash: text('token_hash').notNull(),
  issuedAt: timestamp('issued_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  revokedAt: timestamp('revoked_at', { withTimezone: true, mode: 'date' }),
  ...auditColumns(),
})

export const studentAttendance = pgTable(
  'student_attendance',
  {
    id: uuid('id')
      .notNull()
      .default(sql`app.uuid_v7()`),
    organizationId: organizationId(),
    branchId: uuid('branch_id').notNull(),
    classId: uuid('class_id').notNull(),
    studentId: uuid('student_id').notNull(),
    date: date('date', { mode: 'string' }).notNull(),
    status: text('status', { enum: attendanceStatus }).notNull(),
    checkIn: timestamp('check_in', { withTimezone: true, mode: 'date' }),
    checkOut: timestamp('check_out', { withTimezone: true, mode: 'date' }),
    note: text('note').notNull().default(''),
    attendanceNotificationRevision: bigint('attendance_notification_revision', { mode: 'bigint' })
      .notNull()
      .default(1n),
    absenceApprovedRevision: bigint('absence_approved_revision', { mode: 'bigint' }),
    absenceApprovedAt: timestamp('absence_approved_at', { withTimezone: true, mode: 'date' }),
    absenceApprovedBy: uuid('absence_approved_by'),
    ...auditColumns(),
  },
  (t) => [primaryKey({ columns: [t.id, t.date] })],
)

export const staffAttendance = pgTable(
  'staff_attendance',
  {
    id: uuid('id')
      .notNull()
      .default(sql`app.uuid_v7()`),
    organizationId: organizationId(),
    branchId: uuid('branch_id').notNull(),
    userId: uuid('user_id').notNull(),
    date: date('date', { mode: 'string' }).notNull(),
    status: text('status', { enum: attendanceStatus }).notNull(),
    checkIn: timestamp('check_in', { withTimezone: true, mode: 'date' }),
    checkOut: timestamp('check_out', { withTimezone: true, mode: 'date' }),
    note: text('note').notNull().default(''),
    ...auditColumns(),
  },
  (t) => [primaryKey({ columns: [t.id, t.date] })],
)

export const evaluations = pgTable('evaluations', {
  publishedReportId: uuid('published_report_id'),
  publicationRevision: bigint('publication_revision', { mode: 'bigint' }).notNull().default(0n),
  id: id(),
  organizationId: organizationId(),
  branchId: uuid('branch_id').notNull(),
  studentId: uuid('student_id').notNull(),
  periodMonth: date('period_month', { mode: 'string' }).notNull(),
  ageGroup: text('age_group').notNull().default('general'),
  overallNote: text('overall_note').notNull().default(''),
  ...auditColumns(),
  deletedAt: deletedAt(),
})

export const evaluationScores = pgTable(
  'evaluation_scores',
  {
    organizationId: organizationId(),
    evaluationId: uuid('evaluation_id').notNull(),
    criterion: text('criterion').notNull(),
    score: smallint('score').notNull(),
    note: text('note').notNull().default(''),
  },
  (t) => [primaryKey({ columns: [t.evaluationId, t.criterion] })],
)

export const behaviorNotes = pgTable('behavior_notes', {
  id: id(),
  organizationId: organizationId(),
  branchId: uuid('branch_id').notNull(),
  studentId: uuid('student_id').notNull(),
  type: text('type', { enum: ['positive', 'negative'] }).notNull(),
  description: text('description').notNull(),
  occurredOn: date('occurred_on', { mode: 'string' })
    .notNull()
    .default(sql`current_date`),
  ...auditColumns(),
  deletedAt: deletedAt(),
})

export const lmsSubjects = pgTable('lms_subjects', {
  id: id(),
  organizationId: organizationId(),
  branchId: uuid('branch_id').notNull(),
  classId: uuid('class_id').notNull(),
  name: text('name').notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
  status: text('status', { enum: ['active', 'inactive'] })
    .notNull()
    .default('active'),
  ...auditColumns(),
  deletedAt: deletedAt(),
})

export const lmsTextbooks = pgTable('lms_textbooks', {
  id: id(),
  organizationId: organizationId(),
  branchId: uuid('branch_id').notNull(),
  classId: uuid('class_id').notNull(),
  subjectId: uuid('subject_id').notNull(),
  title: text('title').notNull(),
  fileId: uuid('file_id'),
  notes: text('notes').notNull().default(''),
  ...auditColumns(),
  deletedAt: deletedAt(),
})

export const lmsLessons = pgTable('lms_lessons', {
  id: id(),
  organizationId: organizationId(),
  branchId: uuid('branch_id').notNull(),
  classId: uuid('class_id').notNull(),
  subjectId: uuid('subject_id').notNull(),
  title: text('title').notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
  published: boolean('published').notNull().default(false),
  pdfFileId: uuid('pdf_file_id'),
  videoUrl: text('video_url'),
  quizUrl: text('quiz_url'),
  meetingUrl: text('meeting_url'),
  homeworkText: text('homework_text').notNull().default(''),
  homeworkDueAt: timestamp('homework_due_at', { withTimezone: true, mode: 'date' }),
  textbookId: uuid('textbook_id'),
  pageFrom: integer('page_from'),
  pageTo: integer('page_to'),
  ...auditColumns(),
  deletedAt: deletedAt(),
})

export const nurseryHomeworkSubmissions = pgTable('nursery_homework_submissions', {
  id: id(),
  organizationId: organizationId(),
  lessonId: uuid('lesson_id').notNull(),
  studentId: uuid('student_id').notNull(),
  revision: bigint('revision', { mode: 'bigint' }).notNull().default(1n),
  answer: text('answer').notNull(),
  attachmentId: uuid('attachment_id'),
  status: text('status', { enum: ['submitted', 'returned', 'reviewed'] }).notNull(),
  submittedAt: timestamp('submitted_at', { withTimezone: true, mode: 'date' })
    .notNull()
    .defaultNow(),
  submittedBy: uuid('submitted_by').notNull(),
  late: boolean('late').notNull(),
  feedback: text('feedback'),
  reviewedAt: timestamp('reviewed_at', { withTimezone: true, mode: 'date' }),
  reviewedBy: uuid('reviewed_by'),
  ...auditColumns(),
})

export const meetings = pgTable('meetings', {
  id: id(),
  organizationId: organizationId(),
  branchId: uuid('branch_id').notNull(),
  title: text('title').notNull(),
  audience: text('audience', { enum: ['parents', 'teachers', 'both'] })
    .notNull()
    .default('both'),
  meetingUrl: text('meeting_url'),
  startsAt: timestamp('starts_at', { withTimezone: true, mode: 'date' }).notNull(),
  notes: text('notes').notNull().default(''),
  ...auditColumns(),
  deletedAt: deletedAt(),
})

export const transportRoutes = pgTable('transport_routes', {
  id: id(),
  organizationId: organizationId(),
  branchId: uuid('branch_id').notNull(),
  name: text('name').notNull(),
  busName: text('bus_name').notNull().default(''),
  driverUserId: uuid('driver_user_id'),
  driverName: text('driver_name').notNull().default(''),
  kind: text('kind', { enum: ['to_nursery', 'from_nursery', 'round_trip', 'trip'] })
    .notNull()
    .default('round_trip'),
  feeMinor: bigint('fee_minor', { mode: 'number' }).notNull().default(0),
  currency: char('currency', { length: 3 }).notNull().default('EGP'),
  durationMonths: integer('duration_months').notNull().default(1),
  notes: text('notes').notNull().default(''),
  status: text('status', { enum: ['active', 'inactive'] })
    .notNull()
    .default('active'),
  ...auditColumns(),
  deletedAt: deletedAt(),
})

export const transportRouteStudents = pgTable(
  'transport_route_students',
  {
    organizationId: organizationId(),
    routeId: uuid('route_id').notNull(),
    studentId: uuid('student_id').notNull(),
    ...createdColumns(),
  },
  (t) => [primaryKey({ columns: [t.routeId, t.studentId] })],
)

export const evaluationReports = pgTable('evaluation_reports', {
  id: id(),
  organizationId: organizationId(),
  evaluationId: uuid('evaluation_id').notNull(),
  studentId: uuid('student_id').notNull(),
  branchId: uuid('branch_id').notNull(),
  previousReportId: uuid('previous_report_id'),
  publicationRevision: bigint('publication_revision', { mode: 'bigint' }).notNull(),
  draftFingerprint: text('draft_fingerprint').notNull(),
  content: jsonb('content').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  createdBy: uuid('created_by').notNull(),
})
