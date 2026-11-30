import { createHash } from 'node:crypto'
import { withTenant, type TenantTx } from '@fk/db'
import {
  createServicePolicySchema,
  servicePolicyDraftSchema,
  servicePolicyActionSchema,
  newServicePolicyVersionSchema,
  quickRegistrationPolicySchema,
  registrationRulesComplete,
  cursorPageQuerySchema,
  uuidSchema,
  type ServicePolicy,
  type ServicePolicyVersion,
} from '@fk/shared'
import { Router } from 'express'
import { z } from 'zod'
import { auditInTx, requestMeta } from '../auth/audit'
import { getAuth, requireRole, requireOperation } from '../auth/middleware'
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
import { canonicalPayload } from '../http/idempotency'

const params = z.object({ serviceId: uuidSchema })
const policyParams = params.extend({ policyId: uuidSchema })
const versionParams = policyParams.extend({ versionId: uuidSchema })
const policyColumns = `id, service_id AS "serviceId", branch_id AS "branchId", name, category, created_at AS "createdAt", created_by AS "createdBy"`
const versionColumns = `id, version_number AS "versionNumber", revision::text, status, content, registration_rules AS "registrationRules", owner_user_id AS "ownerUserId", effective_from::text AS "effectiveFrom", reason, approved_at AS "approvedAt", approved_by AS "approvedBy", created_at AS "createdAt",created_by AS "createdBy",updated_at AS "updatedAt",updated_by AS "updatedBy"`
const SELECT_POLICY_HEAD = `SELECT ${policyColumns} FROM service_policies WHERE id=$1 AND service_id=$2`
const SELECT_POLICY_VERSION = `SELECT ${versionColumns} FROM service_policy_versions WHERE id=$1 AND policy_id=$2`
const LIST_POLICIES = `SELECT ${policyColumns} FROM service_policies WHERE service_id=$1 AND ($2::uuid IS NULL OR id>$2) ORDER BY id LIMIT $3`
const INSERT_POLICY = `INSERT INTO service_policies(organization_id,service_id,branch_id,name,category) VALUES($1,$2,$3,$4,$5) RETURNING ${policyColumns}`
const INSERT_QUICK_POLICY = `INSERT INTO service_policies(id,organization_id,service_id,branch_id,name,category) VALUES($1,$2,$3,$4,$5,'registration') RETURNING ${policyColumns}`
const INSERT_FIRST_VERSION = `INSERT INTO service_policy_versions(organization_id,policy_id,version_number,reason) VALUES($1,$2,1,$3) RETURNING ${versionColumns}`
const LIST_POLICY_VERSIONS = `SELECT ${versionColumns} FROM service_policy_versions WHERE policy_id=$1 AND ($2::integer IS NULL OR version_number<$2) ORDER BY version_number DESC LIMIT $3`
const SELECT_LATEST_VERSION = `SELECT ${versionColumns} FROM service_policy_versions WHERE policy_id=$1 ORDER BY version_number DESC LIMIT 1`
const INSERT_NEXT_VERSION = `INSERT INTO service_policy_versions(organization_id,policy_id,version_number,content,owner_user_id,reason,registration_rules) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb) RETURNING ${versionColumns}`
const UPDATE_POLICY_DRAFT = `UPDATE service_policy_versions SET content=$2,owner_user_id=$3,effective_from=$4,reason=$5,revision=revision+1,registration_rules=$7::jsonb WHERE id=$1 AND revision::text=$6 RETURNING ${versionColumns}`
const UPDATE_POLICY_STATUS = `UPDATE service_policy_versions SET status=$2,reason=$3,revision=revision+1 WHERE id=$1 AND revision::text=$4 RETURNING ${versionColumns}`
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const metadata = (version: ServicePolicyVersion) => ({
  versionNumber: version.versionNumber,
  revision: version.revision,
  status: version.status,
  effectiveFrom: version.effectiveFrom,
  reason: version.reason,
  contentDigest: digest(version.content),
  registrationRulesDigest: digest(version.registrationRules),
})
async function parent(tx: TenantTx, serviceId: string, policyId: string, lock = false) {
  if (lock)
    await tx.query(
      "SELECT pg_advisory_xact_lock(hashtextextended('service-policy:'||$1::uuid::text,0))",
      [policyId],
    )
  return oneOrNotFound(
    (await tx.query<ServicePolicy>(SELECT_POLICY_HEAD, [policyId, serviceId])).rows,
    'Policy',
  )
}
async function version(tx: TenantTx, policyId: string, versionId: string) {
  return oneOrNotFound(
    (await tx.query<ServicePolicyVersion>(SELECT_POLICY_VERSION, [versionId, policyId])).rows,
    'Policy version',
  )
}
export function servicePoliciesRouter({ db }: Pick<ModuleDeps, 'db'>): Router {
  const router = Router({ mergeParams: true })
  router.use(requireRole('super_admin'), requireOperation('services.read'))
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'private, no-store')
    next()
  })
  const quick = { params, body: quickRegistrationPolicySchema }
  router.post('/quick-registration', validate(quick), async (req, res) => {
    const { params: p, body } = inputOf(res, quick),
      auth = getAuth(res)
    let replayed = false
    const result = await withTenant(db, auth.context, async (tx) => {
      await tx.query(
        "SELECT pg_advisory_xact_lock(hashtextextended('service-policy:'||$1::uuid::text,0))",
        [body.policyId],
      )
      const existing = (
        await tx.query<ServicePolicy>(SELECT_POLICY_HEAD, [body.policyId, p.serviceId])
      ).rows[0]
      const content =
        body.content.trim() || 'قواعد الاشتراك موضحة في اختيارات التسجيل المعتمدة لهذه الخدمة.'
      const reason = 'حفظ وتفعيل قواعد الاشتراك من الإعداد المبسط'
      let policy: ServicePolicy, draft: ServicePolicyVersion
      if (body.expectedVersionId === null) {
        if (existing) {
          const latest = oneOrNotFound(
            (await tx.query<ServicePolicyVersion>(SELECT_LATEST_VERSION, [existing.id])).rows,
            'Policy version',
          )
          if (
            existing.createdBy === auth.user.id &&
            existing.name === body.name &&
            (existing.branchId?.toLowerCase() ?? null) === (body.branchId?.toLowerCase() ?? null) &&
            existing.category === 'registration' &&
            latest.versionNumber === 1 &&
            latest.status === 'approved' &&
            latest.approvedBy === auth.user.id &&
            latest.reason === reason &&
            latest.content === content &&
            canonicalPayload(latest.registrationRules) === canonicalPayload(body.registrationRules)
          ) {
            replayed = true
            return { policy: existing, version: latest }
          }
          throw conflictError('Registration settings changed; reload before saving')
        }
        oneOrNotFound(
          (await tx.query('SELECT id FROM education_services WHERE id=$1', [p.serviceId])).rows,
          'Service',
        )
        policy = oneOrNotFound(
          (
            await tx.query<ServicePolicy>(INSERT_QUICK_POLICY, [
              body.policyId,
              auth.context.orgId,
              p.serviceId,
              body.branchId,
              body.name,
            ])
          ).rows,
          'Policy',
        )
        draft = oneOrNotFound(
          (
            await tx.query<ServicePolicyVersion>(INSERT_FIRST_VERSION, [
              auth.context.orgId,
              policy.id,
              reason,
            ])
          ).rows,
          'Policy version',
        )
      } else {
        policy = await parent(tx, p.serviceId, body.policyId)
        if (
          policy.category !== 'registration' ||
          policy.name !== body.name ||
          (policy.branchId?.toLowerCase() ?? null) !== (body.branchId?.toLowerCase() ?? null)
        )
          throw conflictError('Registration settings changed; reload before saving')
        const before = oneOrNotFound(
          (await tx.query<ServicePolicyVersion>(SELECT_LATEST_VERSION, [policy.id])).rows,
          'Policy version',
        )
        if (
          before.id !== body.expectedVersionId.toLowerCase() ||
          before.revision !== body.expectedRevision ||
          before.status === 'submitted'
        )
          throw conflictError('Registration settings changed; reload before saving')
        if (before.status === 'approved') {
          if (before.versionNumber >= 2147483647)
            throw conflictError('Registration settings version limit reached')
          draft = oneOrNotFound(
            (
              await tx.query<ServicePolicyVersion>(INSERT_NEXT_VERSION, [
                auth.context.orgId,
                policy.id,
                before.versionNumber + 1,
                before.content,
                auth.user.id,
                reason,
                JSON.stringify(body.registrationRules),
              ])
            ).rows,
            'Policy version',
          )
        } else draft = before
      }
      const today = (
        await tx.query<{ today: string }>('SELECT app.organization_today()::text AS today')
      ).rows[0]!.today
      let current = oneOrNotFound(
        (
          await tx.query<ServicePolicyVersion>(UPDATE_POLICY_DRAFT, [
            draft.id,
            content,
            auth.user.id,
            today,
            reason,
            draft.revision,
            JSON.stringify(body.registrationRules),
          ])
        ).rows,
        'Policy version',
      )
      for (const status of ['submitted', 'approved'])
        current = oneOrNotFound(
          (
            await tx.query<ServicePolicyVersion>(UPDATE_POLICY_STATUS, [
              current.id,
              status,
              reason,
              current.revision,
            ])
          ).rows,
          'Policy version',
        )
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'policy.quick_registration_activated',
          entity: 'service_policy',
          entityId: policy.id,
          branchId: policy.branchId,
          after: { ...metadata(current), workflow: ['draft_saved', 'submitted', 'approved'] },
        },
        requestMeta(req),
      )
      return { policy, version: current }
    })
    res
      .status(body.expectedVersionId === null && !replayed ? 201 : 200)
      .json({ ...result, replayed })
  })
  const list = { params, query: cursorPageQuerySchema }
  router.get('/', validate(list), async (_req, res) => {
    const { params: p, query } = inputOf(res, list),
      auth = getAuth(res)
    const fingerprint = digest([auth.context.orgId, auth.user.id, p.serviceId])
    const cursor = decodeCursor(query.cursor, z.object({ id: uuidSchema, filter: z.string() }))
    if (cursor && cursor.filter !== fingerprint)
      throw conflictError('List filters changed; start from the first page')
    const rows = await withTenant(
      db,
      auth.context,
      async (tx) => {
        oneOrNotFound(
          (await tx.query('SELECT id FROM education_services WHERE id=$1', [p.serviceId])).rows,
          'Service',
        )
        return (
          await tx.query<ServicePolicy>(LIST_POLICIES, [
            p.serviceId,
            cursor?.id ?? null,
            query.limit + 1,
          ])
        ).rows
      },
      { readOnly: true },
    )
    const { items, more } = pageOf(rows, query.limit)
    res.json({
      items,
      nextCursor: more ? encodeCursor({ id: items.at(-1)!.id, filter: fingerprint }) : null,
    })
  })
  const create = { params, body: createServicePolicySchema }
  router.post('/', validate(create), async (req, res) => {
    const { params: p, body } = inputOf(res, create),
      auth = getAuth(res)
    const result = await withTenant(db, auth.context, async (tx) => {
      oneOrNotFound(
        (await tx.query('SELECT id FROM education_services WHERE id=$1', [p.serviceId])).rows,
        'Service',
      )
      const policy = oneOrNotFound(
        (
          await tx.query<ServicePolicy>(INSERT_POLICY, [
            auth.context.orgId,
            p.serviceId,
            body.branchId,
            body.name,
            body.category,
          ])
        ).rows,
        'Policy',
      )
      const draft = oneOrNotFound(
        (
          await tx.query<ServicePolicyVersion>(INSERT_FIRST_VERSION, [
            auth.context.orgId,
            policy.id,
            body.reason,
          ])
        ).rows,
        'Policy version',
      )
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'policy.create',
          entity: 'service_policy',
          entityId: policy.id,
          branchId: policy.branchId,
          after: { name: policy.name, category: policy.category, ...metadata(draft) },
        },
        requestMeta(req),
      )
      return { policy, version: draft }
    })
    res.status(201).json(result)
  })
  const detail = { params: policyParams, query: cursorPageQuerySchema }
  router.get('/:policyId', validate(detail), async (_req, res) => {
    const { params: p, query } = inputOf(res, detail),
      auth = getAuth(res)
    const fingerprint = digest([auth.context.orgId, auth.user.id, p.serviceId, p.policyId])
    const cursor = decodeCursor(
      query.cursor,
      z.object({ number: z.number().int().positive(), filter: z.string() }),
    )
    if (cursor && cursor.filter !== fingerprint)
      throw conflictError('List filters changed; start from the first page')
    const result = await withTenant(
      db,
      auth.context,
      async (tx) => {
        const policy = await parent(tx, p.serviceId, p.policyId)
        const today = (
          await tx.query<{ today: string }>('SELECT app.organization_today()::text AS today')
        ).rows[0]!.today
        const rows = (
          await tx.query<ServicePolicyVersion>(LIST_POLICY_VERSIONS, [
            policy.id,
            cursor?.number ?? null,
            query.limit + 1,
          ])
        ).rows
        const { items, more } = pageOf(rows, query.limit)
        const effective = (
          await tx.query<Pick<ServicePolicyVersion, 'id' | 'registrationRules'>>(
            `SELECT v.id,v.registration_rules AS "registrationRules" FROM service_policy_versions v JOIN education_services s ON s.id=$2
        WHERE v.policy_id=$1 AND v.status='approved' AND v.effective_from<=app.organization_today() AND s.status='active'
          AND ($3::uuid IS NULL OR EXISTS(SELECT 1 FROM branches b WHERE b.id=$3 AND b.status='active' AND b.deleted_at IS NULL))
        ORDER BY v.version_number DESC LIMIT 1`,
            [policy.id, policy.serviceId, policy.branchId],
          )
        ).rows[0]
        return {
          policy,
          today,
          effectiveVersionId: effective?.id ?? null,
          effectiveRegistrationRulesVersionId:
            effective && registrationRulesComplete(effective.registrationRules)
              ? effective.id
              : null,
          versions: items,
          nextCursor: more
            ? encodeCursor({ number: items.at(-1)!.versionNumber, filter: fingerprint })
            : null,
        }
      },
      { readOnly: true },
    )
    res.json(result)
  })
  const next = { params: policyParams, body: newServicePolicyVersionSchema }
  router.post('/:policyId/versions', validate(next), async (req, res) => {
    const { params: p, body } = inputOf(res, next),
      auth = getAuth(res)
    const result = await withTenant(db, auth.context, async (tx) => {
      const policy = await parent(tx, p.serviceId, p.policyId, true)
      const previous = (await tx.query<ServicePolicyVersion>(SELECT_LATEST_VERSION, [policy.id]))
        .rows[0]
      if (
        (previous?.versionNumber ?? 0) !== body.expectedLatestVersion ||
        previous?.status !== 'approved'
      )
        throw conflictError('A draft exists or the policy changed; reload before saving')
      const created = oneOrNotFound(
        (
          await tx.query<ServicePolicyVersion>(INSERT_NEXT_VERSION, [
            auth.context.orgId,
            policy.id,
            previous.versionNumber + 1,
            previous.content,
            previous.ownerUserId,
            body.reason,
            previous.registrationRules === null ? null : JSON.stringify(previous.registrationRules),
          ])
        ).rows,
        'Policy version',
      )
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'policy.version_created',
          entity: 'service_policy',
          entityId: policy.id,
          branchId: policy.branchId,
          after: metadata(created),
        },
        requestMeta(req),
      )
      return created
    })
    res.status(201).json(result)
  })
  const save = { params: versionParams, body: servicePolicyDraftSchema }
  router.put('/:policyId/versions/:versionId', validate(save), async (req, res) => {
    const { params: p, body } = inputOf(res, save),
      auth = getAuth(res)
    const result = await withTenant(db, auth.context, async (tx) => {
      const policy = await parent(tx, p.serviceId, p.policyId, true),
        before = await version(tx, policy.id, p.versionId)
      if (
        before.revision !== body.expectedRevision ||
        !['draft', 'returned'].includes(before.status)
      )
        throw conflictError('This policy version changed or is locked; reload before saving')
      const after = oneOrNotFound(
        (
          await tx.query<ServicePolicyVersion>(UPDATE_POLICY_DRAFT, [
            before.id,
            body.content,
            body.ownerUserId,
            body.effectiveFrom,
            body.reason,
            body.expectedRevision,
            (body.registrationRules === undefined
              ? before.registrationRules
              : body.registrationRules) === null
              ? null
              : JSON.stringify(
                  body.registrationRules === undefined
                    ? before.registrationRules
                    : body.registrationRules,
                ),
          ])
        ).rows,
        'Policy version',
      )
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'policy.draft_saved',
          entity: 'service_policy',
          entityId: policy.id,
          branchId: policy.branchId,
          before: metadata(before),
          after: metadata(after),
        },
        requestMeta(req),
      )
      return after
    })
    res.json(result)
  })
  const action = { params: versionParams, body: servicePolicyActionSchema }
  router.post('/:policyId/versions/:versionId/actions', validate(action), async (req, res) => {
    const { params: p, body } = inputOf(res, action),
      auth = getAuth(res)
    const result = await withTenant(db, auth.context, async (tx) => {
      const policy = await parent(tx, p.serviceId, p.policyId, true),
        before = await version(tx, policy.id, p.versionId)
      const allowed = body.action === 'submit' ? ['draft', 'returned'] : ['submitted']
      if (before.revision !== body.expectedRevision || !allowed.includes(before.status))
        throw conflictError('This policy version changed or is locked; reload before saving')
      const status = { submit: 'submitted', return: 'returned', approve: 'approved' }[body.action]
      const after = oneOrNotFound(
        (
          await tx.query<ServicePolicyVersion>(UPDATE_POLICY_STATUS, [
            before.id,
            status,
            body.reason,
            body.expectedRevision,
          ])
        ).rows,
        'Policy version',
      )
      await auditInTx(
        tx,
        auth.context,
        {
          action: `policy.${body.action}`,
          entity: 'service_policy',
          entityId: policy.id,
          branchId: policy.branchId,
          before: metadata(before),
          after: metadata(after),
        },
        requestMeta(req),
      )
      return after
    })
    res.json(result)
  })
  return router
}
