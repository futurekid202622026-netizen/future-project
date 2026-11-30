import { withTenant, type TenantTx } from '@fk/db'
import {
  issueServiceMonthlyInvoicesSchema,
  monthlyInvoicePreviewQuerySchema,
  serviceAgreementDraftGaps,
  type ServiceAgreementDraft,
  type ServiceMonthlyBilling,
  type ServiceMonthlyInvoicePeriod,
  type ServiceMonthlyPeriodCalculation,
  type ServiceOfferSnapshot,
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

const HEAD = `SELECT id AS "agreementId",request_revision::text AS "requestRevision",account_id AS "accountId" FROM service_monthly_agreements WHERE request_id=$1`
const PERIOD_COLUMNS = `p.id,p.period_index AS "periodIndex",p.canonical_start::text AS "canonicalStart",p.canonical_end::text AS "canonicalEnd",p.starts_on::text AS "startsOn",p.ends_on::text AS "endsOn",p.amount_minor AS "amountMinor",p.due_on::text AS "dueOn",i.id AS "invoiceId",b.billed_minor AS "billedMinor",b.paid_minor AS "paidMinor",b.outstanding_minor AS "outstandingMinor"`
const PERIODS = `SELECT ${PERIOD_COLUMNS} FROM service_monthly_invoice_periods p JOIN invoices i ON i.organization_id=p.organization_id AND i.service_monthly_period_id=p.id AND i.reverses_invoice_id IS NULL JOIN invoice_balances b ON b.invoice_id=i.id WHERE p.agreement_id=$1 ORDER BY p.period_index DESC LIMIT 12`
const PERIOD = `SELECT ${PERIOD_COLUMNS},p.reason FROM service_monthly_invoice_periods p JOIN invoices i ON i.organization_id=p.organization_id AND i.service_monthly_period_id=p.id AND i.reverses_invoice_id IS NULL JOIN invoice_balances b ON b.invoice_id=i.id WHERE p.agreement_id=$1 AND p.period_index=$2`
const TOTALS = `SELECT count(*)::integer AS "periodCount",coalesce(max(p.period_index)+1,0)::integer AS "nextPeriodIndex",coalesce(sum(b.billed_minor),0)::bigint AS "totalMinor",coalesce(sum(b.paid_minor),0)::bigint AS "paidMinor",coalesce(sum(b.outstanding_minor),0)::bigint AS "outstandingMinor",(array_agg(i.id ORDER BY p.period_index))[1] AS "firstInvoiceId" FROM service_monthly_invoice_periods p JOIN invoices i ON i.organization_id=p.organization_id AND i.service_monthly_period_id=p.id AND i.reverses_invoice_id IS NULL JOIN invoice_balances b ON b.invoice_id=i.id WHERE p.agreement_id=$1`
const REQUEST = `SELECT r.learner_id,r.service_id,r.branch_id,r.service_name,v.revision::text,v.agreement,v.starts_on::text AS "startsOn",v.ends_on::text AS "endsOn",v.offer_snapshot AS "offerSnapshot",app.service_offer_current(v.offer_version_id) AS current,EXISTS(SELECT 1 FROM education_services s JOIN service_groups g ON g.organization_id=s.organization_id AND g.service_id=s.id JOIN branches b ON b.organization_id=g.organization_id AND b.id=g.branch_id WHERE s.id=r.service_id AND g.id=app.service_request_operational_group(r.id,v.revision) AND b.id=r.branch_id AND s.status='active' AND g.status='active' AND b.status='active' AND b.deleted_at IS NULL) AS active FROM service_registration_requests r JOIN LATERAL(SELECT revision,agreement,group_id,offer_version_id,starts_on,ends_on,offer_snapshot FROM service_registration_request_versions WHERE request_id=r.id ORDER BY revision DESC LIMIT 1)v ON true LEFT JOIN service_group_assignments a ON a.organization_id=r.organization_id AND a.request_id=r.id WHERE r.id=$1`
const INSERT_INVOICE = `INSERT INTO invoices(organization_id,branch_id,student_id,fee_type,description,amount_minor,currency,issued_on,due_on,service_monthly_period_id,service_account_id) VALUES($1,$2,NULL,'other',$3,$4,$5,app.organization_today(),$6,$7,$8)`
type Head = Pick<ServiceMonthlyBilling, 'agreementId' | 'requestRevision' | 'accountId'>
type RequestRow = {
  learner_id: string
  service_id: string
  branch_id: string
  service_name: string
  revision: string
  agreement: ServiceAgreementDraft
  current: boolean
  active: boolean
  startsOn: string | null
  endsOn: string | null
  offerSnapshot: ServiceOfferSnapshot | null
}

export async function serviceMonthlyBilling(
  tx: TenantTx,
  requestId: string,
): Promise<ServiceMonthlyBilling | null> {
  const head = (await tx.query<Head>(HEAD, [requestId])).rows[0]
  if (!head) return null
  const periods = (await tx.query<ServiceMonthlyInvoicePeriod>(PERIODS, [head.agreementId])).rows
  const totals = oneOrNotFound(
    (
      await tx.query<Omit<ServiceMonthlyBilling, keyof Head | 'periods'>>(TOTALS, [
        head.agreementId,
      ])
    ).rows,
    'Monthly billing totals',
  )
  return { ...head, periods, ...totals }
}
async function monthlyRequest(tx: TenantTx, requestId: string, revision: string) {
  const request = oneOrNotFound(
    (await tx.query<RequestRow>(REQUEST, [requestId])).rows,
    'Service request',
  )
  if (request.revision !== revision)
    throw conflictError('Service request draft changed; reload before saving')
  if (
    request.agreement.billingModel !== 'monthly' ||
    request.agreement.paymentMode !== 'full' ||
    !request.agreement.amountMinor ||
    serviceAgreementDraftGaps(request.agreement).length
  )
    throw conflictError('Complete an approved positive monthly agreement before billing')
  return request
}
async function calculation(tx: TenantTx, requestId: string, revision: string, index: number) {
  return oneOrNotFound(
    (
      await tx.query<{ period: ServiceMonthlyPeriodCalculation }>(
        `SELECT app.service_monthly_period($1,$2::bigint,$3::integer) AS period`,
        [requestId, revision, index],
      )
    ).rows,
    'Monthly period',
  ).period
}
async function activationEligibility(tx: TenantTx, request: RequestRow) {
  const d = request.offerSnapshot?.definition
  const period =
    !!request.startsOn &&
    !!d?.startsOn &&
    request.startsOn >= d.startsOn &&
    (!d.endsOn || (request.startsOn <= d.endsOn && !!request.endsOn && request.endsOn <= d.endsOn))
  const age = d
    ? (
        await tx.query<{ valid: boolean }>(
          `SELECT EXISTS(SELECT 1 FROM learners WHERE id=$1 AND app.completed_age_months(dob,$2::date)>=$3::integer AND ($4::boolean OR app.completed_age_months(dob,$2::date)<=$5::integer)) AS valid`,
          [
            request.learner_id,
            d.ageOn,
            d.minAgeMonths,
            d.ageMaxMode === 'unbounded',
            d.maxAgeMonths,
          ],
        )
      ).rows[0]!.valid
    : false
  if (!period || !age)
    throw conflictError(
      'The learner age or subscription dates do not match the approved monthly plan',
    )
}
function publicPeriod(row: ServiceMonthlyInvoicePeriod & { reason: string }) {
  const { reason: _, ...period } = row
  return period
}

export function serviceMonthlyInvoicesRouter({ db }: Pick<ModuleDeps, 'db'>) {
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
  const preview = { query: monthlyInvoicePreviewQuerySchema }
  router.get('/preview', validate(preview), async (_req, res) => {
    const { query } = inputOf(res, preview),
      auth = getAuth(res)
    res.json(
      await withTenant(
        db,
        auth.context,
        async (tx) => {
          const request = await monthlyRequest(tx, query.requestId, query.expectedRevision),
            head = (await tx.query<Head>(HEAD, [query.requestId])).rows[0]
          if (!head && !request.current)
            throw conflictError('Choose a current approved complete plan before monthly activation')
          if (!head) await activationEligibility(tx, request)
          if (!request.active)
            throw conflictError('Monthly billing requires active service group and branch')
          const existing = head
            ? (
                await tx.query<ServiceMonthlyInvoicePeriod & { reason: string }>(PERIOD, [
                  head.agreementId,
                  query.periodIndex,
                ])
              ).rows[0]
            : undefined
          const next = head
            ? (
                await tx.query<{ next: number }>(
                  `SELECT coalesce(max(period_index)+1,0)::integer AS next FROM service_monthly_invoice_periods WHERE agreement_id=$1`,
                  [head.agreementId],
                )
              ).rows[0]!.next
            : 0
          if (!existing && query.periodIndex !== next)
            throw conflictError('Issue monthly periods in sequence; reload the next period')
          return {
            period: await calculation(
              tx,
              query.requestId,
              query.expectedRevision,
              query.periodIndex,
            ),
            existingPeriod: existing ? publicPeriod(existing) : null,
            agreementId: head?.agreementId ?? null,
            nextPeriodIndex: next,
          }
        },
        { readOnly: true },
      ),
    )
  })
  const schema = { body: issueServiceMonthlyInvoicesSchema }
  router.post('/from-request', validate(schema), async (req, res) => {
    const { body } = inputOf(res, schema),
      auth = getAuth(res)
    let replayed = false
    const billing = await withTenant(db, auth.context, async (tx) => {
      await tx.query(
        "SELECT pg_advisory_xact_lock(hashtextextended('service-request:'||$1::uuid::text,0))",
        [body.requestId],
      )
      const request = await monthlyRequest(tx, body.requestId, body.expectedRevision)
      let head = (await tx.query<Head>(HEAD, [body.requestId])).rows[0]
      if (head) {
        const previous = (
          await tx.query<ServiceMonthlyInvoicePeriod & { reason: string }>(PERIOD, [
            head.agreementId,
            body.periodIndex,
          ])
        ).rows[0]
        if (previous) {
          if (
            previous.dueOn !== body.dueOn ||
            previous.reason !== body.reason ||
            head.requestRevision !== body.expectedRevision
          )
            throw conflictError('This monthly period was already issued with different data')
          replayed = true
          return (await serviceMonthlyBilling(tx, body.requestId))!
        }
      }
      if (!request.active)
        throw conflictError('Monthly billing requires active service group and branch')
      if (!head && !request.current)
        throw conflictError('Choose a current approved complete plan before monthly activation')
      if (!head) await activationEligibility(tx, request)
      const today = (
        await tx.query<{ today: string }>(`SELECT app.organization_today()::text AS today`)
      ).rows[0]!.today
      if (body.dueOn < today)
        throw conflictError('Choose a current or future monthly invoice due date')
      const next = head
        ? (
            await tx.query<{ next: number }>(
              `SELECT coalesce(max(period_index)+1,0)::integer AS next FROM service_monthly_invoice_periods WHERE agreement_id=$1`,
              [head.agreementId],
            )
          ).rows[0]!.next
        : 0
      if (body.periodIndex !== next)
        throw conflictError('Issue monthly periods in sequence; reload the next period')
      const period = await calculation(tx, body.requestId, body.expectedRevision, body.periodIndex)
      if (period.amountMinor <= 0)
        throw conflictError(
          'The prorated monthly amount is below one minor currency unit; review the plan',
        )
      if (!head) {
        await tx.query(
          "SELECT pg_advisory_xact_lock(hashtextextended('service-ledger-account:'||$1::uuid::text||':'||$2::uuid::text||':'||$3::uuid::text||':'||$4,0))",
          [request.learner_id, request.service_id, request.branch_id, request.agreement.currency],
        )
        let account = (
          await tx.query<{ id: string }>(
            `SELECT id FROM finance_ledger_accounts WHERE kind='service' AND learner_id=$1 AND service_id=$2 AND branch_id=$3 AND currency=$4`,
            [request.learner_id, request.service_id, request.branch_id, request.agreement.currency],
          )
        ).rows[0]
        if (!account) {
          account = oneOrNotFound(
            (
              await tx.query<{ id: string }>(
                `INSERT INTO finance_ledger_accounts(organization_id,kind,source_request_id,source_request_revision,reason) VALUES($1,'service',$2,$3,$4) RETURNING id`,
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
        head = oneOrNotFound(
          (
            await tx.query<Head>(
              `INSERT INTO service_monthly_agreements(organization_id,request_id,request_revision,account_id,reason) VALUES($1,$2,$3,$4,$5) RETURNING id AS "agreementId",request_revision::text AS "requestRevision",account_id AS "accountId"`,
              [auth.context.orgId, body.requestId, body.expectedRevision, account.id, body.reason],
            )
          ).rows,
        )
        await auditInTx(
          tx,
          auth.context,
          {
            action: 'service_monthly_agreement.activate',
            entity: 'service_monthly_agreement',
            entityId: head.agreementId,
            branchId: request.branch_id,
            after: {
              requestId: body.requestId,
              requestRevision: body.expectedRevision,
              accountId: account.id,
              reason: body.reason,
            },
          },
          requestMeta(req),
        )
      }
      const saved = oneOrNotFound(
        (
          await tx.query<{ id: string; amount_minor: number; due_on: string }>(
            `INSERT INTO service_monthly_invoice_periods(organization_id,agreement_id,period_index,due_on,reason) VALUES($1,$2,$3,$4,$5) RETURNING id,amount_minor,due_on::text`,
            [auth.context.orgId, head.agreementId, body.periodIndex, body.dueOn, body.reason],
          )
        ).rows,
      )
      await tx.query(INSERT_INVOICE, [
        auth.context.orgId,
        request.branch_id,
        request.service_name,
        saved.amount_minor,
        request.agreement.currency,
        saved.due_on,
        saved.id,
        head.accountId,
      ])
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'service_monthly_invoice.issue',
          entity: 'service_monthly_invoice_period',
          entityId: saved.id,
          branchId: request.branch_id,
          after: {
            requestId: body.requestId,
            requestRevision: body.expectedRevision,
            agreementId: head.agreementId,
            periodIndex: body.periodIndex,
            amountMinor: saved.amount_minor,
            currency: request.agreement.currency,
            reason: body.reason,
          },
        },
        requestMeta(req),
      )
      return (await serviceMonthlyBilling(tx, body.requestId))!
    })
    res.status(replayed ? 200 : 201).json({ billing, replayed })
  })
  return router
}
