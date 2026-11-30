import { serviceLifecycleRouter } from './service-lifecycle'
import { createHash } from 'node:crypto'
import { withTenant, type TenantTx } from '@fk/db'
import {
  blankServiceAgreement,
  createServiceRequestSchema,
  serviceRequestDraftSchema,
  serviceAgreementDraftGaps,
  cursorPageQuerySchema,
  serviceScopeRevisionSchema,
  uuidSchema,
  confirmServiceRequestSchema,
  assignServiceGroupSchema,
  type ServiceRequest,
  type ServiceRequestVersion,
  type ServiceRequestDetail,
} from '@fk/shared'
import { Router } from 'express'
import { z } from 'zod'
import { auditInTx, requestMeta } from '../auth/audit'
import { getAuth, requireRole, requireOperation, requireAccess } from '../auth/middleware'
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
import { serviceInvoiceIssue } from './service-invoices'
import { serviceMonthlyBilling } from './service-monthly-invoices'
import { serviceEnrollment, serviceConfirmation } from './service-enrollments'
import { serviceGroupAssignment, serviceGroupAssignmentOptions } from './service-group-assignments'
const params = z.object({ id: uuidSchema }),
  pair = params.extend({ requestId: uuidSchema })
const HC = `id,learner_id AS "learnerId",service_id AS "serviceId",branch_id AS "branchId",service_name AS "serviceName",branch_name AS "branchName",created_at AS "createdAt",created_by AS "createdBy"`
const VC = `revision::text,group_id AS "groupId",group_name AS "groupName",policy_id AS "policyId",policy_version_id AS "policyVersionId",policy_snapshot AS "policySnapshot",offer_version_id AS "offerVersionId",offer_snapshot AS "offerSnapshot",level_name AS "levelName",starts_on::text AS "startsOn",ends_on::text AS "endsOn",agreement,reason,created_at AS "createdAt",created_by AS "createdBy"`
const INSERT_VERSION = `INSERT INTO service_registration_request_versions(organization_id,request_id,revision,group_id,policy_id,policy_version_id,level_name,starts_on,ends_on,agreement,reason,created_by,offer_version_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,$13)`
const SELECT_HEADER = `SELECT ${HC} FROM service_registration_requests WHERE id=$1 AND learner_id=$2`
const SELECT_CURRENT = `SELECT ${VC} FROM service_registration_request_versions WHERE request_id=$1 ORDER BY revision DESC LIMIT 1`
const SELECT_HISTORY = `SELECT ${VC} FROM service_registration_request_versions WHERE request_id=$1 AND ($2::bigint IS NULL OR revision<$2) ORDER BY revision DESC LIMIT $3`
const SELECT_LIST = `SELECT ${HC} FROM service_registration_requests WHERE learner_id=$1 AND ($2::uuid IS NULL OR id<$2) ORDER BY id DESC LIMIT $3`
const SELECT_KEY = `SELECT ${HC},request_hash AS "requestHash" FROM service_registration_requests WHERE created_by=$1 AND request_key=$2`
const INSERT_HEADER = `INSERT INTO service_registration_requests(organization_id,learner_id,service_id,branch_id,request_key,request_hash,created_by) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING ${HC}`
const digest = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex')
async function learner(tx: TenantTx, id: string) {
  oneOrNotFound((await tx.query('SELECT id FROM learners WHERE id=$1', [id])).rows, 'Learner')
}
async function header(tx: TenantTx, learnerId: string, id: string) {
  return oneOrNotFound(
    (await tx.query<ServiceRequest>(SELECT_HEADER, [id, learnerId])).rows,
    'Service request',
  )
}
export async function detail(
  tx: TenantTx,
  h: ServiceRequest,
  cursor: string | null,
  limit: number,
  filter: string,
): Promise<ServiceRequestDetail> {
  const current = oneOrNotFound(
    (await tx.query<ServiceRequestVersion>(SELECT_CURRENT, [h.id])).rows,
    'Service request draft',
  )
  const rows = (await tx.query<ServiceRequestVersion>(SELECT_HISTORY, [h.id, cursor, limit + 1]))
    .rows
  const { items, more } = pageOf(rows, limit)
  const today = (
    await tx.query<{ today: string }>('SELECT app.organization_today()::text AS today')
  ).rows[0]!.today
  const policyCurrent =
    current.policySnapshot !== null &&
    (
      await tx.query<{ valid: boolean }>(
        `SELECT EXISTS(
 SELECT 1 FROM service_policy_versions v JOIN education_services s ON s.id=$4 JOIN branches b ON b.id=$5
 WHERE v.id=$1 AND v.policy_id=$2 AND v.revision::text=$3 AND v.status='approved' AND v.effective_from<=app.organization_today()
 AND s.status='active' AND b.status='active' AND b.deleted_at IS NULL AND app.course_registration_rules_complete(v.registration_rules)
 AND NOT EXISTS(SELECT 1 FROM service_policy_versions newer WHERE newer.policy_id=v.policy_id AND newer.status='approved' AND newer.effective_from<=app.organization_today() AND newer.version_number>v.version_number)) AS valid`,
        [
          current.policyVersionId,
          current.policyId,
          current.policySnapshot.revision,
          h.serviceId,
          h.branchId,
        ],
      )
    ).rows[0]!.valid
  const financialAccess = (
    await tx.query<{ allowed: boolean }>(
      "SELECT app.has_permission('finance') AND app.has_permission('finance.read') AS allowed",
    )
  ).rows[0]!.allowed
  const invoiceIssued = (
    await tx.query<{ issued: boolean }>(
      `SELECT EXISTS(SELECT 1 FROM service_invoice_issues WHERE request_id=$1 UNION ALL SELECT 1 FROM service_monthly_agreements WHERE request_id=$1) AS issued`,
      [h.id],
    )
  ).rows[0]!.issued
  const invoiceIssue = financialAccess ? await serviceInvoiceIssue(tx, h.id) : null
  const monthlyBilling = financialAccess ? await serviceMonthlyBilling(tx, h.id) : null
  const financialTotals = invoiceIssue ?? monthlyBilling
  const enrollment = await serviceEnrollment(tx, h.id)
  const groupAssignment = await serviceGroupAssignment(tx, h.id)
  const lifecycle = financialAccess
    ? (
        await tx.query<{ state: NonNullable<ServiceRequestDetail['lifecycle']> }>(
          'SELECT app.service_subscription_status($1) AS state',
          [h.id],
        )
      ).rows[0]!.state
    : null
  return {
    request: h,
    today,
    revision: current.revision,
    current,
    history: items,
    nextCursor: more ? encodeCursor({ revision: items.at(-1)!.revision, filter }) : null,
    policyCurrent,
    invoiceIssue,
    monthlyBilling,
    financialAccess,
    invoiceIssued,
    enrollment,
    groupAssignment,
    lifecycle,
    confirmation: await serviceConfirmation(tx, h, current, today, enrollment, invoiceIssued),
    financeAccountId:
      (
        await tx.query<{ id: string }>(
          `SELECT id FROM finance_ledger_accounts WHERE kind='service' AND learner_id=$1 AND service_id=$2 AND branch_id=$3 AND currency=$4`,
          [h.learnerId, h.serviceId, h.branchId, current.agreement.currency],
        )
      ).rows[0]?.id ?? null,
    offerEvaluation: current.offerSnapshot ? await evaluateOffer(tx, h, current) : null,
    agreementGaps: serviceAgreementDraftGaps(current.agreement),
    states: {
      registration: lifecycle?.state ?? (enrollment ? 'confirmed' : 'draft'),
      seat:
        lifecycle?.state === 'cancelled' || lifecycle?.state === 'ended'
          ? 'released'
          : enrollment
            ? enrollment.groupId
              ? 'reserved'
              : !financialAccess
                ? 'unavailable'
                : groupAssignment
                  ? 'reserved'
                  : 'awaiting_assignment'
            : 'unreserved',
      payment: !financialAccess
        ? 'unavailable'
        : !financialTotals
          ? 'not_issued'
          : financialTotals.totalMinor === 0
            ? 'settled'
            : financialTotals.outstandingMinor <= 0
              ? 'paid'
              : financialTotals.paidMinor > 0
                ? 'partial'
                : 'unpaid',
    },
  }
}
async function evaluateOffer(tx: TenantTx, h: ServiceRequest, v: ServiceRequestVersion) {
  const definition = v.offerSnapshot!.definition
  const row = (
    await tx.query<{ current: boolean; ageMonths: number }>(
      `SELECT app.service_offer_current($1) AS current,app.completed_age_months(dob,$2::date) AS "ageMonths" FROM learners WHERE id=$3`,
      [v.offerVersionId, definition.ageOn, h.learnerId],
    )
  ).rows[0]!
  const periodEligible = Boolean(
    v.startsOn &&
    definition.startsOn &&
    (definition.agreement.billingModel === 'fixed_total'
      ? v.startsOn === definition.startsOn && v.endsOn === definition.endsOn
      : v.startsOn >= definition.startsOn &&
        (!definition.endsOn || v.startsOn <= definition.endsOn) &&
        (!definition.endsOn || (!!v.endsOn && v.endsOn <= definition.endsOn))),
  )
  return {
    ...row,
    ageEligible:
      row.ageMonths >= definition.minAgeMonths! &&
      (definition.ageMaxMode === 'unbounded' || row.ageMonths <= definition.maxAgeMonths!),
    periodEligible,
    capacity: definition.capacity!,
    capacityAllocated: false as const,
  }
}
const historyCursor = z.object({
  revision: serviceScopeRevisionSchema.refine((v) => v !== '0'),
  filter: z.string(),
})
export function serviceRequestsRouter({ db }: Pick<ModuleDeps, 'db'>) {
  const router = Router({ mergeParams: true })
  router.use(requireRole('super_admin'), requireOperation('learners.read'))
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'private, no-store')
    next()
  })
  const list = { params, query: cursorPageQuerySchema }
  router.get('/', validate(list), async (_req, res) => {
    const { params: p, query } = inputOf(res, list),
      auth = getAuth(res),
      filter = digest([auth.context.orgId, auth.user.id, p.id])
    const cursor = decodeCursor(query.cursor, z.object({ id: uuidSchema, filter: z.string() }))
    if (cursor && cursor.filter !== filter)
      throw conflictError('List filters changed; start from the first page')
    const rows = await withTenant(
      db,
      auth.context,
      async (tx) => {
        await learner(tx, p.id)
        return (
          await tx.query<ServiceRequest>(SELECT_LIST, [p.id, cursor?.id ?? null, query.limit + 1])
        ).rows
      },
      { readOnly: true },
    )
    const { items, more } = pageOf(rows, query.limit)
    res.json({ items, nextCursor: more ? encodeCursor({ id: items.at(-1)!.id, filter }) : null })
  })
  router.use('/:requestId/lifecycle', serviceLifecycleRouter({ db }))
  const create = { params, body: createServiceRequestSchema }
  router.post('/', requireOperation('learners.write'), validate(create), async (req, res) => {
    const { params: p, body } = inputOf(res, create),
      auth = getAuth(res),
      requestHash = digest([
        p.id.toLowerCase(),
        body.serviceId.toLowerCase(),
        body.branchId.toLowerCase(),
        body.reason,
      ])
    let replayed = false
    const result = await withTenant(db, auth.context, async (tx) => {
      await learner(tx, p.id)
      await tx.query(
        "SELECT pg_advisory_xact_lock(hashtextextended('service-request-key:'||$1::uuid::text||':'||$2::uuid::text,0))",
        [auth.user.id, body.requestKey],
      )
      const previous = (
        await tx.query<ServiceRequest & { requestHash: string }>(SELECT_KEY, [
          auth.user.id,
          body.requestKey,
        ])
      ).rows[0]
      if (previous) {
        if (previous.requestHash !== requestHash)
          throw conflictError('Service request key was already used for different data')
        replayed = true
        return detail(
          tx,
          await header(tx, p.id, previous.id),
          null,
          20,
          digest([auth.context.orgId, auth.user.id, p.id, previous.id]),
        )
      }
      const h = oneOrNotFound(
        (
          await tx.query<ServiceRequest>(INSERT_HEADER, [
            auth.context.orgId,
            p.id,
            body.serviceId,
            body.branchId,
            body.requestKey,
            requestHash,
            auth.user.id,
          ])
        ).rows,
        'Service request',
      )
      await tx.query(INSERT_VERSION, [
        auth.context.orgId,
        h.id,
        '1',
        null,
        null,
        null,
        '',
        null,
        null,
        JSON.stringify(blankServiceAgreement()),
        body.reason,
        auth.user.id,
        null,
      ])
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'service_request.create',
          entity: 'service_request',
          entityId: h.id,
          branchId: h.branchId,
          after: { revision: '1', learnerId: p.id, serviceId: h.serviceId, reason: body.reason },
        },
        requestMeta(req),
      )
      return detail(tx, h, null, 20, digest([auth.context.orgId, auth.user.id, p.id, h.id]))
    })
    res.status(replayed ? 200 : 201).json({ ...result, replayed })
  })
  const read = { params: pair, query: cursorPageQuerySchema }
  router.get('/:requestId', validate(read), async (_req, res) => {
    const { params: p, query } = inputOf(res, read),
      auth = getAuth(res),
      filter = digest([auth.context.orgId, auth.user.id, p.id, p.requestId]),
      cursor = decodeCursor(query.cursor, historyCursor)
    if (cursor && cursor.filter !== filter)
      throw conflictError('List filters changed; start from the first page')
    res.json(
      await withTenant(
        db,
        auth.context,
        async (tx) =>
          detail(
            tx,
            await header(tx, p.id, p.requestId),
            cursor?.revision ?? null,
            query.limit,
            filter,
          ),
        { readOnly: true },
      ),
    )
  })
  const confirm = { params: pair, body: confirmServiceRequestSchema }
  const assignmentOptions = { params: pair, query: cursorPageQuerySchema }
  router.get(
    '/:requestId/assignment-options',
    requireOperation('services.read'),
    requireAccess('payments', 'read'),
    validate(assignmentOptions),
    async (_req, res) => {
      const { params: p, query } = inputOf(res, assignmentOptions),
        auth = getAuth(res),
        filter = digest([
          auth.context.orgId,
          auth.user.id,
          p.id,
          p.requestId,
          'assignment-options',
        ]),
        cursor = decodeCursor(query.cursor, z.object({ id: uuidSchema, filter: z.string() }))
      if (cursor && cursor.filter !== filter)
        throw conflictError('List filters changed; start from the first page')
      res.json(
        await withTenant(
          db,
          auth.context,
          async (tx) => {
            const d = await detail(tx, await header(tx, p.id, p.requestId), null, 20, filter)
            const rows = await serviceGroupAssignmentOptions(
              tx,
              d,
              cursor?.id ?? null,
              query.limit + 1,
            )
            const { items, more } = pageOf(rows, query.limit)
            return {
              items,
              nextCursor: more ? encodeCursor({ id: items.at(-1)!.groupId, filter }) : null,
              requestRevision: d.revision,
              today: d.today,
            }
          },
          { readOnly: true },
        ),
      )
    },
  )
  const assignGroup = { params: pair, body: assignServiceGroupSchema }
  router.post(
    '/:requestId/assign-group',
    requireOperation('learners.write'),
    requireOperation('services.read'),
    requireAccess('payments', 'read'),
    validate(assignGroup),
    async (req, res) => {
      const { params: p, body } = inputOf(res, assignGroup),
        auth = getAuth(res),
        filter = digest([auth.context.orgId, auth.user.id, p.id, p.requestId])
      let replayed = false
      const result = await withTenant(db, auth.context, async (tx) => {
        await tx.query(
          "SELECT pg_advisory_xact_lock(hashtextextended('service-request:'||$1::uuid::text,0))",
          [p.requestId],
        )
        const h = await header(tx, p.id, p.requestId),
          before = await detail(tx, h, null, 20, filter),
          previous = before.groupAssignment
        if (previous) {
          if (
            previous.requestRevision !== body.expectedRevision ||
            previous.groupId !== body.groupId ||
            previous.capacityVersionId !== body.expectedCapacityVersionId ||
            previous.reason !== body.reason
          )
            throw conflictError('Service group already assigned with different data')
          replayed = true
          return before
        }
        if (before.revision !== body.expectedRevision)
          throw conflictError('Service request draft changed; reload before saving')
        const candidate = (
          await serviceGroupAssignmentOptions(tx, before, null, 1, body.groupId)
        )[0]
        if (candidate && candidate.capacityVersionId !== body.expectedCapacityVersionId)
          throw conflictError('Service group capacity plan changed; reload before assigning')
        if (!candidate?.eligible)
          throw conflictError(
            'Service group assignment conditions changed; reload before assigning',
          )
        const assignment = oneOrNotFound(
          (
            await tx.query<{ id: string }>(
              `INSERT INTO service_group_assignments(organization_id,enrollment_id,group_id,capacity_version_id,reason) VALUES($1,$2,$3,$4,$5) RETURNING id`,
              [
                auth.context.orgId,
                before.enrollment!.id,
                body.groupId,
                body.expectedCapacityVersionId,
                body.reason,
              ],
            )
          ).rows,
          'Service group assignment',
        )
        await auditInTx(
          tx,
          auth.context,
          {
            action: 'service_group_assignment.assign',
            entity: 'service_group_assignment',
            entityId: assignment.id,
            branchId: h.branchId,
            after: {
              requestId: h.id,
              requestRevision: body.expectedRevision,
              enrollmentId: before.enrollment!.id,
              groupId: body.groupId,
              capacityVersionId: body.expectedCapacityVersionId,
              reason: body.reason,
            },
          },
          requestMeta(req),
        )
        return detail(tx, h, null, 20, filter)
      })
      res.status(replayed ? 200 : 201).json({ ...result, replayed })
    },
  )
  router.post(
    '/:requestId/confirm',
    requireOperation('learners.write'),
    requireOperation('services.read'),
    requireAccess('payments', 'read'),
    validate(confirm),
    async (req, res) => {
      const { params: p, body } = inputOf(res, confirm),
        auth = getAuth(res),
        filter = digest([auth.context.orgId, auth.user.id, p.id, p.requestId])
      let replayed = false
      const result = await withTenant(db, auth.context, async (tx) => {
        await tx.query(
          "SELECT pg_advisory_xact_lock(hashtextextended('service-request:'||$1::uuid::text,0))",
          [p.requestId],
        )
        const h = await header(tx, p.id, p.requestId),
          before = await detail(tx, h, null, 20, filter)
        if (before.enrollment) {
          if (
            before.enrollment.requestRevision !== body.expectedRevision ||
            before.enrollment.reason !== body.reason
          )
            throw conflictError('Service request already confirmed with different data')
          replayed = true
          return before
        }
        if (before.revision !== body.expectedRevision)
          throw conflictError('Service request draft changed; reload before saving')
        if (!before.confirmation.eligible)
          throw conflictError('Service confirmation conditions changed; reload before confirming')
        const created = oneOrNotFound(
          (
            await tx.query<{ id: string }>(
              `INSERT INTO service_enrollments(organization_id,request_id,request_revision,reason) VALUES($1,$2,$3,$4) RETURNING id`,
              [auth.context.orgId, h.id, body.expectedRevision, body.reason],
            )
          ).rows,
          'Service enrollment',
        )
        await auditInTx(
          tx,
          auth.context,
          {
            action: 'service_enrollment.confirm',
            entity: 'service_enrollment',
            entityId: created.id,
            branchId: h.branchId,
            after: {
              requestId: h.id,
              requestRevision: body.expectedRevision,
              invoiceIssueId: before.invoiceIssue?.id ?? null,
              monthlyAgreementId: before.monthlyBilling?.agreementId ?? null,
              groupId: before.current.groupId,
              reason: body.reason,
            },
          },
          requestMeta(req),
        )
        return detail(tx, h, null, 20, filter)
      })
      res.status(replayed ? 200 : 201).json({ ...result, replayed })
    },
  )
  const write = { params: pair, body: serviceRequestDraftSchema }
  router.put(
    '/:requestId',
    requireOperation('learners.write'),
    validate(write),
    async (req, res) => {
      const { params: p, body } = inputOf(res, write),
        auth = getAuth(res),
        filter = digest([auth.context.orgId, auth.user.id, p.id, p.requestId])
      res.json(
        await withTenant(db, auth.context, async (tx) => {
          await tx.query(
            "SELECT pg_advisory_xact_lock(hashtextextended('service-request:'||$1::uuid::text,0))",
            [p.requestId],
          )
          const h = await header(tx, p.id, p.requestId),
            before = (
              await tx.query<{ revision: string; offerVersionId: string | null }>(
                'SELECT revision::text,offer_version_id AS "offerVersionId" FROM service_registration_request_versions WHERE request_id=$1 ORDER BY revision DESC LIMIT 1',
                [h.id],
              )
            ).rows[0]!
          if (before.revision !== body.expectedRevision)
            throw conflictError('Service request draft changed; reload before saving')
          if (
            (
              await tx.query<{ issued: boolean }>(
                `SELECT EXISTS(SELECT 1 FROM service_invoice_issues WHERE request_id=$1 UNION ALL SELECT 1 FROM service_monthly_agreements WHERE request_id=$1) AS issued`,
                [h.id],
              )
            ).rows[0]!.issued
          )
            throw conflictError('Service request already invoiced; open its financial account')
          if (before.revision === '9223372036854775807')
            throw conflictError('Service request revision limit reached')
          const revision = (BigInt(before.revision) + 1n).toString()
          await tx.query(INSERT_VERSION, [
            auth.context.orgId,
            h.id,
            revision,
            body.groupId,
            body.policyId,
            body.policyVersionId,
            body.levelName,
            body.startsOn,
            body.endsOn,
            JSON.stringify(body.agreement),
            body.reason,
            auth.user.id,
            body.offerVersionId === undefined ? before.offerVersionId : body.offerVersionId,
          ])
          await auditInTx(
            tx,
            auth.context,
            {
              action: 'service_request.draft_saved',
              entity: 'service_request',
              entityId: h.id,
              branchId: h.branchId,
              after: { revision, reason: body.reason, draftDigest: digest(body) },
            },
            requestMeta(req),
          )
          return detail(tx, h, null, 20, filter)
        }),
      )
    },
  )
  return router
}
