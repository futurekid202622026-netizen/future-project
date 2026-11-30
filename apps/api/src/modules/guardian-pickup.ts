import { createHash, randomBytes } from 'node:crypto'
import { withTenant, type TenantTx } from '@fk/db'
import {
  STAFF_ROLES,
  uuidSchema,
  dateSchema,
  guardianCardIssueSchema,
  guardianCardResolveSchema,
  pickupDelegationSchema,
  pickupDelegationDecisionSchema,
  pickupHandoverSchema,
  pickupReasonSchema,
} from '@fk/shared'
import { Router } from 'express'
import { z } from 'zod'
import { getAuth, requireOperation, requireRole } from '../auth/middleware'
import { auditInTx, requestMeta } from '../auth/audit'
import { inputOf, conflictError, notFoundError } from '../http/kit'
import { validate } from '../http/validate'
import type { ModuleDeps } from './deps'
const child = z.object({ id: uuidSchema }),
  delegation = child.extend({ delegationId: uuidSchema }),
  search = z.object({ q: z.string().trim().max(100).optional() }).strict()
const run = async (tx: TenantTx, action: string, id: string | null, body: unknown = {}) =>
  (
    await tx.query<{ result: Record<string, unknown> }>(
      'SELECT app.pickup_workflow($1,$2,$3::jsonb) AS result',
      [action, id, JSON.stringify(body)],
    )
  ).rows[0]!.result
function mapError(error: unknown): never {
  const code = (error as { code?: string }).code
  if (code === '40001')
    throw conflictError('تغيرت مراجعة الاستلام أو التفويض؛ حدّث البيانات وراجعها من جديد')
  if (code === 'P0002') throw notFoundError('Pickup record')
  throw error
}
export function guardianPickupChildrenRouter({ db }: Pick<ModuleDeps, 'db'>, family = false) {
  const router = Router({ mergeParams: true })
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'private, no-store')
    next()
  })
  const get = { params: child }
  router.get('/guardians', validate(get), async (_req, res) => {
    try {
      res.json(
        await withTenant(
          db,
          getAuth(res).context,
          (tx) => run(tx, 'guardians', inputOf(res, get).params.id),
          { readOnly: true },
        ),
      )
    } catch (e) {
      mapError(e)
    }
  })
  const card = { params: child, query: guardianCardIssueSchema }
  router.get('/card', validate(card), async (_req, res) => {
    try {
      const { params: p, query: q } = inputOf(res, card)
      res.json(
        await withTenant(db, getAuth(res).context, (tx) => run(tx, 'card_status', p.id, q), {
          readOnly: true,
        }),
      )
    } catch (e) {
      mapError(e)
    }
  })
  const issue = { params: child, body: guardianCardIssueSchema }
  router.post('/card', validate(issue), async (req, res) => {
    const { params: p, body: b } = inputOf(res, issue),
      auth = getAuth(res),
      payload = `FKP1:${randomBytes(32).toString('base64url')}`
    try {
      const result = await withTenant(db, auth.context, async (tx) => {
        const data = await run(tx, 'card_issue', p.id, {
          ...b,
          tokenHash: createHash('sha256').update(payload).digest('hex'),
        })
        await auditInTx(
          tx,
          auth.context,
          {
            action: 'pickup.card_issue',
            entity: 'guardian_pickup_card',
            entityId: data.id as string,
            after: { studentId: p.id, guardianId: b.guardianId },
          },
          requestMeta(req),
        )
        return data
      })
      res.status(201).json({ ...result, payload })
    } catch (e) {
      mapError(e)
    }
  })
  const revokeCard = {
    params: child,
    body: guardianCardIssueSchema.extend({ reason: z.string().trim().min(1).max(1000) }).strict(),
  }
  router.post('/card/revoke', validate(revokeCard), async (req, res) => {
    const { params: p, body: b } = inputOf(res, revokeCard),
      auth = getAuth(res)
    try {
      res.json(
        await withTenant(db, auth.context, async (tx) => {
          const result = await run(tx, 'card_revoke', p.id, b)
          await auditInTx(
            tx,
            auth.context,
            {
              action: 'pickup.card_revoke',
              entity: 'guardian',
              entityId: b.guardianId,
              after: { studentId: p.id, reason: b.reason },
            },
            requestMeta(req),
          )
          return result
        }),
      )
    } catch (e) {
      mapError(e)
    }
  })
  router.get('/delegations', validate(get), async (_req, res) => {
    try {
      res.json(
        await withTenant(
          db,
          getAuth(res).context,
          async (tx) => ({
            ...(await run(tx, 'delegations', inputOf(res, get).params.id)),
            today: (await tx.query('SELECT app.organization_today()::text AS day')).rows[0]!.day,
          }),
          { readOnly: true },
        ),
      )
    } catch (e) {
      mapError(e)
    }
  })
  const create = {
    params: child,
    body: family
      ? pickupDelegationSchema
      : pickupDelegationSchema.safeExtend({ guardianId: uuidSchema }),
  }
  router.post('/delegations', validate(create), async (req, res) => {
    const { params: p, body: b } = inputOf(res, create),
      auth = getAuth(res)
    try {
      res.status(201).json(
        await withTenant(db, auth.context, async (tx) => {
          const result = await run(tx, 'delegate', p.id, b)
          await auditInTx(
            tx,
            auth.context,
            {
              action: 'pickup.delegation_requested',
              entity: 'student_pickup_delegation',
              entityId: result.id as string,
              after: { studentId: p.id, validFrom: b.validFrom, validUntil: b.validUntil },
            },
            requestMeta(req),
          )
          return result
        }),
      )
    } catch (e) {
      mapError(e)
    }
  })
  const revoke = { params: delegation, body: pickupReasonSchema }
  router.post('/delegations/:delegationId/revoke', validate(revoke), async (req, res) => {
    const { params: p, body: b } = inputOf(res, revoke),
      auth = getAuth(res)
    try {
      res.json(
        await withTenant(db, auth.context, async (tx) => {
          const result = await run(tx, 'revoke_delegation', p.id, {
            ...b,
            delegationId: p.delegationId,
          })
          await auditInTx(
            tx,
            auth.context,
            {
              action: 'pickup.delegation_revoked',
              entity: 'student_pickup_delegation',
              entityId: p.delegationId,
              after: { studentId: p.id },
            },
            requestMeta(req),
          )
          return result
        }),
      )
    } catch (e) {
      mapError(e)
    }
  })
  if (!family) {
    const decision = { params: delegation, body: pickupDelegationDecisionSchema }
    router.post(
      '/delegations/:delegationId/decision',
      requireOperation('attendance.pickup.approve'),
      validate(decision),
      async (req, res) => {
        const { params: p, body: b } = inputOf(res, decision),
          auth = getAuth(res)
        try {
          res.json(
            await withTenant(db, auth.context, async (tx) => {
              const result = await run(
                tx,
                b.decision === 'approve' ? 'approve_delegation' : 'reject_delegation',
                p.id,
                { ...b, delegationId: p.delegationId },
              )
              await auditInTx(
                tx,
                auth.context,
                {
                  action: `pickup.delegation_${b.decision}`,
                  entity: 'student_pickup_delegation',
                  entityId: p.delegationId,
                  after: { studentId: p.id },
                },
                requestMeta(req),
              )
              return result
            }),
          )
        } catch (e) {
          mapError(e)
        }
      },
    )
  }
  const receipt = { params: child, query: z.object({ date: dateSchema.optional() }).strict() }
  router.get('/receipt', validate(receipt), async (_req, res) => {
    const { params: p, query: q } = inputOf(res, receipt)
    try {
      res.json(
        await withTenant(db, getAuth(res).context, (tx) => run(tx, 'receipt', p.id, q), {
          readOnly: true,
        }),
      )
    } catch (e) {
      mapError(e)
    }
  })
  return router
}
export function guardianPickupRouter({ db }: Pick<ModuleDeps, 'db'>) {
  const router = Router()
  router.use(requireRole(...STAFF_ROLES), (_req, res, next) => {
    res.set('Cache-Control', 'private, no-store')
    next()
  })
  const directory = { query: search }
  router.get(
    '/children',
    requireOperation('attendance.pickup.cards'),
    validate(directory),
    async (_req, res) => {
      try {
        res.json(
          await withTenant(
            db,
            getAuth(res).context,
            (tx) => run(tx, 'directory', null, inputOf(res, directory).query),
            { readOnly: true },
          ),
        )
      } catch (e) {
        mapError(e)
      }
    },
  )
  router.get(
    '/requests',
    requireOperation('attendance.pickup.approve'),
    validate(directory),
    async (_req, res) => {
      try {
        res.json(
          await withTenant(
            db,
            getAuth(res).context,
            (tx) => run(tx, 'pending_delegations', null, inputOf(res, directory).query),
            { readOnly: true },
          ),
        )
      } catch (e) {
        mapError(e)
      }
    },
  )
  const resolve = { body: guardianCardResolveSchema }
  router.post(
    '/resolve-card',
    requireOperation('attendance.pickup'),
    validate(resolve),
    async (_req, res) => {
      try {
        res.json(
          await withTenant(
            db,
            getAuth(res).context,
            (tx) =>
              run(tx, 'card_resolve', null, {
                tokenHash: createHash('sha256')
                  .update(inputOf(res, resolve).body.code)
                  .digest('hex'),
              }),
            { readOnly: true },
          ),
        )
      } catch (e) {
        mapError(e)
      }
    },
  )
  const review = { params: child }
  router.get(
    '/children/:id/review',
    requireOperation('attendance.pickup'),
    validate(review),
    async (_req, res) => {
      try {
        res.json(
          await withTenant(
            db,
            getAuth(res).context,
            (tx) => run(tx, 'review', inputOf(res, review).params.id),
            { readOnly: true },
          ),
        )
      } catch (e) {
        mapError(e)
      }
    },
  )
  const handover = { params: child, body: pickupHandoverSchema }
  for (const operation of ['handover', 'correct-handover'] as const)
    router.post(
      `/children/:id/${operation}`,
      requireOperation('attendance.pickup'),
      ...(operation === 'correct-handover' ? [requireRole('super_admin')] : []),
      validate(handover),
      async (req, res) => {
        const { params: p, body: b } = inputOf(res, handover),
          auth = getAuth(res)
        try {
          res.json(
            await withTenant(db, auth.context, async (tx) => {
              const result = await run(
                tx,
                operation === 'handover' ? 'handover' : 'correct_handover',
                p.id,
                b,
              )
              await auditInTx(
                tx,
                auth.context,
                {
                  action: `pickup.${operation}`,
                  entity: 'student_pickup_handover',
                  entityId: result.id as string,
                  after: { studentId: p.id },
                },
                requestMeta(req),
              )
              return result
            }),
          )
        } catch (e) {
          mapError(e)
        }
      },
    )
  router.use('/children/:id', guardianPickupChildrenRouter({ db }))
  return router
}
