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
import { id, organizationId } from './core'
const createdAt = () =>
  timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow()
export const serviceRegistrationRequests = pgTable('service_registration_requests', {
  id: id(),
  organizationId: organizationId(),
  learnerId: uuid('learner_id').notNull(),
  serviceId: uuid('service_id').notNull(),
  branchId: uuid('branch_id').notNull(),
  requestKey: uuid('request_key').notNull(),
  requestHash: text('request_hash').notNull(),
  serviceName: text('service_name').notNull(),
  branchName: text('branch_name').notNull(),
  createdAt: createdAt(),
  createdBy: uuid('created_by').notNull(),
})
export const serviceRegistrationRequestVersions = pgTable(
  'service_registration_request_versions',
  {
    organizationId: organizationId(),
    requestId: uuid('request_id').notNull(),
    revision: bigint('revision', { mode: 'bigint' }).notNull(),
    groupId: uuid('group_id'),
    groupName: text('group_name'),
    policyId: uuid('policy_id'),
    policyVersionId: uuid('policy_version_id'),
    policySnapshot: jsonb('policy_snapshot'),
    offerVersionId: uuid('offer_version_id'),
    offerSnapshot: jsonb('offer_snapshot'),
    levelName: text('level_name').notNull(),
    startsOn: date('starts_on', { mode: 'string' }),
    endsOn: date('ends_on', { mode: 'string' }),
    agreement: jsonb('agreement').notNull(),
    reason: text('reason').notNull(),
    createdAt: createdAt(),
    createdBy: uuid('created_by').notNull(),
  },
  (t) => [primaryKey({ columns: [t.organizationId, t.requestId, t.revision] })],
)
