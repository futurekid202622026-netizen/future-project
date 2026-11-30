import { randomBytes } from 'node:crypto'
import { createHash } from 'node:crypto'
import { objectLocation, detectMime, EXTENSIONS, MAX_FILE_BYTES } from '@fk/files'
import { withTenant } from '@fk/db'
import {
  ERROR_CODES,
  PURPOSE_MIMES,
  PURPOSE_ROLES,
  SENSITIVE_PURPOSES,
  canFinanceOperation,
  canCustomFilePurpose,
  idParamsSchema,
  uploadFieldsSchema,
  type FilePurpose,
} from '@fk/shared'
import { Router, type RequestHandler } from 'express'
import multer from 'multer'
import { auditInTx, requestMeta } from '../auth/audit'
import { assertBranchAccess, getAuth, requireRole, type Auth } from '../auth/middleware'
import { AppError } from '../http/errors'
import { forbiddenError, inputOf, invalidError, oneOrNotFound } from '../http/kit'
import { validate } from '../http/validate'
import type { ModuleDeps } from './deps'
import { uploadAdmission } from '../files/admission'

const COLUMNS = `f.id, f.branch_id AS "branchId", f.purpose, f.mime, f.size_bytes AS "sizeBytes",
  f.scan_status AS "scanStatus", f.created_at AS "createdAt"`
const SELECT_ONE = `SELECT ${COLUMNS} FROM files f WHERE f.id = $1 AND f.deleted_at IS NULL`

const one = { params: idParamsSchema }
const URL_TTL_SECONDS = 60

/** Financial file authority is checked from this request's current permissions. */
function assertFilePermission(auth: Auth, purpose: FilePurpose, upload = false): void {
  if (purpose === 'staff_photo') {
    if (!['super_admin', 'branch_manager'].includes(auth.user.role)) throw forbiddenError()
    return
  }
  if (auth.user.role === 'custom_staff') {
    if (
      !canCustomFilePurpose(
        { role: auth.user.role, permissions: auth.permissions, scopeMode: auth.context.scopeMode },
        purpose,
        upload,
      )
    )
      throw forbiddenError()
    return
  }
  const actor = { role: auth.user.role, permissions: auth.permissions }
  if (purpose === 'payment_receipt') {
    if (
      !canFinanceOperation(actor, 'finance.receipts') ||
      (upload && !canFinanceOperation(actor, 'finance.collect'))
    )
      throw forbiddenError()
  } else if (purpose === 'expense_attachment') {
    if (!canFinanceOperation(actor, 'finance.expenses')) throw forbiddenError()
  } else if (auth.user.role === 'accountant') {
    throw forbiddenError()
  }
}

/** Runs multer and turns its errors into our uniform ones. */
export function receiveSingleFile(fieldSize: number): RequestHandler {
  const receive = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_FILE_BYTES, files: 1, fields: 4, fieldSize, parts: 6 },
  }).single('file')
  return (req, res, next) =>
    receive(req, res, (err: unknown) => {
      if (!err) {
        next()
        return
      }
      res.locals.releaseUpload?.()
      next(
        err instanceof multer.MulterError
          ? err.code === 'LIMIT_FILE_SIZE'
            ? new AppError(413, ERROR_CODES.VALIDATION_FAILED, 'The file is larger than 15 MB')
            : invalidError('The upload could not be read')
          : err,
      )
    })
}

/** The one unauthenticated file route: it only honours a link we signed a minute ago. */
export function filesRawRouter({ services }: ModuleDeps): Router {
  const router = Router()
  router.get('/raw', (req, res, next) => {
    void (async () => {
      const token = typeof req.query.t === 'string' ? req.query.t : ''
      const file = services.fileSigner.verify(token)
      if (!file) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Not found')
      let body: Buffer
      try {
        body = await services.storage.get(file.location)
      } catch {
        throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Not found')
      }
      res.setHeader('Content-Type', file.mime)
      res.setHeader('X-Content-Type-Options', 'nosniff')
      res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox")
      res.setHeader('Cache-Control', 'private, no-store')
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${file.filename.replace(/[^A-Za-z0-9._-]/g, '_')}"`,
      )
      res.end(body)
    })().catch(next)
  })
  return router
}

export function filesRouter({ db, services, config }: ModuleDeps): Router {
  const router = Router()
  const staff = requireRole(
    'super_admin',
    'branch_manager',
    'teacher',
    'accountant',
    'custom_staff',
  )

  router.post(
    '/',
    staff,
    uploadAdmission(config.UPLOAD_MAX_INFLIGHT, config.UPLOAD_PER_ACTOR_INFLIGHT),
    receiveSingleFile(200),
    async (req, res) => {
      try {
        const auth = getAuth(res)
        const fields = uploadFieldsSchema.parse(req.body)
        const purpose: FilePurpose = fields.purpose
        if (auth.user.role !== 'custom_staff' && !PURPOSE_ROLES[purpose].includes(auth.user.role))
          throw forbiddenError()
        assertFilePermission(auth, purpose, true)
        assertBranchAccess(auth, fields.branchId)
        if (!req.file) throw invalidError('Choose a file to upload', 'file')

        // The type comes from the bytes only; a renamed or mislabelled file is refused.
        const mime = await detectMime(req.file.buffer)
        if (!mime || !PURPOSE_MIMES[purpose].includes(mime)) {
          throw invalidError('This kind of file is not accepted here (images and PDF only)', 'file')
        }
        const key = randomBytes(16).toString('hex')
        const location = objectLocation(auth.context.orgId, key)
        await services.storage.put(location, req.file.buffer, mime)

        let row
        try {
          row = await withTenant(db, auth.context, async (tx) => {
            const created = oneOrNotFound(
              (
                await tx.query<{ id: string }>(
                  `INSERT INTO files (organization_id, branch_id, purpose, storage_key, mime, size_bytes, sha256, scan_dispatch_pending)
               VALUES ($1, $2, $3, $4, $5, $6, $7, true) RETURNING id`,
                  [
                    auth.context.orgId,
                    fields.branchId,
                    purpose,
                    key,
                    mime,
                    req.file!.buffer.length,
                    createHash('sha256').update(req.file!.buffer).digest('hex'),
                  ],
                )
              ).rows,
            )
            await auditInTx(
              tx,
              auth.context,
              {
                action: 'file.upload',
                entity: 'file',
                entityId: created.id,
                branchId: fields.branchId,
                after: { purpose, mime, sizeBytes: req.file!.buffer.length },
              },
              requestMeta(req),
            )
            return oneOrNotFound((await tx.query(SELECT_ONE, [created.id])).rows)
          })
        } catch (err) {
          await services.storage.remove(location).catch(() => undefined)
          throw err
        }
        try {
          await services.fileQueue.enqueueScan({
            orgId: auth.context.orgId,
            fileId: (row as { id: string }).id,
          })
        } catch {
          // Keep the durable intent and quarantine: the worker dispatches it after Redis recovers.
          throw new AppError(
            503,
            ERROR_CODES.UNAVAILABLE,
            'The file was saved safely and is awaiting scan dispatch. Check its status before uploading again.',
            [{ path: 'fileId', message: (row as { id: string }).id }],
          )
        }
        res.status(202).json(row)
      } finally {
        res.locals.releaseUpload?.()
      }
    },
  )

  router.get('/:id', staff, validate(one), async (_req, res) => {
    const { params } = inputOf(res, one)
    const auth = getAuth(res)
    res.json(
      await withTenant(db, auth.context, async (tx) => {
        const file = oneOrNotFound(
          (await tx.query<{ purpose: FilePurpose }>(SELECT_ONE, [params.id])).rows,
          'File',
        )
        assertFilePermission(auth, file.purpose)
        return file
      }),
    )
  })

  // Download = a short-lived signed URL, issued only after the database confirms this person may see the file.
  // Revocation blocks new links; an already issued bearer URL lives until its 60-second expiry.
  // Parents may open their children's photos and published lesson attachments through file policies.
  router.get(
    '/:id/url',
    requireRole('super_admin', 'branch_manager', 'teacher', 'accountant', 'parent', 'custom_staff'),
    validate(one),
    async (req, res) => {
      const { params } = inputOf(res, one)
      const auth = getAuth(res)
      const issued = await withTenant(db, auth.context, async (tx) => {
        const file = oneOrNotFound(
          (
            await tx.query<{
              storage_key: string
              mime: 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf'
              scan_status: string
              purpose: FilePurpose
              branch_id: string
            }>(
              `SELECT storage_key, mime, scan_status, purpose, branch_id FROM files WHERE id = $1 AND deleted_at IS NULL`,
              [params.id],
            )
          ).rows,
          'File',
        )
        assertFilePermission(auth, file.purpose)
        if (file.scan_status !== 'clean') {
          throw new AppError(
            409,
            ERROR_CODES.CONFLICT,
            `This file is not available (${file.scan_status})`,
          )
        }
        if (SENSITIVE_PURPOSES.includes(file.purpose)) {
          await auditInTx(
            tx,
            auth.context,
            {
              action: 'file.access',
              entity: 'file',
              entityId: params.id,
              branchId: file.branch_id,
              after: { purpose: file.purpose },
            },
            requestMeta(req),
          )
        }
        return { file, location: objectLocation(auth.context.orgId, file.storage_key) }
      })
      const filename = `${issued.file.purpose}-${params.id.slice(0, 8)}.${EXTENSIONS[issued.file.mime]}`
      const signed = await services.storage.presignGet(issued.location, {
        contentType: issued.file.mime,
        filename,
        ttlSeconds: URL_TTL_SECONDS,
      })
      res.setHeader('Cache-Control', 'no-store')
      if (signed) {
        res.json({ url: signed, expiresAt: new Date(Date.now() + URL_TTL_SECONDS * 1000) })
        return
      }
      const local = services.fileSigner.sign(
        { location: issued.location, mime: issued.file.mime, filename },
        URL_TTL_SECONDS,
      )
      const origin = config.FILES_PUBLIC_ORIGIN ?? ''
      res.json({ url: `${origin}/api/files/raw?t=${local.token}`, expiresAt: local.expiresAt })
    },
  )

  router.delete(
    '/:id',
    requireRole('super_admin', 'branch_manager'),
    validate(one),
    async (req, res) => {
      const { params } = inputOf(res, one)
      const auth = getAuth(res)
      await withTenant(db, auth.context, async (tx) => {
        const file = oneOrNotFound(
          (await tx.query<{ branchId: string }>(SELECT_ONE, [params.id])).rows,
          'File',
        )
        await tx.query('UPDATE files SET deleted_at = now() WHERE id = $1', [params.id])
        await auditInTx(
          tx,
          auth.context,
          { action: 'file.delete', entity: 'file', entityId: params.id, branchId: file.branchId },
          requestMeta(req),
        )
      })
      res.status(204).end()
    },
  )

  return router
}
