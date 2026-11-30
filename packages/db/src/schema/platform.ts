import { sql } from 'drizzle-orm'
import { inet, jsonb, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { organizationId } from './core'

const tstz = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' })

/** Append-only; partitioned by month on `at`. */
export const auditLogs = pgTable(
  'audit_logs',
  {
    id: uuid('id')
      .notNull()
      .default(sql`app.uuid_v7()`),
    at: tstz('at').notNull().defaultNow(),
    organizationId: organizationId(),
    actorUserId: uuid('actor_user_id'),
    actorRole: text('actor_role'),
    branchId: uuid('branch_id'),
    action: text('action').notNull(),
    entity: text('entity').notNull(),
    entityId: uuid('entity_id'),
    beforeData: jsonb('before_data'),
    afterData: jsonb('after_data'),
    ip: inet('ip'),
    userAgent: text('user_agent'),
    requestId: text('request_id'),
    createdBy: uuid('created_by'),
  },
  (t) => [primaryKey({ columns: [t.id, t.at] })],
)

/** Partitioned by month on `created_at`. */
export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id')
      .notNull()
      .default(sql`app.uuid_v7()`),
    createdAt: tstz('created_at').notNull().defaultNow(),
    organizationId: organizationId(),
    userId: uuid('user_id').notNull(),
    kind: text('kind').notNull(),
    payload: jsonb('payload').notNull().default({}),
    readAt: tstz('read_at'),
    updatedAt: tstz('updated_at').notNull().defaultNow(),
    createdBy: uuid('created_by'),
    updatedBy: uuid('updated_by'),
  },
  (t) => [primaryKey({ columns: [t.id, t.createdAt] })],
)
