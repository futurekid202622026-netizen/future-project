import { withTenant } from '@fk/db'
import { auditListQuerySchema, uuidSchema } from '@fk/shared'
import { Router } from 'express'
import { z } from 'zod'
import { getAuth, requireRole } from '../auth/middleware'
import { decodeCursor, encodeCursor, inputOf, orNull, pageOf } from '../http/kit'
import { validate } from '../http/validate'
import type { ModuleDeps } from './deps'

const LIST = `SELECT a.id, a.at, to_char(a.at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "sortKey",
       a.actor_user_id AS "actorUserId", a.actor_role AS "actorRole",
       (SELECT u.name FROM users u WHERE u.id = a.actor_user_id) AS "actorName",
       a.branch_id AS "branchId", a.action, a.entity, a.entity_id AS "entityId",
       a.before_data AS "before", a.after_data AS "after", host(a.ip) AS ip, a.request_id AS "requestId"
  FROM audit_logs a
 WHERE ($1::uuid IS NULL OR a.branch_id = $1)
   AND ($2::uuid IS NULL OR a.actor_user_id = $2)
   AND ($3::text IS NULL OR a.action = $3)
   AND ($4::text IS NULL OR a.entity = $4)
   AND ($5::uuid IS NULL OR a.entity_id = $5)
   AND ($6::date IS NULL OR a.at >= $6::date)
   AND ($7::date IS NULL OR a.at < ($7::date + 1))
   AND ($8::timestamptz IS NULL OR (a.at, a.id) < ($8::timestamptz, $9::uuid))
 ORDER BY a.at DESC, a.id DESC
 LIMIT $10`

const cursorSchema = z.object({
  t: z.string().regex(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/),
  id: uuidSchema,
})
const list = { query: auditListQuerySchema }

/** Who did what, when, from where. Read-only; nobody can change or delete a row (grants, trigger, no policy). */
export function auditRouter({ db }: ModuleDeps): Router {
  const router = Router()

  router.get(
    '/',
    requireRole('super_admin', 'branch_manager'),
    validate(list),
    async (_req, res) => {
      const { query } = inputOf(res, list)
      const { context } = getAuth(res)
      const cursor = decodeCursor(query.cursor, cursorSchema)
      const rows = await withTenant(
        db,
        context,
        async (tx) =>
          (
            await tx.query<{ sortKey: string; id: string }>(LIST, [
              orNull(query.branchId),
              orNull(query.actorUserId),
              orNull(query.action),
              orNull(query.entity),
              orNull(query.entityId),
              orNull(query.from),
              orNull(query.to),
              cursor?.t ?? null,
              cursor?.id ?? null,
              query.limit + 1,
            ])
          ).rows,
        { readOnly: true },
      )
      const { items, more } = pageOf(rows, query.limit)
      const last = items[items.length - 1]
      res.setHeader('Cache-Control', 'private, no-store')
      res.json({
        items: items.map(({ sortKey: _sortKey, ...entry }) => entry),
        nextCursor: more && last ? encodeCursor({ t: last.sortKey, id: last.id }) : null,
      })
    },
  )

  return router
}
