import { objectLocation, systemContext } from '@fk/files'
import { findShareLinkByTokenHash, withTenant, type TenantTx } from '@fk/db'
import { ERROR_CODES, idParamsSchema, shareLinkCreateSchema } from '@fk/shared'
import { Router, type Response } from 'express'
import { auditInTx, requestMeta } from '../auth/audit'
import { getAuth, requireRole } from '../auth/middleware'
import { ipRateLimit } from '../auth/rateLimit'
import { randomToken, sha256Hex } from '../auth/tokens'
import { AppError } from '../http/errors'
import { conflictError, inputOf, oneOrNotFound } from '../http/kit'
import { validate } from '../http/validate'
import { renderApplicationPdf, type ApplicationData } from '../pdf/application'
import type { ModuleDeps } from './deps'
import { loadStudentProfile } from './student-profile'

type Profile = Awaited<ReturnType<typeof loadStudentProfile>>

const one = { params: idParamsSchema }
const create = { params: idParamsSchema, body: shareLinkCreateSchema }

const LINK_COLUMNS = `l.id, l.scope, l.expires_at AS "expiresAt", l.revoked_at AS "revokedAt",
  l.revoked_reason AS "revokedReason", l.last_accessed_at AS "lastAccessedAt", l.access_count AS "accessCount",
  l.created_at AS "createdAt"`

const LIST_LINKS = `SELECT ${LINK_COLUMNS} FROM share_links l WHERE l.student_id = $1 ORDER BY l.created_at DESC, l.id DESC`

const notFound = () => new AppError(404, ERROR_CODES.NOT_FOUND, 'Not found')

function sendPdf(res: Response, pdf: Buffer, disposition: 'inline' | 'attachment') {
  res.setHeader('Content-Type', 'application/pdf')
  res.setHeader('Content-Disposition', `${disposition}; filename="enrollment-contract.pdf"`)
  res.setHeader('Cache-Control', 'private, no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('X-Robots-Tag', 'noindex, nofollow')
  res.end(pdf)
}

export function contractsRouter(deps: ModuleDeps) {
  const { db, services, config } = deps
  const { cipher, storage } = services

  /** Everything the contract shows, read under whatever identity `tx` was opened with. */
  async function applicationData(
    tx: TenantTx,
    studentId: string,
  ): Promise<{ data: ApplicationData; status: string }> {
    const profile = (await loadStudentProfile(tx, cipher, studentId)) as Profile &
      Record<string, unknown>
    const org = oneOrNotFound(
      (await tx.query<{ name: string }>('SELECT name FROM organizations WHERE id = app.org_id()'))
        .rows,
      'Organization',
    )
    let photo: Buffer | null = null
    const photoFileId = profile.photoFileId as string | null
    if (photoFileId) {
      const file = (
        await tx.query<{ storage_key: string }>(
          `SELECT storage_key FROM files WHERE id = $1 AND scan_status = 'clean' AND deleted_at IS NULL`,
          [photoFileId],
        )
      ).rows[0]
      if (file) {
        photo = await storage
          .get(
            objectLocation(
              (await tx.query<{ id: string }>('SELECT app.org_id() AS id')).rows[0]!.id,
              file.storage_key,
            ),
          )
          .catch(() => null)
      }
    }
    return {
      status: profile.status as string,
      data: {
        organizationName: org.name,
        student: {
          name: profile.name as string,
          dob: profile.dob as string,
          gender: profile.gender as string | null,
          address: profile.address as string,
          enrollmentDate: profile.enrollmentDate as string,
          branchName: profile.branchName as string | null,
          className: profile.className as string | null,
        },
        guardians: profile.guardians as ApplicationData['guardians'],
        pickups: profile.pickups as ApplicationData['pickups'],
        health: profile.health as ApplicationData['health'],
        enrollment: profile.enrollment as ApplicationData['enrollment'],
        photo,
      },
    }
  }

  const staff = requireRole('super_admin', 'branch_manager')

  const authed = Router()

  authed.get('/:id/application.pdf', staff, validate(one), async (req, res) => {
    const { params } = inputOf(res, one)
    const auth = getAuth(res)
    const { data } = await withTenant(db, auth.context, async (tx) => {
      const built = await applicationData(tx, params.id)
      await auditInTx(
        tx,
        auth.context,
        { action: 'student.contract_download', entity: 'student', entityId: params.id },
        requestMeta(req),
      )
      return built
    })
    sendPdf(res, await renderApplicationPdf(data), 'attachment')
  })

  // A link lets someone without an account open this one contract: random, hashed, expiring, revocable (finding H2).
  authed.post('/:id/share-links', staff, validate(create), async (req, res) => {
    const { params, body } = inputOf(res, create)
    const auth = getAuth(res)
    const token = randomToken()
    const expiresAt = new Date(Date.now() + body.ttlDays * 86_400_000)
    const link = await withTenant(db, auth.context, async (tx) => {
      const student = oneOrNotFound(
        (
          await tx.query<{ branch_id: string; status: string }>(
            'SELECT branch_id, status FROM students WHERE id = $1 AND deleted_at IS NULL',
            [params.id],
          )
        ).rows,
        'Student',
      )
      if (student.status === 'withdrawn')
        throw conflictError('A withdrawn child’s contract cannot be shared')
      const created = oneOrNotFound(
        (
          await tx.query<{ id: string }>(
            `INSERT INTO share_links (organization_id, branch_id, student_id, scope, token_hash, expires_at)
             VALUES ($1, $2, $3, 'enrollment_contract', $4, $5) RETURNING id`,
            [auth.context.orgId, student.branch_id, params.id, sha256Hex(token), expiresAt],
          )
        ).rows,
      )
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'share_link.create',
          entity: 'student',
          entityId: params.id,
          branchId: student.branch_id,
          after: { linkId: created.id, expiresAt: expiresAt.toISOString() },
        },
        requestMeta(req),
      )
      return created
    })
    const base = (config.PUBLIC_BASE_URL ?? `http://localhost:${config.PORT}`).replace(/\/$/, '')
    res.setHeader('Cache-Control', 'no-store')
    // The token is shown once and never stored in the clear.
    res.status(201).json({ id: link.id, url: `${base}/api/public/contracts/${token}`, expiresAt })
  })

  authed.get('/:id/share-links', staff, validate(one), async (_req, res) => {
    const { params } = inputOf(res, one)
    const { context } = getAuth(res)
    const rows = await withTenant(db, context, async (tx) => {
      oneOrNotFound(
        (await tx.query('SELECT 1 FROM students WHERE id = $1 AND deleted_at IS NULL', [params.id]))
          .rows,
        'Student',
      )
      return (await tx.query(LIST_LINKS, [params.id])).rows
    })
    res.json({ items: rows })
  })

  const links = Router()
  links.delete('/:id', staff, validate(one), async (req, res) => {
    const { params } = inputOf(res, one)
    const auth = getAuth(res)
    await withTenant(db, auth.context, async (tx) => {
      const revoked = await tx.query<{ branch_id: string; student_id: string }>(
        `UPDATE share_links SET revoked_at = now(), revoked_reason = 'revoked by staff'
          WHERE id = $1 AND revoked_at IS NULL RETURNING branch_id, student_id`,
        [params.id],
      )
      const row = revoked.rows[0]
      if (!row) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Link not found')
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'share_link.revoke',
          entity: 'student',
          entityId: row.student_id,
          branchId: row.branch_id,
          after: { linkId: params.id },
        },
        requestMeta(req),
      )
    })
    res.status(204).end()
  })

  // The only public route in this module: no session, so it opens exactly what the link names and nothing else.
  const publicRouter = Router()
  publicRouter.use(ipRateLimit(services.auth.limiter, 'public', 30, 60))
  publicRouter.get('/contracts/:token', async (req, res) => {
    const token = req.params.token ?? ''
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw notFound()
    const link = await findShareLinkByTokenHash(db, sha256Hex(token))
    // Unknown, expired and revoked links all look the same from outside.
    if (
      !link ||
      link.revokedAt ||
      link.expiresAt <= new Date() ||
      link.scope !== 'enrollment_contract'
    )
      throw notFound()

    const built = await withTenant(db, systemContext(link.organizationId), async (tx) => {
      const result = await applicationData(tx, link.studentId)
      if (result.status === 'withdrawn') return null
      await tx.query(
        'UPDATE share_links SET access_count = access_count + 1, last_accessed_at = now() WHERE id = $1',
        [link.id],
      )
      await auditInTx(
        tx,
        { orgId: link.organizationId, userId: null, role: null },
        {
          action: 'share_link.access',
          entity: 'student',
          entityId: link.studentId,
          branchId: link.branchId,
          after: { linkId: link.id },
        },
        requestMeta(req),
      )
      return result
    })
    if (!built) throw notFound()
    sendPdf(res, await renderApplicationPdf(built.data), 'inline')
  })

  return { authed, links, publicRouter }
}
