import { z } from 'zod'
import mongoose from 'mongoose'
import {
  Evaluation,
  DEFAULT_CRITERIA_BY_AGE,
} from './evaluation.model.js'
import { Student } from '../students/student.model.js'
import { ClassRoom } from '../classes/class.model.js'
import { User } from '../users/user.model.js'
import type { AuthUser } from '../users/user.types.js'
import { HttpError } from '../users/user.types.js'
import { hasPermission } from '../users/permissions.js'

const criterionSchema = z.object({
  name: z.string().min(1),
  score: z.coerce.number().min(0).max(5),
  note: z.string().optional().default(''),
})

export const createEvaluationSchema = z.object({
  studentId: z.string().min(1),
  period: z.string().min(4),
  ageGroup: z.string().optional().default('general'),
  criteria: z.array(criterionSchema).min(1),
  overallNote: z.string().optional().default(''),
})

export const updateEvaluationSchema = z.object({
  period: z.string().min(4).optional(),
  ageGroup: z.string().optional(),
  criteria: z.array(criterionSchema).min(1).optional(),
  overallNote: z.string().optional(),
})

export type EvaluationDto = {
  id: string
  studentId: string
  studentName: string | null
  branchId: string
  period: string
  ageGroup: string
  criteria: Array<{ name: string; score: number; note: string }>
  overallNote: string
  averageScore: number
  evaluatedBy: string
  evaluatedByName: string | null
  createdAt: string
  updatedAt: string
}

function assertObjectId(id: string, field: string) {
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new HttpError(400, `Invalid ${field}`)
  }
  return id
}

function resolveBranchScope(actor: AuthUser, branchId: string) {
  if (actor.role === 'super_admin') return
  if (!actor.branchId || actor.branchId !== branchId) {
    throw new HttpError(403, 'Insufficient permissions')
  }
}

async function teacherClassIds(teacherId: string) {
  const classes = await ClassRoom.find({
    teacherIds: teacherId,
    status: 'active',
  }).select('_id')
  return classes.map((c) => c._id.toString())
}

async function assertCanAccessStudent(actor: AuthUser, studentId: string) {
  const student = await Student.findById(studentId)
  if (!student) throw new HttpError(404, 'Student not found')
  resolveBranchScope(actor, student.branchId.toString())
  if (actor.role === 'teacher') {
    const ids = await teacherClassIds(actor.id)
    const classId = student.classId?.toString()
    if (!classId || !ids.includes(classId)) {
      throw new HttpError(403, 'Insufficient permissions')
    }
  }
  return student
}

function avgScore(criteria: Array<{ score: number }>) {
  if (criteria.length === 0) return 0
  const sum = criteria.reduce((a, c) => a + c.score, 0)
  return Math.round((sum / criteria.length) * 10) / 10
}

async function toDto(doc: {
  _id: { toString(): string }
  studentId: { toString(): string }
  branchId: { toString(): string }
  period: string
  ageGroup?: string | null
  criteria?: Array<{ name: string; score: number; note?: string | null }> | null
  overallNote?: string | null
  evaluatedBy: { toString(): string }
  createdAt?: Date
  updatedAt?: Date
}): Promise<EvaluationDto> {
  const criteria = (doc.criteria ?? []).map((c) => ({
    name: c.name,
    score: c.score,
    note: c.note ?? '',
  }))
  const [student, evaluator] = await Promise.all([
    Student.findById(doc.studentId).select('name'),
    User.findById(doc.evaluatedBy).select('name'),
  ])
  return {
    id: doc._id.toString(),
    studentId: doc.studentId.toString(),
    studentName: student?.name ?? null,
    branchId: doc.branchId.toString(),
    period: doc.period,
    ageGroup: doc.ageGroup ?? 'general',
    criteria,
    overallNote: doc.overallNote ?? '',
    averageScore: avgScore(criteria),
    evaluatedBy: doc.evaluatedBy.toString(),
    evaluatedByName: evaluator?.name ?? null,
    createdAt: (doc.createdAt ?? new Date()).toISOString(),
    updatedAt: (doc.updatedAt ?? new Date()).toISOString(),
  }
}

export function getCriteriaTemplate(ageGroup?: string) {
  const key = ageGroup && DEFAULT_CRITERIA_BY_AGE[ageGroup] ? ageGroup : 'general'
  return {
    ageGroup: key,
    criteria: DEFAULT_CRITERIA_BY_AGE[key].map((name) => ({
      name,
      score: 3,
      note: '',
    })),
  }
}

export async function listEvaluations(
  actor: AuthUser,
  query: { studentId?: string | null; branchId?: string | null },
) {
  const filter: Record<string, unknown> = {}
  if (query.studentId) {
    await assertCanAccessStudent(actor, query.studentId)
    filter.studentId = query.studentId
  } else if (actor.role === 'teacher') {
    const classIds = await teacherClassIds(actor.id)
    const students = await Student.find({
      classId: { $in: classIds },
      status: 'active',
    }).select('_id')
    filter.studentId = { $in: students.map((s) => s._id) }
  } else if (actor.role === 'branch_manager') {
    filter.branchId = actor.branchId
  } else if (query.branchId) {
    assertObjectId(query.branchId, 'branchId')
    filter.branchId = query.branchId
  }

  const rows = await Evaluation.find(filter).sort({ period: -1, createdAt: -1 })
  return Promise.all(rows.map((r) => toDto(r)))
}

export async function getEvaluation(actor: AuthUser, id: string) {
  assertObjectId(id, 'id')
  const row = await Evaluation.findById(id)
  if (!row) throw new HttpError(404, 'Evaluation not found')
  await assertCanAccessStudent(actor, row.studentId.toString())
  return toDto(row)
}

export async function createEvaluation(
  actor: AuthUser,
  input: z.infer<typeof createEvaluationSchema>,
) {
  if (!hasPermission(actor, 'students')) {
    throw new HttpError(403, 'Insufficient permissions')
  }

  const student = await assertCanAccessStudent(actor, input.studentId)

  try {
    const row = await Evaluation.create({
      studentId: student._id,
      branchId: student.branchId,
      period: input.period,
      ageGroup: input.ageGroup ?? 'general',
      criteria: input.criteria,
      overallNote: input.overallNote ?? '',
      evaluatedBy: actor.id,
    })
    return toDto(row)
  } catch (err) {
    if (
      typeof err === 'object' &&
      err !== null &&
      'code' in err &&
      (err as { code: number }).code === 11000
    ) {
      throw new HttpError(409, 'Evaluation for this period already exists')
    }
    throw err
  }
}

export async function updateEvaluation(
  actor: AuthUser,
  id: string,
  input: z.infer<typeof updateEvaluationSchema>,
) {
  assertObjectId(id, 'id')
  const row = await Evaluation.findById(id)
  if (!row) throw new HttpError(404, 'Evaluation not found')
  await assertCanAccessStudent(actor, row.studentId.toString())

  if (input.period !== undefined) row.period = input.period
  if (input.ageGroup !== undefined) row.ageGroup = input.ageGroup
  if (input.criteria !== undefined) row.criteria = input.criteria as typeof row.criteria
  if (input.overallNote !== undefined) row.overallNote = input.overallNote

  try {
    await row.save()
  } catch (err) {
    if (
      typeof err === 'object' &&
      err !== null &&
      'code' in err &&
      (err as { code: number }).code === 11000
    ) {
      throw new HttpError(409, 'Evaluation for this period already exists')
    }
    throw err
  }

  return toDto(row)
}

export async function deleteEvaluation(actor: AuthUser, id: string) {
  assertObjectId(id, 'id')
  const row = await Evaluation.findById(id)
  if (!row) throw new HttpError(404, 'Evaluation not found')
  await assertCanAccessStudent(actor, row.studentId.toString())
  await row.deleteOne()
  return { id }
}
