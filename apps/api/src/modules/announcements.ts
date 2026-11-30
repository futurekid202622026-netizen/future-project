/* eslint-disable no-restricted-syntax -- SQL combines only the fixed SELECT below with fixed clauses; every request value is parameterized. */
import { withTenant, type TenantTx } from '@fk/db'
import {
  announcementDraftSchema,
  announcementEditSchema,
  announcementListQuerySchema,
  announcementTargetsQuerySchema,
  announcementTransitionSchema,
  idParamsSchema,
  type Announcement,
} from '@fk/shared'
import { Router } from 'express'
import { getAuth, requireRole } from '../auth/middleware'
import { auditInTx, requestMeta } from '../auth/audit'
import { conflictError, inputOf, oneOrNotFound } from '../http/kit'
import { validate } from '../http/validate'
import type { ModuleDeps } from './deps'

const SELECT = `SELECT a.id,a.branch_id AS "branchId",a.target_kind AS "targetKind",a.class_id AS "classId",a.group_id AS "groupId",a.audience,a.title,a.body,a.status,a.revision::text,a.published_at AS "publishedAt",b.name AS "branchName",
 coalesce(c.name,g.name,b.name) AS "targetName",
 (b.status='active' AND b.deleted_at IS NULL AND CASE a.target_kind WHEN 'class' THEN c.status='active' AND c.deleted_at IS NULL AND c.branch_id=a.branch_id WHEN 'group' THEN g.status='active' AND s.status='active' AND g.branch_id=a.branch_id ELSE true END) AS "targetAvailable"
 FROM announcements a JOIN branches b ON b.id=a.branch_id AND b.organization_id=a.organization_id
 LEFT JOIN classes c ON c.id=a.class_id AND c.organization_id=a.organization_id
 LEFT JOIN service_groups g ON g.id=a.group_id AND g.organization_id=a.organization_id
 LEFT JOIN education_services s ON s.id=g.service_id AND s.organization_id=g.organization_id`
const get = async (tx: TenantTx, id: string) =>
  oneOrNotFound(
    (await tx.query<Announcement>(SELECT + ' WHERE a.id=$1', [id])).rows,
    'Announcement',
  )
export function announcementsRouter({ db }: Pick<ModuleDeps, 'db'>) {
  const router = Router()
  router.use(requireRole('super_admin'))
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'private, no-store')
    next()
  })
  const list = { query: announcementListQuerySchema }
  router.get('/', validate(list), async (_req, res) => {
    const { query: q } = inputOf(res, list)
    const items = await withTenant(
      db,
      getAuth(res).context,
      async (tx) =>
        (
          await tx.query<Announcement>(
            SELECT +
              ` WHERE ($1::uuid IS NULL OR a.branch_id=$1) AND ($2::text IS NULL OR a.status=$2) AND ($3::uuid IS NULL OR a.id<$3) ORDER BY a.id DESC LIMIT $4`,
            [q.branchId ?? null, q.status ?? null, q.cursor ?? null, q.limit + 1],
          )
        ).rows,
      { readOnly: true },
    )
    const more = items.length > q.limit
    res.json({ items: items.slice(0, q.limit), nextCursor: more ? items[q.limit - 1]!.id : null })
  })
  const targets = { query: announcementTargetsQuerySchema }
  router.get('/targets', validate(targets), async (_req, res) => {
    const { query: q } = inputOf(res, targets)
    const items = await withTenant(
      db,
      getAuth(res).context,
      async (tx) => {
        if (q.kind === 'class')
          return (
            await tx.query(
              `SELECT c.id,c.name FROM classes c JOIN branches b ON b.id=c.branch_id WHERE c.branch_id=$1 AND c.status='active' AND c.deleted_at IS NULL AND b.status='active' AND b.deleted_at IS NULL ORDER BY c.name,c.id`,
              [q.branchId],
            )
          ).rows
        if (q.kind === 'group')
          return (
            await tx.query(
              `SELECT g.id,s.name||' — '||g.name AS name FROM service_groups g JOIN education_services s ON s.id=g.service_id JOIN branches b ON b.id=g.branch_id WHERE g.branch_id=$1 AND g.status='active' AND s.status='active' AND b.status='active' AND b.deleted_at IS NULL ORDER BY s.name,g.name,g.id`,
              [q.branchId],
            )
          ).rows
        return []
      },
      { readOnly: true },
    )
    res.json({ items })
  })
  const one = { params: idParamsSchema }
  router.get('/:id', validate(one), async (_req, res) =>
    res.json(
      await withTenant(db, getAuth(res).context, (tx) => get(tx, inputOf(res, one).params.id), {
        readOnly: true,
      }),
    ),
  )
  const create = { body: announcementDraftSchema }
  router.post('/', validate(create), async (req, res) => {
    const { body: b } = inputOf(res, create),
      auth = getAuth(res)
    const result = await withTenant(db, auth.context, async (tx) => {
      const id = (
        await tx.query<{ id: string }>(
          `INSERT INTO announcements(organization_id,branch_id,target_kind,class_id,group_id,audience,title,body) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
          [
            auth.context.orgId,
            b.branchId,
            b.targetKind,
            b.classId,
            b.groupId,
            b.audience,
            b.title,
            b.body,
          ],
        )
      ).rows[0]!.id
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'announcements.draft',
          entity: 'announcement',
          entityId: id,
          after: { targetKind: b.targetKind, audience: b.audience },
        },
        requestMeta(req),
      )
      return get(tx, id)
    })
    res.status(201).json(result)
  })
  const edit = { ...one, body: announcementEditSchema }
  router.put('/:id', validate(edit), async (req, res) => {
    const { params, body: b } = inputOf(res, edit),
      auth = getAuth(res)
    const result = await withTenant(db, auth.context, async (tx) => {
      oneOrNotFound(
        (await tx.query('SELECT id FROM announcements WHERE id=$1 FOR UPDATE', [params.id])).rows,
        'Announcement',
      )
      const current = await get(tx, params.id)
      if (current.status !== 'draft' || current.revision !== b.expectedRevision)
        throw conflictError('الإعلان تغير؛ أعد تحميل النسخة الحالية قبل الحفظ')
      await tx.query(
        `UPDATE announcements SET branch_id=$2,target_kind=$3,class_id=$4,group_id=$5,audience=$6,title=$7,body=$8 WHERE id=$1`,
        [params.id, b.branchId, b.targetKind, b.classId, b.groupId, b.audience, b.title, b.body],
      )
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'announcements.draft',
          entity: 'announcement',
          entityId: params.id,
          after: { revision: b.expectedRevision },
        },
        requestMeta(req),
      )
      return get(tx, params.id)
    })
    res.json(result)
  })
  const transition = { ...one, body: announcementTransitionSchema }
  for (const action of ['publish', 'withdraw'] as const)
    router.post(`/:id/${action}`, validate(transition), async (req, res) => {
      const { params, body: b } = inputOf(res, transition),
        auth = getAuth(res),
        status = action === 'publish' ? 'published' : 'withdrawn'
      const result = await withTenant(db, auth.context, async (tx) => {
        oneOrNotFound(
          (await tx.query('SELECT id FROM announcements WHERE id=$1 FOR UPDATE', [params.id])).rows,
          'Announcement',
        )
        const current = await get(tx, params.id)
        if (
          current.status === status &&
          BigInt(current.revision) === BigInt(b.expectedRevision) + 1n
        )
          return current
        if (
          current.revision !== b.expectedRevision ||
          current.status !== (action === 'publish' ? 'draft' : 'published')
        )
          throw conflictError('الإعلان تغير؛ أعد تحميله ومراجعته قبل التنفيذ')
        if (action === 'publish' && !current.targetAvailable)
          throw conflictError('النطاق لم يعد متاحًا؛ عدّل المسودة أولًا')
        await tx.query('UPDATE announcements SET status=$2 WHERE id=$1', [params.id, status])
        await auditInTx(
          tx,
          auth.context,
          {
            action: `announcements.${action}`,
            entity: 'announcement',
            entityId: params.id,
            after: { revision: b.expectedRevision },
          },
          requestMeta(req),
        )
        return get(tx, params.id)
      })
      res.json(result)
    })
  return router
}
