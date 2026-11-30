import { withTenant } from '@fk/db'
import {
  behaviorListQuerySchema,
  createBehaviorSchema,
  dateSchema,
  idParamsSchema,
  updateBehaviorSchema,
  uuidSchema,
} from '@fk/shared'
import { Router } from 'express'
import { z } from 'zod'
import { auditInTx, requestMeta } from '../auth/audit'
import { getAuth, requireAccess, requireRole } from '../auth/middleware'
import { decodeCursor, encodeCursor, inputOf, oneOrNotFound, orNull, pageOf } from '../http/kit'
import { validate } from '../http/validate'
import type { ModuleDeps } from './deps'

const COLUMNS = `b.id, b.student_id AS "studentId", s.name AS "studentName", b.branch_id AS "branchId",
  b.type, b.description, b.occurred_on AS "occurredOn", b.created_at AS "createdAt",
  (SELECT u.name FROM users u WHERE u.id = b.created_by) AS "reportedByName"`

const SELECT_ONE = `SELECT ${COLUMNS} FROM behavior_notes b JOIN students s ON s.id = b.student_id
 WHERE b.id = $1 AND b.deleted_at IS NULL`

const SELECT_LIST = `SELECT ${COLUMNS} FROM behavior_notes b JOIN students s ON s.id = b.student_id
 WHERE b.deleted_at IS NULL
   AND ($1::uuid IS NULL OR b.student_id = $1)
   AND ($2::text IS NULL OR b.type = $2)
   AND ($3::date IS NULL OR b.occurred_on >= $3)
   AND ($4::date IS NULL OR b.occurred_on <= $4)
   AND ($5::date IS NULL OR (b.occurred_on, b.id) < ($5::date, $6::uuid))
 ORDER BY b.occurred_on DESC, b.id DESC
 LIMIT $7`

const PATCH = `UPDATE behavior_notes b SET
  type = CASE WHEN $2::jsonb ? 'type' THEN $2::jsonb->>'type' ELSE b.type END,
  description = CASE WHEN $2::jsonb ? 'description' THEN $2::jsonb->>'description' ELSE b.description END,
  occurred_on = CASE WHEN $2::jsonb ? 'occurredOn' THEN ($2::jsonb->>'occurredOn')::date ELSE b.occurred_on END
 WHERE b.id = $1`

const cursorSchema = z.object({ d: dateSchema, id: uuidSchema })

const list = { query: behaviorListQuerySchema }
const create = { body: createBehaviorSchema }
const update = { params: idParamsSchema, body: updateBehaviorSchema }
const one = { params: idParamsSchema }

export function behaviorRouter({ db }: ModuleDeps): Router {
  const router = Router()
  const read = requireAccess('behavior', 'read')
  const write = requireAccess('behavior', 'write')

  router.get('/', read, validate(list), async (_req, res) => {
    const { query } = inputOf(res, list)
    const { context } = getAuth(res)
    const cursor = decodeCursor(query.cursor, cursorSchema)
    const rows = await withTenant(
      db,
      context,
      async (tx) =>
        (
          await tx.query<{ occurredOn: string; id: string }>(SELECT_LIST, [
            orNull(query.studentId),
            orNull(query.type),
            orNull(query.from),
            orNull(query.to),
            cursor?.d ?? null,
            cursor?.id ?? null,
            query.limit + 1,
          ])
        ).rows,
    )
    const { items, more } = pageOf(rows, query.limit)
    const last = items[items.length - 1]
    res.json({
      items,
      nextCursor: more && last ? encodeCursor({ d: last.occurredOn, id: last.id }) : null,
    })
  })

  router.post('/', write, validate(create), async (req, res) => {
    const { body } = inputOf(res, create)
    const auth = getAuth(res)
    const row = await withTenant(db, auth.context, async (tx) => {
      const student = oneOrNotFound(
        (
          await tx.query<{ branch_id: string }>(
            'SELECT branch_id FROM students WHERE id = $1 AND deleted_at IS NULL',
            [body.studentId],
          )
        ).rows,
        'Student',
      )
      const created = oneOrNotFound(
        (
          await tx.query<{ id: string }>(
            `INSERT INTO behavior_notes (organization_id, branch_id, student_id, type, description, occurred_on)
             VALUES ($1, $2, $3, $4, $5, coalesce($6::date, current_date)) RETURNING id`,
            [
              auth.context.orgId,
              student.branch_id,
              body.studentId,
              body.type,
              body.description,
              orNull(body.occurredOn),
            ],
          )
        ).rows,
      )
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'behavior.create',
          entity: 'behavior_note',
          entityId: created.id,
          branchId: student.branch_id,
          after: { studentId: body.studentId, type: body.type },
        },
        requestMeta(req),
      )
      return oneOrNotFound((await tx.query(SELECT_ONE, [created.id])).rows)
    })
    res.status(201).json(row)
  })

  router.patch('/:id', write, validate(update), async (req, res) => {
    const { params, body } = inputOf(res, update)
    const auth = getAuth(res)
    const row = await withTenant(db, auth.context, async (tx) => {
      const before = oneOrNotFound(
        (await tx.query<{ branchId: string }>(SELECT_ONE, [params.id])).rows,
        'Behavior note',
      )
      await tx.query(PATCH, [params.id, JSON.stringify(body)])
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'behavior.update',
          entity: 'behavior_note',
          entityId: params.id,
          branchId: before.branchId,
          after: body,
        },
        requestMeta(req),
      )
      return oneOrNotFound((await tx.query(SELECT_ONE, [params.id])).rows)
    })
    res.json(row)
  })

  router.delete(
    '/:id',
    requireRole('super_admin', 'branch_manager'),
    validate(one),
    async (req, res) => {
      const { params } = inputOf(res, one)
      const auth = getAuth(res)
      await withTenant(db, auth.context, async (tx) => {
        const before = oneOrNotFound(
          (await tx.query<{ branchId: string }>(SELECT_ONE, [params.id])).rows,
          'Behavior note',
        )
        await tx.query('UPDATE behavior_notes SET deleted_at = now() WHERE id = $1', [params.id])
        await auditInTx(
          tx,
          auth.context,
          {
            action: 'behavior.delete',
            entity: 'behavior_note',
            entityId: params.id,
            branchId: before.branchId,
          },
          requestMeta(req),
        )
      })
      res.status(204).end()
    },
  )

  return router
}
