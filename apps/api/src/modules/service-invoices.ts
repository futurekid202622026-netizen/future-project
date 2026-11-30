import { withTenant, type TenantTx } from '@fk/db'
import {
  issueServiceInvoicesSchema,
  serviceAgreementDraftGaps,
  type ServiceAgreementDraft,
  type ServiceInvoiceIssue,
} from '@fk/shared'
import { Router } from 'express'
import { auditInTx, requestMeta } from '../auth/audit'
import {
  getAuth,
  requireRole,
  requireAccess,
  requireOperation,
  requireFinanceOperation,
} from '../auth/middleware'
import { validate } from '../http/validate'
import { inputOf, oneOrNotFound, conflictError } from '../http/kit'
import type { ModuleDeps } from './deps'

const ISSUE = `SELECT id,request_id AS "requestId",request_revision::text AS "requestRevision",account_id AS "accountId",due_on::text AS "dueOn",reason FROM service_invoice_issues WHERE request_id=$1`
const LINES = `SELECT i.id,i.description,i.amount_minor AS "amountMinor",i.due_on::text AS "dueOn",i.issued_on::text AS "issuedOn",b.billed_minor AS "billedMinor",b.paid_minor AS "paidMinor",b.outstanding_minor AS "outstandingMinor" FROM invoices i JOIN invoice_balances b ON b.invoice_id=i.id WHERE i.service_issue_id=$1 AND i.reverses_invoice_id IS NULL ORDER BY i.service_line`
const REQUEST = `SELECT r.learner_id,r.service_id,r.branch_id,r.service_name,v.revision::text,v.agreement,v.offer_version_id,app.service_offer_current(v.offer_version_id) AS current FROM service_registration_requests r JOIN LATERAL(SELECT revision,agreement,offer_version_id FROM service_registration_request_versions WHERE request_id=r.id ORDER BY revision DESC LIMIT 1)v ON true WHERE r.id=$1`
const INSERT_LINE = `INSERT INTO invoices(organization_id,branch_id,student_id,fee_type,description,amount_minor,currency,issued_on,due_on,service_issue_id,service_line,service_account_id) VALUES($1,$2,NULL,'other',$3,$4,$5,app.organization_today(),$6,$7,$8,$9)`

export async function serviceInvoiceIssue(
  tx: TenantTx,
  requestId: string,
): Promise<ServiceInvoiceIssue | null> {
  const head = (
    await tx.query<
      Omit<
        ServiceInvoiceIssue,
        'invoices' | 'issuedOn' | 'totalMinor' | 'paidMinor' | 'outstandingMinor'
      >
    >(ISSUE, [requestId])
  ).rows[0]
  if (!head) return null
  const lines = (
    await tx.query<ServiceInvoiceIssue['invoices'][number] & { issuedOn: string }>(LINES, [head.id])
  ).rows
  return {
    ...head,
    issuedOn: lines[0]?.issuedOn ?? '',
    invoices: lines.map(({ issuedOn: _, ...line }) => line),
    totalMinor: lines.reduce((n, i) => n + i.billedMinor, 0),
    paidMinor: lines.reduce((n, i) => n + i.paidMinor, 0),
    outstandingMinor: lines.reduce((n, i) => n + i.outstandingMinor, 0),
  }
}

export function serviceInvoicesRouter({ db }: Pick<ModuleDeps, 'db'>) {
  const router = Router()
  router.use(
    requireRole('super_admin'),
    requireAccess('payments', 'read'),
    requireOperation('learners.read'),
    requireOperation('services.read'),
    requireFinanceOperation('finance.issue'),
  )
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'private, no-store')
    next()
  })
  const schema = { body: issueServiceInvoicesSchema }
  router.post('/from-request', validate(schema), async (req, res) => {
    const { body } = inputOf(res, schema),
      auth = getAuth(res)
    let replayed = false
    const issue = await withTenant(db, auth.context, async (tx) => {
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
            service_name: string
            revision: string
            agreement: ServiceAgreementDraft
            current: boolean
          }>(REQUEST, [body.requestId])
        ).rows,
        'Service request',
      )
      const previous = await serviceInvoiceIssue(tx, body.requestId)
      if (previous) {
        if (
          previous.requestRevision !== body.expectedRevision ||
          previous.dueOn !== body.dueOn ||
          previous.reason !== body.reason
        )
          throw conflictError('Service request already invoiced; open its financial account')
        replayed = true
        return previous
      }
      if (request.revision !== body.expectedRevision)
        throw conflictError('Service request draft changed; reload before saving')
      const agreement = request.agreement
      if (!request.current || serviceAgreementDraftGaps(agreement).length)
        throw conflictError(
          'Choose a current approved complete plan before issuing service invoices',
        )
      if (agreement.billingModel !== 'fixed_total' || !agreement.amountMinor)
        throw conflictError('Service invoicing currently requires a positive fixed total agreement')
      const today = (
        await tx.query<{ today: string }>('SELECT app.organization_today()::text AS today')
      ).rows[0]!.today
      if (
        (agreement.paymentMode === 'full' && (!body.dueOn || body.dueOn < today)) ||
        (agreement.paymentMode === 'installments' &&
          (body.dueOn !== null || agreement.installments.some((i) => !i.dueOn || i.dueOn < today)))
      )
        throw conflictError(
          'Service invoice due dates must be today or later and match the agreement',
        )
      await tx.query(
        "SELECT pg_advisory_xact_lock(hashtextextended('service-ledger-account:'||$1::uuid::text||':'||$2::uuid::text||':'||$3::uuid::text||':'||$4,0))",
        [request.learner_id, request.service_id, request.branch_id, agreement.currency],
      )
      let account = (
        await tx.query<{ id: string }>(
          "SELECT id FROM finance_ledger_accounts WHERE kind='service' AND learner_id=$1 AND service_id=$2 AND branch_id=$3 AND currency=$4",
          [request.learner_id, request.service_id, request.branch_id, agreement.currency],
        )
      ).rows[0]
      if (!account) {
        account = oneOrNotFound(
          (
            await tx.query<{ id: string }>(
              "INSERT INTO finance_ledger_accounts(organization_id,kind,source_request_id,source_request_revision,reason) VALUES($1,'service',$2,$3,$4) RETURNING id",
              [auth.context.orgId, body.requestId, body.expectedRevision, body.reason],
            )
          ).rows,
        )
        await auditInTx(
          tx,
          auth.context,
          {
            action: 'finance_account.open',
            entity: 'finance_ledger_account',
            entityId: account.id,
            branchId: request.branch_id,
            after: {
              requestId: body.requestId,
              requestRevision: body.expectedRevision,
              reason: body.reason,
            },
          },
          requestMeta(req),
        )
      }
      const head = oneOrNotFound(
        (
          await tx.query<{ id: string }>(
            `INSERT INTO service_invoice_issues(organization_id,request_id,request_revision,account_id,due_on,reason) VALUES($1,$2,$3,$4,$5,$6) RETURNING id`,
            [
              auth.context.orgId,
              body.requestId,
              body.expectedRevision,
              account.id,
              body.dueOn,
              body.reason,
            ],
          )
        ).rows,
      )
      const lines =
        agreement.paymentMode === 'full'
          ? [{ dueOn: body.dueOn!, amountMinor: agreement.amountMinor }]
          : agreement.installments
      for (const [index, line] of lines.entries())
        await tx.query(INSERT_LINE, [
          auth.context.orgId,
          request.branch_id,
          request.service_name,
          line.amountMinor,
          agreement.currency,
          line.dueOn,
          head.id,
          index + 1,
          account.id,
        ])
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'service_invoices.issue',
          entity: 'service_invoice_issue',
          entityId: head.id,
          branchId: request.branch_id,
          after: {
            requestId: body.requestId,
            requestRevision: body.expectedRevision,
            accountId: account.id,
            invoiceCount: lines.length,
            amountMinor: agreement.amountMinor,
            currency: agreement.currency,
            reason: body.reason,
          },
        },
        requestMeta(req),
      )
      return (await serviceInvoiceIssue(tx, body.requestId))!
    })
    res.status(replayed ? 200 : 201).json({ issue, replayed })
  })
  return router
}
