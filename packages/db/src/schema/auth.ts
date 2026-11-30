import { bigint, boolean, inet, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { auditColumns, id, organizationId } from './core'

const tstz = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' })

/** Refresh-token sessions. Only SHA-256 hashes of tokens are stored. */
export const sessions = pgTable('sessions', {
  id: id(),
  organizationId: organizationId(),
  userId: uuid('user_id').notNull(),
  familyId: uuid('family_id').notNull(),
  tokenHash: text('token_hash').notNull(),
  createdAt: tstz('created_at').notNull().defaultNow(),
  expiresAt: tstz('expires_at').notNull(),
  familyExpiresAt: tstz('family_expires_at').notNull(),
  rotatedAt: tstz('rotated_at'),
  revokedAt: tstz('revoked_at'),
  revokedReason: text('revoked_reason'),
  ip: inet('ip'),
  userAgent: text('user_agent'),
  mfaVerified: boolean('mfa_verified').notNull().default(false),
})

export const authTokens = pgTable('auth_tokens', {
  id: id(),
  organizationId: organizationId(),
  userId: uuid('user_id').notNull(),
  purpose: text('purpose', { enum: ['activation', 'password_reset'] }).notNull(),
  tokenHash: text('token_hash').notNull(),
  expiresAt: tstz('expires_at').notNull(),
  usedAt: tstz('used_at'),
  createdAt: tstz('created_at').notNull().defaultNow(),
  createdBy: uuid('created_by'),
})

export const userTotp = pgTable('user_totp', {
  organizationId: organizationId(),
  userId: uuid('user_id').primaryKey(),
  secretEncrypted: text('secret_encrypted').notNull(),
  confirmedAt: tstz('confirmed_at'),
  lastStep: bigint('last_step', { mode: 'number' }),
  ...auditColumns(),
})

export const userRecoveryCodes = pgTable('user_recovery_codes', {
  id: id(),
  organizationId: organizationId(),
  userId: uuid('user_id').notNull(),
  codeHash: text('code_hash').notNull(),
  usedAt: tstz('used_at'),
  createdAt: tstz('created_at').notNull().defaultNow(),
  createdBy: uuid('created_by'),
})

export const shareLinks = pgTable('share_links', {
  id: id(),
  organizationId: organizationId(),
  branchId: uuid('branch_id').notNull(),
  studentId: uuid('student_id').notNull(),
  scope: text('scope', { enum: ['enrollment_contract'] }).notNull(),
  tokenHash: text('token_hash').notNull(),
  expiresAt: tstz('expires_at').notNull(),
  revokedAt: tstz('revoked_at'),
  revokedReason: text('revoked_reason'),
  lastAccessedAt: tstz('last_accessed_at'),
  accessCount: integer('access_count').notNull().default(0),
  ...auditColumns(),
})
