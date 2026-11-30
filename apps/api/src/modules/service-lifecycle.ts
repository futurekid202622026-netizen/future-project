import { withTenant } from '@fk/db'
import {
  serviceLifecycleActionSchema,
  serviceLifecycleCommitSchema,
  serviceScopeRevisionSchema,
  uuidSchema,
  type ServiceLifecycleReview,
  type ServiceLifecycleState,
  type ServiceLifecycleChange,
} from '@fk/shared'
import { Router } from 'express'
import { z } from 'zod'
import { getAuth, requireRole, requireOperation, requireAccess } from '../auth/middleware'
import { auditInTx, requestMeta } from '../auth/audit'
import { inputOf, oneOrNotFound, conflictError, notFoundError } from '../http/kit'
import { validate } from '../http/validate'
import type { ModuleDeps } from './deps'

const params = z.object({ id: uuidSchema, requestId: uuidSchema }),
  query = z
    .object({
      q: z.string().trim().max(100).optional(),
      cursor: serviceScopeRevisionSchema.optional(),
    })
    .strict()
const HISTORY = `SELECT c.id,c.revision::text,c.action,c.effective_on::text AS "effectiveOn",c.group_id AS "groupId",c.from_group_name AS "sourceGroupName",c.group_name AS "groupName",c.reason,c.created_at AS "createdAt",EXISTS(SELECT 1 FROM service_subscription_changes newer WHERE newer.organization_id=c.organization_id AND newer.request_id=c.request_id AND newer.revision>c.revision AND newer.effective_on<=c.effective_on) AS superseded FROM service_subscription_changes c WHERE c.request_id=$1 AND($2::bigint IS NULL OR c.revision<$2) ORDER BY c.revision DESC LIMIT 21`
export function serviceLifecycleRouter({ db }: Pick<ModuleDeps, 'db'>) {
  const router = Router({ mergeParams: true })
  router.use(
    requireRole('super_admin'),
    requireOperation('learners.read'),
    requireOperation('learners.write'),
    requireOperation('services.read'),
    requireAccess('payments', 'read'),
  )
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'private, no-store')
    next()
  })
  const get = { params, query }
  router.get('/', validate(get), async (_req, res) => {
    const { params: p, query: q } = inputOf(res, get)
    const data = await withTenant(
      db,
      getAuth(res).context,
      async (tx) => {
        const h = oneOrNotFound(
          (
            await tx.query<{ service_id: string; branch_id: string }>(
              'SELECT service_id,branch_id FROM service_registration_requests WHERE id=$1 AND learner_id=$2',
              [p.requestId, p.id],
            )
          ).rows,
          'Service request',
        )
        const state = (
          await tx.query<{ state: ServiceLifecycleState }>(
            'SELECT app.service_subscription_status($1) AS state',
            [p.requestId],
          )
        ).rows[0]!.state
        const history = (
          await tx.query<ServiceLifecycleChange>(HISTORY, [p.requestId, q.cursor ?? null])
        ).rows
        const groups = (
          await tx.query<{ id: string; name: string; deliveryMode: string }>(
            `SELECT id,name,delivery_mode AS "deliveryMode" FROM service_groups WHERE service_id=$1 AND branch_id=$2 AND status='active' AND($3::text IS NULL OR name ILIKE '%'||$3||'%') ORDER BY name,id LIMIT 101`,
            [h.service_id, h.branch_id, q.q ?? null],
          )
        ).rows
        return {
          state,
          history: history.slice(0, 20),
          nextCursor: history.length > 20 ? history[19]!.revision : null,
          groups: groups.slice(0, 100),
          groupsTruncated: groups.length > 100,
          today: (await tx.query('SELECT app.organization_today()::text AS day')).rows[0]!.day,
        }
      },
      { readOnly: true },
    )
    res.json(data)
  })
  const preview = { params, body: serviceLifecycleActionSchema }
  router.post('/preview', validate(preview), async (_req, res) => {
    const { params: p, body: b } = inputOf(res, preview)
    res.json(
      await withTenant(
        db,
        getAuth(res).context,
        async (tx) => {
          oneOrNotFound(
            (
              await tx.query(
                'SELECT id FROM service_registration_requests WHERE id=$1 AND learner_id=$2',
                [p.requestId, p.id],
              )
            ).rows,
            'Service request',
          )
          return (
            await tx.query<{ review: ServiceLifecycleReview }>(
              'SELECT app.service_subscription_review($1,$2,$3,$4,$5) AS review',
              [p.requestId, b.action, b.effectiveOn, b.groupId, b.reason],
            )
          ).rows[0]!.review
        },
        { readOnly: true },
      ),
    )
  })
  const commit = { params, body: serviceLifecycleCommitSchema }
  router.post('/', validate(commit), async (req, res) => {
    const { params: p, body: b } = inputOf(res, commit),
      auth = getAuth(res)
    try {
      res.json(
        await withTenant(db, auth.context, async (tx) => {
          await tx.query(
            "SELECT pg_advisory_xact_lock(hashtextextended('service-request:'||$1::uuid::text,0))",
            [p.requestId],
          )
          oneOrNotFound(
            (
              await tx.query(
                'SELECT id FROM service_registration_requests WHERE id=$1 AND learner_id=$2',
                [p.requestId, p.id],
              )
            ).rows,
            'Service request',
          )
          const prior = (
            await tx.query<{
              id: string
              request_id: string
              revision: string
              action: string
              effective_on: string
              group_id: string | null
              reason: string
              preview_hash: string
            }>(
              'SELECT id,request_id,revision::text,action,effective_on::text,group_id,reason,preview_hash FROM service_subscription_changes WHERE command_id=$1',
              [b.commandId],
            )
          ).rows[0]
          if (prior) {
            if (
              prior.request_id !== p.requestId ||
              prior.revision !== (BigInt(b.expectedRevision) + 1n).toString() ||
              prior.action !== b.action ||
              prior.effective_on !== b.effectiveOn ||
              prior.group_id !== b.groupId ||
              prior.reason !== b.reason ||
              prior.preview_hash !== b.expectedFingerprint
            )
              throw conflictError('مفتاح الإجراء مستخدم لطلب مختلف')
            return { id: prior.id, replayed: true }
          }
          const row = oneOrNotFound(
            (
              await tx.query<{ id: string }>(
                `INSERT INTO service_subscription_changes(organization_id,request_id,revision,command_id,action,effective_on,group_id,preview_hash,reason) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
                [
                  auth.context.orgId,
                  p.requestId,
                  (BigInt(b.expectedRevision) + 1n).toString(),
                  b.commandId,
                  b.action,
                  b.effectiveOn,
                  b.groupId,
                  b.expectedFingerprint,
                  b.reason,
                ],
              )
            ).rows,
          )
          await auditInTx(
            tx,
            auth.context,
            {
              action: `service_subscription.${b.action}`,
              entity: 'service_subscription_change',
              entityId: row.id,
              after: { requestId: p.requestId, effectiveOn: b.effectiveOn, groupId: b.groupId },
            },
            requestMeta(req),
          )
          return { id: row.id, replayed: false }
        }),
      )
    } catch (error) {
      const code = (error as { code?: string }).code
      if (code === '40001' || code === '23514')
        throw conflictError('تغيرت بيانات الاشتراك أو المقاعد؛ افتح المعاينة وراجع الإجراء من جديد')
      if (code === 'P0002') throw notFoundError('Service request')
      throw error
    }
  })
  return router
}
