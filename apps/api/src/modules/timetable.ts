/* eslint-disable no-restricted-syntax -- Only fixed SQL fragments are combined; request values use parameters. */
import { withTenant, type TenantTx } from '@fk/db'
import {
  idParamsSchema,
  timetableDraftSchema,
  timetableEditSchema,
  timetableTransitionSchema,
  timetableWeekQuerySchema,
  timetableTeacherQuerySchema,
  type TimetableManaged,
  announcementTargetsQuerySchema,
} from '@fk/shared'
import { Router } from 'express'
import { getAuth, requireOperation } from '../auth/middleware'
import { auditInTx, requestMeta } from '../auth/audit'
import { inputOf, oneOrNotFound, conflictError } from '../http/kit'
import { validate } from '../http/validate'
import type { ModuleDeps } from './deps'
export const timetableSelect = `SELECT s.id,s.plan_id AS "planId",s.plan_week_start::text AS "planWeekStart",s.plan_exception AS "planException",s.branch_id AS "branchId",s.target_kind AS "targetKind",s.class_id AS "classId",s.group_id AS "groupId",s.teacher_id AS "teacherId",s.title,s.status,s.revision::text,s.starts_at AS "startsAt",s.ends_at AS "endsAt",s.previous_starts_at AS "previousStartsAt",s.previous_ends_at AS "previousEndsAt",labels.branch_name AS "branchName",labels.target_name AS "targetName",labels.teacher_name AS "teacherName"
 FROM timetable_sessions s CROSS JOIN LATERAL app.timetable_labels(s.branch_id,s.class_id,s.group_id,s.teacher_id) labels`
const get = async (tx: TenantTx, id: string) =>
  oneOrNotFound(
    (await tx.query<TimetableManaged>(timetableSelect + ' WHERE s.id=$1', [id])).rows,
    'Session',
  )
const week = async (tx: TenantTx, value?: string) =>
  (
    await tx.query<{ day: string }>(
      'SELECT coalesce($1::date,app.organization_today())::text AS day',
      [value ?? null],
    )
  ).rows[0]!.day
export function timetableRouter({ db }: Pick<ModuleDeps, 'db'>) {
  const router = Router()
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'private, no-store')
    next()
  })
  const list = { query: timetableWeekQuerySchema },
    one = { params: idParamsSchema },
    transition = { ...one, body: timetableTransitionSchema }
  router.get('/', validate(list), async (_req, res) => {
    const q = inputOf(res, list).query
    res.json(
      await withTenant(
        db,
        getAuth(res).context,
        async (tx) =>
          (
            await tx.query<{ result: unknown }>(
              "SELECT app.notification_inbox('timetable',$2,$1,false,$3) AS result",
              [q.weekOf ?? null, q.branchId ?? null, q.planId ?? null],
            )
          ).rows[0]!.result,
        { readOnly: true },
      ),
    )
  })
  const admin = Router()
  admin.use(requireOperation('timetable.read'))
  const targets = { query: announcementTargetsQuerySchema }
  admin.get('/targets', validate(targets), async (_req, res) => {
    const q = inputOf(res, targets).query
    res.json(
      await withTenant(
        db,
        getAuth(res).context,
        async (tx) => ({
          items: (
            await tx.query('SELECT * FROM app.timetable_targets($1,$2)', [q.branchId, q.kind])
          ).rows,
        }),
        { readOnly: true },
      ),
    )
  })
  admin.get('/', validate(list), async (_req, res) => {
    const q = inputOf(res, list).query
    res.json(
      await withTenant(
        db,
        getAuth(res).context,
        async (tx) => {
          const day = await week(tx, q.weekOf)
          const items = (
            await tx.query<TimetableManaged>(
              timetableSelect +
                ` WHERE s.superseded_by_plan_revision IS NULL AND ($3::uuid IS NULL OR s.plan_id=$3) AND ($1::uuid IS NULL OR s.branch_id=$1) AND s.ends_at>($2::date)::timestamp AT TIME ZONE (SELECT timezone FROM organizations WHERE id=app.org_id()) AND s.starts_at<($2::date+7)::timestamp AT TIME ZONE (SELECT timezone FROM organizations WHERE id=app.org_id()) ORDER BY s.starts_at,s.id`,
              [q.branchId ?? null, day, q.planId ?? null],
            )
          ).rows
          return { weekOf: day, items }
        },
        { readOnly: true },
      ),
    )
  })
  const choices = { query: timetableTeacherQuerySchema }
  admin.get('/teachers', validate(choices), async (_req, res) => {
    const { query: q } = inputOf(res, choices)
    res.json(
      await withTenant(
        db,
        getAuth(res).context,
        async (tx) => ({
          items: (
            await tx.query(
              `SELECT * FROM app.timetable_teacher_choices($1,$2,$3,($4::timestamptz AT TIME ZONE (SELECT timezone FROM organizations WHERE id=app.org_id()))::date,(($5::timestamptz-interval '1 microsecond') AT TIME ZONE (SELECT timezone FROM organizations WHERE id=app.org_id()))::date)`,
              [q.branchId, q.classId ?? null, q.groupId ?? null, q.startsAt, q.endsAt],
            )
          ).rows,
        }),
        { readOnly: true },
      ),
    )
  })
  admin.get('/:id/history', validate(one), async (_req, res) =>
    res.json(
      await withTenant(
        db,
        getAuth(res).context,
        async (tx) => {
          const id = inputOf(res, one).params.id
          await get(tx, id)
          return {
            items: (
              await tx.query(
                `SELECT revision::text,before_state AS "beforeState",after_state AS "afterState",created_at AS "createdAt" FROM timetable_session_history WHERE session_id=$1 ORDER BY revision DESC`,
                [id],
              )
            ).rows,
          }
        },
        { readOnly: true },
      ),
    ),
  )
  admin.get('/:id', validate(one), async (_req, res) =>
    res.json(
      await withTenant(db, getAuth(res).context, (tx) => get(tx, inputOf(res, one).params.id), {
        readOnly: true,
      }),
    ),
  )
  const create = { body: timetableDraftSchema }
  admin.post('/', requireOperation('timetable.write'), validate(create), async (req, res) => {
    const auth = getAuth(res),
      { body: b } = inputOf(res, create)
    res.status(201).json(
      await withTenant(db, auth.context, async (tx) => {
        const id = (
          await tx.query<{ id: string }>(
            `INSERT INTO timetable_sessions(organization_id,branch_id,target_kind,class_id,group_id,teacher_id,title,starts_at,ends_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
            [
              auth.context.orgId,
              b.branchId,
              b.targetKind,
              b.classId,
              b.groupId,
              b.teacherId,
              b.title,
              b.startsAt,
              b.endsAt,
            ],
          )
        ).rows[0]!.id
        await auditInTx(
          tx,
          auth.context,
          { action: 'timetable.draft', entity: 'timetable_session', entityId: id },
          requestMeta(req),
        )
        return get(tx, id)
      }),
    )
  })
  const edit = { ...one, body: timetableEditSchema }
  admin.put('/:id', requireOperation('timetable.write'), validate(edit), async (req, res) => {
    const auth = getAuth(res),
      { params, body: b } = inputOf(res, edit)
    res.json(
      await withTenant(db, auth.context, async (tx) => {
        // One organization lock precedes row locking for all writes, so conflict checks are serialized.
        await tx.query("SELECT pg_advisory_xact_lock(hashtextextended('timetable:'||$1,0))", [
          auth.context.orgId,
        ])
        oneOrNotFound(
          (await tx.query('SELECT id FROM timetable_sessions WHERE id=$1 FOR UPDATE', [params.id]))
            .rows,
          'Session',
        )
        const current = await get(tx, params.id)
        if (current.revision !== b.expectedRevision || current.status === 'cancelled')
          throw conflictError('الحصة تغيرت؛ أعد تحميلها ومراجعتها')
        await tx.query(
          'UPDATE timetable_sessions SET title=$2,teacher_id=$3,starts_at=$4,ends_at=$5,branch_id=$6,target_kind=$7,class_id=$8,group_id=$9 WHERE id=$1',
          [
            params.id,
            b.title,
            b.teacherId,
            b.startsAt,
            b.endsAt,
            b.branchId,
            b.targetKind,
            b.classId,
            b.groupId,
          ],
        )
        await auditInTx(
          tx,
          auth.context,
          {
            action: 'timetable.change',
            entity: 'timetable_session',
            entityId: params.id,
            after: { expectedRevision: b.expectedRevision },
          },
          requestMeta(req),
        )
        return get(tx, params.id)
      }),
    )
  })
  for (const action of ['publish', 'cancel'] as const)
    admin.post(
      `/:id/${action}`,
      requireOperation(action === 'publish' ? 'timetable.publish' : 'timetable.cancel'),
      validate(transition),
      async (req, res) => {
        const auth = getAuth(res),
          { params, body: b } = inputOf(res, transition),
          status = action === 'publish' ? 'scheduled' : 'cancelled'
        res.json(
          await withTenant(db, auth.context, async (tx) => {
            await tx.query("SELECT pg_advisory_xact_lock(hashtextextended('timetable:'||$1,0))", [
              auth.context.orgId,
            ])
            oneOrNotFound(
              (
                await tx.query('SELECT id FROM timetable_sessions WHERE id=$1 FOR UPDATE', [
                  params.id,
                ])
              ).rows,
              'Session',
            )
            const current = await get(tx, params.id)
            if (
              current.status === status &&
              BigInt(current.revision) === BigInt(b.expectedRevision) + 1n
            )
              return current
            if (
              current.revision !== b.expectedRevision ||
              current.status !== (action === 'publish' ? 'draft' : 'scheduled')
            )
              throw conflictError('الحصة تغيرت؛ راجع النسخة الحالية قبل التأكيد')
            await tx.query('UPDATE timetable_sessions SET status=$2 WHERE id=$1', [
              params.id,
              status,
            ])
            await auditInTx(
              tx,
              auth.context,
              {
                action: `timetable.${action}`,
                entity: 'timetable_session',
                entityId: params.id,
                after: { expectedRevision: b.expectedRevision },
              },
              requestMeta(req),
            )
            return get(tx, params.id)
          }),
        )
      },
    )
  router.use('/manage', admin)
  return router
}
