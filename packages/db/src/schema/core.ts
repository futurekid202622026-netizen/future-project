import { sql } from 'drizzle-orm'
import {
  bigint,
  boolean,
  char,
  date,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core'

/**
 * Typed mirror of the SQL migrations (the migrations are the source of truth:
 * foreign keys, checks, indexes, triggers and policies live there). A test
 * compares these columns with the real database so the two cannot drift.
 */

export const id = () =>
  uuid('id')
    .primaryKey()
    .default(sql`app.uuid_v7()`)
export const organizationId = () => uuid('organization_id').notNull()
const tstz = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' })

/** created_at / updated_at / created_by / updated_by — maintained by triggers. */
export const auditColumns = () => ({
  createdAt: tstz('created_at').notNull().defaultNow(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
  createdBy: uuid('created_by'),
  updatedBy: uuid('updated_by'),
})
/** Append-only tables only carry the creation stamps. */
export const createdColumns = () => ({
  createdAt: tstz('created_at').notNull().defaultNow(),
  createdBy: uuid('created_by'),
})
export const deletedAt = () => tstz('deleted_at')

export const organizations = pgTable('organizations', {
  id: id(),
  name: text('name').notNull(),
  slug: text('slug').notNull(),
  currency: char('currency', { length: 3 }).notNull().default('EGP'),
  timezone: text('timezone').notNull().default('Africa/Cairo'),
  ...auditColumns(),
})

export const branches = pgTable('branches', {
  id: id(),
  organizationId: organizationId(),
  name: text('name').notNull(),
  nameEn: text('name_en'),
  address: text('address').notNull().default(''),
  phoneE164: text('phone_e164'),
  capacity: integer('capacity').notNull().default(50),
  status: text('status', { enum: ['active', 'inactive'] })
    .notNull()
    .default('active'),
  managerUserId: uuid('manager_user_id'),
  ...auditColumns(),
  deletedAt: deletedAt(),
})

export const users = pgTable('users', {
  id: id(),
  organizationId: organizationId(),
  role: text('role', {
    enum: ['super_admin', 'branch_manager', 'teacher', 'accountant', 'parent', 'custom_staff'],
  }).notNull(),
  customRoleId: uuid('custom_role_id'),
  name: text('name').notNull(),
  nameNormalized: text('name_normalized').generatedAlwaysAs(sql`app.normalize_arabic(name)`),
  email: text('email'),
  phoneE164: text('phone_e164'),
  passwordHash: text('password_hash'),
  passwordChangedAt: tstz('password_changed_at'),
  lastLoginAt: tstz('last_login_at'),
  mustChangePassword: boolean('must_change_password').notNull().default(false),
  status: text('status', { enum: ['active', 'inactive'] })
    .notNull()
    .default('active'),
  ...auditColumns(),
  deletedAt: deletedAt(),
})

/** Organization-defined staff capabilities, independent of legacy role identity. */
export const organizationRoles = pgTable('organization_roles', {
  id: id(),
  organizationId: organizationId(),
  name: text('name').notNull(),
  description: text('description'),
  permissions: text('permissions')
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  scopeMode: text('scope_mode', { enum: ['branches', 'classes'] }).notNull(),
  requireMfa: boolean('require_mfa').notNull().default(false),
  status: text('status', { enum: ['active', 'inactive'] })
    .notNull()
    .default('active'),
  revision: bigint('revision', { mode: 'bigint' }).notNull().default(1n),
  ...auditColumns(),
})

export const userBranches = pgTable(
  'user_branches',
  {
    organizationId: organizationId(),
    userId: uuid('user_id').notNull(),
    branchId: uuid('branch_id').notNull(),
    ...createdColumns(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.branchId] })],
)

export const userPermissionOverrides = pgTable(
  'user_permission_overrides',
  {
    organizationId: organizationId(),
    userId: uuid('user_id').notNull(),
    permission: text('permission').notNull(),
    granted: boolean('granted').notNull(),
    ...auditColumns(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.permission] })],
)

export const staffProfiles = pgTable('staff_profiles', {
  organizationId: organizationId(),
  userId: uuid('user_id').primaryKey(),
  hireDate: date('hire_date', { mode: 'string' }),
  baseSalaryMinor: bigint('base_salary_minor', { mode: 'number' }).notNull().default(0),
  revision: bigint('revision', { mode: 'bigint' }).notNull().default(1n),
  currency: char('currency', { length: 3 }).notNull().default('EGP'),
  ...auditColumns(),
})

export const educationStages = pgTable('education_stages', {
  id: id(),
  organizationId: organizationId(),
  name: text('name').notNull(),
  ageMin: integer('age_min'),
  ageMax: integer('age_max'),
  status: text('status', { enum: ['active', 'inactive'] })
    .notNull()
    .default('active'),
  sortOrder: integer('sort_order').notNull().default(0),
  revision: bigint('revision', { mode: 'bigint' }).notNull().default(1n),
  ...auditColumns(),
  deletedAt: deletedAt(),
})

export const classes = pgTable('classes', {
  id: id(),
  organizationId: organizationId(),
  branchId: uuid('branch_id').notNull(),
  stageId: uuid('education_stage_id'),
  name: text('name').notNull(),
  capacity: integer('capacity').notNull().default(20),
  ageMin: integer('age_min').notNull().default(2),
  ageMax: integer('age_max').notNull().default(5),
  status: text('status', { enum: ['active', 'inactive'] })
    .notNull()
    .default('active'),
  ...auditColumns(),
  deletedAt: deletedAt(),
})

export const classTeachers = pgTable(
  'class_teachers',
  {
    organizationId: organizationId(),
    classId: uuid('class_id').notNull(),
    userId: uuid('user_id').notNull(),
    ...createdColumns(),
  },
  (t) => [primaryKey({ columns: [t.classId, t.userId] })],
)

/** Administrative data scope; assigning it never makes a staff member a teacher. */
export const userClassScopes = pgTable(
  'user_class_scopes',
  {
    organizationId: organizationId(),
    userId: uuid('user_id').notNull(),
    branchId: uuid('branch_id').notNull(),
    classId: uuid('class_id').notNull(),
    ...createdColumns(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.classId] })],
)
