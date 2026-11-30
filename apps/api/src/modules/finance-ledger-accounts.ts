import { createHash } from 'node:crypto'
import { withTenant, type TenantTx } from '@fk/db'
import {
  ledgerAccountListQuerySchema,
  openServiceLedgerAccountSchema,
  cursorPageQuerySchema,
  uuidSchema,
  dateSchema,
  normalizeArabic,
  type FinanceLedgerAccount,
  type FinanceLedgerAccountInvoice,
  type FinanceLedgerAccountPayment,
  type FinanceLedgerAccountTotals,
} from '@fk/shared'
import { Router } from 'express'
import { z } from 'zod'
import {
  getAuth,
  requireAccess,
  requireRole,
  requireFinanceOperation,
  requireOperation,
} from '../auth/middleware'
import { auditInTx, requestMeta } from '../auth/audit'
import { validate } from '../http/validate'
import {
  conflictError,
  decodeCursor,
  encodeCursor,
  inputOf,
  oneOrNotFound,
  pageOf,
} from '../http/kit'
import type { ModuleDeps } from './deps'
const columns = `id,learner_id AS "learnerId",branch_id AS "branchId",branch_name AS "branchName",kind,service_id AS "serviceId",service_name AS "serviceName",learner_name AS "learnerName",currency,source_request_id AS "sourceRequestId",source_request_revision::text AS "sourceRequestRevision",reason,created_at AS "createdAt",created_by AS "createdBy"`
const HEAD = `SELECT ${columns} FROM finance_ledger_accounts WHERE id=$1`
const LIST = `SELECT ${columns} FROM finance_ledger_accounts WHERE ($1::uuid IS NULL OR branch_id=$1) AND ($2::text IS NULL OR kind=$2) AND ($3::uuid IS NULL OR service_id=$3) AND ($4::text IS NULL OR strpos(app.normalize_arabic(coalesce(learner_name,'')||' '||service_name),$4)>0 OR strpos(lower(id::text),$5)>0 OR strpos(lower('FA-'||right(replace(id::text,'-',''),12)),$5)>0) AND ($6::uuid IS NULL OR id<$6) ORDER BY id DESC LIMIT $7`
const EXISTING = `SELECT ${columns} FROM finance_ledger_accounts WHERE learner_id=$1 AND service_id=$2 AND branch_id=$3 AND currency=$4 AND kind='service'`
const INSERT = `INSERT INTO finance_ledger_accounts(organization_id,kind,source_request_id,source_request_revision,reason) VALUES($1,'service',$2,$3,$4) RETURNING ${columns}`
const INVOICES = `SELECT i.id,i.description,i.fee_type AS "feeType",i.due_on::text AS "dueOn",b.billed_minor AS "billedMinor",b.paid_minor AS "paidMinor",b.outstanding_minor AS "outstandingMinor",CASE WHEN b.outstanding_minor<=0 THEN 'paid' WHEN b.overdue THEN 'overdue' ELSE 'open' END AS status FROM invoice_ledger_accounts l JOIN invoices i ON i.id=l.invoice_id JOIN invoice_balances b ON b.invoice_id=i.id WHERE l.account_id=$1 AND i.reverses_invoice_id IS NULL AND ($2::date IS NULL OR (i.due_on,i.id)<($2::date,$3::uuid)) ORDER BY i.due_on DESC,i.id DESC LIMIT $4`
const PAYMENTS = `SELECT p.id,p.paid_at AS "paidAt",to_char(p.paid_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_time,p.amount_minor AS "amountMinor",p.method,p.reverses_payment_id AS "reversesPaymentId" FROM payment_ledger_accounts l JOIN payments p ON p.id=l.payment_id WHERE l.account_id=$1 AND ($2::timestamptz IS NULL OR (p.paid_at,p.id)<($2::timestamptz,$3::uuid)) ORDER BY p.paid_at DESC,p.id DESC LIMIT $4`
const TOTALS = `WITH invoice_ids AS MATERIALIZED(SELECT invoice_id FROM invoice_ledger_accounts WHERE account_id=$1),payment_ids AS MATERIALIZED(SELECT payment_id FROM payment_ledger_accounts WHERE account_id=$1),ib AS(SELECT coalesce(sum(b.billed_minor),0)::bigint AS "billedMinor",coalesce(sum(b.paid_minor),0)::bigint AS "paidMinor",coalesce(sum(greatest(b.outstanding_minor,0)),0)::bigint AS "outstandingMinor",count(*)::integer AS "invoiceCount" FROM invoice_balances b JOIN invoice_ids i ON i.invoice_id=b.invoice_id),pb AS(SELECT coalesce(sum(p.amount_minor),0)::bigint AS "receivedMinor",count(*)::integer AS "paymentCount" FROM payments p JOIN payment_ids i ON i.payment_id=p.id),ab AS(SELECT coalesce(sum(a.amount_minor),0)::bigint AS allocated FROM payment_allocations a JOIN payment_ids p ON p.payment_id=a.payment_id) SELECT ib.*,pb.*,(pb."receivedMinor"-ab.allocated)::bigint AS "unallocatedMinor" FROM ib CROSS JOIN pb CROSS JOIN ab`
const digest = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex')
async function account(tx: TenantTx, id: string) {
  return oneOrNotFound((await tx.query<FinanceLedgerAccount>(HEAD, [id])).rows, 'Financial account')
}
export function financeLedgerAccountsRouter({ db }: Pick<ModuleDeps, 'db'>) {
  const router = Router()
  router.use(
    requireRole('super_admin', 'branch_manager', 'accountant', 'custom_staff'),
    requireAccess('payments', 'read'),
  )
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'private, no-store')
    next()
  })
  const list = { query: ledgerAccountListQuerySchema }
  router.get('/', validate(list), async (_req, res) => {
    const { query } = inputOf(res, list),
      auth = getAuth(res),
      filter = digest([
        auth.context.orgId,
        auth.user.id,
        query.branchId ?? null,
        query.kind ?? null,
        query.serviceId ?? null,
        query.q ?? null,
      ])
    const cursor = decodeCursor(query.cursor, z.object({ id: uuidSchema, filter: z.string() }))
    if (cursor && cursor.filter !== filter)
      throw conflictError('List filters changed; start from the first page')
    const rows = await withTenant(
      db,
      auth.context,
      async (tx) =>
        (
          await tx.query<FinanceLedgerAccount>(LIST, [
            query.branchId ?? null,
            query.kind ?? null,
            query.serviceId ?? null,
            query.q ? normalizeArabic(query.q) : null,
            query.q?.toLowerCase() ?? null,
            cursor?.id ?? null,
            query.limit + 1,
          ])
        ).rows,
      { readOnly: true },
    )
    const { items, more } = pageOf(rows, query.limit)
    res.json({ items, nextCursor: more ? encodeCursor({ id: items.at(-1)!.id, filter }) : null })
  })
  const open = { body: openServiceLedgerAccountSchema }
  router.post(
    '/from-request',
    requireRole('super_admin'),
    requireOperation('learners.read'),
    requireOperation('services.read'),
    requireFinanceOperation('finance.issue'),
    validate(open),
    async (req, res) => {
      const { body } = inputOf(res, open),
        auth = getAuth(res)
      let replayed = false
      const result = await withTenant(db, auth.context, async (tx) => {
        await tx.query(
          "SELECT pg_advisory_xact_lock(hashtextextended('service-request:'||$1::uuid::text,0))",
          [body.requestId],
        )
        const request = oneOrNotFound(
          (
            await tx.query<{
              learner_id: string
              service_id: string
              branch_id: string
              revision: string
              currency: string | null
              offer_version_id: string | null
              current: boolean
            }>(
              `SELECT r.learner_id,r.service_id,r.branch_id,v.revision::text,v.agreement->>'currency' AS currency,v.offer_version_id,app.service_offer_current(v.offer_version_id) AS current FROM service_registration_requests r JOIN LATERAL(SELECT revision,agreement,offer_version_id FROM service_registration_request_versions WHERE request_id=r.id ORDER BY revision DESC LIMIT 1)v ON true WHERE r.id=$1`,
              [body.requestId],
            )
          ).rows,
          'Service request',
        )
        if (request.revision !== body.expectedRevision)
          throw conflictError('Service request draft changed; reload before saving')
        if (!request.current || !request.currency)
          throw conflictError('Choose a current approved plan before opening the service account')
        await tx.query(
          "SELECT pg_advisory_xact_lock(hashtextextended('service-ledger-account:'||$1::uuid::text||':'||$2::uuid::text||':'||$3::uuid::text||':'||$4,0))",
          [request.learner_id, request.service_id, request.branch_id, request.currency],
        )
        const previous = (
          await tx.query<FinanceLedgerAccount>(EXISTING, [
            request.learner_id,
            request.service_id,
            request.branch_id,
            request.currency,
          ])
        ).rows[0]
        if (previous) {
          replayed = true
          return previous
        }
        const created = oneOrNotFound(
          (
            await tx.query<FinanceLedgerAccount>(INSERT, [
              auth.context.orgId,
              body.requestId,
              body.expectedRevision,
              body.reason,
            ])
          ).rows,
          'Financial account',
        )
        await auditInTx(
          tx,
          auth.context,
          {
            action: 'finance_account.open',
            entity: 'finance_ledger_account',
            entityId: created.id,
            branchId: created.branchId,
            after: {
              learnerId: created.learnerId,
              serviceId: created.serviceId,
              requestId: body.requestId,
              requestRevision: body.expectedRevision,
              reason: body.reason,
            },
          },
          requestMeta(req),
        )
        return created
      })
      res.status(replayed ? 200 : 201).json({ account: result, replayed })
    },
  )
  const read = {
    params: z.object({ id: uuidSchema }),
    query: z
      .object({
        limit: cursorPageQuerySchema.shape.limit.default(20),
        invoiceCursor: cursorPageQuerySchema.shape.cursor,
        paymentCursor: cursorPageQuerySchema.shape.cursor,
      })
      .strict(),
  }
  router.get('/:id', validate(read), async (_req, res) => {
    const { params: p, query } = inputOf(res, read),
      auth = getAuth(res),
      filter = digest([auth.context.orgId, auth.user.id, p.id])
    const ic = decodeCursor(
        query.invoiceCursor,
        z.object({ d: dateSchema, id: uuidSchema, filter: z.string() }),
      ),
      pc = decodeCursor(
        query.paymentCursor,
        z.object({
          t: z.string().regex(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/),
          id: uuidSchema,
          filter: z.string(),
        }),
      )
    if ((ic && ic.filter !== filter) || (pc && pc.filter !== filter))
      throw conflictError('List filters changed; start from the first page')
    res.json(
      await withTenant(
        db,
        auth.context,
        async (tx) => {
          const head = await account(tx, p.id)
          const invoices = (
            await tx.query<FinanceLedgerAccountInvoice>(INVOICES, [
              head.id,
              ic?.d ?? null,
              ic?.id ?? null,
              query.limit + 1,
            ])
          ).rows
          const payments = (
            await tx.query<FinanceLedgerAccountPayment & { cursor_time: string }>(PAYMENTS, [
              head.id,
              pc?.t ?? null,
              pc?.id ?? null,
              query.limit + 1,
            ])
          ).rows
          const ip = pageOf(invoices, query.limit),
            pp = pageOf(payments, query.limit)
          const totals = oneOrNotFound(
            (await tx.query<FinanceLedgerAccountTotals>(TOTALS, [head.id])).rows,
            'Financial totals',
          )
          return {
            account: head,
            totals,
            invoices: ip.items,
            payments: pp.items.map(({ cursor_time: _, ...p }) => p),
            nextInvoiceCursor: ip.more
              ? encodeCursor({ d: ip.items.at(-1)!.dueOn, id: ip.items.at(-1)!.id, filter })
              : null,
            nextPaymentCursor: pp.more
              ? encodeCursor({ t: pp.items.at(-1)!.cursor_time, id: pp.items.at(-1)!.id, filter })
              : null,
          }
        },
        { readOnly: true },
      ),
    )
  })
  return router
}
