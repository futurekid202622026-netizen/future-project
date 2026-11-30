import { withTenant } from '@fk/db'
import {
  branchListQuerySchema,
  createBranchSchema,
  idParamsSchema,
  normalizeArabic,
  updateBranchSchema,
} from '@fk/shared'
import { Router } from 'express'
import { auditInTx, requestMeta } from '../auth/audit'
import { getAuth, requireAccess, requireRole } from '../auth/middleware'
import { conflictError, inputOf, invalidError, oneOrNotFound, orNull } from '../http/kit'
import { validate } from '../http/validate'
import type { ModuleDeps } from './deps'

const COLUMNS = `b.id, b.name, b.name_en AS "nameEn", b.address, b.phone_e164 AS phone,
  b.capacity, b.status, b.manager_user_id AS "managerUserId", b.created_at AS "createdAt"`

// Composed from constants only (never from input), so the statement text is fixed.
const SELECT_ONE = `SELECT ${COLUMNS} FROM branches b WHERE b.id = $1 AND b.deleted_at IS NULL`
const SELECT_ANY = `SELECT ${COLUMNS} FROM branches b WHERE b.id = $1`
const SELECT_LIST = `SELECT ${COLUMNS},
         (SELECT count(*) FROM students s
           WHERE s.branch_id = b.id AND s.status = 'active' AND s.deleted_at IS NULL)::int AS "studentCount"
    FROM branches b
   WHERE b.deleted_at IS NULL
     AND ($1::text IS NULL OR b.status = $1)
     AND ($2::text IS NULL OR strpos(app.normalize_arabic(b.name), $2) > 0)
   ORDER BY b.name, b.id`

const list = { query: branchListQuerySchema }
const create = { body: createBranchSchema }
const one = { params: idParamsSchema }
const update = { params: idParamsSchema, body: updateBranchSchema }

export function branchesRouter({ db }: ModuleDeps): Router {
  const router = Router()
  const staff = requireRole(
    'super_admin',
    'branch_manager',
    'teacher',
    'accountant',
    'custom_staff',
  )

  // Everyone on the staff sees the branches they work in (the database decides which).
  router.get('/', staff, validate(list), async (_req, res) => {
    const { query } = inputOf(res, list)
    const { context } = getAuth(res)
    const rows = await withTenant(
      db,
      context,
      async (tx) =>
        (
          await tx.query(SELECT_LIST, [
            orNull(query.status),
            query.q ? normalizeArabic(query.q) : null,
          ])
        ).rows,
    )
    res.json({ items: rows })
  })

  router.get('/:id', staff, validate(one), async (_req, res) => {
    const { params } = inputOf(res, one)
    const { context } = getAuth(res)
    const row = await withTenant(db, context, async (tx) =>
      oneOrNotFound((await tx.query(SELECT_ONE, [params.id])).rows, 'Branch'),
    )
    res.json(row)
  })

  router.post('/', requireAccess('branches', 'write'), validate(create), async (req, res) => {
    const { body } = inputOf(res, create)
    const auth = getAuth(res)
    const row = await withTenant(db, auth.context, async (tx) => {
      const created = oneOrNotFound(
        (
          await tx.query<{ id: string }>(
            `INSERT INTO branches (organization_id, name, name_en, address, phone_e164, capacity)
             VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
            [
              auth.context.orgId,
              body.name,
              orNull(body.nameEn),
              body.address,
              orNull(body.phone),
              body.capacity,
            ],
          )
        ).rows,
      )
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'branch.create',
          entity: 'branch',
          entityId: created.id,
          branchId: created.id,
          after: body,
        },
        requestMeta(req),
      )
      return oneOrNotFound((await tx.query(SELECT_ANY, [created.id])).rows)
    })
    res.status(201).json(row)
  })

  router.patch('/:id', requireAccess('branches', 'write'), validate(update), async (req, res) => {
    const { params, body } = inputOf(res, update)
    const auth = getAuth(res)
    const row = await withTenant(db, auth.context, async (tx) => {
      const before = oneOrNotFound((await tx.query(SELECT_ONE, [params.id])).rows, 'Branch')
      if (body.managerUserId) {
        const eligible = await tx.query(
          `SELECT 1 FROM users u JOIN user_branches ub ON ub.user_id = u.id
            WHERE u.id = $1 AND u.role = 'branch_manager' AND u.deleted_at IS NULL AND ub.branch_id = $2`,
          [body.managerUserId, params.id],
        )
        if (eligible.rowCount === 0) {
          throw invalidError(
            'The manager must be a branch manager who works in this branch',
            'managerUserId',
          )
        }
      }
      await tx.query(
        `UPDATE branches b SET
           name = CASE WHEN $2::jsonb ? 'name' THEN $2::jsonb->>'name' ELSE b.name END,
           name_en = CASE WHEN $2::jsonb ? 'nameEn' THEN $2::jsonb->>'nameEn' ELSE b.name_en END,
           address = CASE WHEN $2::jsonb ? 'address' THEN $2::jsonb->>'address' ELSE b.address END,
           phone_e164 = CASE WHEN $2::jsonb ? 'phone' THEN $2::jsonb->>'phone' ELSE b.phone_e164 END,
           capacity = CASE WHEN $2::jsonb ? 'capacity' THEN ($2::jsonb->>'capacity')::int ELSE b.capacity END,
           status = CASE WHEN $2::jsonb ? 'status' THEN $2::jsonb->>'status' ELSE b.status END,
           manager_user_id = CASE WHEN $2::jsonb ? 'managerUserId' THEN ($2::jsonb->>'managerUserId')::uuid ELSE b.manager_user_id END
         WHERE b.id = $1`,
        [params.id, JSON.stringify(body)],
      )
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'branch.update',
          entity: 'branch',
          entityId: params.id,
          branchId: params.id,
          before,
          after: body,
        },
        requestMeta(req),
      )
      return oneOrNotFound((await tx.query(SELECT_ANY, [params.id])).rows)
    })
    res.json(row)
  })

  router.delete('/:id', requireAccess('branches', 'write'), validate(one), async (req, res) => {
    const { params } = inputOf(res, one)
    const auth = getAuth(res)
    await withTenant(db, auth.context, async (tx) => {
      const usage = oneOrNotFound(
        (
          await tx.query<{ students: number; classes: number }>(
            `SELECT (SELECT count(*) FROM students WHERE branch_id = $1 AND deleted_at IS NULL AND status <> 'withdrawn')::int AS students,
                    (SELECT count(*) FROM classes WHERE branch_id = $1 AND deleted_at IS NULL)::int AS classes
               FROM branches WHERE id = $1 AND deleted_at IS NULL`,
            [params.id],
          )
        ).rows,
        'Branch',
      )
      if (usage.students > 0 || usage.classes > 0) {
        throw conflictError('Move or remove this branch’s students and classes first')
      }
      await tx.query('UPDATE branches SET deleted_at = now() WHERE id = $1', [params.id])
      await auditInTx(
        tx,
        auth.context,
        { action: 'branch.delete', entity: 'branch', entityId: params.id, branchId: params.id },
        requestMeta(req),
      )
    })
    res.status(204).end()
  })

  return router
}
