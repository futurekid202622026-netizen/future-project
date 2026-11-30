import { withTenant, type TenantTx } from '@fk/db'
import {
  classListQuerySchema,
  classTeachersSchema,
  createClassSchema,
  idParamsSchema,
  normalizeArabic,
  updateClassSchema,
} from '@fk/shared'
import { Router } from 'express'
import { auditInTx, requestMeta } from '../auth/audit'
import { getAuth, requireAccess } from '../auth/middleware'
import { conflictError, inputOf, invalidError, oneOrNotFound, orNull } from '../http/kit'
import { validate } from '../http/validate'
import type { ModuleDeps } from './deps'
import { lockEducationStage } from './education-stages'
import { lockAttendanceClass } from './attendance-cards'
import { assertLegacyStaffScope } from './staff-nursery-assignments'

const COLUMNS = `c.id, c.branch_id AS "branchId", c.name, c.capacity, c.age_min AS "ageMin",
  c.age_max AS "ageMax", c.status, c.created_at AS "createdAt",
  c.education_stage_id AS "stageId", es.name AS "stageName", es.status AS "stageStatus",
  es.age_min AS "stageAgeMin", es.age_max AS "stageAgeMax",
  (SELECT count(*) FROM students s WHERE s.class_id = c.id AND s.status = 'active' AND s.deleted_at IS NULL)::int AS "studentCount",
  coalesce((SELECT jsonb_agg(jsonb_build_object('id', u.id, 'name', u.name,
              'assignmentConfigured', EXISTS (SELECT 1 FROM staff_nursery_assignment_markers v WHERE v.user_id = u.id)) ORDER BY u.name)
              FROM class_teachers ct JOIN users u ON u.id = ct.user_id
             WHERE ct.class_id = c.id AND u.role = 'teacher' AND u.status = 'active' AND u.deleted_at IS NULL
               AND app.staff_nursery_teacher_in_class(u.id,c.id))
             , '[]'::jsonb) AS teachers,
  coalesce((SELECT array_agg(ct.user_id ORDER BY ct.user_id) FROM class_teachers ct WHERE ct.class_id = c.id), '{}') AS "teacherBindingIds"`

const CLASS_FROM = `FROM classes c LEFT JOIN education_stages es
  ON es.id = c.education_stage_id AND es.organization_id = c.organization_id`
const SELECT_ONE = `SELECT ${COLUMNS} ${CLASS_FROM} WHERE c.id = $1 AND c.deleted_at IS NULL`
const SELECT_ONE_LOCKED = `${SELECT_ONE} FOR UPDATE OF c`
const SELECT_LIST = `SELECT ${COLUMNS} ${CLASS_FROM}
 WHERE c.deleted_at IS NULL
   AND ($1::uuid IS NULL OR c.branch_id = $1)
   AND ($2::text IS NULL OR c.status = $2)
   AND ($3::text IS NULL OR strpos(app.normalize_arabic(c.name), $3) > 0)
 ORDER BY c.name, c.id`

const PATCH_CLASS = `UPDATE classes c SET
  name = CASE WHEN $2::jsonb ? 'name' THEN $2::jsonb->>'name' ELSE c.name END,
  capacity = CASE WHEN $2::jsonb ? 'capacity' THEN ($2::jsonb->>'capacity')::int ELSE c.capacity END,
  age_min = CASE WHEN $2::jsonb ? 'ageMin' THEN ($2::jsonb->>'ageMin')::int ELSE c.age_min END,
  age_max = CASE WHEN $2::jsonb ? 'ageMax' THEN ($2::jsonb->>'ageMax')::int ELSE c.age_max END,
  status = CASE WHEN $2::jsonb ? 'status' THEN $2::jsonb->>'status' ELSE c.status END,
  education_stage_id = CASE WHEN $2::jsonb ? 'stageId' THEN ($2::jsonb->>'stageId')::uuid ELSE c.education_stage_id END
 WHERE c.id = $1`

const list = { query: classListQuerySchema }
const create = { body: createClassSchema }
const one = { params: idParamsSchema }
const update = { params: idParamsSchema, body: updateClassSchema }
const teachers = { params: idParamsSchema, body: classTeachersSchema }

type ClassRow = {
  id: string
  branchId: string
  ageMin: number
  ageMax: number
  stageId: string | null
}

/** Serialize with catalog mutations while preserving branch editors' read-only catalog authority. */
async function assignableStage(tx: TenantTx, stageId: string): Promise<void> {
  await lockEducationStage(tx, stageId)
  const result = await tx.query<{ status: string }>(
    'SELECT status FROM education_stages WHERE id = $1 AND deleted_at IS NULL',
    [stageId],
  )
  if (!result.rowCount || result.rows[0]!.status !== 'active')
    throw invalidError('Education stage not found or inactive', 'stageId')
}

/** Replaces the teachers of a class. The database only accepts teachers who work in the class's branch. */
async function setTeachers(
  tx: TenantTx,
  orgId: string,
  classId: string,
  teacherIds: readonly string[],
): Promise<void> {
  const wanted = [...new Set(teacherIds)]
  const existing = (
    await tx.query<{ user_id: string }>(
      'SELECT user_id FROM class_teachers WHERE class_id = $1 ORDER BY user_id',
      [classId],
    )
  ).rows.map((row) => row.user_id)
  const changed = [
    ...new Set([
      ...existing.filter((id) => !wanted.includes(id)),
      ...wanted.filter((id) => !existing.includes(id)),
    ]),
  ].sort()
  for (const userId of changed) await assertLegacyStaffScope(tx, userId)
  await tx.query(
    'DELETE FROM class_teachers WHERE class_id = $1 AND NOT (user_id = ANY ($2::uuid[]))',
    [classId, wanted],
  )
  for (const userId of wanted.filter((id) => !existing.includes(id))) {
    await tx.query(
      `INSERT INTO class_teachers (organization_id, class_id, user_id) VALUES ($1, $2, $3)
       ON CONFLICT (class_id, user_id) DO NOTHING`,
      [orgId, classId, userId],
    )
  }
}

export function classesRouter({ db }: ModuleDeps): Router {
  const router = Router()
  const read = requireAccess('classes', 'read')
  const write = requireAccess('classes', 'write')

  router.get('/', read, validate(list), async (_req, res) => {
    const { query } = inputOf(res, list)
    const { context } = getAuth(res)
    const rows = await withTenant(
      db,
      context,
      async (tx) =>
        (
          await tx.query(SELECT_LIST, [
            orNull(query.branchId),
            orNull(query.status),
            query.q ? normalizeArabic(query.q) : null,
          ])
        ).rows,
    )
    res.json({ items: rows })
  })

  router.get('/:id', read, validate(one), async (_req, res) => {
    const { params } = inputOf(res, one)
    const { context } = getAuth(res)
    const row = await withTenant(db, context, async (tx) =>
      oneOrNotFound((await tx.query(SELECT_ONE, [params.id])).rows, 'Class'),
    )
    res.json(row)
  })

  router.post('/', write, validate(create), async (req, res) => {
    const { body } = inputOf(res, create)
    const auth = getAuth(res)
    const row = await withTenant(db, auth.context, async (tx) => {
      const branch = await tx.query(
        "SELECT 1 FROM branches WHERE id = $1 AND status = 'active' AND deleted_at IS NULL",
        [body.branchId],
      )
      if (branch.rowCount === 0) throw invalidError('Branch not found or inactive', 'branchId')
      if (body.stageId) await assignableStage(tx, body.stageId)
      const created = oneOrNotFound(
        (
          await tx.query<{ id: string }>(
            `INSERT INTO classes (organization_id, branch_id, name, capacity, age_min, age_max, education_stage_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
            [
              auth.context.orgId,
              body.branchId,
              body.name,
              body.capacity,
              body.ageMin,
              body.ageMax,
              body.stageId ?? null,
            ],
          )
        ).rows,
      )
      await setTeachers(tx, auth.context.orgId, created.id, body.teacherIds)
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'class.create',
          entity: 'class',
          entityId: created.id,
          branchId: body.branchId,
          after: { name: body.name, teacherIds: body.teacherIds, stageId: body.stageId ?? null },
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
      await lockAttendanceClass(tx, params.id)
      const before = oneOrNotFound(
        (await tx.query<ClassRow>(SELECT_ONE_LOCKED, [params.id])).rows,
        'Class',
      )
      const ageMin = body.ageMin ?? before.ageMin
      const ageMax = body.ageMax ?? before.ageMax
      if (ageMax < ageMin) throw invalidError('ageMax must be at least ageMin', 'ageMax')
      if (body.stageId && body.stageId !== before.stageId) await assignableStage(tx, body.stageId)
      await tx.query(PATCH_CLASS, [params.id, JSON.stringify(body)])
      if (body.teacherIds !== undefined) {
        await setTeachers(tx, auth.context.orgId, params.id, body.teacherIds)
      }
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'class.update',
          entity: 'class',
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

  router.put('/:id/teachers', write, validate(teachers), async (req, res) => {
    const { params, body } = inputOf(res, teachers)
    const auth = getAuth(res)
    const row = await withTenant(db, auth.context, async (tx) => {
      await lockAttendanceClass(tx, params.id)
      const before = oneOrNotFound(
        (await tx.query<ClassRow>(SELECT_ONE_LOCKED, [params.id])).rows,
        'Class',
      )
      await setTeachers(tx, auth.context.orgId, params.id, body.teacherIds)
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'class.teachers',
          entity: 'class',
          entityId: params.id,
          branchId: before.branchId,
          after: { teacherIds: body.teacherIds },
        },
        requestMeta(req),
      )
      return oneOrNotFound((await tx.query(SELECT_ONE, [params.id])).rows)
    })
    res.json(row)
  })

  router.delete('/:id', write, validate(one), async (req, res) => {
    const { params } = inputOf(res, one)
    const auth = getAuth(res)
    await withTenant(db, auth.context, async (tx) => {
      await lockAttendanceClass(tx, params.id)
      const before = oneOrNotFound(
        (await tx.query<ClassRow>(SELECT_ONE, [params.id])).rows,
        'Class',
      )
      const students = await tx.query(
        `SELECT 1 FROM students WHERE class_id = $1 AND deleted_at IS NULL AND status <> 'withdrawn' LIMIT 1`,
        [params.id],
      )
      if (students.rowCount)
        throw conflictError('Move this class’s students to another class first')
      // Configured staff keep their declared bindings. Existing resource queries
      // exclude the deleted class without rewriting the immutable assignment history.
      await tx.query(
        `DELETE FROM class_teachers ct WHERE class_id = $1
        AND NOT EXISTS (SELECT 1 FROM staff_nursery_assignment_markers v WHERE v.user_id = ct.user_id)`,
        [params.id],
      )
      await tx.query('UPDATE classes SET deleted_at = now(), status = $2 WHERE id = $1', [
        params.id,
        'inactive',
      ])
      await auditInTx(
        tx,
        auth.context,
        { action: 'class.delete', entity: 'class', entityId: params.id, branchId: before.branchId },
        requestMeta(req),
      )
    })
    res.status(204).end()
  })

  return router
}
