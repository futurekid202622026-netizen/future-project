import { withTenant, type TenantTx } from '@fk/db'
import {
  createExpenseSchema,
  createInvoiceSchema,
  createPaymentSchema,
  collectInvoiceSchema,
  creditNoteSchema,
  dateSchema,
  expenseListQuerySchema,
  expenseReversalSchema,
  financeSummaryQuerySchema,
  financeStudentListQuerySchema,
  generateInvoicesSchema,
  idParamsSchema,
  invoiceListQuerySchema,
  paymentListQuerySchema,
  reversalSchema,
  studentStatementParamsSchema,
  uuidSchema,
  cursorPageQuerySchema,
  normalizeArabic,
} from '@fk/shared'
import { Router } from 'express'
import { z } from 'zod'
import { auditInTx, requestMeta, type RequestMeta } from '../auth/audit'
import {
  assertBranchAccess,
  getAuth,
  requireAccess,
  requireFinanceOperation,
  requireRole,
  type Auth,
} from '../auth/middleware'
import {
  conflictError,
  decodeCursor,
  encodeCursor,
  inputOf,
  invalidError,
  oneOrNotFound,
  orNull,
  pageOf,
} from '../http/kit'
import { validate } from '../http/validate'
import type { ModuleDeps } from './deps'
import { idempotentCommand, operationKey } from '../http/idempotency'

const ORG_TZ = `coalesce((SELECT timezone FROM organizations WHERE id = app.org_id()), 'UTC')`

const SELECT_CURRENCY = `SELECT currency FROM organizations WHERE id = app.org_id()`

const STUDENT_CODE = `('ST-' || upper(right(replace(s.id::text, '-', ''), 12)))`
const FINANCE_STUDENT_COLUMNS = `s.id, s.name, s.branch_id AS "branchId", b.name AS "branchName", ${STUDENT_CODE} AS code`
const SELECT_FINANCE_STUDENT = `SELECT ${FINANCE_STUDENT_COLUMNS}
  FROM students s JOIN branches b ON b.id = s.branch_id
 WHERE s.id = $1 AND s.deleted_at IS NULL`
const LIST_FINANCE_STUDENTS = `SELECT ${FINANCE_STUDENT_COLUMNS}, s.name_normalized AS "sortKey"
  FROM students s JOIN branches b ON b.id = s.branch_id
 WHERE s.deleted_at IS NULL
   AND ($1::uuid IS NULL OR s.branch_id = $1)
   AND ($2::text IS NULL OR strpos(s.name_normalized, $2) > 0
        OR strpos(lower(s.id::text), $3) > 0 OR strpos(lower(${STUDENT_CODE}), $3) > 0)
   AND ($4::text IS NULL OR (s.name_normalized, s.id) > ($4, $5::uuid))
 ORDER BY s.name_normalized, s.id LIMIT $6`

export const INVOICE_VIEW = `SELECT t.* FROM (
  SELECT i.id, i.student_id AS "studentId", coalesce(s.name,a.learner_name) AS "studentName", i.branch_id AS "branchId",
         i.service_account_id AS "serviceAccountId",a.learner_id AS "learnerId",a.service_name AS "serviceName",
         i.fee_type AS "feeType", i.description, i.amount_minor AS "amountMinor", i.currency,
         i.issued_on AS "issuedOn", i.due_on AS "dueOn",
         b.billed_minor AS "billedMinor", b.paid_minor AS "paidMinor", b.outstanding_minor AS "outstandingMinor",
         CASE WHEN b.outstanding_minor <= 0 THEN 'paid' WHEN b.overdue THEN 'overdue' ELSE 'open' END AS status
    FROM invoices i
    JOIN invoice_balances b ON b.invoice_id = i.id
    LEFT JOIN students s ON s.id = i.student_id
    LEFT JOIN finance_ledger_accounts a ON a.id=i.service_account_id
   WHERE i.reverses_invoice_id IS NULL) t`

const SELECT_INVOICE = `${INVOICE_VIEW} WHERE t.id = $1`
const FILTERED_INVOICES = `${INVOICE_VIEW}
 WHERE ($1::uuid IS NULL OR t."studentId" = $1)
   AND ($2::uuid IS NULL OR t."branchId" = $2)
   AND ($3::text IS NULL OR t.status = $3)
   AND ($4::date IS NULL OR t."dueOn" >= $4)
   AND ($5::date IS NULL OR t."dueOn" <= $5)
   AND ($6::text IS NULL OR strpos(app.normalize_arabic(t.description), $6) > 0
        OR strpos(app.normalize_arabic(coalesce(t."studentName",'')), $6) > 0
        OR strpos(app.normalize_arabic(coalesce(t."serviceName",'')), $6) > 0
        OR EXISTS (SELECT 1 FROM students s WHERE s.id = t."studentId"
                    AND (strpos(s.name_normalized, $6) > 0
                         OR strpos(lower(${STUDENT_CODE}), $7) > 0)))`

const LIST_INVOICES = `${FILTERED_INVOICES}
   AND ($8::date IS NULL OR (t."dueOn", t.id) < ($8::date, $9::uuid))
 ORDER BY t."dueOn" DESC, t.id DESC
 LIMIT $10`

// Totals and the current page share one snapshot; the cursor never limits the totals.
const LIST_INVOICES_WITH_SUMMARY = `WITH filtered AS MATERIALIZED (${FILTERED_INVOICES}),
 paged AS (
   SELECT * FROM filtered
    WHERE $8::date IS NULL OR ("dueOn", id) < ($8::date, $9::uuid)
    ORDER BY "dueOn" DESC, id DESC LIMIT $10
 ), totals AS (
   SELECT count(*)::int AS "invoiceCount",
          coalesce(sum("billedMinor"), 0)::bigint AS "billedMinor",
          coalesce(sum("paidMinor"), 0)::bigint AS "paidMinor",
          coalesce(sum(greatest("outstandingMinor", 0)), 0)::bigint AS "outstandingMinor",
          coalesce(sum("outstandingMinor") FILTER (WHERE status = 'overdue'), 0)::bigint AS "overdueMinor"
     FROM filtered
 )
 SELECT (SELECT coalesce(json_agg(p ORDER BY p."dueOn" DESC, p.id DESC), '[]'::json) FROM paged p) AS items,
        totals.* FROM totals`

const PAYMENT_COLUMNS = `p.id, p.branch_id AS "branchId", p.student_id AS "studentId", coalesce(s.name,a.learner_name) AS "studentName",
  p.service_account_id AS "serviceAccountId",a.learner_id AS "learnerId",a.service_name AS "serviceName",
  p.income_type AS "incomeType", p.method, p.amount_minor AS "amountMinor", p.currency, p.paid_at AS "paidAt",
  to_char(p.paid_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "sortKey",
  p.reference, p.note, p.reverses_payment_id AS "reversesPaymentId",
  coalesce((SELECT sum(-r.amount_minor) FROM payments r WHERE r.reverses_payment_id = p.id), 0)::bigint AS "reversedMinor",
  coalesce((SELECT sum(a.amount_minor) FROM payment_allocations a
                WHERE a.payment_id = p.id
                   OR a.payment_id IN (SELECT r.id FROM payments r WHERE r.reverses_payment_id = p.id)), 0)::bigint AS "allocatedMinor",
  (SELECT u.name FROM users u WHERE u.id = p.created_by) AS "recordedByName"`

const PAYMENT_SOURCE = `payments p LEFT JOIN students s ON s.id = p.student_id LEFT JOIN finance_ledger_accounts a ON a.id=p.service_account_id`
const SELECT_PAYMENT = `SELECT ${PAYMENT_COLUMNS} FROM ${PAYMENT_SOURCE} WHERE p.id = $1`

const LIST_PAYMENTS = `SELECT ${PAYMENT_COLUMNS} FROM ${PAYMENT_SOURCE}
 WHERE ($1::uuid IS NULL OR p.student_id = $1)
   AND ($2::uuid IS NULL OR p.branch_id = $2)
   AND ($3::text IS NULL OR p.income_type = $3)
   AND ($4::date IS NULL OR (p.paid_at AT TIME ZONE ${ORG_TZ})::date >= $4)
   AND ($5::date IS NULL OR (p.paid_at AT TIME ZONE ${ORG_TZ})::date <= $5)
   AND ($6::timestamptz IS NULL OR (p.paid_at, p.id) < ($6::timestamptz, $7::uuid))
 ORDER BY p.paid_at DESC, p.id DESC
 LIMIT $8`

const PAYMENT_ALLOCATIONS = `SELECT a.invoice_id AS "invoiceId", a.amount_minor AS "amountMinor", a.payment_id AS "paymentId"
  FROM payment_allocations a
 WHERE a.payment_id = $1 OR a.payment_id IN (SELECT id FROM payments WHERE reverses_payment_id = $1)
 ORDER BY a.created_at, a.id`

const EXPENSE_COLUMNS = `x.id, x.branch_id AS "branchId", x.category, x.amount_minor AS "amountMinor", x.currency,
  x.spent_on AS "spentOn", x.description, x.attachment_file_id AS "attachmentFileId",
  x.reverses_expense_id AS "reversesExpenseId", x.created_at AS "createdAt",
  to_char(x.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "sortKey",
  coalesce((SELECT sum(-r.amount_minor) FROM expenses r WHERE r.reverses_expense_id = x.id), 0)::bigint AS "reversedMinor"`

const SELECT_EXPENSE = `SELECT ${EXPENSE_COLUMNS} FROM expenses x WHERE x.id = $1`
const LIST_EXPENSES = `SELECT ${EXPENSE_COLUMNS} FROM expenses x
 WHERE ($1::uuid IS NULL OR x.branch_id = $1)
   AND ($2::text IS NULL OR x.category = $2)
   AND ($3::date IS NULL OR x.spent_on >= $3)
   AND ($4::date IS NULL OR x.spent_on <= $4)
   AND ($5::date IS NULL OR (x.spent_on, x.created_at, x.id) < ($5::date, $6::timestamptz, $7::uuid))
 ORDER BY x.spent_on DESC, x.created_at DESC, x.id DESC
 LIMIT $8`

export const FINANCE_SUMMARY_SQL = `WITH tz AS (SELECT coalesce((SELECT timezone FROM organizations WHERE id = app.org_id()), 'UTC') AS name)
SELECT
  (SELECT coalesce(sum(p.amount_minor), 0) FROM payments p, tz
    WHERE (p.paid_at AT TIME ZONE tz.name)::date BETWEEN $2::date AND $3::date
      AND ($1::uuid IS NULL OR p.branch_id = $1))::bigint AS revenue,
  (SELECT coalesce(sum(x.amount_minor), 0) FROM expenses x
    WHERE x.spent_on BETWEEN $2::date AND $3::date AND ($1::uuid IS NULL OR x.branch_id = $1))::bigint AS expenses,
  (SELECT coalesce(sum(po.amount_minor), 0) FROM payroll_payouts po
     JOIN payroll_records r ON r.id = po.record_id, tz
    WHERE (po.paid_at AT TIME ZONE tz.name)::date BETWEEN $2::date AND $3::date
      AND ($1::uuid IS NULL OR r.branch_id = $1))::bigint AS payroll,
  (SELECT coalesce(sum(b.outstanding_minor) FILTER (WHERE b.outstanding_minor > 0), 0) FROM invoice_balances b
    WHERE $1::uuid IS NULL OR b.branch_id = $1)::bigint AS outstanding,
  (SELECT coalesce(sum(b.outstanding_minor) FILTER (WHERE b.overdue), 0) FROM invoice_balances b
    WHERE $1::uuid IS NULL OR b.branch_id = $1)::bigint AS overdue`

export const SUMMARY_BY_INCOME = `WITH tz AS (SELECT coalesce((SELECT timezone FROM organizations WHERE id = app.org_id()), 'UTC') AS name)
SELECT p.income_type AS "incomeType", sum(p.amount_minor)::bigint AS "amountMinor"
  FROM payments p, tz
 WHERE (p.paid_at AT TIME ZONE tz.name)::date BETWEEN $2::date AND $3::date AND ($1::uuid IS NULL OR p.branch_id = $1)
 GROUP BY p.income_type ORDER BY p.income_type`

export const SUMMARY_BY_EXPENSE = `SELECT x.category, sum(x.amount_minor)::bigint AS "amountMinor"
  FROM expenses x
 WHERE x.spent_on BETWEEN $2::date AND $3::date AND ($1::uuid IS NULL OR x.branch_id = $1)
 GROUP BY x.category ORDER BY x.category`

const GENERATE = `INSERT INTO invoices (organization_id, branch_id, student_id, fee_type, description, amount_minor, currency, issued_on, due_on, source, billing_period)
SELECT $1, s.branch_id, s.id, 'tuition', $3, e.monthly_fee_minor, $4, least(app.organization_today(), $5::date), $5::date, 'monthly', $6::date
  FROM students s JOIN student_enrollment e ON e.student_id = s.id
 WHERE s.branch_id = $2 AND s.status = 'active' AND s.deleted_at IS NULL
   AND e.monthly_fee_minor > 0 AND e.fee_cycle IS DISTINCT FROM 'annual'
   AND NOT EXISTS (SELECT 1 FROM invoices x
                    WHERE x.student_id = s.id AND x.fee_type = 'tuition' AND x.description = $3 AND x.source = 'legacy'
                      AND x.reverses_invoice_id IS NULL)
ON CONFLICT (organization_id, student_id, fee_type, billing_period)
 WHERE source = 'monthly' AND reverses_invoice_id IS NULL DO NOTHING`

// Keep the two RLS-visible invoice sources independent. With fresh statistics,
// joining the inline balance view can rescan an organization's invoices for
// every row instead of seeking its id. Each filtered source is evaluated once.
export const STATEMENT_INVOICES = `WITH ledger_rows AS MATERIALIZED (
 SELECT id,student_id,branch_id,fee_type,description,amount_minor,currency,issued_on,due_on
   FROM invoices WHERE student_id=$1 AND reverses_invoice_id IS NULL
), balances AS MATERIALIZED (
 SELECT invoice_id,billed_minor,paid_minor,outstanding_minor,overdue
   FROM invoice_balances WHERE student_id=$1
), identity AS MATERIALIZED (
 SELECT id,name FROM students WHERE id=$1
)
SELECT i.id,i.student_id AS "studentId",s.name AS "studentName",i.branch_id AS "branchId",
       i.fee_type AS "feeType",i.description,i.amount_minor AS "amountMinor",i.currency,
       i.issued_on AS "issuedOn",i.due_on AS "dueOn",b.billed_minor AS "billedMinor",
       b.paid_minor AS "paidMinor",b.outstanding_minor AS "outstandingMinor",
       CASE WHEN b.outstanding_minor<=0 THEN 'paid' WHEN b.overdue THEN 'overdue' ELSE 'open' END AS status
  FROM ledger_rows i JOIN balances b ON b.invoice_id=i.id JOIN identity s ON s.id=i.student_id
 WHERE ($2::date IS NULL OR (i.due_on,i.id)<($2::date,$3::uuid))
 ORDER BY i.due_on DESC,i.id DESC LIMIT $4`
export const STATEMENT_PAYMENTS = `SELECT ${PAYMENT_COLUMNS} FROM ${PAYMENT_SOURCE}
 WHERE p.student_id = $1 AND ($2::timestamptz IS NULL OR (p.paid_at, p.id) < ($2::timestamptz, $3::uuid))
 ORDER BY p.paid_at DESC, p.id DESC LIMIT $4`

// Aggregate the complete RLS-visible ledger once per source. Invoice balances
// include correlated credits/allocations, so repeated totals scans amplify that work.
export const STATEMENT_TOTALS = `WITH invoice_totals AS (
 SELECT coalesce(sum(billed_minor), 0)::bigint AS "billedMinor",
        coalesce(sum(paid_minor), 0)::bigint AS "paidMinor",
        coalesce(sum(greatest(outstanding_minor, 0)), 0)::bigint AS "outstandingMinor",
        count(*)::int AS "invoiceCount"
   FROM invoice_balances WHERE student_id = $1
), payment_totals AS (
 SELECT coalesce(sum(amount_minor), 0)::bigint AS "receivedMinor", count(*)::int AS "paymentCount"
   FROM payments WHERE student_id = $1
), allocation_totals AS (
 SELECT coalesce(sum(a.amount_minor), 0)::bigint AS "allocatedMinor"
   FROM payment_allocations a JOIN payments p ON p.id = a.payment_id WHERE p.student_id = $1
)
SELECT i."billedMinor", i."paidMinor", i."outstandingMinor", p."receivedMinor",
       (p."receivedMinor" - a."allocatedMinor")::bigint AS "unallocatedMinor",
       i."invoiceCount", p."paymentCount"
  FROM invoice_totals i CROSS JOIN payment_totals p CROSS JOIN allocation_totals a`

const cursorTime = z.object({ t: z.string().regex(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/), id: uuidSchema })
const cursorDate = z.object({ d: dateSchema, id: uuidSchema })
const cursorExpense = cursorTime.extend({ d: dateSchema })

const generate = { body: generateInvoicesSchema }
const invoiceList = { query: invoiceListQuerySchema }
const invoiceCreate = { body: createInvoiceSchema }
const one = { params: idParamsSchema }
const creditNote = { params: idParamsSchema, body: creditNoteSchema }
const paymentList = { query: paymentListQuerySchema }
const paymentCreate = { body: createPaymentSchema }
const invoiceCollect = { params: idParamsSchema, body: collectInvoiceSchema }
const financeStudentList = { query: financeStudentListQuerySchema }
const paymentReverse = { params: idParamsSchema, body: reversalSchema }
const expenseList = { query: expenseListQuerySchema }
const expenseCreate = { body: createExpenseSchema }
const expenseReverse = { params: idParamsSchema, body: expenseReversalSchema }
const summary = { query: financeSummaryQuerySchema }
const statement = {
  params: studentStatementParamsSchema,
  query: z
    .object({
      limit: cursorPageQuerySchema.shape.limit.default(50),
      invoiceCursor: cursorPageQuerySchema.shape.cursor,
      paymentCursor: cursorPageQuerySchema.shape.cursor,
    })
    .strict(),
}

type Allocation = { invoiceId: string; amountMinor: number }
type InvoiceBalance = {
  id: string
  studentId: string | null
  serviceAccountId: string | null
  learnerId: string | null
  serviceName: string | null
  branchId: string
  currency: string
  feeType: string
  billedMinor: number
  paidMinor: number
  outstandingMinor: number
  status: 'open' | 'overdue' | 'paid'
}
type FinanceStudent = {
  id: string
  name: string
  branchId: string
  branchName: string
  code: string
}
type InvoiceListSummary = {
  invoiceCount: number
  billedMinor: number
  paidMinor: number
  outstandingMinor: number
  overdueMinor: number
}
type PaymentReceiptRow = {
  id: string
  branchId: string
  studentId: string | null
  studentName: string | null
  serviceAccountId: string | null
  learnerId: string | null
  serviceName: string | null
  incomeType: string
  method: string
  amountMinor: number
  currency: string
  paidAt: string
  reference: string
  note: string
  reversesPaymentId: string | null
  reversedMinor: number
  recordedByName: string | null
}

export function financeRouter({ db }: ModuleDeps): Router {
  const router = Router()
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'private, no-store')
    next()
  })
  const read = requireAccess('payments', 'read')
  const financialRole = requireRole('super_admin', 'branch_manager', 'accountant', 'custom_staff')
  const collect = requireFinanceOperation('finance.collect')
  const issue = requireFinanceOperation('finance.issue')
  const credit = requireFinanceOperation('finance.credit')
  const reverse = requireFinanceOperation('finance.reverse')
  const expense = requireFinanceOperation('finance.expenses')
  const reverseExpense = requireFinanceOperation('finance.expenses.reverse')

  const audit = (
    tx: TenantTx,
    auth: Auth,
    meta: RequestMeta,
    action: string,
    entity: string,
    entityId: string | null,
    branchId: string,
    after: Record<string, unknown>,
  ) => auditInTx(tx, auth.context, { action, entity, entityId, branchId, after }, meta)

  const currency = async (tx: TenantTx) =>
    (await tx.query<{ currency: string }>(SELECT_CURRENCY)).rows[0]?.currency ?? 'EGP'

  const studentOf = async (tx: TenantTx, studentId: string) =>
    oneOrNotFound(
      (
        await tx.query<{ branch_id: string }>(
          'SELECT branch_id FROM students WHERE id = $1 AND deleted_at IS NULL',
          [studentId],
        )
      ).rows,
      'Student',
    )

  // ---- invoices -----------------------------------------------------------------------------

  router.get('/invoices', read, validate(invoiceList), async (_req, res) => {
    const { query } = inputOf(res, invoiceList)
    const { context } = getAuth(res)
    const cursor = decodeCursor(query.cursor, cursorDate)
    const normalizedSearch = query.q ? normalizeArabic(query.q) : null
    const args = [
      orNull(query.studentId),
      orNull(query.branchId),
      orNull(query.status),
      orNull(query.from),
      orNull(query.to),
      normalizedSearch || null,
      query.q?.toLowerCase() ?? null,
      cursor?.d ?? null,
      cursor?.id ?? null,
      query.limit + 1,
    ]
    const result = await withTenant(
      db,
      context,
      async (tx) => {
        if (query.includeSummary) {
          const { items, ...summary } = oneOrNotFound(
            (
              await tx.query<InvoiceListSummary & { items: { dueOn: string; id: string }[] }>(
                LIST_INVOICES_WITH_SUMMARY,
                args,
              )
            ).rows,
          )
          return { rows: items, summary }
        }
        return {
          rows: (await tx.query<{ dueOn: string; id: string }>(LIST_INVOICES, args)).rows,
        }
      },
      { readOnly: true },
    )
    const { items, more } = pageOf(result.rows, query.limit)
    const last = items[items.length - 1]
    res.json({
      items,
      nextCursor: more && last ? encodeCursor({ d: last.dueOn, id: last.id }) : null,
      ...(result.summary ? { summary: result.summary } : {}),
    })
  })

  router.get('/invoices/:id', read, validate(one), async (_req, res) => {
    const { params } = inputOf(res, one)
    const { context } = getAuth(res)
    res.json(
      await withTenant(db, context, async (tx) => ({
        ...oneOrNotFound((await tx.query(SELECT_INVOICE, [params.id])).rows, 'Invoice'),
        allocations: (
          await tx.query(
            `SELECT a.payment_id AS "paymentId", a.amount_minor AS "amountMinor", a.created_at AS "at"
               FROM payment_allocations a WHERE a.invoice_id = $1 ORDER BY a.created_at, a.id`,
            [params.id],
          )
        ).rows,
        creditNotes: (
          await tx.query(
            `SELECT id, (-amount_minor)::bigint AS "amountMinor", description, issued_on AS "issuedOn"
               FROM invoices WHERE reverses_invoice_id = $1 ORDER BY created_at, id`,
            [params.id],
          )
        ).rows,
      })),
    )
  })

  router.post('/invoices', issue, validate(invoiceCreate), async (req, res) => {
    const { body } = inputOf(res, invoiceCreate)
    const auth = getAuth(res)
    const meta = requestMeta(req)
    const invoice = await withTenant(db, auth.context, async (tx) => {
      const student = await studentOf(tx, body.studentId)
      const created = oneOrNotFound(
        (
          await tx.query<{ id: string }>(
            `INSERT INTO invoices (organization_id, branch_id, student_id, fee_type, description, amount_minor, currency, issued_on, due_on)
             VALUES ($1, $2, $3, $4, $5, $6, $7, least(coalesce($8::date, app.organization_today()), $9::date), $9::date) RETURNING id`,
            [
              auth.context.orgId,
              student.branch_id,
              body.studentId,
              body.feeType,
              body.description,
              body.amountMinor,
              await currency(tx),
              orNull(body.issuedOn),
              body.dueOn,
            ],
          )
        ).rows,
      )
      await audit(tx, auth, meta, 'invoice.create', 'invoice', created.id, student.branch_id, {
        studentId: body.studentId,
        amountMinor: body.amountMinor,
        feeType: body.feeType,
      })
      return oneOrNotFound((await tx.query(SELECT_INVOICE, [created.id])).rows)
    })
    res.status(201).json(invoice)
  })

  // Monthly tuition for a whole branch, once per child per month (running it again adds nothing).
  router.post('/invoices/generate', issue, validate(generate), async (req, res) => {
    const { body } = inputOf(res, generate)
    const auth = getAuth(res)
    assertBranchAccess(auth, body.branchId)
    const created = await withTenant(db, auth.context, async (tx) => {
      const result = await tx.query(GENERATE, [
        auth.context.orgId,
        body.branchId,
        `Tuition ${body.month.slice(0, 7)}`,
        await currency(tx),
        body.dueOn,
        body.month,
      ])
      await audit(
        tx,
        auth,
        requestMeta(req),
        'invoice.generate',
        'branch',
        body.branchId,
        body.branchId,
        {
          month: body.month,
          count: result.rowCount ?? 0,
        },
      )
      return result.rowCount ?? 0
    })
    res.json({ month: body.month, created })
  })

  router.post('/invoices/:id/credit-notes', credit, validate(creditNote), async (req, res) => {
    const { params, body } = inputOf(res, creditNote)
    const auth = getAuth(res)
    const result = await withTenant(db, auth.context, async (tx) => {
      // The API precheck and the DB trigger share the allocation lock.
      await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))', [params.id])
      const original = oneOrNotFound(
        (
          await tx.query<{
            id: string
            studentId: string | null
            branchId: string
            currency: string
            outstandingMinor: number
          }>(SELECT_INVOICE, [params.id])
        ).rows,
        'Invoice',
      )
      if (body.amountMinor > original.outstandingMinor) {
        throw conflictError(
          'A credit note cannot exceed what is still unpaid. Reverse the payment first.',
        )
      }
      await tx.query(
        `INSERT INTO invoices (organization_id, branch_id, student_id, fee_type, description, amount_minor, currency, issued_on, due_on, reverses_invoice_id,service_issue_id,service_line,service_account_id,service_monthly_period_id)
         SELECT organization_id, branch_id, student_id, fee_type, $2, $3, currency, app.organization_today(), app.organization_today(), id,service_issue_id,service_line,service_account_id,service_monthly_period_id
           FROM invoices WHERE id = $1`,
        [params.id, `Credit note: ${body.reason}`, -body.amountMinor],
      )
      await audit(
        tx,
        auth,
        requestMeta(req),
        'invoice.credit_note',
        'invoice',
        params.id,
        original.branchId,
        {
          amountMinor: body.amountMinor,
          reason: body.reason,
        },
      )
      return oneOrNotFound((await tx.query(SELECT_INVOICE, [params.id])).rows)
    })
    res.status(201).json(result)
  })

  // ---- payments -----------------------------------------------------------------------------

  router.post('/invoices/:id/collect', collect, validate(invoiceCollect), async (req, res) => {
    const { params, body } = inputOf(res, invoiceCollect)
    const auth = getAuth(res)
    const key = operationKey(req)
    if (!key) throw invalidError('An Idempotency-Key is required for invoice collection')
    const result = await withTenant(db, auth.context, (tx) =>
      idempotentCommand(tx, auth.context, `invoice.collect:${params.id}`, key, body, async () => {
        const initial = oneOrNotFound(
          (await tx.query<InvoiceBalance>(SELECT_INVOICE, [params.id])).rows,
          'Invoice',
        )
        if (initial.studentId) await studentOf(tx, initial.studentId)
        const collectionContext = initial.serviceAccountId ?? initial.studentId
        if (!collectionContext) throw conflictError('The invoice financial account is missing')
        // Nursery collections share the child lock; service collections share only their financial account.
        // Both also share the invoice lock with credits and allocations.
        await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 7))', [
          collectionContext,
        ])
        await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))', [params.id])
        const invoice = oneOrNotFound(
          (await tx.query<InvoiceBalance>(SELECT_INVOICE, [params.id])).rows,
          'Invoice',
        )
        if (invoice.outstandingMinor <= 0) throw conflictError('This invoice is already settled')
        if (invoice.outstandingMinor !== body.expectedOutstandingMinor) {
          throw conflictError('This invoice balance changed; refresh it before collecting')
        }
        if (body.amountMinor > invoice.outstandingMinor) {
          throw conflictError('The collection exceeds what is still unpaid')
        }
        const paymentId = oneOrNotFound(
          (
            await tx.query<{ id: string }>(
              `INSERT INTO payments (organization_id, branch_id, student_id, income_type, method, amount_minor, currency, reference, note,service_account_id,service_invoice_id)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
              [
                auth.context.orgId,
                invoice.branchId,
                invoice.studentId,
                invoice.feeType,
                body.method,
                body.amountMinor,
                invoice.currency,
                body.reference,
                body.note,
                invoice.serviceAccountId,
                invoice.serviceAccountId ? params.id : null,
              ],
            )
          ).rows,
        ).id
        await tx.query(
          `INSERT INTO payment_allocations (organization_id, payment_id, invoice_id, amount_minor)
           VALUES ($1,$2,$3,$4)`,
          [auth.context.orgId, paymentId, params.id, body.amountMinor],
        )
        await audit(
          tx,
          auth,
          requestMeta(req),
          'payment.create',
          'payment',
          paymentId,
          invoice.branchId,
          {
            studentId: invoice.studentId,
            serviceAccountId: invoice.serviceAccountId,
            learnerId: invoice.learnerId,
            invoiceId: params.id,
            incomeType: invoice.feeType,
            amountMinor: body.amountMinor,
            allocated: body.amountMinor,
          },
        )
        const { sortKey: _sortKey, ...payment } = oneOrNotFound(
          (
            await tx.query<PaymentReceiptRow & { sortKey: string; allocatedMinor: number }>(
              SELECT_PAYMENT,
              [paymentId],
            )
          ).rows,
        )
        const updated = oneOrNotFound(
          (await tx.query<InvoiceBalance>(SELECT_INVOICE, [params.id])).rows,
        )
        return {
          ...payment,
          allocations: (await tx.query(PAYMENT_ALLOCATIONS, [paymentId])).rows,
          invoice: {
            id: updated.id,
            billedMinor: updated.billedMinor,
            paidMinor: updated.paidMinor,
            outstandingMinor: updated.outstandingMinor,
            status: updated.status,
          },
        }
      }),
    )
    res.status(201).json(result)
  })

  router.get('/payments', read, validate(paymentList), async (_req, res) => {
    const { query } = inputOf(res, paymentList)
    const { context } = getAuth(res)
    const cursor = decodeCursor(query.cursor, cursorTime)
    const rows = await withTenant(
      db,
      context,
      async (tx) =>
        (
          await tx.query<{ sortKey: string; id: string }>(LIST_PAYMENTS, [
            orNull(query.studentId),
            orNull(query.branchId),
            orNull(query.incomeType),
            orNull(query.from),
            orNull(query.to),
            cursor?.t ?? null,
            cursor?.id ?? null,
            query.limit + 1,
          ])
        ).rows,
    )
    const { items, more } = pageOf(rows, query.limit)
    const last = items[items.length - 1]
    res.json({
      items: items.map(({ sortKey: _sortKey, ...payment }) => payment),
      nextCursor: more && last ? encodeCursor({ t: last.sortKey, id: last.id }) : null,
    })
  })

  router.get('/payments/:id', read, validate(one), async (_req, res) => {
    const { params } = inputOf(res, one)
    const { context } = getAuth(res)
    res.json(
      await withTenant(db, context, async (tx) => {
        const { sortKey: _sortKey, ...payment } = oneOrNotFound(
          (await tx.query<{ sortKey: string }>(SELECT_PAYMENT, [params.id])).rows,
          'Payment',
        )
        return { ...payment, allocations: (await tx.query(PAYMENT_ALLOCATIONS, [params.id])).rows }
      }),
    )
  })

  router.get(
    '/payments/:id/receipt',
    requireFinanceOperation('finance.receipts'),
    validate(one),
    async (_req, res) => {
      const { params } = inputOf(res, one)
      const { context } = getAuth(res)
      const result = await withTenant(db, context, async (tx) => {
        const payment = oneOrNotFound(
          (await tx.query<PaymentReceiptRow>(SELECT_PAYMENT, [params.id])).rows,
          'Payment',
        )
        const organization = oneOrNotFound(
          (
            await tx.query<{ name: string }>(
              'SELECT name FROM organizations WHERE id = app.org_id()',
            )
          ).rows,
          'Organization',
        )
        const branch = oneOrNotFound(
          (
            await tx.query<{ id: string; name: string }>(
              'SELECT id, name FROM branches WHERE id = $1',
              [payment.branchId],
            )
          ).rows,
          'Branch',
        )
        return {
          receiptId: payment.id,
          paymentId: payment.id,
          organization,
          branch,
          student: payment.studentId
            ? {
                id: payment.studentId,
                name: payment.studentName,
                code: `ST-${payment.studentId.replaceAll('-', '').slice(-12).toUpperCase()}`,
              }
            : null,
          learner:
            payment.serviceAccountId && payment.learnerId
              ? {
                  id: payment.learnerId,
                  name: payment.studentName,
                  code: `LR-${payment.learnerId.replaceAll('-', '').slice(-12).toUpperCase()}`,
                }
              : null,
          service: payment.serviceAccountId
            ? { name: payment.serviceName, accountId: payment.serviceAccountId }
            : null,
          paidAt: payment.paidAt,
          currency: payment.currency,
          amountMinor: payment.amountMinor,
          method: payment.method,
          incomeType: payment.incomeType,
          reference: payment.reference,
          note: payment.note,
          recordedByName: payment.recordedByName,
          reversedMinor: payment.reversedMinor,
          reversesPaymentId: payment.reversesPaymentId,
          allocations: (
            await tx.query(
              `SELECT a.invoice_id AS "invoiceId", i.fee_type AS "feeType", i.description,
                      i.due_on AS "dueOn", a.amount_minor AS "amountMinor"
                 FROM payment_allocations a JOIN invoices i ON i.id = a.invoice_id
                WHERE a.payment_id = $1 ORDER BY a.created_at, a.id`,
              [params.id],
            )
          ).rows,
          reversals: (
            await tx.query(
              `SELECT id, amount_minor AS "amountMinor", paid_at AS "paidAt", note AS reason
                 FROM payments WHERE reverses_payment_id = $1 ORDER BY paid_at, id`,
              [params.id],
            )
          ).rows,
        }
      })
      res.json(result)
    },
  )

  router.post('/payments', collect, validate(paymentCreate), async (req, res) => {
    const { body } = inputOf(res, paymentCreate)
    const auth = getAuth(res)
    const meta = requestMeta(req)
    const key = operationKey(req)
    const result = await withTenant(db, auth.context, (tx) =>
      idempotentCommand(tx, auth.context, 'payment.create', key, body, async () => {
        let branchId = body.branchId ?? ''
        if (body.studentId) {
          branchId = (await studentOf(tx, body.studentId)).branch_id
          // One payment at a time per child, so two cashiers never settle the same invoice twice.
          await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 7))', [
            body.studentId,
          ])
        } else assertBranchAccess(auth, branchId)

        const paymentId = oneOrNotFound(
          (
            await tx.query<{ id: string }>(
              `INSERT INTO payments (organization_id, branch_id, student_id, income_type, method, amount_minor, currency, paid_at, reference, note)
             VALUES ($1, $2, $3, $4, $5, $6, $7, coalesce($8::timestamptz, now()), $9, $10) RETURNING id`,
              [
                auth.context.orgId,
                branchId,
                orNull(body.studentId),
                body.incomeType,
                body.method,
                body.amountMinor,
                await currency(tx),
                orNull(body.paidAt),
                body.reference,
                body.note,
              ],
            )
          ).rows,
        ).id

        let allocations: Allocation[] = body.allocations ?? []
        if (!body.allocations && body.studentId && body.autoAllocate) {
          // Oldest unpaid invoices of the same kind are settled first.
          const open = await tx.query<{ invoiceId: string; outstandingMinor: number }>(
            `SELECT invoice_id AS "invoiceId", outstanding_minor AS "outstandingMinor"
             FROM invoice_balances
            WHERE student_id = $1 AND fee_type = $2 AND outstanding_minor > 0
            ORDER BY due_on, invoice_id`,
            [body.studentId, body.incomeType],
          )
          let left = body.amountMinor
          allocations = []
          for (const invoice of open.rows) {
            if (left <= 0) break
            const part = Math.min(left, invoice.outstandingMinor)
            allocations.push({ invoiceId: invoice.invoiceId, amountMinor: part })
            left -= part
          }
        }
        for (const entry of allocations) {
          await tx.query(
            `INSERT INTO payment_allocations (organization_id, payment_id, invoice_id, amount_minor) VALUES ($1, $2, $3, $4)`,
            [auth.context.orgId, paymentId, entry.invoiceId, entry.amountMinor],
          )
        }
        await audit(tx, auth, meta, 'payment.create', 'payment', paymentId, branchId, {
          studentId: body.studentId ?? null,
          incomeType: body.incomeType,
          amountMinor: body.amountMinor,
          allocated: allocations.reduce((sum, entry) => sum + entry.amountMinor, 0),
        })
        const { sortKey: _sortKey, ...payment } = oneOrNotFound(
          (await tx.query<{ sortKey: string }>(SELECT_PAYMENT, [paymentId])).rows,
        )
        return { ...payment, allocations: (await tx.query(PAYMENT_ALLOCATIONS, [paymentId])).rows }
      }),
    )
    res.status(201).json(result)
  })

  // A payment is never edited or deleted: a mistake is reversed by an entry of the opposite sign.
  router.post('/payments/:id/reverse', reverse, validate(paymentReverse), async (req, res) => {
    const { params, body } = inputOf(res, paymentReverse)
    const auth = getAuth(res)
    const result = await withTenant(db, auth.context, async (tx) => {
      const original = oneOrNotFound(
        (
          await tx.query<{
            id: string
            branchId: string
            amountMinor: number
            reversedMinor: number
            reversesPaymentId: string | null
          }>(SELECT_PAYMENT, [params.id])
        ).rows,
        'Payment',
      )
      if (original.reversesPaymentId) throw conflictError('A reversal cannot itself be reversed')
      const remaining = original.amountMinor - original.reversedMinor
      const amount = body.amountMinor ?? remaining
      if (remaining <= 0) throw conflictError('This payment has already been fully reversed')
      if (amount > remaining)
        throw conflictError('The reversal exceeds what is left of this payment')

      const reversalId = oneOrNotFound(
        (
          await tx.query<{ id: string }>(
            `INSERT INTO payments (organization_id, branch_id, student_id, income_type, method, amount_minor, currency, paid_at, reference, note, reverses_payment_id,service_account_id,service_invoice_id)
             SELECT organization_id, branch_id, student_id, income_type, method, $2, currency, now(), reference, $3, id,service_account_id,service_invoice_id
               FROM payments WHERE id = $1 RETURNING id`,
            [params.id, -amount, `Reversal: ${body.reason}`],
          )
        ).rows,
      ).id

      // Take the money back from the invoices it settled, newest invoice first.
      const settled = await tx.query<{ invoiceId: string; netMinor: number }>(
        `SELECT a.invoice_id AS "invoiceId", sum(a.amount_minor)::bigint AS "netMinor", max(i.due_on) AS due
           FROM payment_allocations a JOIN invoices i ON i.id = a.invoice_id
          WHERE a.payment_id = $1 OR a.payment_id IN (SELECT id FROM payments WHERE reverses_payment_id = $1)
          GROUP BY a.invoice_id HAVING sum(a.amount_minor) > 0
          ORDER BY max(i.due_on) DESC, a.invoice_id DESC`,
        [params.id],
      )
      let left = amount
      for (const row of settled.rows) {
        if (left <= 0) break
        const part = Math.min(left, row.netMinor)
        await tx.query(
          `INSERT INTO payment_allocations (organization_id, payment_id, invoice_id, amount_minor) VALUES ($1, $2, $3, $4)`,
          [auth.context.orgId, reversalId, row.invoiceId, -part],
        )
        left -= part
      }
      await audit(
        tx,
        auth,
        requestMeta(req),
        'payment.reverse',
        'payment',
        params.id,
        original.branchId,
        {
          reversalId,
          amountMinor: amount,
          reason: body.reason,
        },
      )
      const { sortKey: _sortKey, ...payment } = oneOrNotFound(
        (await tx.query<{ sortKey: string }>(SELECT_PAYMENT, [params.id])).rows,
      )
      return { ...payment, allocations: (await tx.query(PAYMENT_ALLOCATIONS, [params.id])).rows }
    })
    res.status(201).json(result)
  })

  // ---- expenses -----------------------------------------------------------------------------

  router.get('/expenses', read, validate(expenseList), async (_req, res) => {
    const { query } = inputOf(res, expenseList)
    const { context } = getAuth(res)
    const cursor = decodeCursor(query.cursor, cursorExpense)
    const rows = await withTenant(
      db,
      context,
      async (tx) =>
        (
          await tx.query<{ spentOn: string; sortKey: string; id: string }>(LIST_EXPENSES, [
            orNull(query.branchId),
            orNull(query.category),
            orNull(query.from),
            orNull(query.to),
            cursor?.d ?? null,
            cursor?.t ?? null,
            cursor?.id ?? null,
            query.limit + 1,
          ])
        ).rows,
    )
    const { items, more } = pageOf(rows, query.limit)
    const last = items[items.length - 1]
    res.json({
      items: items.map(({ sortKey: _sortKey, ...expense }) => expense),
      nextCursor:
        more && last ? encodeCursor({ d: last.spentOn, t: last.sortKey, id: last.id }) : null,
    })
  })

  router.post('/expenses', expense, validate(expenseCreate), async (req, res) => {
    const { body } = inputOf(res, expenseCreate)
    const auth = getAuth(res)
    assertBranchAccess(auth, body.branchId)
    const key = operationKey(req)
    const expense = await withTenant(db, auth.context, (tx) =>
      idempotentCommand(tx, auth.context, 'expense.create', key, body, async () => {
        if (body.attachmentFileId) {
          const file = await tx.query(
            `SELECT 1 FROM files WHERE id = $1 AND purpose = 'expense_attachment' AND branch_id = $2 AND deleted_at IS NULL`,
            [body.attachmentFileId, body.branchId],
          )
          if (file.rowCount === 0) throw invalidError('Attachment not found', 'attachmentFileId')
        }
        const created = oneOrNotFound(
          (
            await tx.query<{ id: string }>(
              `INSERT INTO expenses (organization_id, branch_id, category, amount_minor, currency, spent_on, description, attachment_file_id)
             VALUES ($1, $2, $3, $4, $5, coalesce($6::date, app.organization_today()), $7, $8) RETURNING id`,
              [
                auth.context.orgId,
                body.branchId,
                body.category,
                body.amountMinor,
                await currency(tx),
                orNull(body.spentOn),
                body.description,
                orNull(body.attachmentFileId),
              ],
            )
          ).rows,
        )
        await audit(
          tx,
          auth,
          requestMeta(req),
          'expense.create',
          'expense',
          created.id,
          body.branchId,
          {
            category: body.category,
            amountMinor: body.amountMinor,
          },
        )
        const { sortKey: _sortKey, ...row } = oneOrNotFound(
          (await tx.query<{ sortKey: string }>(SELECT_EXPENSE, [created.id])).rows,
        )
        return row
      }),
    )
    res.status(201).json(expense)
  })

  router.post(
    '/expenses/:id/reverse',
    reverseExpense,
    validate(expenseReverse),
    async (req, res) => {
      const { params, body } = inputOf(res, expenseReverse)
      const auth = getAuth(res)
      const expense = await withTenant(db, auth.context, async (tx) => {
        const original = oneOrNotFound(
          (
            await tx.query<{
              branchId: string
              amountMinor: number
              reversedMinor: number
              reversesExpenseId: string | null
            }>(SELECT_EXPENSE, [params.id])
          ).rows,
          'Expense',
        )
        if (original.reversesExpenseId) throw conflictError('A reversal cannot itself be reversed')
        const remaining = original.amountMinor - original.reversedMinor
        if (remaining <= 0) throw conflictError('This expense has already been reversed')
        await tx.query(
          `INSERT INTO expenses (organization_id, branch_id, category, amount_minor, currency, spent_on, description, reverses_expense_id)
         SELECT organization_id, branch_id, category, $2, currency, app.organization_today(), $3, id FROM expenses WHERE id = $1`,
          [params.id, -remaining, `Reversal: ${body.reason}`],
        )
        await audit(
          tx,
          auth,
          requestMeta(req),
          'expense.reverse',
          'expense',
          params.id,
          original.branchId,
          {
            amountMinor: remaining,
            reason: body.reason,
          },
        )
        const { sortKey: _sortKey, ...row } = oneOrNotFound(
          (await tx.query<{ sortKey: string }>(SELECT_EXPENSE, [params.id])).rows,
        )
        return row
      })
      res.status(201).json(expense)
    },
  )

  // ---- reports ------------------------------------------------------------------------------

  router.get('/summary', read, validate(summary), async (_req, res) => {
    const { query } = inputOf(res, summary)
    const { context } = getAuth(res)
    const args = [orNull(query.branchId), query.from, query.to]
    const result = await withTenant(db, context, async (tx) => {
      const totals = oneOrNotFound(
        (
          await tx.query<{
            revenue: number
            expenses: number
            payroll: number
            outstanding: number
            overdue: number
          }>(FINANCE_SUMMARY_SQL, args)
        ).rows,
      )
      return {
        ...totals,
        net: totals.revenue - totals.expenses - totals.payroll,
        revenueByType: (await tx.query(SUMMARY_BY_INCOME, args)).rows,
        expensesByCategory: (await tx.query(SUMMARY_BY_EXPENSE, args)).rows,
      }
    })
    res.json({ from: query.from, to: query.to, branchId: query.branchId ?? null, ...result })
  })

  router.get('/students', read, financialRole, validate(financeStudentList), async (_req, res) => {
    const { query } = inputOf(res, financeStudentList)
    const { context } = getAuth(res)
    const cursor = decodeCursor(query.cursor, z.object({ n: z.string().max(200), id: uuidSchema }))
    const rawSearch = query.q?.trim() || undefined
    const rows = await withTenant(
      db,
      context,
      async (tx) =>
        (
          await tx.query<FinanceStudent & { sortKey: string }>(LIST_FINANCE_STUDENTS, [
            orNull(query.branchId),
            rawSearch ? normalizeArabic(rawSearch) : null,
            rawSearch?.toLowerCase() ?? null,
            cursor?.n ?? null,
            cursor?.id ?? null,
            query.limit + 1,
          ])
        ).rows,
    )
    const { items, more } = pageOf(rows, query.limit)
    const last = items.at(-1)
    res.json({
      items: items.map(({ sortKey: _sortKey, ...student }) => student),
      nextCursor: more && last ? encodeCursor({ n: last.sortKey, id: last.id }) : null,
    })
  })

  router.get(
    '/students/:studentId/statement',
    read,
    financialRole,
    validate(statement),
    async (_req, res) => {
      const { params, query } = inputOf(res, statement)
      const invoiceCursor = decodeCursor(query.invoiceCursor, cursorDate)
      const paymentCursor = decodeCursor(query.paymentCursor, cursorTime)
      const { context } = getAuth(res)
      const result = await withTenant(db, context, async (tx) => {
        const student = oneOrNotFound(
          (await tx.query<FinanceStudent>(SELECT_FINANCE_STUDENT, [params.studentId])).rows,
          'Student',
        )
        const invoices = (
          await tx.query<{ dueOn: string; id: string }>(STATEMENT_INVOICES, [
            params.studentId,
            invoiceCursor?.d ?? null,
            invoiceCursor?.id ?? null,
            query.limit + 1,
          ])
        ).rows
        const payments = (
          await tx.query<{ sortKey: string; id: string }>(STATEMENT_PAYMENTS, [
            params.studentId,
            paymentCursor?.t ?? null,
            paymentCursor?.id ?? null,
            query.limit + 1,
          ])
        ).rows
        const totals = oneOrNotFound((await tx.query(STATEMENT_TOTALS, [params.studentId])).rows)
        const invoicePage = pageOf(invoices, query.limit)
        const paymentPage = pageOf(payments, query.limit)
        const lastInvoice = invoicePage.items.at(-1)
        const lastPayment = paymentPage.items.at(-1)
        return {
          student,
          totals,
          invoiceNextCursor:
            invoicePage.more && lastInvoice
              ? encodeCursor({ d: lastInvoice.dueOn, id: lastInvoice.id })
              : null,
          paymentNextCursor:
            paymentPage.more && lastPayment
              ? encodeCursor({ t: lastPayment.sortKey, id: lastPayment.id })
              : null,
          invoices: invoicePage.items,
          payments: paymentPage.items.map((row) => {
            const { sortKey: _sortKey, ...rest } = row
            return rest
          }),
        }
      })
      res.json(result)
    },
  )

  return router
}
