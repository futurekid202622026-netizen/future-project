import { withTenant } from '@fk/db'
import {
  ERROR_CODES,
  idParamsSchema,
  normalizeArabic,
  teacherListQuerySchema,
  uuidSchema,
  canOperation,
} from '@fk/shared'
import { Router, type RequestHandler } from 'express'
import { z } from 'zod'
import { getAuth } from '../auth/middleware'
import { AppError } from '../http/errors'
import { decodeCursor, encodeCursor, inputOf, oneOrNotFound, orNull, pageOf } from '../http/kit'
import { validate } from '../http/validate'
import type { ModuleDeps } from './deps'

/** A read-only staff directory for people who work with teachers (managers, accountants); editing lives in /users. */
const COLUMNS = `u.id, u.name, u.email, u.phone_e164 AS phone, u.status, u.name_normalized AS "sortKey",
  (SELECT sp.hire_date FROM staff_profiles sp WHERE sp.user_id = u.id) AS "hireDate",
  (SELECT sp.base_salary_minor FROM staff_profiles sp WHERE sp.user_id = u.id) AS "baseSalaryMinor",
  coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name) ORDER BY b.name)
              FROM user_branches ub JOIN branches b ON b.id = ub.branch_id WHERE ub.user_id = u.id
                AND (NOT EXISTS (SELECT 1 FROM staff_nursery_assignment_markers m WHERE m.user_id = u.id)
                  OR app.staff_nursery_user_in_branch(u.id, b.id))), '[]'::jsonb) AS branches,
  coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name) ORDER BY c.name)
              FROM class_teachers ct JOIN classes c ON c.id = ct.class_id
             WHERE ct.user_id = u.id AND c.deleted_at IS NULL
               AND (NOT EXISTS (SELECT 1 FROM staff_nursery_assignment_markers m WHERE m.user_id = u.id)
                 OR app.staff_nursery_teacher_in_class(u.id, c.id))), '[]'::jsonb) AS classes`

const SELECT_ONE = `SELECT ${COLUMNS} FROM users u WHERE u.id = $1 AND u.role = 'teacher' AND u.deleted_at IS NULL`
const SELECT_LIST = `SELECT ${COLUMNS} FROM users u
 WHERE u.role = 'teacher' AND u.deleted_at IS NULL
   AND ($1::uuid IS NULL OR EXISTS (SELECT 1 FROM user_branches ub WHERE ub.user_id = u.id AND ub.branch_id = $1
     AND (NOT EXISTS (SELECT 1 FROM staff_nursery_assignment_markers m WHERE m.user_id = u.id)
       OR app.staff_nursery_user_in_branch(u.id, ub.branch_id))))
   AND ($2::text IS NULL OR strpos(u.name_normalized, $2) > 0 OR strpos(lower(coalesce(u.email, '')), $2) > 0)
   AND ($3::text IS NULL OR (u.name_normalized, u.id) > ($3, $4::uuid))
 ORDER BY u.name_normalized, u.id
 LIMIT $5`

const cursorSchema = z.object({ n: z.string(), id: uuidSchema })
const list = { query: teacherListQuerySchema }
const one = { params: idParamsSchema }

export function teachersRouter({ db }: ModuleDeps): Router {
  const router = Router()
  router.get('/', requireTeachers(), validate(list), async (_req, res) => {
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
            query.q ? normalizeArabic(query.q) : null,
            cursor?.n ?? null,
            cursor?.id ?? null,
            query.limit + 1,
          ])
        ).rows,
    )
    const { items, more } = pageOf(rows, query.limit)
    const last = items[items.length - 1]
    res.json({
      items: items.map(({ sortKey: _sortKey, ...teacher }) => teacher),
      nextCursor: more && last ? encodeCursor({ n: last.sortKey, id: last.id }) : null,
    })
  })

  router.get('/:id', requireTeachers(), validate(one), async (_req, res) => {
    const { params } = inputOf(res, one)
    const { context } = getAuth(res)
    const row = await withTenant(db, context, async (tx) =>
      oneOrNotFound((await tx.query<{ sortKey: string }>(SELECT_ONE, [params.id])).rows, 'Teacher'),
    )
    const { sortKey: _sortKey, ...teacher } = row
    res.json(teacher)
  })

  return router
}

/** The directory needs the "teachers" permission (managers and accountants have it by default). */
function requireTeachers(): RequestHandler {
  return (_req, res, next) => {
    const auth = getAuth(res)
    next(
      auth.user.role !== 'parent' &&
        auth.permissions.includes('teachers') &&
        (auth.user.role !== 'custom_staff' ||
          canOperation(auth.user.role, auth.permissions, 'teachers.read'))
        ? undefined
        : new AppError(403, ERROR_CODES.FORBIDDEN, 'You do not have permission to do this'),
    )
  }
}
