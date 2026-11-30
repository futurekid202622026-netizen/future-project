import { createHash, randomBytes } from 'node:crypto'
import { withTenant, type TenantTx } from '@fk/db'
import { detectMime, EXTENSIONS, objectLocation } from '@fk/files'
import {
  HOMEWORK_ATTACHMENT_MIMES,
  reviewNurseryHomeworkSchema,
  submitNurseryHomeworkAttachmentSchema,
  submitNurseryHomeworkSchema,
  uuidSchema,
} from '@fk/shared'
import { Router, type Request, type RequestHandler, type Response } from 'express'
import { z } from 'zod'
import { auditInTx, requestMeta } from '../auth/audit'
import { getAuth, requireAccess, requireRole } from '../auth/middleware'
import { uploadAdmission } from '../files/admission'
import { inputOf, invalidError, notFoundError } from '../http/kit'
import { validate } from '../http/validate'
import type { ModuleDeps } from './deps'
import { receiveSingleFile } from './files'

const lesson = { params: z.object({ lessonId: uuidSchema }) }
const childLesson = { params: lesson.params.extend({ studentId: uuidSchema }) }
const submit = { ...childLesson, body: submitNurseryHomeworkSchema }
const review = { ...childLesson, body: reviewNurseryHomeworkSchema }

async function homework(
  tx: TenantTx,
  action: string,
  lessonId: string,
  studentId?: string,
  data = {},
) {
  try {
    return (
      await tx.query('SELECT app.nursery_homework($1,$2,$3,$4::jsonb) AS result', [
        action,
        lessonId,
        studentId ?? null,
        JSON.stringify(data),
      ])
    ).rows[0]!.result
  } catch (error) {
    if ((error as { code?: string }).code === 'P0002') throw notFoundError('Homework')
    throw error
  }
}

export function nurseryHomeworkRouters({ db, config, services, logger }: ModuleDeps) {
  const family = Router(),
    staff = Router()
  const familyPath = '/children/:studentId/lessons/:lessonId/submission'
  const staffPath = '/lessons/:lessonId/submissions'

  async function saveSubmission(
    req: Request,
    res: Response,
    params: z.infer<typeof childLesson.params>,
    body: z.infer<typeof submit.body>,
    upload?: { storageKey: string; mime: string; size: number; sha256: string },
  ) {
    const { context } = getAuth(res)
    return withTenant(db, context, async (tx) => {
      const saved = await homework(tx, 'submit', params.lessonId, params.studentId, {
        ...body,
        upload,
      })
      await auditInTx(
        tx,
        context,
        {
          action: 'homework.submit',
          entity: 'lesson',
          entityId: params.lessonId,
          after: {
            studentId: params.studentId,
            revision: saved.submission.revision,
            hasAttachment: !!upload,
          },
        },
        requestMeta(req),
      )
      return saved
    })
  }

  function downloadAttachment(action: 'parent_attachment' | 'staff_attachment'): RequestHandler {
    return async (_req, res) => {
      const { params } = inputOf(res, childLesson)
      const { context } = getAuth(res)
      const file: { storageKey: string; mime: keyof typeof EXTENSIONS } = await withTenant(
        db,
        context,
        (tx) => homework(tx, action, params.lessonId, params.studentId),
        { readOnly: true },
      )
      const bytes = await services.storage
        .get(objectLocation(context.orgId, file.storageKey))
        .catch(() => {
          throw notFoundError('Attachment')
        })
      res.setHeader('Content-Type', file.mime)
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="homework-answer.${EXTENSIONS[file.mime]}"`,
      )
      res.setHeader('X-Content-Type-Options', 'nosniff')
      res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox")
      res.setHeader('Cache-Control', 'private, no-store')
      res.end(bytes)
    }
  }

  family.get(familyPath, validate(childLesson), async (_req, res) => {
    const { params } = inputOf(res, childLesson)
    const { context } = getAuth(res)
    res.setHeader('Cache-Control', 'private, no-store')
    res.json(
      await withTenant(
        db,
        context,
        (tx) => homework(tx, 'parent_get', params.lessonId, params.studentId),
        { readOnly: true },
      ),
    )
  })
  family.put(familyPath, validate(submit), async (req, res) => {
    const { params, body } = inputOf(res, submit)
    const { submission } = await saveSubmission(req, res, params, body)
    res.setHeader('Cache-Control', 'private, no-store')
    res.json({ submission })
  })
  family.get(
    `${familyPath}/attachment`,
    validate(childLesson),
    downloadAttachment('parent_attachment'),
  )
  family.post(
    `${familyPath}/attachment`,
    requireRole('parent'),
    validate(childLesson),
    uploadAdmission(config.UPLOAD_MAX_INFLIGHT, config.UPLOAD_PER_ACTOR_INFLIGHT),
    receiveSingleFile(24_000),
    async (req, res) => {
      try {
        const { params } = inputOf(res, childLesson)
        const body = submitNurseryHomeworkAttachmentSchema.parse(req.body)
        const { context } = getAuth(res)
        if (!req.file) throw invalidError('Choose a file to upload', 'file')
        const bytes = req.file.buffer
        const mime = await detectMime(bytes)
        if (!mime || !HOMEWORK_ATTACHMENT_MIMES.some((allowed) => allowed === mime))
          throw invalidError('This kind of file is not accepted here (images and PDF only)', 'file')
        const storageKey = randomBytes(16).toString('hex')
        const location = objectLocation(context.orgId, storageKey)
        await services.storage.put(location, bytes, mime)
        const saved = await saveSubmission(req, res, params, body, {
          storageKey,
          mime,
          size: bytes.length,
          sha256: createHash('sha256').update(bytes).digest('hex'),
        }).catch(async (error) => {
          await services.storage.remove(location).catch(() => undefined)
          throw error
        })
        // The saved row carries the scan request even if the queue is temporarily down.
        const fileId: string = saved.newAttachmentId
        await services.fileQueue.enqueueScan({ orgId: context.orgId, fileId }).catch((error) => {
          logger.warn({ err: error, fileId }, 'homework attachment scan dispatch deferred')
        })
        res.setHeader('Cache-Control', 'private, no-store')
        res.status(202).json({ submission: saved.submission })
      } finally {
        res.locals.releaseUpload?.()
      }
    },
  )

  staff.get(staffPath, requireAccess('lms', 'read'), validate(lesson), async (_req, res) => {
    const { params } = inputOf(res, lesson)
    res.setHeader('Cache-Control', 'private, no-store')
    res.json(
      await withTenant(db, getAuth(res).context, (tx) => homework(tx, 'list', params.lessonId), {
        readOnly: true,
      }),
    )
  })
  staff.get(
    '/lessons/:lessonId/homework-roster',
    requireAccess('lms', 'read'),
    validate(lesson),
    async (_req, res) => {
      const { params } = inputOf(res, lesson)
      const roster = await withTenant(
        db,
        getAuth(res).context,
        async (tx) =>
          (await tx.query('SELECT app.nursery_homework_roster($1) AS result', [params.lessonId]))
            .rows[0]!.result,
        { readOnly: true },
      ).catch((error: unknown) => {
        if (['P0002', '02000'].includes((error as { code?: string }).code ?? ''))
          throw notFoundError('Homework')
        throw error
      })
      res.setHeader('Cache-Control', 'private, no-store')
      res.json(roster)
    },
  )
  staff.get(
    `${staffPath}/:studentId`,
    requireAccess('lms', 'read'),
    validate(childLesson),
    async (_req, res) => {
      const { params } = inputOf(res, childLesson)
      res.setHeader('Cache-Control', 'private, no-store')
      res.json(
        await withTenant(
          db,
          getAuth(res).context,
          (tx) => homework(tx, 'staff_get', params.lessonId, params.studentId),
          { readOnly: true },
        ),
      )
    },
  )
  staff.patch(
    `${staffPath}/:studentId`,
    requireAccess('lms', 'write'),
    validate(review),
    async (req, res) => {
      const { params, body } = inputOf(res, review)
      const { context } = getAuth(res)
      const result = await withTenant(db, context, async (tx) => {
        const saved = await homework(tx, 'review', params.lessonId, params.studentId, body)
        await auditInTx(
          tx,
          context,
          {
            action: 'homework.review',
            entity: 'lesson',
            entityId: params.lessonId,
            after: {
              studentId: params.studentId,
              decision: body.decision,
              revision: saved.submission.revision,
            },
          },
          requestMeta(req),
        )
        return saved
      })
      res.setHeader('Cache-Control', 'private, no-store')
      res.json(result)
    },
  )
  staff.get(
    `${staffPath}/:studentId/attachment`,
    requireAccess('lms', 'read'),
    validate(childLesson),
    downloadAttachment('staff_attachment'),
  )
  return { family, staff }
}
