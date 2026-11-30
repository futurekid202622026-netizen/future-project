import { withTenant, type TenantContext, type TenantTx } from '@fk/db'
import {
  DEFAULT_SITE_SETTINGS,
  enquiryListQuerySchema,
  idParamsSchema,
  publicEnquirySchema,
  siteContentInputSchema,
  siteContentKindSchema,
  siteLocaleSchema,
  siteSettingsSchema,
  siteSlugSchema,
  updateEnquirySchema,
  uuidSchema,
  type SiteContent,
  type SiteSettings,
} from '@fk/shared'
import { Router } from 'express'
import { z } from 'zod'
import { auditInTx, requestMeta } from '../auth/audit'
import { csrfGuard, getAuth, requireRole } from '../auth/middleware'
import { ipRateLimit, unavailable } from '../auth/rateLimit'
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

const CONTENT_COLUMNS = `id, kind, slug, ar, en, image_url AS "imageUrl", published,
  sort_order AS "sortOrder", created_at AS "createdAt", updated_at AS "updatedAt"`
const ENQUIRY_COLUMNS = `id, kind, locale, name, email, phone_e164 AS phone, message,
  branch_id AS "branchId", status, consent_at AS "consentAt",
  created_at AS "createdAt", updated_at AS "updatedAt"`
const PUBLIC_CONTENT = `SELECT ${CONTENT_COLUMNS} FROM site_content WHERE published ORDER BY sort_order, kind, slug, id`
const ALL_CONTENT = `SELECT ${CONTENT_COLUMNS} FROM site_content ORDER BY sort_order, kind, slug, id`
const PUBLIC_DETAIL = `SELECT ${CONTENT_COLUMNS} FROM site_content WHERE kind = $1 AND slug = $2 AND published`
const INSERT_CONTENT = `INSERT INTO site_content (organization_id, kind, slug, ar, en, image_url, published, sort_order)
  VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING ${CONTENT_COLUMNS}`
const UPDATE_CONTENT = `UPDATE site_content SET kind=$2, slug=$3, ar=$4, en=$5, image_url=$6, published=$7, sort_order=$8
  WHERE id=$1 RETURNING ${CONTENT_COLUMNS}`
const LIST_ENQUIRIES = `SELECT ${ENQUIRY_COLUMNS} FROM site_enquiries
  WHERE ($1::text IS NULL OR kind = $1) AND ($2::text IS NULL OR status = $2)
  AND ($3::timestamptz IS NULL OR (created_at, id) < ($3::timestamptz, $4::uuid))
  AND ($6::uuid IS NULL OR id=$6)
  ORDER BY created_at DESC, id DESC LIMIT $5`
const UPDATE_ENQUIRY = `UPDATE site_enquiries SET status=$2 WHERE id=$1 RETURNING ${ENQUIRY_COLUMNS}`
const REQUIRED_PAGES = new Set(['home', 'about', 'teachers', 'privacy', 'terms'])
const LEGAL_PAGES = new Set(['privacy', 'terms'])
const contentBody = { body: siteContentInputSchema }
const contentOne = { params: idParamsSchema }
const contentUpdate = { params: idParamsSchema, body: siteContentInputSchema }
const settingsBody = { body: siteSettingsSchema }
const publicQuery = { query: z.object({ locale: siteLocaleSchema.optional() }).strict() }
const publicDetail = {
  params: z.object({ kind: siteContentKindSchema, slug: siteSlugSchema }).strict(),
}
const enquiryBody = { body: publicEnquirySchema }
const enquiryList = { query: enquiryListQuerySchema }
const enquiryUpdate = { params: idParamsSchema, body: updateEnquirySchema }
const enquiryCursor = z.object({ at: z.iso.datetime(), id: uuidSchema })

/** A website can represent exactly one configured organization, never a client-chosen tenant. */
function publicContext(deps: ModuleDeps): TenantContext {
  const orgId =
    deps.config.PUBLIC_ORGANIZATION_ID ??
    deps.config.DEFAULT_ORGANIZATION_ID ??
    '01a228a6-9ee6-7e9e-a987-5902f9c37090'
  return { orgId, userId: null, role: 'super_admin', branchIds: [], classIds: [], studentIds: [] }
}

async function settings(tx: TenantTx): Promise<SiteSettings> {
  const result = await tx.query<{ data: SiteSettings }>('SELECT data FROM site_settings LIMIT 1')
  return result.rows[0]?.data ?? { ...DEFAULT_SITE_SETTINGS }
}

export function publicSiteRouter(deps: ModuleDeps): Router {
  const { db, config, services } = deps
  const router = Router()
  router.get('/site', validate(publicQuery), async (_req, res) => {
    const data = await withTenant(
      db,
      publicContext(deps),
      async (tx) => ({
        settings: await settings(tx),
        content: (await tx.query(PUBLIC_CONTENT)).rows,
      }),
      { readOnly: true },
    )
    res.setHeader('Cache-Control', 'public, max-age=30')
    res.json(data)
  })

  router.get('/content/:kind/:slug', validate(publicDetail), async (_req, res) => {
    const { params } = inputOf(res, publicDetail)
    const item = await withTenant(
      db,
      publicContext(deps),
      async (tx) =>
        oneOrNotFound((await tx.query(PUBLIC_DETAIL, [params.kind, params.slug])).rows, 'Content'),
      { readOnly: true },
    )
    res.setHeader('Cache-Control', 'public, max-age=30')
    res.json(item)
  })

  router.post(
    '/enquiries',
    csrfGuard(config),
    ipRateLimit(services.auth.limiter, 'enquiry', 10, 3600),
    validate(enquiryBody),
    async (_req, res) => {
      const { body } = inputOf(res, enquiryBody)
      const context = publicContext(deps)
      if (!body.website) {
        await withTenant(db, context, async (tx) => {
          if (body.branchId) {
            const branch = await tx.query(
              "SELECT 1 FROM branches WHERE id = $1 AND status = 'active' AND deleted_at IS NULL",
              [body.branchId],
            )
            if (branch.rowCount !== 1) throw invalidError('Choose an available branch', 'branchId')
          }
          // Newsletter submission is idempotent, including parallel requests. No
          // public response exposes a record id or whether an e-mail already exists.
          await tx.query(
            `INSERT INTO site_enquiries (organization_id, kind, locale, name, email, phone_e164, message, branch_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           ON CONFLICT (organization_id, email) WHERE kind = 'newsletter' DO NOTHING`,
            [
              context.orgId,
              body.kind,
              body.locale,
              orNull(body.name),
              orNull(body.email),
              orNull(body.phone),
              orNull(body.message),
              orNull(body.branchId),
            ],
          )
          // Contact details and messages never go into audit logs, queue jobs or analytics.
        })
      }
      res.setHeader('Cache-Control', 'no-store')
      res.status(202).json({ status: 'accepted' })
    },
  )
  return router
}

/** Organization CMS and incoming enquiries are exclusively for super administrators. */
export function cmsRouter({ db }: ModuleDeps): Router {
  const router = Router()
  router.use(requireRole('super_admin'))
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store')
    next()
  })

  router.get('/site', async (_req, res) => {
    const { context } = getAuth(res)
    res.json(
      await withTenant(
        db,
        context,
        async (tx) => ({
          settings: await settings(tx),
          content: (await tx.query(ALL_CONTENT)).rows,
        }),
        { readOnly: true },
      ),
    )
  })

  router.put('/settings', validate(settingsBody), async (req, res) => {
    const { body } = inputOf(res, settingsBody)
    const { context } = getAuth(res)
    const saved = await withTenant(db, context, async (tx) => {
      await tx.query(
        `INSERT INTO site_settings (organization_id, data) VALUES ($1, $2)
        ON CONFLICT (organization_id) DO UPDATE SET data = EXCLUDED.data`,
        [context.orgId, JSON.stringify(body)],
      )
      await auditInTx(
        tx,
        context,
        { action: 'site.settings', entity: 'site', after: { fields: Object.keys(body) } },
        requestMeta(req),
      )
      return settings(tx)
    })
    res.json(saved)
  })

  router.post('/content', validate(contentBody), async (req, res) => {
    const { body } = inputOf(res, contentBody)
    const { context } = getAuth(res)
    const item = await withTenant(db, context, async (tx) => {
      const created = oneOrNotFound(
        (
          await tx.query<SiteContent>(INSERT_CONTENT, [
            context.orgId,
            body.kind,
            body.slug,
            JSON.stringify(body.ar),
            JSON.stringify(body.en),
            body.imageUrl,
            body.published,
            body.sortOrder,
          ])
        ).rows,
      )
      await auditInTx(
        tx,
        context,
        {
          action: 'site.content_create',
          entity: 'site_content',
          entityId: created.id,
          after: { kind: body.kind, slug: body.slug, published: body.published },
        },
        requestMeta(req),
      )
      return created
    })
    res.status(201).json(item)
  })

  router.put('/content/:id', validate(contentUpdate), async (req, res) => {
    const { params, body } = inputOf(res, contentUpdate)
    const { context } = getAuth(res)
    const item = await withTenant(db, context, async (tx) => {
      const before = oneOrNotFound(
        (
          await tx.query<{ kind: string; slug: string }>(
            'SELECT kind,slug FROM site_content WHERE id=$1 FOR UPDATE',
            [params.id],
          )
        ).rows,
        'Content',
      )
      if (before.kind === 'page' && REQUIRED_PAGES.has(before.slug)) {
        if (body.kind !== before.kind || body.slug !== before.slug)
          throw conflictError('This page address is required by the website')
        if (LEGAL_PAGES.has(before.slug) && !body.published)
          throw conflictError('Privacy and terms pages must remain published')
      }
      const updated = oneOrNotFound(
        (
          await tx.query<SiteContent>(UPDATE_CONTENT, [
            params.id,
            body.kind,
            body.slug,
            JSON.stringify(body.ar),
            JSON.stringify(body.en),
            body.imageUrl,
            body.published,
            body.sortOrder,
          ])
        ).rows,
        'Content',
      )
      await auditInTx(
        tx,
        context,
        {
          action: 'site.content_update',
          entity: 'site_content',
          entityId: params.id,
          after: { kind: body.kind, slug: body.slug, published: body.published },
        },
        requestMeta(req),
      )
      return updated
    })
    res.json(item)
  })

  router.delete('/content/:id', validate(contentOne), async (req, res) => {
    const { params } = inputOf(res, contentOne)
    const { context } = getAuth(res)
    await withTenant(db, context, async (tx) => {
      const before = oneOrNotFound(
        (
          await tx.query<{ kind: string; slug: string }>(
            'SELECT kind,slug FROM site_content WHERE id=$1 FOR UPDATE',
            [params.id],
          )
        ).rows,
        'Content',
      )
      if (before.kind === 'page' && REQUIRED_PAGES.has(before.slug))
        throw conflictError('This page is required by the website')
      oneOrNotFound(
        (await tx.query('DELETE FROM site_content WHERE id = $1 RETURNING id', [params.id])).rows,
        'Content',
      )
      await auditInTx(
        tx,
        context,
        { action: 'site.content_delete', entity: 'site_content', entityId: params.id },
        requestMeta(req),
      )
    })
    res.status(204).end()
  })

  router.get('/enquiries', validate(enquiryList), async (_req, res) => {
    const { query } = inputOf(res, enquiryList)
    const { context } = getAuth(res)
    const cursor = decodeCursor(query.cursor, enquiryCursor)
    const rows = await withTenant(
      db,
      context,
      async (tx) =>
        (
          await tx.query<{ id: string; createdAt: Date }>(LIST_ENQUIRIES, [
            orNull(query.kind),
            orNull(query.status),
            cursor?.at ?? null,
            cursor?.id ?? null,
            query.limit + 1,
            query.id ?? null,
          ])
        ).rows,
      { readOnly: true },
    )
    const { items, more } = pageOf(rows, query.limit)
    const last = items[items.length - 1]
    res.json({
      items,
      nextCursor:
        more && last ? encodeCursor({ at: last.createdAt.toISOString(), id: last.id }) : null,
    })
  })

  router.patch('/enquiries/:id', validate(enquiryUpdate), async (req, res) => {
    const { params, body } = inputOf(res, enquiryUpdate)
    const { context } = getAuth(res)
    const item = await withTenant(db, context, async (tx) => {
      const updated = oneOrNotFound(
        (await tx.query(UPDATE_ENQUIRY, [params.id, body.status])).rows,
        'Enquiry',
      )
      await auditInTx(
        tx,
        context,
        {
          action: 'site.enquiry_status',
          entity: 'site_enquiry',
          entityId: params.id,
          after: { status: body.status },
        },
        requestMeta(req),
      )
      return updated
    })
    res.json(item)
  })
  return router
}
