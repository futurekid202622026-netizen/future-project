import { withTenant, type TenantTx } from '@fk/db'
import {
  createEducationStageSchema,
  deleteEducationStageSchema,
  educationStageListQuerySchema,
  idParamsSchema,
  updateEducationStageSchema,
} from '@fk/shared'
import { Router } from 'express'
import { auditInTx, requestMeta } from '../auth/audit'
import { getAuth, requireAccess, requireRole } from '../auth/middleware'
import { conflictError, inputOf, invalidError, oneOrNotFound, orNull } from '../http/kit'
import { validate } from '../http/validate'
import type { ModuleDeps } from './deps'

const COLUMNS = `s.id, s.name, s.age_min AS "ageMin", s.age_max AS "ageMax",
  s.status, s.revision::text AS revision, s.sort_order AS "sortOrder"`
const SELECT_ONE = `SELECT ${COLUMNS} FROM education_stages s
  WHERE s.id = $1 AND s.deleted_at IS NULL`
const SELECT_LOCKED = `${SELECT_ONE} FOR UPDATE OF s`
const SELECT_LIST = `SELECT ${COLUMNS} FROM education_stages s
  WHERE s.deleted_at IS NULL AND ($1::text IS NULL OR s.status = $1)
  ORDER BY s.sort_order, s.name, s.id`
const PATCH_STAGE = `UPDATE education_stages s SET
  name = CASE WHEN $2::jsonb ? 'name' THEN $2::jsonb->>'name' ELSE s.name END,
  age_min = CASE WHEN $2::jsonb ? 'ageMin' THEN ($2::jsonb->>'ageMin')::int ELSE s.age_min END,
  age_max = CASE WHEN $2::jsonb ? 'ageMax' THEN ($2::jsonb->>'ageMax')::int ELSE s.age_max END,
  sort_order = CASE WHEN $2::jsonb ? 'sortOrder' THEN ($2::jsonb->>'sortOrder')::int ELSE s.sort_order END,
  status = CASE WHEN $2::jsonb ? 'status' THEN $2::jsonb->>'status' ELSE s.status END
  WHERE s.id = $1 AND s.revision::text = $3`

const list = { query: educationStageListQuerySchema }
const one = { params: idParamsSchema }
const create = { body: createEducationStageSchema }
const update = { params: idParamsSchema, body: updateEducationStageSchema }
const remove = { params: idParamsSchema, body: deleteEducationStageSchema }

type Stage = {
  id: string
  name: string
  ageMin: number | null
  ageMax: number | null
  sortOrder: number
  status: 'active' | 'inactive'
  revision: string
}

/** Row-locking a definition would require catalog UPDATE access from branch editors. */
export async function lockEducationStage(tx: TenantTx, id: string): Promise<void> {
  await tx.query(
    "SELECT pg_advisory_xact_lock(hashtextextended('education-stage:' || $1::uuid::text, 0))",
    [id],
  )
}

/** Stage definitions belong to the organization; branch editors may assign, never manage them. */
export function educationStagesRouter({ db }: ModuleDeps): Router {
  const router = Router()
  const read = requireAccess('classes', 'read')
  const write = [requireRole('super_admin'), requireAccess('classes', 'write')]

  router.get('/', read, validate(list), async (_req, res) => {
    const { query } = inputOf(res, list)
    const { context } = getAuth(res)
    const rows = await withTenant(
      db,
      context,
      async (tx) => (await tx.query(SELECT_LIST, [orNull(query.status)])).rows,
    )
    res.json({ items: rows })
  })

  router.get('/:id', read, validate(one), async (_req, res) => {
    const { params } = inputOf(res, one)
    const { context } = getAuth(res)
    const row = await withTenant(db, context, async (tx) =>
      oneOrNotFound((await tx.query(SELECT_ONE, [params.id])).rows, 'Education stage'),
    )
    res.json(row)
  })

  router.post('/', ...write, validate(create), async (req, res) => {
    const { body } = inputOf(res, create)
    const auth = getAuth(res)
    const row = await withTenant(db, auth.context, async (tx) => {
      const created = oneOrNotFound(
        (
          await tx.query<{ id: string }>(
            `INSERT INTO education_stages (organization_id, name, age_min, age_max, sort_order, status)
              VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
            [
              auth.context.orgId,
              body.name,
              body.ageMin ?? null,
              body.ageMax ?? null,
              body.sortOrder,
              body.status,
            ],
          )
        ).rows,
      )
      const after = oneOrNotFound<Stage>((await tx.query<Stage>(SELECT_ONE, [created.id])).rows)
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'education_stage.create',
          entity: 'education_stage',
          entityId: created.id,
          after,
        },
        requestMeta(req),
      )
      return after
    })
    res.status(201).json(row)
  })

  router.patch('/:id', ...write, validate(update), async (req, res) => {
    const { params, body } = inputOf(res, update)
    const auth = getAuth(res)
    const row = await withTenant(db, auth.context, async (tx) => {
      await lockEducationStage(tx, params.id)
      const before = oneOrNotFound(
        (await tx.query<Stage>(SELECT_LOCKED, [params.id])).rows,
        'Education stage',
      )
      if (before.revision !== body.expectedRevision)
        throw conflictError('This education stage changed; reload before saving')
      const ageMin = body.ageMin === undefined ? before.ageMin : body.ageMin
      const ageMax = body.ageMax === undefined ? before.ageMax : body.ageMax
      if ((ageMin === null) !== (ageMax === null))
        throw invalidError('Provide both stage age bounds or clear both', 'ageMax')
      if (ageMin !== null && ageMax !== null && ageMax < ageMin)
        throw invalidError('ageMax must be at least ageMin', 'ageMax')
      const result = await tx.query(PATCH_STAGE, [
        params.id,
        JSON.stringify(body),
        body.expectedRevision,
      ])
      if (!result.rowCount)
        throw conflictError('This education stage changed; reload before saving')
      const after = oneOrNotFound((await tx.query<Stage>(SELECT_ONE, [params.id])).rows)
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'education_stage.update',
          entity: 'education_stage',
          entityId: params.id,
          before,
          after,
        },
        requestMeta(req),
      )
      return after
    })
    res.json(row)
  })

  router.delete('/:id', ...write, validate(remove), async (req, res) => {
    const { params, body } = inputOf(res, remove)
    const auth = getAuth(res)
    await withTenant(db, auth.context, async (tx) => {
      await lockEducationStage(tx, params.id)
      const before = oneOrNotFound(
        (await tx.query<Stage>(SELECT_LOCKED, [params.id])).rows,
        'Education stage',
      )
      if (before.revision !== body.expectedRevision)
        throw conflictError('This education stage changed; reload before deleting')
      const linked = await tx.query('SELECT 1 FROM classes WHERE education_stage_id = $1 LIMIT 1', [
        params.id,
      ])
      if (linked.rowCount)
        throw conflictError('This education stage is linked to classes; archive it instead')
      await tx.query(
        `UPDATE education_stages SET deleted_at = now(), status = 'inactive'
          WHERE id = $1 AND revision::text = $2`,
        [params.id, body.expectedRevision],
      )
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'education_stage.delete',
          entity: 'education_stage',
          entityId: params.id,
          before,
        },
        requestMeta(req),
      )
    })
    res.status(204).end()
  })
  return router
}
