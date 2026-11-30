import { sql } from 'drizzle-orm'
import { bigint, date, pgTable, primaryKey, text, uuid } from 'drizzle-orm/pg-core'
import { auditColumns, createdColumns, deletedAt, id, organizationId } from './core'

/** Canonical identity, independent of nursery or future course enrollment. */
export const learners = pgTable('learners', {
  id: id(),
  organizationId: organizationId(),
  origin: text('origin', { enum: ['legacy_nursery', 'independent'] }).notNull(),
  registrationBranchId: uuid('registration_branch_id'),
  name: text('name').notNull(),
  nameNormalized: text('name_normalized').generatedAlwaysAs(sql`app.normalize_arabic(name)`),
  dob: date('dob', { mode: 'string' }).notNull(),
  gender: text('gender', { enum: ['boy', 'girl'] }),
  address: text('address').notNull().default(''),
  photoFileId: uuid('photo_file_id'),
  revision: bigint('revision', { mode: 'bigint' }).notNull().default(1n),
  ...auditColumns(),
})

/** Live nursery projection; mutations continue through the legacy student API. */
export const nurseryEnrollments = pgTable('nursery_enrollments', {
  id: uuid('id').primaryKey(),
  organizationId: organizationId(),
  learnerId: uuid('learner_id').notNull(),
  legacyStudentId: uuid('legacy_student_id').notNull(),
  branchId: uuid('branch_id').notNull(),
  classId: uuid('class_id'),
  status: text('status', { enum: ['active', 'inactive', 'withdrawn'] }).notNull(),
  enrollmentDate: date('enrollment_date', { mode: 'string' }).notNull(),
  withdrawnOn: date('withdrawn_on', { mode: 'string' }),
  deletedAt: deletedAt(),
  revision: bigint('revision', { mode: 'bigint' }).notNull().default(1n),
  ...auditColumns(),
})

/** Actor-scoped creation receipts, without cached private profile responses. */
export const learnerIdentityCommands = pgTable(
  'learner_identity_commands',
  {
    organizationId: organizationId(),
    actorId: uuid('actor_id').notNull(),
    operationKey: uuid('operation_key').notNull(),
    payloadHash: text('payload_hash').notNull(),
    learnerId: uuid('learner_id').notNull(),
    ...createdColumns(),
  },
  (t) => [primaryKey({ columns: [t.organizationId, t.actorId, t.operationKey] })],
)

/** Atomic actor-scoped admission receipts; the legacy student keeps this UUID. */
export const learnerNurseryAdmissionCommands = pgTable(
  'learner_nursery_admission_commands',
  {
    organizationId: organizationId(),
    actorId: uuid('actor_id').notNull(),
    operationKey: uuid('operation_key').notNull(),
    payloadHash: text('payload_hash').notNull(),
    learnerId: uuid('learner_id').notNull(),
    expectedRevision: bigint('expected_revision', { mode: 'bigint' }).notNull(),
    branchId: uuid('branch_id').notNull(),
    classId: uuid('class_id'),
    enrollmentDate: date('enrollment_date', { mode: 'string' }).notNull(),
    ...createdColumns(),
  },
  (t) => [primaryKey({ columns: [t.organizationId, t.actorId, t.operationKey] })],
)
