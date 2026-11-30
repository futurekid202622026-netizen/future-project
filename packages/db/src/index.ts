import type { QueryResult, QueryResultRow } from 'pg'
export { requireTestTargets, type ResetOptions } from './test-target.mjs'
export { createDatabase, pingDatabase, poolOf, type Database, type DatabaseOptions } from './database'
export {
  withTenant,
  withOrganizationOnly,
  validateTenantContext,
  type TenantContext,
  type TenantTx,
  type WithTenantOptions,
} from './tenant'
export {
  findAuthTokenByHash,
  findLoginCandidates,
  findSessionByTokenHash,
  findShareLinkByTokenHash,
  loadTenantContext,
  type LoadedContext,
  type LoginCandidate,
  type OneTimeTokenRecord,
  type SessionRecord,
  type ShareLinkRecord,
} from './auth-context'
export { provisionOrganization, provisionSuperAdmin } from './provision'
export { seedSiteContent } from './site-seed'
export {
  createFieldCipher,
  keyFromBase64,
  fieldCipherOptionsFromEnv,
  type FieldCipher,
  type FieldCipherOptions,
} from './crypto'
export {
  ensurePartitions,
  loadMigrations,
  migrate,
  migrationStatus,
  resetDatabase,
  type MigrationStatus,
} from './migrate'
export * as schema from './schema'
export { rotateEncryptionBatch } from './rotate-encryption'

export type Row<T extends QueryResultRow = QueryResultRow> = T
export type Result<T extends QueryResultRow = QueryResultRow> = QueryResult<T>
