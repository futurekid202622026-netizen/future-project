import { withTenant, type TenantTx } from '@fk/db'
import {
  dateSchema,
  generatePayrollSchema,
  idParamsSchema,
  payoutSchema,
  payrollAdjustmentParamsSchema,
  payrollAdjustmentSchema,
  payrollListQuerySchema,
  payrollPayoutParamsSchema,
  reversalSchema,
  updatePayrollSchema,
  uuidSchema,
} from '@fk/shared'
import { Router } from 'express'
import { z } from 'zod'
import { auditInTx, requestMeta } from '../auth/audit'
import { assertBranchAccess, getAuth, requireAccess, requireRole } from '../auth/middleware'
import {
  conflictError,
  decodeCursor,
  encodeCursor,
  inputOf,
  invalidError,
  notFoundError,
  oneOrNotFound,
  orNull,
  pageOf,
} from '../http/kit'
import { validate } from '../http/validate'
import type { ModuleDeps } from './deps'
import { idempotentCommand, operationKey } from '../http/idempotency'

/** One day of salary is 1/30 of the base for each day of absence (rule carried over from the legacy platform). */
const COLUMNS = `r.id, r.user_id AS "userId", u.name AS "userName", r.branch_id AS "branchId", r.month, r.status,
  r.base_salary_minor AS "baseSalaryMinor", r.absence_days AS "absenceDays",
  r.deductions_minor AS "absenceDeductionMinor", r.currency, r.notes, r.finalized_at AS "finalizedAt",
  st.net_minor AS "netMinor", st.paid_minor AS "paidMinor"`

const FROM = `FROM payroll_records r
  JOIN users u ON u.id = r.user_id
  JOIN payroll_statements st ON st.record_id = r.id`

const SELECT_ONE = `SELECT ${COLUMNS} ${FROM} WHERE r.id = $1`
const SELECT_LIST = `SELECT ${COLUMNS} ${FROM}
 WHERE ($1::date IS NULL OR r.month = $1)
   AND ($2::uuid IS NULL OR r.branch_id = $2)
   AND ($3::text IS NULL OR r.status = $3)
   AND ($4::uuid IS NULL OR r.user_id = $4)
   AND ($5::date IS NULL OR (r.month, r.id) < ($5::date, $6::uuid))
   AND (NOT $8::boolean OR r.status = 'draft' OR st.paid_minor < st.net_minor)
 ORDER BY r.month DESC, r.id DESC
 LIMIT $7`

const GENERATE = `INSERT INTO payroll_records
    (organization_id, branch_id, user_id, month, base_salary_minor, absence_days, deductions_minor, currency)
SELECT $1, $2, u.id, $3::date, sp.base_salary_minor, absent.days,
       round(sp.base_salary_minor::numeric * absent.days / 30)::bigint, sp.currency
  FROM users u
  JOIN user_branches ub ON ub.user_id = u.id AND ub.branch_id = $2
  JOIN staff_profiles sp ON sp.user_id = u.id
  CROSS JOIN LATERAL (
    SELECT count(*)::numeric AS days FROM staff_attendance a
     WHERE a.user_id = u.id AND a.status = 'absent'
       AND a.date >= $3::date AND a.date < ($3::date + interval '1 month')) absent
 WHERE u.role IN ('teacher', 'accountant', 'custom_staff') AND u.status = 'active' AND u.deleted_at IS NULL
ON CONFLICT (organization_id, user_id, month) DO UPDATE SET
  base_salary_minor = EXCLUDED.base_salary_minor, absence_days = EXCLUDED.absence_days,
  deductions_minor = EXCLUDED.deductions_minor
WHERE payroll_records.status = 'draft' AND payroll_records.branch_id = EXCLUDED.branch_id`

const cursorSchema = z.object({ m: dateSchema, id: uuidSchema })

const list = { query: payrollListQuerySchema }
const generate = { body: generatePayrollSchema }
const one = { params: idParamsSchema }
const update = { params: idParamsSchema, body: updatePayrollSchema }
const adjust = { params: idParamsSchema, body: payrollAdjustmentSchema }
const removeAdjustment = { params: payrollAdjustmentParamsSchema }
const payout = { params: idParamsSchema, body: payoutSchema }
const reversePayout = { params: payrollPayoutParamsSchema, body: reversalSchema }

export function payrollRouter({ db }: ModuleDeps): Router {
  const router = Router()
  const read = requireAccess('payroll', 'read')
  const write = requireAccess('payroll', 'write')

  async function detail(tx: TenantTx, id: string) {
    const record = oneOrNotFound((await tx.query(SELECT_ONE, [id])).rows, 'Payroll record')
    const adjustments = (
      await tx.query(
        `SELECT id, type, amount_minor AS "amountMinor", note, created_at AS "createdAt"
           FROM payroll_adjustments WHERE record_id = $1 ORDER BY created_at, id`,
        [id],
      )
    ).rows
    const payouts = (
      await tx.query(
        `SELECT p.id, p.amount_minor AS "amountMinor", p.paid_at AS "paidAt", p.method, p.note,
                p.reverses_payout_id AS "reversesPayoutId",
                coalesce((SELECT sum(-x.amount_minor) FROM payroll_payouts x WHERE x.reverses_payout_id = p.id), 0)::bigint AS "reversedMinor"
           FROM payroll_payouts p WHERE p.record_id = $1 ORDER BY p.paid_at, p.id`,
        [id],
      )
    ).rows
    return { ...record, adjustments, payouts }
  }

  // A staff member reads their own statements (any role; row-level security limits it to themselves).
  router.get(
    '/mine',
    requireRole('super_admin', 'branch_manager', 'teacher', 'accountant', 'custom_staff'),
    validate(list),
    async (_req, res) => {
      const { query } = inputOf(res, list)
      const auth = getAuth(res)
      const cursor = decodeCursor(query.cursor, cursorSchema)
      const rows = await withTenant(
        db,
        auth.context,
        async (tx) =>
          (
            await tx.query<{ month: string; id: string }>(SELECT_LIST, [
              orNull(query.month),
              null,
              orNull(query.status),
              auth.user.id,
              cursor?.m ?? null,
              cursor?.id ?? null,
              query.limit + 1,
              query.pending ?? false,
            ])
          ).rows,
      )
      const { items, more } = pageOf(rows, query.limit)
      const last = items[items.length - 1]
      res.json({
        items,
        nextCursor: more && last ? encodeCursor({ m: last.month, id: last.id }) : null,
      })
    },
  )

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
            orNull(query.month),
            orNull(query.branchId),
            orNull(query.status),
            orNull(query.userId),
            cursor?.m ?? null,
            cursor?.id ?? null,
            query.limit + 1,
            query.pending ?? false,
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
    res.json(await withTenant(db, context, (tx) => detail(tx, params.id)))
  })

  // Prepares (or refreshes, while still a draft) the month for a branch's teachers and accountants.
  router.post('/generate', write, validate(generate), async (req, res) => {
    const { body } = inputOf(res, generate)
    const auth = getAuth(res)
    assertBranchAccess(auth, body.branchId)
    const result = await withTenant(db, auth.context, async (tx) => {
      const affected = await tx.query(GENERATE, [auth.context.orgId, body.branchId, body.month])
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'payroll.generate',
          entity: 'branch',
          entityId: body.branchId,
          branchId: body.branchId,
          after: { month: body.month, records: affected.rowCount ?? 0 },
        },
        requestMeta(req),
      )
      const items = (
        await tx.query(SELECT_LIST, [body.month, body.branchId, null, null, null, null, 500, false])
      ).rows
      return { month: body.month, items }
    })
    res.json(result)
  })

  router.patch('/:id', write, validate(update), async (req, res) => {
    const { params, body } = inputOf(res, update)
    const auth = getAuth(res)
    const result = await withTenant(db, auth.context, async (tx) => {
      const before = oneOrNotFound(
        (await tx.query<{ branchId: string; status: string }>(SELECT_ONE, [params.id])).rows,
        'Payroll record',
      )
      if (before.status === 'finalized') throw conflictError('A finalized month cannot be changed')
      await tx.query(
        `UPDATE payroll_records r SET
           notes = CASE WHEN $2::jsonb ? 'notes' THEN $2::jsonb->>'notes' ELSE r.notes END,
           absence_days = CASE WHEN $2::jsonb ? 'absenceDays' THEN ($2::jsonb->>'absenceDays')::numeric ELSE r.absence_days END,
           deductions_minor = CASE WHEN $2::jsonb ? 'absenceDays'
             THEN round(r.base_salary_minor::numeric * ($2::jsonb->>'absenceDays')::numeric / 30)::bigint
             ELSE r.deductions_minor END
         WHERE r.id = $1`,
        [params.id, JSON.stringify(body)],
      )
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'payroll.update',
          entity: 'payroll',
          entityId: params.id,
          branchId: before.branchId,
          after: body,
        },
        requestMeta(req),
      )
      return detail(tx, params.id)
    })
    res.json(result)
  })

  router.post('/:id/adjustments', write, validate(adjust), async (req, res) => {
    const { params, body } = inputOf(res, adjust)
    const auth = getAuth(res)
    const key = operationKey(req)
    const result = await withTenant(db, auth.context, (tx) =>
      idempotentCommand(tx, auth.context, `payroll.adjust:${params.id}`, key, body, async () => {
        const record = oneOrNotFound(
          (await tx.query<{ branchId: string }>(SELECT_ONE, [params.id])).rows,
          'Payroll record',
        )
        await tx.query(
          `INSERT INTO payroll_adjustments (organization_id, record_id, type, amount_minor, note)
         VALUES ($1, $2, $3, $4, $5)`,
          [auth.context.orgId, params.id, body.type, body.amountMinor, body.note],
        )
        await auditInTx(
          tx,
          auth.context,
          {
            action: 'payroll.adjust',
            entity: 'payroll',
            entityId: params.id,
            branchId: record.branchId,
            after: { type: body.type, amountMinor: body.amountMinor },
          },
          requestMeta(req),
        )
        return detail(tx, params.id)
      }),
    )
    res.status(201).json(result)
  })

  router.delete(
    '/:id/adjustments/:adjustmentId',
    write,
    validate(removeAdjustment),
    async (req, res) => {
      const { params } = inputOf(res, removeAdjustment)
      const auth = getAuth(res)
      const result = await withTenant(db, auth.context, async (tx) => {
        const record = oneOrNotFound(
          (await tx.query<{ branchId: string }>(SELECT_ONE, [params.id])).rows,
          'Payroll record',
        )
        const removed = await tx.query(
          'DELETE FROM payroll_adjustments WHERE id = $1 AND record_id = $2',
          [params.adjustmentId, params.id],
        )
        if (removed.rowCount === 0) throw notFoundError('Adjustment')
        await auditInTx(
          tx,
          auth.context,
          {
            action: 'payroll.adjust_remove',
            entity: 'payroll',
            entityId: params.id,
            branchId: record.branchId,
            after: { adjustmentId: params.adjustmentId },
          },
          requestMeta(req),
        )
        return detail(tx, params.id)
      })
      res.json(result)
    },
  )

  // Finalizing freezes the month; only then can salary be paid out.
  router.post('/:id/finalize', write, validate(one), async (req, res) => {
    const { params } = inputOf(res, one)
    const auth = getAuth(res)
    const result = await withTenant(db, auth.context, async (tx) => {
      const record = oneOrNotFound(
        (
          await tx.query<{ branchId: string; status: string; netMinor: number }>(SELECT_ONE, [
            params.id,
          ])
        ).rows,
        'Payroll record',
      )
      if (record.status === 'finalized') throw conflictError('This month is already finalized')
      if (record.netMinor < 0) throw invalidError('The deductions are larger than the salary')
      await tx.query(
        `UPDATE payroll_records SET status = 'finalized', finalized_at = now() WHERE id = $1 AND status = 'draft'`,
        [params.id],
      )
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'payroll.finalize',
          entity: 'payroll',
          entityId: params.id,
          branchId: record.branchId,
          after: { netMinor: record.netMinor },
        },
        requestMeta(req),
      )
      return detail(tx, params.id)
    })
    res.json(result)
  })

  router.post('/:id/payouts', write, validate(payout), async (req, res) => {
    const { params, body } = inputOf(res, payout)
    const auth = getAuth(res)
    const key = operationKey(req)
    const result = await withTenant(db, auth.context, (tx) =>
      idempotentCommand(tx, auth.context, `payroll.payout:${params.id}`, key, body, async () => {
        const record = oneOrNotFound(
          (await tx.query<{ branchId: string }>(SELECT_ONE, [params.id])).rows,
          'Payroll record',
        )
        await tx.query(
          `INSERT INTO payroll_payouts (organization_id, record_id, amount_minor, method, note)
         VALUES ($1, $2, $3, $4, $5)`,
          [auth.context.orgId, params.id, body.amountMinor, body.method, body.note],
        )
        await auditInTx(
          tx,
          auth.context,
          {
            action: 'payroll.payout',
            entity: 'payroll',
            entityId: params.id,
            branchId: record.branchId,
            after: { amountMinor: body.amountMinor, method: body.method },
          },
          requestMeta(req),
        )
        return detail(tx, params.id)
      }),
    )
    res.status(201).json(result)
  })

  router.post(
    '/:id/payouts/:payoutId/reverse',
    write,
    validate(reversePayout),
    async (req, res) => {
      const { params, body } = inputOf(res, reversePayout)
      const auth = getAuth(res)
      const result = await withTenant(db, auth.context, async (tx) => {
        const record = oneOrNotFound(
          (await tx.query<{ branchId: string }>(SELECT_ONE, [params.id])).rows,
          'Payroll record',
        )
        const original = oneOrNotFound(
          (
            await tx.query<{ amountMinor: number; reversedMinor: number; reverses: string | null }>(
              `SELECT p.amount_minor AS "amountMinor", p.reverses_payout_id AS reverses,
                    coalesce((SELECT sum(-x.amount_minor) FROM payroll_payouts x WHERE x.reverses_payout_id = p.id), 0)::bigint AS "reversedMinor"
               FROM payroll_payouts p WHERE p.id = $1 AND p.record_id = $2`,
              [params.payoutId, params.id],
            )
          ).rows,
          'Payout',
        )
        if (original.reverses) throw conflictError('A reversal cannot itself be reversed')
        const remaining = original.amountMinor - original.reversedMinor
        const amount = body.amountMinor ?? remaining
        if (remaining <= 0) throw conflictError('This payout has already been reversed')
        if (amount > remaining)
          throw conflictError('The reversal exceeds what is left of this payout')
        await tx.query(
          `INSERT INTO payroll_payouts (organization_id, record_id, amount_minor, method, note, reverses_payout_id)
         SELECT organization_id, record_id, $2, method, $3, id FROM payroll_payouts WHERE id = $1`,
          [params.payoutId, -amount, `Reversal: ${body.reason}`],
        )
        await auditInTx(
          tx,
          auth.context,
          {
            action: 'payroll.payout_reverse',
            entity: 'payroll',
            entityId: params.id,
            branchId: record.branchId,
            after: { payoutId: params.payoutId, amountMinor: amount, reason: body.reason },
          },
          requestMeta(req),
        )
        return detail(tx, params.id)
      })
      res.status(201).json(result)
    },
  )

  return router
}
