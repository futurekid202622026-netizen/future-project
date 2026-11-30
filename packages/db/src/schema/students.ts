import { sql } from 'drizzle-orm'
import {
  bigint,
  boolean,
  char,
  date,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core'
import { auditColumns, deletedAt, id, organizationId } from './core'

export const files = pgTable('files', {
  id: id(),
  organizationId: organizationId(),
  branchId: uuid('branch_id').notNull(),
  purpose: text('purpose', {
    enum: [
      'student_photo',
      'staff_photo',
      'guardian_id',
      'birth_certificate',
      'payment_receipt',
      'expense_attachment',
      'lms_lesson',
      'lms_textbook',
    ],
  }).notNull(),
  storageKey: text('storage_key').notNull(),
  mime: text('mime', {
    enum: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'],
  }).notNull(),
  sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
  sha256: text('sha256').notNull(),
  scanStatus: text('scan_status', { enum: ['pending', 'clean', 'infected', 'failed'] })
    .notNull()
    .default('pending'),
  scanDispatchPending: boolean('scan_dispatch_pending').notNull().default(false),
  ...auditColumns(),
  deletedAt: deletedAt(),
})

export const students = pgTable('students', {
  id: id(),
  organizationId: organizationId(),
  branchId: uuid('branch_id').notNull(),
  classId: uuid('class_id'),
  name: text('name').notNull(),
  nameNormalized: text('name_normalized').generatedAlwaysAs(sql`app.normalize_arabic(name)`),
  dob: date('dob', { mode: 'string' }).notNull(),
  gender: text('gender', { enum: ['boy', 'girl'] }),
  address: text('address').notNull().default(''),
  photoFileId: uuid('photo_file_id'),
  status: text('status', { enum: ['active', 'inactive', 'withdrawn'] })
    .notNull()
    .default('active'),
  enrollmentDate: date('enrollment_date', { mode: 'string' })
    .notNull()
    .default(sql`current_date`),
  withdrawnOn: date('withdrawn_on', { mode: 'string' }),
  ...auditColumns(),
  deletedAt: deletedAt(),
})

export const guardians = pgTable('guardians', {
  id: id(),
  organizationId: organizationId(),
  userId: uuid('user_id'),
  name: text('name').notNull(),
  nameNormalized: text('name_normalized').generatedAlwaysAs(sql`app.normalize_arabic(name)`),
  phoneE164: text('phone_e164').notNull(),
  email: text('email'),
  job: text('job').notNull().default(''),
  qualification: text('qualification').notNull().default(''),
  ...auditColumns(),
  deletedAt: deletedAt(),
})

export const studentGuardians = pgTable(
  'student_guardians',
  {
    pickupAuthorityRevision: bigint('pickup_authority_revision', { mode: 'bigint' })
      .notNull()
      .default(1n),
    organizationId: organizationId(),
    studentId: uuid('student_id').notNull(),
    guardianId: uuid('guardian_id').notNull(),
    relation: text('relation', { enum: ['father', 'mother', 'guardian', 'other'] }).notNull(),
    isPrimary: boolean('is_primary').notNull().default(false),
    canPickup: boolean('can_pickup').notNull().default(true),
    active: boolean('active').notNull().default(true),
    startedAt: timestamp('started_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    endedAt: timestamp('ended_at', { withTimezone: true, mode: 'date' }),
    endedReason: text('ended_reason'),
    ...auditColumns(),
  },
  (t) => [primaryKey({ columns: [t.studentId, t.guardianId] })],
)

/** Explicit, append-only nursery rights; the latest revision is authoritative. */
export const guardianNurseryRightsVersions = pgTable(
  'guardian_nursery_rights_versions',
  {
    organizationId: organizationId(),
    studentId: uuid('student_id').notNull(),
    guardianId: uuid('guardian_id').notNull(),
    revision: bigint('revision', { mode: 'bigint' }).notNull(),
    validFrom: date('valid_from', { mode: 'string' }).notNull(),
    validUntil: date('valid_until', { mode: 'string' }),
    education: boolean('education').notNull(),
    attendance: boolean('attendance').notNull(),
    meetings: boolean('meetings').notNull(),
    pickup: boolean('pickup').notNull(),
    finance: boolean('finance').notNull().default(false),
    health: boolean('health').notNull().default(false),
    submitWork: boolean('submit_work').notNull().default(false),
    reason: text('reason').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    createdBy: uuid('created_by').notNull(),
  },
  (t) => [primaryKey({ columns: [t.organizationId, t.studentId, t.guardianId, t.revision] })],
)

export const guardianIdentity = pgTable('guardian_identity', {
  organizationId: organizationId(),
  guardianId: uuid('guardian_id').primaryKey(),
  nationalIdEncrypted: text('national_id_encrypted'),
  idFrontFileId: uuid('id_front_file_id'),
  idBackFileId: uuid('id_back_file_id'),
  ...auditColumns(),
})

export const studentHealth = pgTable('student_health', {
  organizationId: organizationId(),
  studentId: uuid('student_id').primaryKey(),
  diseasesEncrypted: text('diseases_encrypted'),
  allergiesEncrypted: text('allergies_encrypted'),
  notesEncrypted: text('notes_encrypted'),
  revision: bigint('revision', { mode: 'bigint' }).notNull().default(1n),
  ...auditColumns(),
})

export const studentEnrollment = pgTable('student_enrollment', {
  organizationId: organizationId(),
  studentId: uuid('student_id').primaryKey(),
  consentAt: timestamp('consent_at', { withTimezone: true, mode: 'date' }),
  feeCycle: text('fee_cycle', { enum: ['monthly', 'annual'] }),
  shift: text('shift', { enum: ['morning', 'evening', 'both'] }),
  monthlyFeeMinor: bigint('monthly_fee_minor', { mode: 'number' }).notNull().default(0),
  annualFeeMinor: bigint('annual_fee_minor', { mode: 'number' }).notNull().default(0),
  currency: char('currency', { length: 3 }).notNull().default('EGP'),
  deliveryMethod: text('delivery_method', { enum: ['nursery', 'guardian'] }),
  birthCertificateReceived: boolean('birth_certificate_received').notNull().default(false),
  birthCertificateFileId: uuid('birth_certificate_file_id'),
  receivedUniform: boolean('received_uniform').notNull().default(false),
  receivedBooks: boolean('received_books').notNull().default(false),
  enrollmentPaymentMethod: text('enrollment_payment_method', { enum: ['cash', 'wallet'] }),
  paymentReceiptFileId: uuid('payment_receipt_file_id'),
  ...auditColumns(),
})

export const pickupAuthorizations = pgTable('pickup_authorizations', {
  id: id(),
  organizationId: organizationId(),
  studentId: uuid('student_id').notNull(),
  name: text('name').notNull(),
  relation: text('relation').notNull().default(''),
  phoneE164: text('phone_e164'),
  ...auditColumns(),
  deletedAt: deletedAt(),
})
