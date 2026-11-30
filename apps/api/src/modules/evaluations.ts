import { withTenant, type TenantTx } from '@fk/db'
import {
  DEFAULT_CRITERIA,
  criteriaQuerySchema,
  dateSchema,
  evaluationBodySchema,
  evaluationListQuerySchema,
  evaluationParamsSchema,
  evaluationPublishSchema,
  idParamsSchema,
  uuidSchema,
} from '@fk/shared'
import { Router } from 'express'
import { z } from 'zod'
import { auditInTx, requestMeta } from '../auth/audit'
import { getAuth, requireAccess, requireRole } from '../auth/middleware'
import {
  decodeCursor,
  encodeCursor,
  inputOf,
  invalidError,
  conflictError,
  notFoundError,
  oneOrNotFound,
  orNull,
  pageOf,
} from '../http/kit'
import { validate } from '../http/validate'
import type { ModuleDeps } from './deps'

const COLUMNS = `e.id, e.student_id AS "studentId", s.name AS "studentName", e.branch_id AS "branchId",
  e.period_month AS month, e.age_group AS "ageGroup", e.overall_note AS "overallNote",
  e.updated_at AS "updatedAt", e.published_report_id AS "publishedReportId", e.publication_revision::text AS "publicationRevision",
  app.evaluation_fingerprint(e.id) AS fingerprint,
  (SELECT r.draft_fingerprint FROM evaluation_reports r WHERE r.id=e.published_report_id AND r.organization_id=e.organization_id) AS "publishedFingerprint",
  (SELECT u.name FROM users u WHERE u.id = e.updated_by) AS "evaluatedByName",
  (SELECT round(avg(x.score)::numeric, 1) FROM evaluation_scores x WHERE x.evaluation_id = e.id) AS "averageScore",
  coalesce((SELECT jsonb_agg(jsonb_build_object('name', x.criterion, 'score', x.score, 'note', x.note) ORDER BY x.criterion)
              FROM evaluation_scores x WHERE x.evaluation_id = e.id), '[]'::jsonb) AS criteria`

const SELECT_ONE = `SELECT ${COLUMNS} FROM evaluations e JOIN students s ON s.id = e.student_id
 WHERE e.id = $1 AND e.deleted_at IS NULL`

const SELECT_LIST = `SELECT ${COLUMNS} FROM evaluations e JOIN students s ON s.id = e.student_id
 WHERE e.deleted_at IS NULL
   AND ($1::uuid IS NULL OR e.student_id = $1)
   AND ($2::uuid IS NULL OR s.class_id = $2)
   AND ($3::uuid IS NULL OR e.branch_id = $3)
   AND ($4::date IS NULL OR e.period_month = $4)
   AND ($5::date IS NULL OR (e.period_month, e.id) < ($5::date, $6::uuid))
 ORDER BY e.period_month DESC, e.id DESC
 LIMIT $7`

const SELECT_TODAY = `SELECT date_trunc('month', now() AT TIME ZONE coalesce(
  (SELECT timezone FROM organizations WHERE id = app.org_id()), 'UTC'))::date AS month`

const cursorSchema = z.object({ m: dateSchema, id: uuidSchema })

const list = { query: evaluationListQuerySchema }
const one = { params: idParamsSchema }
const criteria = { query: criteriaQuerySchema }
const save = { params: evaluationParamsSchema, body: evaluationBodySchema }

export function evaluationsRouter({ db }: ModuleDeps): Router {
  const router = Router()
  // Evaluations are part of a child's file: the students permission unlocks them.
  const read = requireAccess('evaluations', 'read')
  const write = requireAccess('evaluations', 'write')
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'private, no-store')
    next()
  })

  const publish = { params: idParamsSchema, body: evaluationPublishSchema }
  for (const operation of ['publish', 'withdraw'] as const) {
    router.post(
      `/:id/${operation}`,
      requireRole('super_admin'),
      write,
      validate(publish),
      async (req, res) => {
        const { params, body } = inputOf(res, publish),
          auth = getAuth(res)
        try {
          const result = await withTenant(db, auth.context, async (tx) => {
            const before = oneOrNotFound(
              (
                await tx.query<{ branchId: string; reportId: string | null }>(
                  `SELECT branch_id AS "branchId", published_report_id AS "reportId"
               FROM evaluations WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`,
                  [params.id],
                )
              ).rows,
              'Evaluation',
            )
            const r = (
              await tx.query<{ result: { id: string | null; withdrawn: boolean } }>(
                'SELECT app.publish_evaluation($1,$2,$3,$4,$5) AS result',
                [
                  params.id,
                  body.expectedFingerprint,
                  body.expectedPublishedReportId,
                  body.expectedPublicationRevision,
                  operation === 'withdraw',
                ],
              )
            ).rows[0]!.result
            if (before.reportId !== r.id)
              await auditInTx(
                tx,
                auth.context,
                {
                  action: `evaluation.${operation}`,
                  entity: 'evaluation',
                  entityId: params.id,
                  branchId: before.branchId,
                  before: { published: before.reportId !== null },
                  after: { ...r, published: r.id !== null },
                },
                requestMeta(req),
              )
            return r
          })
          res.json(result)
        } catch (error) {
          if ((error as { code?: string }).code === '40001')
            throw conflictError('تغير التقييم؛ افتح المراجعة من جديد')
          if ((error as { code?: string }).code === 'P0002') throw notFoundError('Evaluation')
          throw error
        }
      },
    )
  }

  router.get('/criteria', read, validate(criteria), (_req, res) => {
    const { query } = inputOf(res, criteria)
    const key = query.ageGroup && DEFAULT_CRITERIA[query.ageGroup] ? query.ageGroup : 'general'
    res.json({
      ageGroup: key,
      criteria: DEFAULT_CRITERIA[key]!.map((name) => ({ name, score: 3, note: '' })),
    })
  })

  router.get('/', read, validate(list), async (_req, res) => {
    const { query } = inputOf(res, list)
    const { context } = getAuth(res)
    const cursor = decodeCursor(query.cursor, cursorSchema)
    const rows = await withTenant(
      db,
      context,
      async (tx) =>
        (
          await tx.query<{ month: string; id: string }>(SELECT_LIST, [
            orNull(query.studentId),
            orNull(query.classId),
            orNull(query.branchId),
            orNull(query.month),
            cursor?.m ?? null,
            cursor?.id ?? null,
            query.limit + 1,
          ])
        ).rows,
    )
    const { items, more } = pageOf(rows, query.limit)
    const last = items[items.length - 1]
    res.json({
      items,
      nextCursor: more && last ? encodeCursor({ m: last.month, id: last.id }) : null,
    })
  })

  router.get('/:id', read, validate(one), async (_req, res) => {
    const { params } = inputOf(res, one)
    const { context } = getAuth(res)
    res.json(
      await withTenant(db, context, async (tx) =>
        oneOrNotFound((await tx.query(SELECT_ONE, [params.id])).rows, 'Evaluation'),
      ),
    )
  })

  // One evaluation per child per month: saving again corrects it.
  router.put('/students/:studentId/months/:month', write, validate(save), async (req, res) => {
    const { params, body } = inputOf(res, save)
    const auth = getAuth(res)
    const saved = await withTenant(db, auth.context, async (tx: TenantTx) => {
      const student = oneOrNotFound(
        (
          await tx.query<{ branch_id: string }>(
            "SELECT branch_id FROM students WHERE id = $1 AND status = 'active' AND deleted_at IS NULL",
            [params.studentId],
          )
        ).rows,
        'Student',
      )
      const current = (await tx.query<{ month: string }>(SELECT_TODAY)).rows[0]!.month
      if (params.month > current)
        throw invalidError('A month that has not started cannot be evaluated', 'month')
      const evaluation = oneOrNotFound(
        (
          await tx.query<{ id: string }>(
            `INSERT INTO evaluations (organization_id, branch_id, student_id, period_month, age_group, overall_note)
             VALUES ($1, $2, $3, $4::date, $5, $6)
             ON CONFLICT (organization_id, student_id, period_month) WHERE deleted_at IS NULL
             DO UPDATE SET age_group = EXCLUDED.age_group, overall_note = EXCLUDED.overall_note
             RETURNING id`,
            [
              auth.context.orgId,
              student.branch_id,
              params.studentId,
              params.month,
              body.ageGroup,
              body.overallNote,
            ],
          )
        ).rows,
      )
      await tx.query('DELETE FROM evaluation_scores WHERE evaluation_id = $1', [evaluation.id])
      for (const entry of body.criteria) {
        await tx.query(
          `INSERT INTO evaluation_scores (organization_id, evaluation_id, criterion, score, note)
           VALUES ($1, $2, $3, $4, $5)`,
          [auth.context.orgId, evaluation.id, entry.name, entry.score, entry.note],
        )
      }
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'evaluation.save',
          entity: 'evaluation',
          entityId: evaluation.id,
          branchId: student.branch_id,
          after: {
            studentId: params.studentId,
            month: params.month,
            criteria: body.criteria.length,
          },
        },
        requestMeta(req),
      )
      return oneOrNotFound((await tx.query(SELECT_ONE, [evaluation.id])).rows)
    })
    res.json(saved)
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
          (await tx.query<{ branchId: string; studentId: string }>(SELECT_ONE, [params.id])).rows,
          'Evaluation',
        )
        await tx.query('UPDATE evaluations SET deleted_at = now() WHERE id = $1', [params.id])
        await auditInTx(
          tx,
          auth.context,
          {
            action: 'evaluation.delete',
            entity: 'evaluation',
            entityId: params.id,
            branchId: before.branchId,
            before: { studentId: before.studentId },
          },
          requestMeta(req),
        )
      })
      res.status(204).end()
    },
  )

  return router
}
