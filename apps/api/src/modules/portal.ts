import { guardianPickupChildrenRouter } from './guardian-pickup'
import { withTenant, type TenantTx } from '@fk/db'
import {
  dateSchema,
  idParamsSchema,
  uuidSchema,
  evaluationReportSchema,
  type GuardianNurseryRights,
} from '@fk/shared'
import { Router } from 'express'
import { z } from 'zod'
import { getAuth, requireRole } from '../auth/middleware'
import {
  forbiddenError,
  inputOf,
  invalidError,
  oneOrNotFound,
  notFoundError,
  SQL_TODAY,
} from '../http/kit'
import { validate } from '../http/validate'
import type { ModuleDeps } from './deps'
import { nurseryHomeworkRouters } from './nursery-homework'

/**
 * The parent portal: read-only, and only ever about the caller's own children.
 * Every query runs as the parent, so row-level security limits it to children
 * linked to them by a current guardian link and an effective nursery family
 * capability. Fees are not shown to parents (ADR-038).
 */

const CAPABILITIES = `jsonb_build_object(
  'education', app.parent_student_right(s.id, 'education'),
  'attendance', app.parent_student_right(s.id, 'attendance'),
  'meetings', app.parent_student_right(s.id, 'meetings'),
  'pickup', app.parent_student_right(s.id, 'pickup'),
  'finance', false, 'health', false, 'submitWork', app.parent_student_right(s.id, 'submit_work')) AS capabilities`

const CHILDREN = `SELECT s.id, s.name, s.dob, s.gender, s.status, s.photo_file_id AS "photoFileId", ${CAPABILITIES},
       s.branch_id AS "branchId", (SELECT b.name FROM branches b WHERE b.id = s.branch_id) AS "branchName",
       s.class_id AS "classId", (SELECT c.name FROM classes c WHERE c.id = s.class_id) AS "className"
  FROM students s WHERE s.deleted_at IS NULL AND s.status <> 'withdrawn'
 ORDER BY s.name_normalized, s.id`

const CHILD = `SELECT s.id, s.name, s.dob, s.gender, s.status, s.photo_file_id AS "photoFileId", ${CAPABILITIES},
       s.enrollment_date AS "enrollmentDate",
       s.branch_id AS "branchId", (SELECT b.name FROM branches b WHERE b.id = s.branch_id) AS "branchName",
       s.class_id AS "classId", (SELECT c.name FROM classes c WHERE c.id = s.class_id) AS "className"
  FROM students s WHERE s.id = $1 AND s.deleted_at IS NULL AND s.status <> 'withdrawn'`

const PICKUPS = `SELECT name, relation FROM pickup_authorizations
 WHERE student_id = $1 AND deleted_at IS NULL ORDER BY created_at, id`

const ATTENDANCE = `SELECT a.date, a.status, a.check_in AS "checkIn", a.check_out AS "checkOut", a.note
  FROM student_attendance a
 WHERE a.student_id = $1 AND a.date >= $2::date AND a.date <= $3::date
 ORDER BY a.date DESC`

const EVALUATIONS = "SELECT app.evaluation_report('list',$1) AS result"

const BEHAVIOR = `SELECT b.id, b.type, b.description, b.occurred_on AS "occurredOn"
  FROM behavior_notes b WHERE b.student_id = $1 AND b.deleted_at IS NULL
 ORDER BY b.occurred_on DESC, b.id DESC LIMIT 50`

const CURRICULUM = `SELECT sub.id, sub.name,
       coalesce((SELECT jsonb_agg(jsonb_build_object(
                  'id', l.id, 'title', l.title, 'homeworkText', l.homework_text, 'homeworkDueAt', l.homework_due_at,
                  'hasPdf', l.pdf_file_id IS NOT NULL, 'videoUrl', l.video_url, 'quizUrl', l.quiz_url,
                  'meetingUrl', l.meeting_url) ORDER BY l.sort_order, l.created_at)
                   FROM lms_lessons l WHERE l.subject_id = sub.id AND l.published AND l.deleted_at IS NULL), '[]'::jsonb) AS lessons
  FROM lms_subjects sub
 WHERE sub.class_id = $1 AND sub.status = 'active' AND sub.deleted_at IS NULL
 ORDER BY sub.sort_order, sub.name`

const LESSON = `SELECT l.id, l.title, l.subject_id AS "subjectId", l.homework_text AS "homeworkText",
       l.homework_due_at AS "homeworkDueAt", l.pdf_file_id AS "pdfFileId", l.video_url AS "videoUrl",
       l.quiz_url AS "quizUrl", l.meeting_url AS "meetingUrl", l.page_from AS "pageFrom", l.page_to AS "pageTo",
       (SELECT t.title FROM lms_textbooks t WHERE t.id = l.textbook_id AND t.deleted_at IS NULL) AS "textbookTitle"
  FROM lms_lessons l WHERE l.id = $1 AND l.published AND l.deleted_at IS NULL`

const MEETINGS = `SELECT m.id, m.title, m.starts_at AS "startsAt", m.meeting_url AS "meetingUrl", m.notes,
       (SELECT b.name FROM branches b WHERE b.id = m.branch_id) AS "branchName"
  FROM meetings m
 WHERE m.deleted_at IS NULL AND m.starts_at >= now() - interval '1 day'
 ORDER BY m.starts_at LIMIT 50`

const RANGE_DEFAULT = `SELECT (${SQL_TODAY} - 30) AS "from", ${SQL_TODAY} AS "to"`

const child = { params: idParamsSchema }
const attendanceQuery = {
  params: idParamsSchema,
  query: z.object({ from: dateSchema.optional(), to: dateSchema.optional() }).strict(),
}
const lesson = { params: z.object({ id: uuidSchema }).strict() }

type PortalChild = {
  id: string
  name: string
  dob?: string
  gender?: string | null
  status: string
  photoFileId?: string | null
  enrollmentDate?: string
  classId: string | null
  className: string | null
  branchId: string
  branchName: string
  capabilities: GuardianNurseryRights
}

/** An active link can expose minimal pickup/attendance metadata without education details. */
function permittedChild(row: PortalChild) {
  const { dob, gender, enrollmentDate, photoFileId, ...minimal } = row
  return {
    ...minimal,
    canPickup: row.capabilities.pickup,
    ...(row.capabilities.education
      ? { dob, gender, ...(enrollmentDate ? { enrollmentDate } : {}) }
      : {}),
    ...(row.capabilities.education || row.capabilities.pickup ? { photoFileId } : {}),
  }
}

export function portalRouter(deps: ModuleDeps): Router {
  const { db } = deps
  const router = Router()
  router.use(requireRole('parent'))
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'private, no-store')
    next()
  })
  router.use(nurseryHomeworkRouters(deps).family)

  router.get('/evaluations/:id', validate(child), async (_req, res) => {
    try {
      const data = await withTenant(
        db,
        getAuth(res).context,
        async (tx) =>
          (
            await tx.query<{ result: unknown }>(
              "SELECT app.evaluation_report('one',$1) AS result",
              [inputOf(res, child).params.id],
            )
          ).rows[0]!.result,
        { readOnly: true },
      )
      res.set('Cache-Control', 'private, no-store').json(evaluationReportSchema.parse(data))
    } catch (error) {
      if ((error as { code?: string }).code === 'P0002') throw notFoundError('Evaluation report')
      throw error
    }
  })
  router.use('/children/:id/pickup', guardianPickupChildrenRouter({ db }, true))
  const childOf = async (tx: TenantTx, id: string, right?: 'education' | 'attendance') => {
    const kid = oneOrNotFound((await tx.query<PortalChild>(CHILD, [id])).rows, 'Child')
    if (right && !kid.capabilities[right])
      throw forbiddenError('This family right is not currently available')
    return kid
  }

  router.get('/children', async (_req, res) => {
    const { context } = getAuth(res)
    const rows = await withTenant(
      db,
      context,
      async (tx) => (await tx.query<PortalChild>(CHILDREN)).rows.map(permittedChild),
      {
        readOnly: true,
      },
    )
    res.setHeader('Cache-Control', 'private, no-store')
    res.json({ items: rows })
  })

  router.get('/children/:id', validate(child), async (_req, res) => {
    const { params } = inputOf(res, child)
    const { context } = getAuth(res)
    const result = await withTenant(
      db,
      context,
      async (tx) => {
        const kid = await childOf(tx, params.id)
        return {
          ...permittedChild(kid),
          pickups: kid.capabilities.education ? (await tx.query(PICKUPS, [params.id])).rows : [],
        }
      },
      { readOnly: true },
    )
    res.setHeader('Cache-Control', 'private, no-store')
    res.json(result)
  })

  router.get('/children/:id/attendance', validate(attendanceQuery), async (_req, res) => {
    const { params, query } = inputOf(res, attendanceQuery)
    const { context } = getAuth(res)
    const result = await withTenant(
      db,
      context,
      async (tx) => {
        await childOf(tx, params.id, 'attendance')
        const defaults = oneOrNotFound(
          (await tx.query<{ from: string; to: string }>(RANGE_DEFAULT)).rows,
        )
        const from = query.from ?? defaults.from
        const to = query.to ?? defaults.to
        if (to < from || Date.parse(to) - Date.parse(from) > 366 * 86_400_000) {
          throw invalidError('Choose a range of at most one year', 'to')
        }
        const days = (await tx.query<{ status: string }>(ATTENDANCE, [params.id, from, to])).rows
        const count = (status: string) => days.filter((day) => day.status === status).length
        return {
          from,
          to,
          summary: {
            present: count('present'),
            absent: count('absent'),
            late: count('late'),
            total: days.length,
          },
          days,
        }
      },
      { readOnly: true },
    )
    res.setHeader('Cache-Control', 'private, no-store')
    res.json(result)
  })

  router.get('/children/:id/evaluations', validate(child), async (_req, res) => {
    const { params } = inputOf(res, child)
    const { context } = getAuth(res)
    const rows = await withTenant(
      db,
      context,
      async (tx) => {
        await childOf(tx, params.id, 'education')
        return (await tx.query<{ result: { items: unknown[] } }>(EVALUATIONS, [params.id])).rows[0]!
          .result.items
      },
      { readOnly: true },
    )
    res.setHeader('Cache-Control', 'private, no-store')
    res.json({ items: rows })
  })

  router.get('/children/:id/behavior', validate(child), async (_req, res) => {
    const { params } = inputOf(res, child)
    const { context } = getAuth(res)
    const rows = await withTenant(
      db,
      context,
      async (tx) => {
        await childOf(tx, params.id, 'education')
        return (await tx.query(BEHAVIOR, [params.id])).rows
      },
      { readOnly: true },
    )
    res.setHeader('Cache-Control', 'private, no-store')
    res.json({ items: rows })
  })

  router.get('/children/:id/curriculum', validate(child), async (_req, res) => {
    const { params } = inputOf(res, child)
    const { context } = getAuth(res)
    const rows = await withTenant(
      db,
      context,
      async (tx) => {
        const kid = await childOf(tx, params.id, 'education')
        return kid.classId ? (await tx.query(CURRICULUM, [kid.classId])).rows : []
      },
      { readOnly: true },
    )
    res.json({ items: rows })
  })

  router.get('/lessons/:id', validate(lesson), async (_req, res) => {
    const { params } = inputOf(res, lesson)
    const { context } = getAuth(res)
    const row = await withTenant(
      db,
      context,
      async (tx) => oneOrNotFound((await tx.query(LESSON, [params.id])).rows, 'Lesson'),
      { readOnly: true },
    )
    res.json(row)
  })

  router.get('/meetings', async (_req, res) => {
    const { context } = getAuth(res)
    const rows = await withTenant(db, context, async (tx) => (await tx.query(MEETINGS)).rows, {
      readOnly: true,
    })
    res.json({ items: rows })
  })

  return router
}
