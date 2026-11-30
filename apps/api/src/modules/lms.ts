import { withTenant, type TenantTx } from '@fk/db'
import {
  classSubjectsParamsSchema,
  createLessonSchema,
  createSubjectSchema,
  createTextbookSchema,
  idParamsSchema,
  subjectChildrenParamsSchema,
  updateLessonSchema,
  updateSubjectSchema,
  updateTextbookSchema,
} from '@fk/shared'
import { Router } from 'express'
import { auditInTx, requestMeta } from '../auth/audit'
import { getAuth, requireAccess, requireRole } from '../auth/middleware'
import { inputOf, invalidError, oneOrNotFound, orNull } from '../http/kit'
import { validate } from '../http/validate'
import type { ModuleDeps } from './deps'
import { nurseryHomeworkRouters } from './nursery-homework'

const SUBJECT = `SELECT s.id, s.class_id AS "classId", s.branch_id AS "branchId", s.name, s.sort_order AS "sortOrder",
  s.status,
  (SELECT count(*) FROM lms_lessons l WHERE l.subject_id = s.id AND l.deleted_at IS NULL)::int AS "lessonCount",
  (SELECT count(*) FROM lms_lessons l WHERE l.subject_id = s.id AND l.deleted_at IS NULL AND l.published)::int AS "publishedCount"
  FROM lms_subjects s WHERE s.deleted_at IS NULL`

const SELECT_SUBJECT = `${SUBJECT} AND s.id = $1`
const LIST_SUBJECTS = `${SUBJECT} AND s.class_id = $1 ORDER BY s.sort_order, s.name, s.id`

const LESSON = `SELECT l.id, l.subject_id AS "subjectId", l.class_id AS "classId", l.branch_id AS "branchId",
  l.title, l.sort_order AS "sortOrder", l.published, l.pdf_file_id AS "pdfFileId", l.video_url AS "videoUrl",
  l.quiz_url AS "quizUrl", l.meeting_url AS "meetingUrl", l.homework_text AS "homeworkText",
  l.homework_due_at AS "homeworkDueAt", l.textbook_id AS "textbookId", l.page_from AS "pageFrom",
  l.page_to AS "pageTo", l.updated_at AS "updatedAt"
  FROM lms_lessons l WHERE l.deleted_at IS NULL`

const SELECT_LESSON = `${LESSON} AND l.id = $1`
const LIST_LESSONS = `${LESSON} AND l.subject_id = $1 ORDER BY l.sort_order, l.created_at, l.id`

const TEXTBOOK = `SELECT t.id, t.subject_id AS "subjectId", t.class_id AS "classId", t.branch_id AS "branchId",
  t.title, t.file_id AS "fileId", t.notes, t.updated_at AS "updatedAt"
  FROM lms_textbooks t WHERE t.deleted_at IS NULL`

const SELECT_TEXTBOOK = `${TEXTBOOK} AND t.id = $1`
const LIST_TEXTBOOKS = `${TEXTBOOK} AND t.subject_id = $1 ORDER BY t.title, t.id`

const PATCH_SUBJECT = `UPDATE lms_subjects s SET
  name = CASE WHEN $2::jsonb ? 'name' THEN $2::jsonb->>'name' ELSE s.name END,
  sort_order = CASE WHEN $2::jsonb ? 'sortOrder' THEN ($2::jsonb->>'sortOrder')::int ELSE s.sort_order END,
  status = CASE WHEN $2::jsonb ? 'status' THEN $2::jsonb->>'status' ELSE s.status END
 WHERE s.id = $1`

const PATCH_LESSON = `UPDATE lms_lessons l SET
  title = CASE WHEN $2::jsonb ? 'title' THEN $2::jsonb->>'title' ELSE l.title END,
  sort_order = CASE WHEN $2::jsonb ? 'sortOrder' THEN ($2::jsonb->>'sortOrder')::int ELSE l.sort_order END,
  published = CASE WHEN $2::jsonb ? 'published' THEN ($2::jsonb->>'published')::boolean ELSE l.published END,
  pdf_file_id = CASE WHEN $2::jsonb ? 'pdfFileId' THEN ($2::jsonb->>'pdfFileId')::uuid ELSE l.pdf_file_id END,
  video_url = CASE WHEN $2::jsonb ? 'videoUrl' THEN $2::jsonb->>'videoUrl' ELSE l.video_url END,
  quiz_url = CASE WHEN $2::jsonb ? 'quizUrl' THEN $2::jsonb->>'quizUrl' ELSE l.quiz_url END,
  meeting_url = CASE WHEN $2::jsonb ? 'meetingUrl' THEN $2::jsonb->>'meetingUrl' ELSE l.meeting_url END,
  homework_text = CASE WHEN $2::jsonb ? 'homeworkText' THEN $2::jsonb->>'homeworkText' ELSE l.homework_text END,
  homework_due_at = CASE WHEN $2::jsonb ? 'homeworkDueAt' THEN ($2::jsonb->>'homeworkDueAt')::timestamptz ELSE l.homework_due_at END,
  textbook_id = CASE WHEN $2::jsonb ? 'textbookId' THEN ($2::jsonb->>'textbookId')::uuid ELSE l.textbook_id END,
  page_from = CASE WHEN $2::jsonb ? 'pageFrom' THEN ($2::jsonb->>'pageFrom')::int ELSE l.page_from END,
  page_to = CASE WHEN $2::jsonb ? 'pageTo' THEN ($2::jsonb->>'pageTo')::int ELSE l.page_to END
 WHERE l.id = $1`

const PATCH_TEXTBOOK = `UPDATE lms_textbooks t SET
  title = CASE WHEN $2::jsonb ? 'title' THEN $2::jsonb->>'title' ELSE t.title END,
  file_id = CASE WHEN $2::jsonb ? 'fileId' THEN ($2::jsonb->>'fileId')::uuid ELSE t.file_id END,
  notes = CASE WHEN $2::jsonb ? 'notes' THEN $2::jsonb->>'notes' ELSE t.notes END
 WHERE t.id = $1`

const classSubjects = { params: classSubjectsParamsSchema }
const newSubject = { params: classSubjectsParamsSchema, body: createSubjectSchema }
const one = { params: idParamsSchema }
const editSubject = { params: idParamsSchema, body: updateSubjectSchema }
const children = { params: subjectChildrenParamsSchema }
const newLesson = { params: subjectChildrenParamsSchema, body: createLessonSchema }
const editLesson = { params: idParamsSchema, body: updateLessonSchema }
const newTextbook = { params: subjectChildrenParamsSchema, body: createTextbookSchema }
const editTextbook = { params: idParamsSchema, body: updateTextbookSchema }

type Subject = { id: string; classId: string; branchId: string }

export function lmsRouter(deps: ModuleDeps): Router {
  const { db } = deps
  const router = Router()
  router.use(nurseryHomeworkRouters(deps).staff)
  const read = requireAccess('lms', 'read')
  const write = requireAccess('lms', 'write')
  const remove = [requireAccess('lms', 'write'), requireRole('super_admin', 'branch_manager')]

  const subjectOf = async (tx: TenantTx, id: string) =>
    oneOrNotFound((await tx.query<Subject>(SELECT_SUBJECT, [id])).rows, 'Subject')

  async function assertFile(
    tx: TenantTx,
    fileId: string | null | undefined,
    purpose: string,
    branchId: string,
  ) {
    if (!fileId) return
    const ok = await tx.query(
      'SELECT 1 FROM files WHERE id = $1 AND purpose = $2 AND branch_id = $3 AND deleted_at IS NULL',
      [fileId, purpose, branchId],
    )
    if (ok.rowCount === 0) throw invalidError('File not found', 'fileId')
  }

  async function assertTextbook(
    tx: TenantTx,
    textbookId: string | null | undefined,
    subjectId: string,
  ) {
    if (!textbookId) return
    const ok = await tx.query(
      'SELECT 1 FROM lms_textbooks WHERE id = $1 AND subject_id = $2 AND deleted_at IS NULL',
      [textbookId, subjectId],
    )
    if (ok.rowCount === 0) throw invalidError('Textbook not found in this subject', 'textbookId')
  }

  // ---- subjects -----------------------------------------------------------------------------

  router.get('/classes/:classId/subjects', read, validate(classSubjects), async (_req, res) => {
    const { params } = inputOf(res, classSubjects)
    const { context } = getAuth(res)
    const rows = await withTenant(db, context, async (tx) => {
      oneOrNotFound(
        (
          await tx.query('SELECT 1 FROM classes WHERE id = $1 AND deleted_at IS NULL', [
            params.classId,
          ])
        ).rows,
        'Class',
      )
      return (await tx.query(LIST_SUBJECTS, [params.classId])).rows
    })
    res.json({ items: rows })
  })

  router.post('/classes/:classId/subjects', write, validate(newSubject), async (req, res) => {
    const { params, body } = inputOf(res, newSubject)
    const auth = getAuth(res)
    const subject = await withTenant(db, auth.context, async (tx) => {
      const cls = oneOrNotFound(
        (
          await tx.query<{ branch_id: string }>(
            "SELECT branch_id FROM classes WHERE id = $1 AND status = 'active' AND deleted_at IS NULL",
            [params.classId],
          )
        ).rows,
        'Class',
      )
      const created = oneOrNotFound(
        (
          await tx.query<{ id: string }>(
            `INSERT INTO lms_subjects (organization_id, branch_id, class_id, name, sort_order)
             VALUES ($1, $2, $3, $4, $5) RETURNING id`,
            [auth.context.orgId, cls.branch_id, params.classId, body.name, body.sortOrder],
          )
        ).rows,
      )
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'lms.subject_create',
          entity: 'subject',
          entityId: created.id,
          branchId: cls.branch_id,
          after: { name: body.name },
        },
        requestMeta(req),
      )
      return oneOrNotFound((await tx.query(SELECT_SUBJECT, [created.id])).rows)
    })
    res.status(201).json(subject)
  })

  router.get('/subjects/:id', read, validate(one), async (_req, res) => {
    const { params } = inputOf(res, one)
    const { context } = getAuth(res)
    res.json(await withTenant(db, context, (tx) => subjectOf(tx, params.id)))
  })

  router.patch('/subjects/:id', write, validate(editSubject), async (req, res) => {
    const { params, body } = inputOf(res, editSubject)
    const auth = getAuth(res)
    const subject = await withTenant(db, auth.context, async (tx) => {
      const before = await subjectOf(tx, params.id)
      await tx.query(PATCH_SUBJECT, [params.id, JSON.stringify(body)])
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'lms.subject_update',
          entity: 'subject',
          entityId: params.id,
          branchId: before.branchId,
          after: body,
        },
        requestMeta(req),
      )
      return subjectOf(tx, params.id)
    })
    res.json(subject)
  })

  router.delete('/subjects/:id', ...remove, validate(one), async (req, res) => {
    const { params } = inputOf(res, one)
    const auth = getAuth(res)
    await withTenant(db, auth.context, async (tx) => {
      const before = await subjectOf(tx, params.id)
      await tx.query(
        'UPDATE lms_lessons SET deleted_at = now() WHERE subject_id = $1 AND deleted_at IS NULL',
        [params.id],
      )
      await tx.query(
        'UPDATE lms_textbooks SET deleted_at = now() WHERE subject_id = $1 AND deleted_at IS NULL',
        [params.id],
      )
      await tx.query('UPDATE lms_subjects SET deleted_at = now() WHERE id = $1', [params.id])
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'lms.subject_delete',
          entity: 'subject',
          entityId: params.id,
          branchId: before.branchId,
        },
        requestMeta(req),
      )
    })
    res.status(204).end()
  })

  // ---- lessons ------------------------------------------------------------------------------

  router.get('/subjects/:subjectId/lessons', read, validate(children), async (_req, res) => {
    const { params } = inputOf(res, children)
    const { context } = getAuth(res)
    const rows = await withTenant(db, context, async (tx) => {
      await subjectOf(tx, params.subjectId)
      return (await tx.query(LIST_LESSONS, [params.subjectId])).rows
    })
    res.json({ items: rows })
  })

  router.post('/subjects/:subjectId/lessons', write, validate(newLesson), async (req, res) => {
    const { params, body } = inputOf(res, newLesson)
    const auth = getAuth(res)
    const lesson = await withTenant(db, auth.context, async (tx) => {
      const subject = await subjectOf(tx, params.subjectId)
      await assertFile(tx, body.pdfFileId, 'lms_lesson', subject.branchId)
      await assertTextbook(tx, body.textbookId, params.subjectId)
      const created = oneOrNotFound(
        (
          await tx.query<{ id: string }>(
            `INSERT INTO lms_lessons
               (organization_id, branch_id, class_id, subject_id, title, sort_order, published, pdf_file_id,
                video_url, quiz_url, meeting_url, homework_text, homework_due_at, textbook_id, page_from, page_to)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16) RETURNING id`,
            [
              auth.context.orgId,
              subject.branchId,
              subject.classId,
              params.subjectId,
              body.title,
              body.sortOrder,
              body.published,
              orNull(body.pdfFileId),
              orNull(body.videoUrl),
              orNull(body.quizUrl),
              orNull(body.meetingUrl),
              body.homeworkText,
              orNull(body.homeworkDueAt),
              orNull(body.textbookId),
              orNull(body.pageFrom),
              orNull(body.pageTo),
            ],
          )
        ).rows,
      )
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'lms.lesson_create',
          entity: 'lesson',
          entityId: created.id,
          branchId: subject.branchId,
          after: { title: body.title, published: body.published },
        },
        requestMeta(req),
      )
      return oneOrNotFound((await tx.query(SELECT_LESSON, [created.id])).rows)
    })
    res.status(201).json(lesson)
  })

  router.get('/lessons/:id', read, validate(one), async (_req, res) => {
    const { params } = inputOf(res, one)
    const { context } = getAuth(res)
    res.json(
      await withTenant(db, context, async (tx) =>
        oneOrNotFound((await tx.query(SELECT_LESSON, [params.id])).rows, 'Lesson'),
      ),
    )
  })

  router.patch('/lessons/:id', write, validate(editLesson), async (req, res) => {
    const { params, body } = inputOf(res, editLesson)
    const auth = getAuth(res)
    const lesson = await withTenant(db, auth.context, async (tx) => {
      const before = oneOrNotFound(
        (
          await tx.query<{
            branchId: string
            subjectId: string
            pageFrom: number | null
            pageTo: number | null
          }>(SELECT_LESSON, [params.id])
        ).rows,
        'Lesson',
      )
      await assertFile(tx, body.pdfFileId, 'lms_lesson', before.branchId)
      await assertTextbook(tx, body.textbookId, before.subjectId)
      const from = body.pageFrom === undefined ? before.pageFrom : body.pageFrom
      const to = body.pageTo === undefined ? before.pageTo : body.pageTo
      if (from != null && to != null && to < from)
        throw invalidError('pageTo must not be before pageFrom', 'pageTo')
      await tx.query(PATCH_LESSON, [params.id, JSON.stringify(body)])
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'lms.lesson_update',
          entity: 'lesson',
          entityId: params.id,
          branchId: before.branchId,
          after: body,
        },
        requestMeta(req),
      )
      return oneOrNotFound((await tx.query(SELECT_LESSON, [params.id])).rows)
    })
    res.json(lesson)
  })

  router.delete('/lessons/:id', ...remove, validate(one), async (req, res) => {
    const { params } = inputOf(res, one)
    const auth = getAuth(res)
    await withTenant(db, auth.context, async (tx) => {
      const before = oneOrNotFound(
        (await tx.query<{ branchId: string }>(SELECT_LESSON, [params.id])).rows,
        'Lesson',
      )
      await tx.query('UPDATE lms_lessons SET deleted_at = now() WHERE id = $1', [params.id])
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'lms.lesson_delete',
          entity: 'lesson',
          entityId: params.id,
          branchId: before.branchId,
        },
        requestMeta(req),
      )
    })
    res.status(204).end()
  })

  // ---- textbooks ----------------------------------------------------------------------------

  router.get('/subjects/:subjectId/textbooks', read, validate(children), async (_req, res) => {
    const { params } = inputOf(res, children)
    const { context } = getAuth(res)
    const rows = await withTenant(db, context, async (tx) => {
      await subjectOf(tx, params.subjectId)
      return (await tx.query(LIST_TEXTBOOKS, [params.subjectId])).rows
    })
    res.json({ items: rows })
  })

  router.post('/subjects/:subjectId/textbooks', write, validate(newTextbook), async (req, res) => {
    const { params, body } = inputOf(res, newTextbook)
    const auth = getAuth(res)
    const textbook = await withTenant(db, auth.context, async (tx) => {
      const subject = await subjectOf(tx, params.subjectId)
      await assertFile(tx, body.fileId, 'lms_textbook', subject.branchId)
      const created = oneOrNotFound(
        (
          await tx.query<{ id: string }>(
            `INSERT INTO lms_textbooks (organization_id, branch_id, class_id, subject_id, title, file_id, notes)
             VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
            [
              auth.context.orgId,
              subject.branchId,
              subject.classId,
              params.subjectId,
              body.title,
              orNull(body.fileId),
              body.notes,
            ],
          )
        ).rows,
      )
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'lms.textbook_create',
          entity: 'textbook',
          entityId: created.id,
          branchId: subject.branchId,
          after: { title: body.title },
        },
        requestMeta(req),
      )
      return oneOrNotFound((await tx.query(SELECT_TEXTBOOK, [created.id])).rows)
    })
    res.status(201).json(textbook)
  })

  router.patch('/textbooks/:id', write, validate(editTextbook), async (req, res) => {
    const { params, body } = inputOf(res, editTextbook)
    const auth = getAuth(res)
    const textbook = await withTenant(db, auth.context, async (tx) => {
      const before = oneOrNotFound(
        (await tx.query<{ branchId: string }>(SELECT_TEXTBOOK, [params.id])).rows,
        'Textbook',
      )
      await assertFile(tx, body.fileId, 'lms_textbook', before.branchId)
      await tx.query(PATCH_TEXTBOOK, [params.id, JSON.stringify(body)])
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'lms.textbook_update',
          entity: 'textbook',
          entityId: params.id,
          branchId: before.branchId,
          after: body,
        },
        requestMeta(req),
      )
      return oneOrNotFound((await tx.query(SELECT_TEXTBOOK, [params.id])).rows)
    })
    res.json(textbook)
  })

  router.delete('/textbooks/:id', ...remove, validate(one), async (req, res) => {
    const { params } = inputOf(res, one)
    const auth = getAuth(res)
    await withTenant(db, auth.context, async (tx) => {
      const before = oneOrNotFound(
        (await tx.query<{ branchId: string }>(SELECT_TEXTBOOK, [params.id])).rows,
        'Textbook',
      )
      await tx.query('UPDATE lms_lessons SET textbook_id = NULL WHERE textbook_id = $1', [
        params.id,
      ])
      await tx.query('UPDATE lms_textbooks SET deleted_at = now() WHERE id = $1', [params.id])
      await auditInTx(
        tx,
        auth.context,
        {
          action: 'lms.textbook_delete',
          entity: 'textbook',
          entityId: params.id,
          branchId: before.branchId,
        },
        requestMeta(req),
      )
    })
    res.status(204).end()
  })

  return router
}
