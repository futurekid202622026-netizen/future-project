import { z } from 'zod'
import mongoose from 'mongoose'
import { ClassRoom } from '../classes/class.model.js'
import { Subject } from './lms.subject.model.js'
import { Lesson } from './lms.lesson.model.js'
import { Textbook } from './lms.textbook.model.js'
import { Student } from '../students/student.model.js'
import { User } from '../users/user.model.js'
import type { AuthUser } from '../users/user.types.js'
import { HttpError } from '../users/user.types.js'

export const createSubjectSchema = z.object({
  name: z.string().min(2),
  order: z.coerce.number().int().optional(),
  status: z.enum(['active', 'inactive']).optional().default('active'),
})

export const updateSubjectSchema = z.object({
  name: z.string().min(2).optional(),
  order: z.coerce.number().int().optional(),
  status: z.enum(['active', 'inactive']).optional(),
})

const optionalUrl = z
  .string()
  .trim()
  .optional()
  .default('')
  .refine(
    (v) => !v || /^https?:\/\//i.test(v) || v.startsWith('/uploads/'),
    'رابط غير صالح',
  )

export const createLessonSchema = z.object({
  title: z.string().min(2),
  order: z.coerce.number().int().optional(),
  published: z.boolean().optional().default(false),
  pdfUrl: optionalUrl,
  videoUrl: optionalUrl,
  homeworkText: z.string().optional().default(''),
  homeworkDueAt: z.coerce.date().nullable().optional().default(null),
  quizUrl: optionalUrl,
  meetingUrl: optionalUrl,
  textbookId: z.string().nullable().optional(),
  pageFrom: z.coerce.number().int().min(0).nullable().optional(),
  pageTo: z.coerce.number().int().min(0).nullable().optional(),
})

export const updateLessonSchema = z.object({
  title: z.string().min(2).optional(),
  order: z.coerce.number().int().optional(),
  published: z.boolean().optional(),
  pdfUrl: z
    .string()
    .trim()
    .optional()
    .refine(
      (v) => v === undefined || !v || /^https?:\/\//i.test(v) || v.startsWith('/uploads/'),
      'رابط غير صالح',
    ),
  videoUrl: z
    .string()
    .trim()
    .optional()
    .refine(
      (v) => v === undefined || !v || /^https?:\/\//i.test(v),
      'رابط فيديو غير صالح',
    ),
  homeworkText: z.string().optional(),
  homeworkDueAt: z.coerce.date().nullable().optional(),
  quizUrl: z
    .string()
    .trim()
    .optional()
    .refine(
      (v) => v === undefined || !v || /^https?:\/\//i.test(v),
      'رابط اختبار غير صالح',
    ),
  meetingUrl: z
    .string()
    .trim()
    .optional()
    .refine(
      (v) => v === undefined || !v || /^https?:\/\//i.test(v),
      'رابط ميتنج غير صالح',
    ),
  textbookId: z.string().nullable().optional(),
  pageFrom: z.coerce.number().int().min(0).nullable().optional(),
  pageTo: z.coerce.number().int().min(0).nullable().optional(),
})

export const createTextbookSchema = z.object({
  title: z.string().min(2),
  fileUrl: optionalUrl,
  notes: z.string().optional().default(''),
})

export const updateTextbookSchema = createTextbookSchema.partial()

export type TextbookDto = {
  id: string
  subjectId: string
  classId: string
  branchId: string
  title: string
  fileUrl: string
  notes: string
  createdAt: string
}

export type SubjectDto = {
  id: string
  classId: string
  branchId: string
  name: string
  order: number
  status: 'active' | 'inactive'
  lessonCount: number
  createdAt: string
  updatedAt: string
}

export type LessonDto = {
  id: string
  subjectId: string
  classId: string
  branchId: string
  title: string
  order: number
  published: boolean
  pdfUrl: string
  videoUrl: string
  homeworkText: string
  homeworkDueAt: string | null
  quizUrl: string
  meetingUrl: string
  textbookId: string | null
  textbookTitle: string | null
  pageFrom: number | null
  pageTo: number | null
  hasOpenHomework: boolean
  createdAt: string
  updatedAt: string
}

function assertObjectId(id: string, field: string) {
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new HttpError(400, `Invalid ${field}`)
  }
  return id
}

function resolveBranchScope(actor: AuthUser, requestedBranchId?: string | null) {
  if (actor.role === 'super_admin') {
    return requestedBranchId ?? null
  }
  if (!actor.branchId) {
    throw new HttpError(403, 'No branch assigned')
  }
  if (requestedBranchId && requestedBranchId !== actor.branchId) {
    throw new HttpError(403, 'Insufficient permissions')
  }
  return actor.branchId
}

function assertLmsManager(actor: AuthUser) {
  if (actor.role !== 'super_admin' && actor.role !== 'branch_manager') {
    throw new HttpError(403, 'Insufficient permissions')
  }
}

function isOpenHomework(homeworkText: string, homeworkDueAt: Date | null | undefined) {
  if (!homeworkText?.trim()) return false
  if (!homeworkDueAt) return true
  return homeworkDueAt.getTime() >= Date.now()
}

function toSubjectDto(
  doc: {
    _id: { toString(): string }
    classId: { toString(): string }
    branchId: { toString(): string }
    name: string
    order: number
    status: 'active' | 'inactive'
    createdAt: Date
    updatedAt: Date
  },
  lessonCount = 0,
): SubjectDto {
  return {
    id: doc._id.toString(),
    classId: doc.classId.toString(),
    branchId: doc.branchId.toString(),
    name: doc.name,
    order: doc.order,
    status: doc.status,
    lessonCount,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  }
}

function toTextbookDto(doc: {
  _id: { toString(): string }
  subjectId: { toString(): string }
  classId: { toString(): string }
  branchId: { toString(): string }
  title: string
  fileUrl?: string | null
  notes?: string | null
  createdAt?: Date
}): TextbookDto {
  return {
    id: doc._id.toString(),
    subjectId: doc.subjectId.toString(),
    classId: doc.classId.toString(),
    branchId: doc.branchId.toString(),
    title: doc.title,
    fileUrl: doc.fileUrl ?? '',
    notes: doc.notes ?? '',
    createdAt: (doc.createdAt ?? new Date()).toISOString(),
  }
}

function toLessonDto(doc: {
  _id: { toString(): string }
  subjectId: { toString(): string }
  classId: { toString(): string }
  branchId: { toString(): string }
  title: string
  order: number
  published: boolean
  pdfUrl?: string | null
  videoUrl?: string | null
  homeworkText?: string | null
  homeworkDueAt?: Date | null
  quizUrl?: string | null
  meetingUrl?: string | null
  textbookId?: { toString(): string } | null
  pageFrom?: number | null
  pageTo?: number | null
  createdAt: Date
  updatedAt: Date
}, textbookTitle: string | null = null): LessonDto {
  const homeworkText = doc.homeworkText ?? ''
  const homeworkDueAt = doc.homeworkDueAt ?? null
  return {
    id: doc._id.toString(),
    subjectId: doc.subjectId.toString(),
    classId: doc.classId.toString(),
    branchId: doc.branchId.toString(),
    title: doc.title,
    order: doc.order,
    published: doc.published,
    pdfUrl: doc.pdfUrl ?? '',
    videoUrl: doc.videoUrl ?? '',
    homeworkText,
    homeworkDueAt: homeworkDueAt ? homeworkDueAt.toISOString() : null,
    quizUrl: doc.quizUrl ?? '',
    meetingUrl: doc.meetingUrl ?? '',
    textbookId: doc.textbookId ? doc.textbookId.toString() : null,
    textbookTitle,
    pageFrom: doc.pageFrom ?? null,
    pageTo: doc.pageTo ?? null,
    hasOpenHomework: isOpenHomework(homeworkText, homeworkDueAt),
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  }
}

async function withTextbookTitle(doc: Parameters<typeof toLessonDto>[0]): Promise<LessonDto> {
  const textbookId = doc.textbookId ? doc.textbookId.toString() : null
  const textbook = textbookId
    ? await Textbook.findById(textbookId).select('title')
    : null
  return toLessonDto(doc, textbook?.title ?? null)
}

async function getManagedClass(actor: AuthUser, classId: string) {
  assertObjectId(classId, 'classId')
  const classroom = await ClassRoom.findById(classId)
  if (!classroom) throw new HttpError(404, 'Class not found')

  const branchScope = resolveBranchScope(actor, classroom.branchId.toString())
  if (branchScope && classroom.branchId.toString() !== branchScope) {
    throw new HttpError(403, 'Insufficient permissions')
  }
  return classroom
}

export async function listLmsClasses(actor: AuthUser, branchId?: string | null) {
  const scope = resolveBranchScope(actor, branchId)
  const filter: Record<string, unknown> = { status: 'active' }
  if (scope) filter.branchId = scope

  const classes = await ClassRoom.find(filter).sort({ name: 1 })
  const classIds = classes.map((c) => c._id)
  const [subjectCounts, lessonCounts] = await Promise.all([
    Subject.aggregate<{ _id: mongoose.Types.ObjectId; count: number }>([
      { $match: { classId: { $in: classIds }, status: 'active' } },
      { $group: { _id: '$classId', count: { $sum: 1 } } },
    ]),
    Lesson.aggregate<{ _id: mongoose.Types.ObjectId; count: number }>([
      { $match: { classId: { $in: classIds }, published: true } },
      { $group: { _id: '$classId', count: { $sum: 1 } } },
    ]),
  ])

  const subjectMap = new Map(subjectCounts.map((r) => [r._id.toString(), r.count]))
  const lessonMap = new Map(lessonCounts.map((r) => [r._id.toString(), r.count]))

  return classes.map((c) => ({
    id: c._id.toString(),
    name: c.name,
    branchId: c.branchId.toString(),
    subjectCount: subjectMap.get(c._id.toString()) ?? 0,
    publishedLessonCount: lessonMap.get(c._id.toString()) ?? 0,
  }))
}

export async function listSubjects(actor: AuthUser, classId: string) {
  await getManagedClass(actor, classId)
  const subjects = await Subject.find({ classId }).sort({ order: 1, name: 1 })
  const counts = await Lesson.aggregate<{ _id: mongoose.Types.ObjectId; count: number }>([
    { $match: { subjectId: { $in: subjects.map((s) => s._id) } } },
    { $group: { _id: '$subjectId', count: { $sum: 1 } } },
  ])
  const countMap = new Map(counts.map((r) => [r._id.toString(), r.count]))
  return subjects.map((s) => toSubjectDto(s, countMap.get(s._id.toString()) ?? 0))
}

export async function createSubject(
  actor: AuthUser,
  classId: string,
  input: z.infer<typeof createSubjectSchema>,
) {
  assertLmsManager(actor)
  const classroom = await getManagedClass(actor, classId)

  const maxOrder = await Subject.findOne({ classId })
    .sort({ order: -1 })
    .select('order')
  const order = input.order ?? (maxOrder ? maxOrder.order + 1 : 0)

  try {
    const subject = await Subject.create({
      classId: classroom._id,
      branchId: classroom.branchId,
      name: input.name.trim(),
      order,
      status: input.status ?? 'active',
    })
    return toSubjectDto(subject, 0)
  } catch (err) {
    if (
      err &&
      typeof err === 'object' &&
      'code' in err &&
      (err as { code?: number }).code === 11000
    ) {
      throw new HttpError(409, 'اسم المادة موجود مسبقاً في هذا الفصل')
    }
    throw err
  }
}

export async function updateSubject(
  actor: AuthUser,
  id: string,
  input: z.infer<typeof updateSubjectSchema>,
) {
  assertLmsManager(actor)
  assertObjectId(id, 'id')
  const subject = await Subject.findById(id)
  if (!subject) throw new HttpError(404, 'Subject not found')
  await getManagedClass(actor, subject.classId.toString())

  if (input.name !== undefined) subject.name = input.name.trim()
  if (input.order !== undefined) subject.order = input.order
  if (input.status !== undefined) subject.status = input.status

  try {
    await subject.save()
  } catch (err) {
    if (
      err &&
      typeof err === 'object' &&
      'code' in err &&
      (err as { code?: number }).code === 11000
    ) {
      throw new HttpError(409, 'اسم المادة موجود مسبقاً في هذا الفصل')
    }
    throw err
  }

  const lessonCount = await Lesson.countDocuments({ subjectId: subject._id })
  return toSubjectDto(subject, lessonCount)
}

export async function deleteSubject(actor: AuthUser, id: string) {
  assertLmsManager(actor)
  assertObjectId(id, 'id')
  const subject = await Subject.findById(id)
  if (!subject) throw new HttpError(404, 'Subject not found')
  await getManagedClass(actor, subject.classId.toString())

  await Lesson.deleteMany({ subjectId: subject._id })
  await Textbook.deleteMany({ subjectId: subject._id })
  await subject.deleteOne()
  return { ok: true }
}

export async function getSubject(actor: AuthUser, id: string) {
  assertObjectId(id, 'id')
  const subject = await Subject.findById(id)
  if (!subject) throw new HttpError(404, 'Subject not found')
  await getManagedClass(actor, subject.classId.toString())
  const lessonCount = await Lesson.countDocuments({ subjectId: subject._id })
  const classroom = await ClassRoom.findById(subject.classId).select('name')
  return {
    ...toSubjectDto(subject, lessonCount),
    className: classroom?.name ?? null,
  }
}

export async function listLessons(actor: AuthUser, subjectId: string) {
  assertObjectId(subjectId, 'subjectId')
  const subject = await Subject.findById(subjectId)
  if (!subject) throw new HttpError(404, 'Subject not found')
  await getManagedClass(actor, subject.classId.toString())

  const lessons = await Lesson.find({ subjectId }).sort({ order: 1, createdAt: 1 })
  return Promise.all(lessons.map((lesson) => withTextbookTitle(lesson)))
}

export async function createLesson(
  actor: AuthUser,
  subjectId: string,
  input: z.infer<typeof createLessonSchema>,
) {
  assertLmsManager(actor)
  assertObjectId(subjectId, 'subjectId')
  const subject = await Subject.findById(subjectId)
  if (!subject) throw new HttpError(404, 'Subject not found')
  await getManagedClass(actor, subject.classId.toString())

  const maxOrder = await Lesson.findOne({ subjectId })
    .sort({ order: -1 })
    .select('order')
  const order = input.order ?? (maxOrder ? maxOrder.order + 1 : 0)

  const lesson = await Lesson.create({
    subjectId: subject._id,
    classId: subject.classId,
    branchId: subject.branchId,
    title: input.title.trim(),
    order,
    published: input.published ?? false,
    pdfUrl: input.pdfUrl ?? '',
    videoUrl: input.videoUrl ?? '',
    homeworkText: input.homeworkText ?? '',
    homeworkDueAt: input.homeworkDueAt ?? null,
    quizUrl: input.quizUrl ?? '',
    meetingUrl: input.meetingUrl ?? '',
    textbookId: input.textbookId || null,
    pageFrom: input.pageFrom ?? null,
    pageTo: input.pageTo ?? null,
  })
  return withTextbookTitle(lesson)
}

export async function getLesson(actor: AuthUser, id: string) {
  assertObjectId(id, 'id')
  const lesson = await Lesson.findById(id)
  if (!lesson) throw new HttpError(404, 'Lesson not found')
  await getManagedClass(actor, lesson.classId.toString())
  return withTextbookTitle(lesson)
}

export async function updateLesson(
  actor: AuthUser,
  id: string,
  input: z.infer<typeof updateLessonSchema>,
) {
  assertLmsManager(actor)
  assertObjectId(id, 'id')
  const lesson = await Lesson.findById(id)
  if (!lesson) throw new HttpError(404, 'Lesson not found')
  await getManagedClass(actor, lesson.classId.toString())

  if (input.title !== undefined) lesson.title = input.title.trim()
  if (input.order !== undefined) lesson.order = input.order
  if (input.published !== undefined) lesson.published = input.published
  if (input.pdfUrl !== undefined) lesson.pdfUrl = input.pdfUrl
  if (input.videoUrl !== undefined) lesson.videoUrl = input.videoUrl
  if (input.homeworkText !== undefined) lesson.homeworkText = input.homeworkText
  if (input.homeworkDueAt !== undefined) lesson.homeworkDueAt = input.homeworkDueAt
  if (input.quizUrl !== undefined) lesson.quizUrl = input.quizUrl
  if (input.meetingUrl !== undefined) lesson.meetingUrl = input.meetingUrl
  if (input.textbookId !== undefined) {
    lesson.textbookId = input.textbookId
      ? (new mongoose.Types.ObjectId(input.textbookId) as typeof lesson.textbookId)
      : null
  }
  if (input.pageFrom !== undefined) lesson.pageFrom = input.pageFrom
  if (input.pageTo !== undefined) lesson.pageTo = input.pageTo

  await lesson.save()
  return withTextbookTitle(lesson)
}

export async function deleteLesson(actor: AuthUser, id: string) {
  assertLmsManager(actor)
  assertObjectId(id, 'id')
  const lesson = await Lesson.findById(id)
  if (!lesson) throw new HttpError(404, 'Lesson not found')
  await getManagedClass(actor, lesson.classId.toString())
  await lesson.deleteOne()
  return { ok: true }
}

export async function listTextbooks(actor: AuthUser, subjectId: string) {
  assertObjectId(subjectId, 'subjectId')
  const subject = await Subject.findById(subjectId)
  if (!subject) throw new HttpError(404, 'Subject not found')
  await getManagedClass(actor, subject.classId.toString())
  const books = await Textbook.find({ subjectId }).sort({ createdAt: 1 })
  return books.map(toTextbookDto)
}

export async function createTextbook(
  actor: AuthUser,
  subjectId: string,
  input: z.infer<typeof createTextbookSchema>,
) {
  assertLmsManager(actor)
  assertObjectId(subjectId, 'subjectId')
  const subject = await Subject.findById(subjectId)
  if (!subject) throw new HttpError(404, 'Subject not found')
  await getManagedClass(actor, subject.classId.toString())
  const book = await Textbook.create({
    subjectId: subject._id,
    classId: subject.classId,
    branchId: subject.branchId,
    title: input.title.trim(),
    fileUrl: input.fileUrl ?? '',
    notes: input.notes ?? '',
  })
  return toTextbookDto(book)
}

export async function updateTextbook(
  actor: AuthUser,
  id: string,
  input: z.infer<typeof updateTextbookSchema>,
) {
  assertLmsManager(actor)
  assertObjectId(id, 'id')
  const book = await Textbook.findById(id)
  if (!book) throw new HttpError(404, 'Textbook not found')
  await getManagedClass(actor, book.classId.toString())
  if (input.title !== undefined) book.title = input.title.trim()
  if (input.fileUrl !== undefined) book.fileUrl = input.fileUrl
  if (input.notes !== undefined) book.notes = input.notes
  await book.save()
  return toTextbookDto(book)
}

export async function deleteTextbook(actor: AuthUser, id: string) {
  assertLmsManager(actor)
  assertObjectId(id, 'id')
  const book = await Textbook.findById(id)
  if (!book) throw new HttpError(404, 'Textbook not found')
  await getManagedClass(actor, book.classId.toString())
  await Lesson.updateMany({ textbookId: book._id }, { $set: { textbookId: null } })
  await book.deleteOne()
  return { ok: true }
}

/** Parent portal helpers */
async function assertParentOwnsStudent(actor: AuthUser, studentId: string) {
  if (actor.role !== 'parent') {
    throw new HttpError(403, 'Parents only')
  }
  assertObjectId(studentId, 'studentId')
  const parent = await User.findById(actor.id).select('linkedStudentIds role')
  if (!parent || parent.role !== 'parent') {
    throw new HttpError(403, 'Parents only')
  }
  const linked = (parent.linkedStudentIds ?? []).map((id) => id.toString())
  if (!linked.includes(studentId)) {
    throw new HttpError(403, 'Student not linked to this parent')
  }
  const student = await Student.findById(studentId)
  if (!student || student.status !== 'active') {
    throw new HttpError(404, 'Student not found')
  }
  return student
}

export async function listParentChildren(actor: AuthUser) {
  if (actor.role !== 'parent') throw new HttpError(403, 'Parents only')
  const parent = await User.findById(actor.id).select('linkedStudentIds')
  if (!parent) throw new HttpError(404, 'User not found')

  const ids = parent.linkedStudentIds ?? []
  if (ids.length === 0) return []

  const students = await Student.find({
    _id: { $in: ids },
    status: 'active',
  })

  const classIds = [
    ...new Set(
      students
        .map((s) => (s.classId ? s.classId.toString() : null))
        .filter((id): id is string => Boolean(id)),
    ),
  ]
  const classes = await ClassRoom.find({ _id: { $in: classIds } }).select('name')
  const classNameMap = new Map(classes.map((c) => [c._id.toString(), c.name]))

  const now = new Date()
  const openHomeworkByClass = await Lesson.aggregate<{
    _id: mongoose.Types.ObjectId
    count: number
  }>([
    {
      $match: {
        classId: { $in: classIds.map((id) => new mongoose.Types.ObjectId(id)) },
        published: true,
        homeworkText: { $nin: ['', null] },
        $or: [{ homeworkDueAt: null }, { homeworkDueAt: { $gte: now } }],
      },
    },
    { $group: { _id: '$classId', count: { $sum: 1 } } },
  ])
  const homeworkMap = new Map(
    openHomeworkByClass.map((r) => [r._id.toString(), r.count]),
  )

  return students.map((s) => {
    const classId = s.classId ? s.classId.toString() : null
    return {
      id: s._id.toString(),
      name: s.name,
      classId,
      className: classId ? (classNameMap.get(classId) ?? null) : null,
      openHomeworkCount: classId ? (homeworkMap.get(classId) ?? 0) : 0,
      photoUrl: s.photoUrl ?? '',
    }
  })
}

export async function getParentCurriculum(actor: AuthUser, studentId: string) {
  const student = await assertParentOwnsStudent(actor, studentId)
  if (!student.classId) {
    return { studentId, classId: null, className: null, subjects: [] }
  }

  const classroom = await ClassRoom.findById(student.classId).select('name')
  const subjects = await Subject.find({
    classId: student.classId,
    status: 'active',
  }).sort({ order: 1, name: 1 })

  const lessons = await Lesson.find({
    subjectId: { $in: subjects.map((s) => s._id) },
    published: true,
  }).sort({ order: 1, createdAt: 1 })

  const textbooks = await Textbook.find({
    subjectId: { $in: subjects.map((s) => s._id) },
  }).sort({ createdAt: 1 })
  const booksBySubject = new Map<string, TextbookDto[]>()
  for (const book of textbooks) {
    const key = book.subjectId.toString()
    const list = booksBySubject.get(key) ?? []
    list.push(toTextbookDto(book))
    booksBySubject.set(key, list)
  }

  const lessonsBySubject = new Map<string, LessonDto[]>()
  for (const lesson of lessons) {
    const key = lesson.subjectId.toString()
    const list = lessonsBySubject.get(key) ?? []
    list.push(await withTextbookTitle(lesson))
    lessonsBySubject.set(key, list)
  }

  return {
    studentId: student._id.toString(),
    studentName: student.name,
    classId: student.classId.toString(),
    className: classroom?.name ?? null,
    subjects: subjects.map((s) => ({
      ...toSubjectDto(s, lessonsBySubject.get(s._id.toString())?.length ?? 0),
      textbooks: booksBySubject.get(s._id.toString()) ?? [],
      lessons: lessonsBySubject.get(s._id.toString()) ?? [],
    })),
  }
}

export async function getParentLesson(actor: AuthUser, lessonId: string) {
  if (actor.role !== 'parent') throw new HttpError(403, 'Parents only')
  assertObjectId(lessonId, 'lessonId')

  const lesson = await Lesson.findById(lessonId)
  if (!lesson || !lesson.published) {
    throw new HttpError(404, 'Lesson not found')
  }

  const parent = await User.findById(actor.id).select('linkedStudentIds')
  if (!parent) throw new HttpError(404, 'User not found')

  const linkedIds = parent.linkedStudentIds ?? []
  const owns = await Student.exists({
    _id: { $in: linkedIds },
    classId: lesson.classId,
    status: 'active',
  })
  if (!owns) throw new HttpError(403, 'Insufficient permissions')

  const subject = await Subject.findById(lesson.subjectId).select('name')
  return {
    ...(await withTextbookTitle(lesson)),
    subjectName: subject?.name ?? null,
  }
}
