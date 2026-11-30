import { createHash } from 'node:crypto'
import { withTenant, type TenantTx } from '@fk/db'
import {
  blankServiceOffer,
  createServiceOfferSchema,
  serviceOfferDraftSchema,
  servicePolicyActionSchema,
  newServicePolicyVersionSchema,
  cursorPageQuerySchema,
  uuidSchema,
  type ServiceOffer,
  type ServiceOfferVersion,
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
const params = z.object({ serviceId: uuidSchema, groupId: uuidSchema }),
  vp = params.extend({ versionId: uuidSchema })
const HC = `id,service_id AS "serviceId",group_id AS "groupId",branch_id AS "branchId",name,group_name AS "groupName",created_at AS "createdAt",created_by AS "createdBy"`
const VC = `id,version_number AS "versionNumber",revision::text,status,definition,policy_id AS "policyId",policy_version_id AS "policyVersionId",policy_snapshot AS "policySnapshot",effective_from::text AS "effectiveFrom",reason,created_at AS "createdAt",created_by AS "createdBy",updated_at AS "updatedAt",updated_by AS "updatedBy",approved_at AS "approvedAt",approved_by AS "approvedBy"`
const HEAD = `SELECT ${HC} FROM service_offers WHERE service_id=$1 AND group_id=$2`
const VERSION = `SELECT ${VC} FROM service_offer_versions WHERE offer_id=$1 AND id=$2`
const LATEST = `SELECT ${VC} FROM service_offer_versions WHERE offer_id=$1 ORDER BY version_number DESC LIMIT 1`
const HISTORY = `SELECT ${VC} FROM service_offer_versions WHERE offer_id=$1 AND ($2::integer IS NULL OR version_number<$2) ORDER BY version_number DESC LIMIT $3`
const EFFECTIVE = `SELECT ${VC} FROM service_offer_versions WHERE offer_id=$1 AND app.service_offer_current(id) ORDER BY version_number DESC LIMIT 1`
const INSERT_HEAD = `INSERT INTO service_offers(organization_id,service_id,group_id,name) VALUES($1,$2,$3,$4) RETURNING ${HC}`
const INSERT_VERSION = `INSERT INTO service_offer_versions(organization_id,offer_id,version_number,definition,policy_id,policy_version_id,reason) VALUES($1,$2,$3,$4::jsonb,$5,$6,$7) RETURNING ${VC}`
const SAVE = `UPDATE service_offer_versions SET definition=$2::jsonb,policy_id=$3,policy_version_id=$4,effective_from=$5,reason=$6,revision=revision+1 WHERE id=$1 AND revision::text=$7 RETURNING ${VC}`
const ACTION = `UPDATE service_offer_versions SET status=$2,reason=$3,revision=revision+1 WHERE id=$1 AND revision::text=$4 RETURNING ${VC}`
const digest = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex')
const metadata = (v: ServiceOfferVersion) => ({
  versionNumber: v.versionNumber,
  revision: v.revision,
  status: v.status,
  effectiveFrom: v.effectiveFrom,
  reason: v.reason,
  definitionDigest: digest(v.definition),
  policyVersionId: v.policyVersionId,
})
async function head(tx: TenantTx, serviceId: string, groupId: string, lock = false) {
  if (lock)
    await tx.query(
      "SELECT pg_advisory_xact_lock(hashtextextended('service-offer-group:'||$1::uuid::text,0))",
      [groupId],
    )
  oneOrNotFound(
    (
      await tx.query('SELECT id FROM service_groups WHERE service_id=$1 AND id=$2', [
        serviceId,
        groupId,
      ])
    ).rows,
    'Service group',
  )
  const h = (await tx.query<ServiceOffer>(HEAD, [serviceId, groupId])).rows[0] ?? null
  if (lock && h)
    await tx.query(
      "SELECT pg_advisory_xact_lock(hashtextextended('service-offer:'||$1::uuid::text,0))",
      [h.id],
    )
  return h
}
async function version(tx: TenantTx, offerId: string, id: string) {
  return oneOrNotFound(
    (await tx.query<ServiceOfferVersion>(VERSION, [offerId, id])).rows,
    'Offer version',
  )
}
export function serviceOffersRouter({ db }: Pick<ModuleDeps, 'db'>) {
  const router = Router({ mergeParams: true })
  router.use(requireRole('super_admin'), requireOperation('services.read'))
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'private, no-store')
    next()
  })
  const read = { params, query: cursorPageQuerySchema }
  router.get('/', validate(read), async (_req, res) => {
    const { params: p, query } = inputOf(res, read),
      auth = getAuth(res),
      filter = digest([auth.context.orgId, auth.user.id, p.serviceId, p.groupId])
    const cursor = decodeCursor(
      query.cursor,
      z.object({ number: z.number().int().positive(), filter: z.string() }),
    )
    if (cursor && cursor.filter !== filter)
      throw conflictError('List filters changed; start from the first page')
    res.json(
      await withTenant(
        db,
        auth.context,
        async (tx) => {
          const offer = await head(tx, p.serviceId, p.groupId)
          const calendar = (
            await tx.query<{ today: string; currency: string }>(
              'SELECT app.organization_today()::text AS today,currency FROM organizations WHERE id=app.org_id()',
            )
          ).rows[0]!
          const rows = offer
            ? (
                await tx.query<ServiceOfferVersion>(HISTORY, [
                  offer.id,
                  cursor?.number ?? null,
                  query.limit + 1,
                ])
              ).rows
            : []
          const { items, more } = pageOf(rows, query.limit)
          return {
            offer,
            ...calendar,
            versions: items,
            effectiveVersion: offer
              ? ((await tx.query<ServiceOfferVersion>(EFFECTIVE, [offer.id])).rows[0] ?? null)
              : null,
            nextCursor: more ? encodeCursor({ number: items.at(-1)!.versionNumber, filter }) : null,
          }
        },
        { readOnly: true },
      ),
    )
  })
  const create = { params, body: createServiceOfferSchema }
  router.post('/', validate(create), async (req, res) => {
    const { params: p, body } = inputOf(res, create),
      auth = getAuth(res)
    res.status(201).json(
      await withTenant(db, auth.context, async (tx) => {
        if (await head(tx, p.serviceId, p.groupId, true))
          throw conflictError('An offer already exists for this group')
        const offer = oneOrNotFound(
          (
            await tx.query<ServiceOffer>(INSERT_HEAD, [
              auth.context.orgId,
              p.serviceId,
              p.groupId,
              body.name,
            ])
          ).rows,
          'Offer',
        )
        const v = oneOrNotFound(
          (
            await tx.query<ServiceOfferVersion>(INSERT_VERSION, [
              auth.context.orgId,
              offer.id,
              1,
              JSON.stringify(blankServiceOffer()),
              null,
              null,
              body.reason,
            ])
          ).rows,
          'Offer version',
        )
        await auditInTx(
          tx,
          auth.context,
          {
            action: 'service_offer.create',
            entity: 'service_offer',
            entityId: offer.id,
            branchId: offer.branchId,
            after: metadata(v),
          },
          requestMeta(req),
        )
        return { offer, version: v }
      }),
    )
  })
  const next = { params, body: newServicePolicyVersionSchema }
  router.post('/versions', validate(next), async (req, res) => {
    const { params: p, body } = inputOf(res, next),
      auth = getAuth(res)
    res.status(201).json(
      await withTenant(db, auth.context, async (tx) => {
        const offer = await head(tx, p.serviceId, p.groupId, true)
        if (!offer) throw conflictError('Create the group offer first')
        const previous = oneOrNotFound(
          (await tx.query<ServiceOfferVersion>(LATEST, [offer.id])).rows,
          'Offer version',
        )
        if (previous.status !== 'approved' || previous.versionNumber !== body.expectedLatestVersion)
          throw conflictError('An offer draft exists or the version changed; reload before saving')
        const v = oneOrNotFound(
          (
            await tx.query<ServiceOfferVersion>(INSERT_VERSION, [
              auth.context.orgId,
              offer.id,
              previous.versionNumber + 1,
              JSON.stringify(previous.definition),
              previous.policyId,
              previous.policyVersionId,
              body.reason,
            ])
          ).rows,
          'Offer version',
        )
        await auditInTx(
          tx,
          auth.context,
          {
            action: 'service_offer.version_created',
            entity: 'service_offer',
            entityId: offer.id,
            branchId: offer.branchId,
            after: metadata(v),
          },
          requestMeta(req),
        )
        return v
      }),
    )
  })
  const save = { params: vp, body: serviceOfferDraftSchema }
  router.put('/versions/:versionId', validate(save), async (req, res) => {
    const { params: p, body } = inputOf(res, save),
      auth = getAuth(res)
    res.json(
      await withTenant(db, auth.context, async (tx) => {
        const offer = await head(tx, p.serviceId, p.groupId, true)
        if (!offer) throw conflictError('Create the group offer first')
        const before = await version(tx, offer.id, p.versionId)
        if (
          before.revision !== body.expectedRevision ||
          !['draft', 'returned'].includes(before.status)
        )
          throw conflictError('This offer version changed or is locked; reload before saving')
        const v = oneOrNotFound(
          (
            await tx.query<ServiceOfferVersion>(SAVE, [
              before.id,
              JSON.stringify(body.definition),
              body.policyId,
              body.policyVersionId,
              body.effectiveFrom,
              body.reason,
              body.expectedRevision,
            ])
          ).rows,
          'Offer version',
        )
        await auditInTx(
          tx,
          auth.context,
          {
            action: 'service_offer.draft_saved',
            entity: 'service_offer',
            entityId: offer.id,
            branchId: offer.branchId,
            before: metadata(before),
            after: metadata(v),
          },
          requestMeta(req),
        )
        return v
      }),
    )
  })
  const action = { params: vp, body: servicePolicyActionSchema }
  router.post('/versions/:versionId/actions', validate(action), async (req, res) => {
    const { params: p, body } = inputOf(res, action),
      auth = getAuth(res)
    res.json(
      await withTenant(db, auth.context, async (tx) => {
        const offer = await head(tx, p.serviceId, p.groupId, true)
        if (!offer) throw conflictError('Create the group offer first')
        const before = await version(tx, offer.id, p.versionId)
        if (
          before.revision !== body.expectedRevision ||
          !(body.action === 'submit' ? ['draft', 'returned'] : ['submitted']).includes(
            before.status,
          )
        )
          throw conflictError('This offer version changed or is locked; reload before saving')
        const v = oneOrNotFound(
          (
            await tx.query<ServiceOfferVersion>(ACTION, [
              before.id,
              { submit: 'submitted', return: 'returned', approve: 'approved' }[body.action],
              body.reason,
              body.expectedRevision,
            ])
          ).rows,
          'Offer version',
        )
        await auditInTx(
          tx,
          auth.context,
          {
            action: `service_offer.${body.action}`,
            entity: 'service_offer',
            entityId: offer.id,
            branchId: offer.branchId,
            before: metadata(before),
            after: metadata(v),
          },
          requestMeta(req),
        )
        return v
      }),
    )
  })
  return router
}
