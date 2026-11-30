import { withTenant } from '@fk/db'
import {
  createMeetingSchema,
  idParamsSchema,
  meetingListQuerySchema,
  updateMeetingSchema,
  uuidSchema,
} from '@fk/shared'
import { Router } from 'express'
import { z } from 'zod'
import { auditInTx, requestMeta } from '../auth/audit'
import { assertBranchAccess, getAuth, requireAccess } from '../auth/middleware'
import { decodeCursor, encodeCursor, inputOf, oneOrNotFound, orNull, pageOf } from '../http/kit'
import { validate } from '../http/validate'
import type { ModuleDeps } from './deps'

const COLUMNS = `m.id, m.branch_id AS "branchId", m.title, m.audience, m.meeting_url AS "meetingUrl",
  m.starts_at AS "startsAt", m.notes,
  to_char(m.starts_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "sortKey"`

const SELECT_ONE = `SELECT ${COLUMNS} FROM meetings m WHERE m.id = $1 AND m.deleted_at IS NULL`
const SELECT_LIST = `SELECT ${COLUMNS} FROM meetings m
 WHERE m.deleted_at IS NULL
   AND ($1::uuid IS NULL OR m.branch_id = $1)
   AND ($2::text IS NULL OR m.audience = $2)
   AND ($3::date IS NULL OR m.starts_at >= $3::date)
   AND ($4::date IS NULL OR m.starts_at < ($4::date + 1))
   AND ($5::timestamptz IS NULL OR (m.starts_at, m.id) < ($5::timestamptz, $6::uuid))
 ORDER BY m.starts_at DESC, m.id DESC
 LIMIT $7`

const PATCH = `UPDATE meetings m SET
  title = CASE WHEN $2::jsonb ? 'title' THEN $2::jsonb->>'title' ELSE m.title END,
  audience = CASE WHEN $2::jsonb ? 'audience' THEN $2::jsonb->>'audience' ELSE m.audience END,
  meeting_url = CASE WHEN $2::jsonb ? 'meetingUrl' THEN $2::jsonb->>'meetingUrl' ELSE m.meeting_url END,
  starts_at = CASE WHEN $2::jsonb ? 'startsAt' THEN ($2::jsonb->>'startsAt')::timestamptz ELSE m.starts_at END,
  notes = CASE WHEN $2::jsonb ? 'notes' THEN $2::jsonb->>'notes' ELSE m.notes END
 WHERE m.id = $1`

const cursorSchema = z.object({
  t: z.string().regex(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/),
  id: uuidSchema,
})

const list = { query: meetingListQuerySchema }
const create = { body: createMeetingSchema }
const one = { params: idParamsSchema }
const update = { params: idParamsSchema, body: updateMeetingSchema }

export function meetingsRouter({ db }: ModuleDeps): Router {
  const router = Router()
  const read = requireAccess('meetings', 'read')
  const write = requireAccess('meetings', 'write')

  router.get('/', read, validate(list), async (_req, res) => {
    const { query } = inputOf(res, list)
    const { context } = getAuth(res)
    const cursor = decodeCursor(query.cursor, cursorSchema)
    const rows = await withTenant(
      db,
      context,
      async (tx) =>
        (
          await tx.query<{ sortKey: string; id: string }>(SELECT_LIST, [
            orNull(query.branchId),
            orNull(query.audience),
            orNull(query.from),
            orNull(query.to),
            cursor?.t ?? null,
            cursor?.id ?? null,
            query.limit + 1,
          ])
        ).rows,
    )
    const { items, more } = pageOf(rows, query.limit)
    const last = items[items.length - 1]
    res.json({
      items: items.map(({ sortKey: _sortKey, ...meeting }) => meeting),
      nextCursor: more && last ? encodeCursor({ t: last.sortKey, id: last.id }) : null,
    })
  })

  router.get('/:id', read, validate(one), async (_req, res) => {
    const { params } = inputOf(res, one)
    const { context } = getAuth(res)
    const row = await withTenant(db, context, async (tx) =>
      oneOrNotFound((await tx.query<{ sortKey: string }>(SELECT_ONE, [params.id])).rows, 'Meeting'),
    )
    const { sortKey: _sortKey, ...meeting } = row
    res.json(meeting)
  })

  router.post('/', write, validate(create), async (req, res) => {
    const { body } = inputOf(res, create)
    const auth = getAuth(res)
    assertBranchAccess(auth, body.branchId)
    const row = await withTenant(db, auth.context, async (tx) => {
      const created = oneOrNotFound(
        (
          await tx.query<{ id: string }>(
            `INSERT INTO meetings (organization_id, branch_id, title, audience, meeting_url, starts_at, notes)
             VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
            [
              auth.context.orgId,
              body.branchId,
              body.title,
              body.audience,
              orNull(body.meetingUrl),
              body.startsAt,
              body.notes,
            ],
          )
        ).rows,
      )
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'meeting.create',
          entity: 'meeting',
          entityId: created.id,
          branchId: body.branchId,
          after: { title: body.title, audience: body.audience },
        },
        requestMeta(req),
      )
      return oneOrNotFound((await tx.query<{ sortKey: string }>(SELECT_ONE, [created.id])).rows)
    })
    const { sortKey: _sortKey, ...meeting } = row
    res.status(201).json(meeting)
  })

  router.patch('/:id', write, validate(update), async (req, res) => {
    const { params, body } = inputOf(res, update)
    const auth = getAuth(res)
    const row = await withTenant(db, auth.context, async (tx) => {
      const before = oneOrNotFound(
        (await tx.query<{ branchId: string }>(SELECT_ONE, [params.id])).rows,
        'Meeting',
      )
      await tx.query(PATCH, [params.id, JSON.stringify(body)])
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'meeting.update',
          entity: 'meeting',
          entityId: params.id,
          branchId: before.branchId,
          after: body,
        },
        requestMeta(req),
      )
      return oneOrNotFound((await tx.query<{ sortKey: string }>(SELECT_ONE, [params.id])).rows)
    })
    const { sortKey: _sortKey, ...meeting } = row
    res.json(meeting)
  })

  router.delete('/:id', write, validate(one), async (req, res) => {
    const { params } = inputOf(res, one)
    const auth = getAuth(res)
    await withTenant(db, auth.context, async (tx) => {
      const before = oneOrNotFound(
        (await tx.query<{ branchId: string }>(SELECT_ONE, [params.id])).rows,
        'Meeting',
      )
      await tx.query('UPDATE meetings SET deleted_at = now() WHERE id = $1', [params.id])
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'meeting.delete',
          entity: 'meeting',
          entityId: params.id,
          branchId: before.branchId,
        },
        requestMeta(req),
      )
    })
    res.status(204).end()
  })

  return router
}
