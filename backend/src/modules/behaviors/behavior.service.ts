import { z } from 'zod'
import mongoose from 'mongoose'
import { Behavior, BEHAVIOR_TYPES } from './behavior.model.js'
import { Student } from '../students/student.model.js'
import { ClassRoom } from '../classes/class.model.js'
import { User } from '../users/user.model.js'
import type { AuthUser } from '../users/user.types.js'
import { HttpError } from '../users/user.types.js'
import { hasPermission } from '../users/permissions.js'

export const createBehaviorSchema = z.object({
  studentId: z.string().min(1),
  type: z.enum(BEHAVIOR_TYPES),
  description: z.string().min(3),
  date: z.coerce.date().optional(),
})

export const updateBehaviorSchema = z.object({
  type: z.enum(BEHAVIOR_TYPES).optional(),
  description: z.string().min(3).optional(),
  date: z.coerce.date().optional(),
})

export type BehaviorDto = {
  id: string
  studentId: string
  studentName: string | null
  branchId: string
  type: (typeof BEHAVIOR_TYPES)[number]
  description: string
  reportedBy: string
  reportedByName: string | null
  date: string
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

async function toDto(doc: {
  _id: { toString(): string }
  studentId: { toString(): string }
  branchId: { toString(): string }
  type: (typeof BEHAVIOR_TYPES)[number]
  description: string
  reportedBy: { toString(): string }
  date: Date
  createdAt?: Date
  updatedAt?: Date
}): Promise<BehaviorDto> {
  const [student, reporter] = await Promise.all([
    Student.findById(doc.studentId).select('name'),
    User.findById(doc.reportedBy).select('name'),
  ])
  return {
    id: doc._id.toString(),
    studentId: doc.studentId.toString(),
    studentName: student?.name ?? null,
    branchId: doc.branchId.toString(),
    type: doc.type,
    description: doc.description,
    reportedBy: doc.reportedBy.toString(),
    reportedByName: reporter?.name ?? null,
    date: doc.date.toISOString(),
    createdAt: (doc.createdAt ?? new Date()).toISOString(),
    updatedAt: (doc.updatedAt ?? new Date()).toISOString(),
  }
}

export async function listBehaviors(
  actor: AuthUser,
  query: {
    studentId?: string | null
    branchId?: string | null
    type?: string | null
  },
) {
  const filter: Record<string, unknown> = {}
  if (query.studentId) {
    await assertCanAccessStudent(actor, query.studentId)
    filter.studentId = query.studentId
  } else if (actor.role === 'teacher') {
    const classIds = await teacherClassIds(actor.id)
    const students = await Student.find({
      classId: { $in: classIds },
    }).select('_id')
    filter.studentId = { $in: students.map((s) => s._id) }
  } else if (actor.role === 'branch_manager') {
    filter.branchId = actor.branchId
  } else if (query.branchId) {
    assertObjectId(query.branchId, 'branchId')
    filter.branchId = query.branchId
  }

  if (query.type === 'positive' || query.type === 'negative') {
    filter.type = query.type
  }

  const rows = await Behavior.find(filter).sort({ date: -1, createdAt: -1 })
  return Promise.all(rows.map((r) => toDto(r)))
}

export async function getBehavior(actor: AuthUser, id: string) {
  assertObjectId(id, 'id')
  const row = await Behavior.findById(id)
  if (!row) throw new HttpError(404, 'Behavior not found')
  await assertCanAccessStudent(actor, row.studentId.toString())
  return toDto(row)
}

export async function createBehavior(
  actor: AuthUser,
  input: z.infer<typeof createBehaviorSchema>,
) {
  if (!hasPermission(actor, 'students')) {
    throw new HttpError(403, 'Insufficient permissions')
  }

  const student = await assertCanAccessStudent(actor, input.studentId)
  const row = await Behavior.create({
    studentId: student._id,
    branchId: student.branchId,
    type: input.type,
    description: input.description,
    reportedBy: actor.id,
    date: input.date ?? new Date(),
  })
  return toDto(row)
}

export async function updateBehavior(
  actor: AuthUser,
  id: string,
  input: z.infer<typeof updateBehaviorSchema>,
) {
  assertObjectId(id, 'id')
  const row = await Behavior.findById(id)
  if (!row) throw new HttpError(404, 'Behavior not found')
  await assertCanAccessStudent(actor, row.studentId.toString())

  if (input.type !== undefined) row.type = input.type
  if (input.description !== undefined) row.description = input.description
  if (input.date !== undefined) row.date = input.date
  await row.save()
  return toDto(row)
}

export async function deleteBehavior(actor: AuthUser, id: string) {
  assertObjectId(id, 'id')
  const row = await Behavior.findById(id)
  if (!row) throw new HttpError(404, 'Behavior not found')
  await assertCanAccessStudent(actor, row.studentId.toString())
  await row.deleteOne()
  return { id }
}
