/* eslint-disable no-restricted-syntax -- The SELECT fragment and every appended clause are fixed; all request values are parameters. */
import { withTenant } from '@fk/db'
import {
  idParamsSchema,
  weeklyCreateSchema,
  weeklyEditSchema,
  weeklyListQuerySchema,
  weeklyPreviewRequestSchema,
  weeklyApplySchema,
  weeklyWeekQuerySchema,
  weeklyWeekPreviewSchema,
  weeklyWeekApplySchema,
  weeklyTeacherQuerySchema,
  weeklyPreviewSchema,
  type WeeklyPlan,
} from '@fk/shared'
import { Router } from 'express'
import { getAuth, requireOperation } from '../auth/middleware'
import { auditInTx, requestMeta } from '../auth/audit'
import { inputOf, conflictError } from '../http/kit'
import { validate } from '../http/validate'
import type { ModuleDeps } from './deps'
import {
  getWeeklyPlan,
  weeklyPlanSelect,
  normalizeDefinition,
  lockWeeklyPlan,
  previewWeeklyTemplate,
  previewWeeklyWeek,
  applyWeeklyRecipe,
  getWeeklyWeek,
  weeklyReplay,
  weeklyProposalHash,
} from './weekly-timetable-service'

const definition = (p: WeeklyPlan) => ({
  title: p.title,
  startsOn: p.startsOn,
  endsOn: p.endsOn,
  slots: p.slots,
})
export function weeklyTimetableRouter({ db }: Pick<ModuleDeps, 'db'>) {
  const router = Router()
  router.use(requireOperation('timetable.read'))
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'private, no-store')
    next()
  })
  router.get('/meta', async (_req, res) =>
    res.json(
      await withTenant(
        db,
        getAuth(res).context,
        async (tx) =>
          (
            await tx.query(
              'SELECT timezone,app.organization_today()::text AS today FROM organizations WHERE id=app.org_id()',
            )
          ).rows[0],
        { readOnly: true },
      ),
    ),
  )
  const list = { query: weeklyListQuerySchema }
  router.get('/', validate(list), async (_req, res) => {
    const { query: q } = inputOf(res, list)
    const rows = await withTenant(
      db,
      getAuth(res).context,
      async (tx) =>
        (
          await tx.query(
            weeklyPlanSelect +
              ' WHERE ($1::uuid IS NULL OR p.branch_id=$1) AND ($2::uuid IS NULL OR p.id<$2) ORDER BY p.id DESC LIMIT $3',
            [q.branchId ?? null, q.cursor ?? null, q.limit + 1],
          )
        ).rows,
      { readOnly: true },
    )
    res.json({
      items: rows.slice(0, q.limit),
      nextCursor: rows.length > q.limit ? rows[q.limit - 1]!.id : null,
    })
  })
  const teachers = { query: weeklyTeacherQuerySchema }
  router.get('/teachers', validate(teachers), async (_req, res) => {
    const { query: q } = inputOf(res, teachers)
    res.json(
      await withTenant(
        db,
        getAuth(res).context,
        async (tx) => {
          const result = await tx.query(
            `SELECT * FROM app.timetable_teacher_choices($4,$5,$6,$1,$2,$3)`,
            [q.startsOn, q.endsOn, q.weekday, q.branchId, q.classId ?? null, q.groupId ?? null],
          )
          return { items: result.rows }
        },
        { readOnly: true },
      ),
    )
  })
  const create = { body: weeklyCreateSchema }
  router.post('/', requireOperation('timetable.write'), validate(create), async (req, res) => {
    const auth = getAuth(res),
      { body: b } = inputOf(res, create),
      d = normalizeDefinition(b)
    res.status(201).json(
      await withTenant(db, auth.context, async (tx) => {
        const id = (
          await tx.query<{ id: string }>(
            'INSERT INTO timetable_plans(organization_id,branch_id,target_kind,class_id,group_id,title,starts_on,ends_on,slots) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb) RETURNING id',
            [
              auth.context.orgId,
              b.branchId,
              b.targetKind,
              b.classId,
              b.groupId,
              d.title,
              d.startsOn,
              d.endsOn,
              JSON.stringify(d.slots),
            ],
          )
        ).rows[0]!.id
        await auditInTx(
          tx,
          auth.context,
          { action: 'timetable.plan.draft', entity: 'timetable_plan', entityId: id },
          requestMeta(req),
        )
        return getWeeklyPlan(tx, id)
      }),
    )
  })
  const one = { params: idParamsSchema },
    edit = { ...one, body: weeklyEditSchema },
    preview = { ...one, body: weeklyPreviewRequestSchema },
    apply = { ...one, body: weeklyApplySchema },
    week = { ...one, query: weeklyWeekQuerySchema },
    weekPreview = { ...one, body: weeklyWeekPreviewSchema },
    weekApply = { ...one, body: weeklyWeekApplySchema }
  router.get('/:id', validate(one), async (_req, res) =>
    res.json(
      await withTenant(
        db,
        getAuth(res).context,
        (tx) => getWeeklyPlan(tx, inputOf(res, one).params.id),
        { readOnly: true },
      ),
    ),
  )
  router.get('/:id/week', validate(week), async (_req, res) =>
    res.json(
      await withTenant(
        db,
        getAuth(res).context,
        (tx) => getWeeklyWeek(tx, inputOf(res, week).params.id, inputOf(res, week).query.date),
        { readOnly: true },
      ),
    ),
  )
  router.get('/:id/history', validate(one), async (_req, res) =>
    res.json(
      await withTenant(
        db,
        getAuth(res).context,
        async (tx) => {
          const id = inputOf(res, one).params.id
          await getWeeklyPlan(tx, id)
          return {
            items: (
              await tx.query(
                'SELECT revision::text,before_state AS "beforeState",after_state AS "afterState",created_at AS "createdAt" FROM timetable_plan_history WHERE plan_id=$1 ORDER BY revision DESC',
                [id],
              )
            ).rows,
          }
        },
        { readOnly: true },
      ),
    ),
  )
  router.put('/:id', requireOperation('timetable.write'), validate(edit), async (req, res) => {
    const auth = getAuth(res),
      { params, body: b } = inputOf(res, edit),
      d = normalizeDefinition(b.definition)
    res.json(
      await withTenant(db, auth.context, async (tx) => {
        await lockWeeklyPlan(tx, params.id, auth.context.orgId)
        const current = await getWeeklyPlan(tx, params.id)
        if (current.status !== 'draft' || current.revision !== b.expectedRevision)
          throw conflictError('المسودة تغيرت أو اعتمدت؛ أعد تحميلها')
        await tx.query(
          'UPDATE timetable_plans SET title=$2,starts_on=$3,ends_on=$4,slots=$5::jsonb WHERE id=$1',
          [params.id, d.title, d.startsOn, d.endsOn, JSON.stringify(d.slots)],
        )
        await auditInTx(
          tx,
          auth.context,
          { action: 'timetable.plan.draft', entity: 'timetable_plan', entityId: params.id },
          requestMeta(req),
        )
        return getWeeklyPlan(tx, params.id)
      }),
    )
  })
  router.post('/:id/preview', validate(preview), async (_req, res) => {
    const { params, body: b } = inputOf(res, preview)
    res.json(
      weeklyPreviewSchema.parse(
        await withTenant(
          db,
          getAuth(res).context,
          async (tx) =>
            (await previewWeeklyTemplate(tx, params.id, b.expectedRevision, b.definition)).preview,
          { readOnly: true },
        ),
      ),
    )
  })
  router.post('/:id/week-preview', validate(weekPreview), async (_req, res) => {
    const { params, body: b } = inputOf(res, weekPreview)
    res.json(
      weeklyPreviewSchema.parse(
        await withTenant(
          db,
          getAuth(res).context,
          async (tx) =>
            (await previewWeeklyWeek(tx, params.id, b.expectedRevision, b.weekStart, b.changes))
              .preview,
          { readOnly: true },
        ),
      ),
    )
  })
  router.post(
    '/:id/apply',
    requireOperation('timetable.publish'),
    validate(apply),
    async (req, res) => {
      const auth = getAuth(res),
        { params, body: b } = inputOf(res, apply)
      res.json(
        await withTenant(db, auth.context, async (tx) => {
          await lockWeeklyPlan(tx, params.id, auth.context.orgId)
          const current = await getWeeklyPlan(tx, params.id)
          const proposalHash = weeklyProposalHash(
            params.id,
            b.expectedRevision,
            b.definition ?? definition(current),
          )!
          if (await weeklyReplay(tx, params.id, b.expectedRevision, b.previewHash, proposalHash))
            return current
          const recipe = await previewWeeklyTemplate(
            tx,
            params.id,
            b.expectedRevision,
            b.definition,
          )
          const result = await applyWeeklyRecipe(tx, recipe, b.previewHash)
          if (!recipe.preview.noOp)
            await auditInTx(
              tx,
              auth.context,
              {
                action: 'timetable.plan.apply',
                entity: 'timetable_plan',
                entityId: params.id,
                after: {
                  revision: result.revision,
                  added: recipe.add.length,
                  replaced: recipe.replace.length,
                },
              },
              requestMeta(req),
            )
          return result
        }),
      )
    },
  )
  router.post(
    '/:id/week-apply',
    requireOperation('timetable.publish'),
    requireOperation('timetable.write'),
    validate(weekApply),
    async (req, res) => {
      const auth = getAuth(res),
        { params, body: b } = inputOf(res, weekApply)
      res.json(
        await withTenant(db, auth.context, async (tx) => {
          await lockWeeklyPlan(tx, params.id, auth.context.orgId)
          const current = await getWeeklyPlan(tx, params.id)
          const proposalHash = weeklyProposalHash(
            params.id,
            b.expectedRevision,
            undefined,
            b.weekStart,
            b.changes,
          )!
          if (await weeklyReplay(tx, params.id, b.expectedRevision, b.previewHash, proposalHash))
            return current
          const recipe = await previewWeeklyWeek(
              tx,
              params.id,
              b.expectedRevision,
              b.weekStart,
              b.changes,
            ),
            result = await applyWeeklyRecipe(tx, recipe, b.previewHash)
          if (!recipe.preview.noOp)
            await auditInTx(
              tx,
              auth.context,
              {
                action: 'timetable.plan.week',
                entity: 'timetable_plan',
                entityId: params.id,
                after: {
                  revision: result.revision,
                  week: b.weekStart,
                  count: recipe.patches.length,
                },
              },
              requestMeta(req),
            )
          return result
        }),
      )
    },
  )
  return router
}
