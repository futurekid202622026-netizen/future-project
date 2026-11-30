import { z } from 'zod'
import mongoose from 'mongoose'
import { User } from '../users/user.model.js'
import { ClassRoom } from '../classes/class.model.js'
import { Branch } from '../branches/branch.model.js'
import type { AuthUser } from '../users/user.types.js'
import { HttpError } from '../users/user.types.js'
import { hasPermission } from '../users/permissions.js'
import { dayStart } from '../attendance/attendance.service.js'
import { Attendance } from '../attendance/attendance.model.js'
import { paginated, parsePagination, searchFilter } from '../../lib/pagination.js'

export type TeacherDto = {
  id: string
  name: string
  email: string
  phone: string
  branchId: string | null
  branchName: string | null
  status: 'active' | 'inactive'
  hireDate: string | null
  baseSalary: number
  classIds: string[]
  classNames: string[]
  createdAt: string
}

export const updateTeacherSchema = z.object({
  name: z.string().min(2).optional(),
  phone: z.string().optional(),
  status: z.enum(['active', 'inactive']).optional(),
  hireDate: z.coerce.date().nullable().optional(),
  baseSalary: z.coerce.number().min(0).optional(),
  branchId: z.string().nullable().optional(),
})

function resolveBranchScope(actor: AuthUser, requested?: string | null) {
  if (actor.role === 'super_admin') return requested ?? null
  if (!actor.branchId) throw new HttpError(403, 'No branch assigned')
  if (requested && requested !== actor.branchId) {
    throw new HttpError(403, 'Insufficient permissions')
  }
  return actor.branchId
}

async function toTeacherDto(doc: {
  _id: { toString(): string }
  name: string
  email: string
  phone?: string | null
  branchId?: { toString(): string } | null
  status: 'active' | 'inactive'
  hireDate?: Date | null
  baseSalary?: number | null
  createdAt?: Date
}): Promise<TeacherDto> {
  const id = doc._id.toString()
  const branchId = doc.branchId ? doc.branchId.toString() : null
  const [branch, classes] = await Promise.all([
    branchId ? Branch.findById(branchId).select('name') : null,
    ClassRoom.find({ teacherIds: id, status: 'active' }).select('name'),
  ])

  return {
    id,
    name: doc.name,
    email: doc.email,
    phone: doc.phone ?? '',
    branchId,
    branchName: branch?.name ?? null,
    status: doc.status,
    hireDate: doc.hireDate ? doc.hireDate.toISOString() : null,
    baseSalary: doc.baseSalary ?? 0,
    classIds: classes.map((c) => c._id.toString()),
    classNames: classes.map((c) => c.name),
    createdAt: (doc.createdAt ?? new Date()).toISOString(),
  }
}

export async function listTeachers(
  actor: AuthUser,
  query: {
    branchId?: string | null
    page?: unknown
    limit?: unknown
    search?: unknown
  } = {},
) {
  if (!hasPermission(actor, 'teachers')) {
    throw new HttpError(403, 'Insufficient permissions')
  }

  const scoped = resolveBranchScope(actor, query.branchId ?? null)
  const { page, limit, skip, search } = parsePagination(query)
  const filter: Record<string, unknown> = { role: 'teacher' }
  if (scoped) filter.branchId = scoped
  const searchClause = searchFilter(search, ['name', 'email', 'phone'])
  if (searchClause) Object.assign(filter, searchClause)

  const [total, teachers] = await Promise.all([
    User.countDocuments(filter),
    User.find(filter).sort({ name: 1 }).skip(skip).limit(limit),
  ])
  const items = await Promise.all(teachers.map((t) => toTeacherDto(t)))
  return { ...paginated(items, total, page, limit), teachers: items }
}

export async function getTeacher(actor: AuthUser, id: string) {
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new HttpError(400, 'Invalid id')
  }
  const teacher = await User.findOne({ _id: id, role: 'teacher' })
  if (!teacher) throw new HttpError(404, 'Teacher not found')

  if (actor.id !== id && !hasPermission(actor, 'teachers')) {
    throw new HttpError(403, 'Insufficient permissions')
  }
  if (actor.role !== 'super_admin') {
    resolveBranchScope(
      actor,
      teacher.branchId ? teacher.branchId.toString() : null,
    )
  }

  return toTeacherDto(teacher)
}

export async function updateTeacher(
  actor: AuthUser,
  id: string,
  input: z.infer<typeof updateTeacherSchema>,
) {
  if (actor.role !== 'super_admin' && actor.role !== 'branch_manager') {
    throw new HttpError(403, 'Insufficient permissions')
  }

  const teacher = await User.findOne({ _id: id, role: 'teacher' })
  if (!teacher) throw new HttpError(404, 'Teacher not found')

  resolveBranchScope(
    actor,
    teacher.branchId ? teacher.branchId.toString() : null,
  )

  if (input.name !== undefined) teacher.name = input.name
  if (input.phone !== undefined) teacher.phone = input.phone
  if (input.status !== undefined) teacher.status = input.status
  if (input.hireDate !== undefined) teacher.hireDate = input.hireDate
  if (input.baseSalary !== undefined) teacher.baseSalary = input.baseSalary
  if (input.branchId !== undefined && actor.role === 'super_admin') {
    if (input.branchId && !mongoose.Types.ObjectId.isValid(input.branchId)) {
      throw new HttpError(400, 'Invalid branchId')
    }
    teacher.branchId = (input.branchId || null) as typeof teacher.branchId
  }

  await teacher.save()
  return toTeacherDto(teacher)
}

/** Count teacher absences for a calendar month (YYYY-MM) */
export async function countTeacherAbsences(
  teacherId: string,
  month: string,
): Promise<number> {
  const [y, m] = month.split('-').map(Number)
  if (!y || !m) return 0
  const from = dayStart(new Date(Date.UTC(y, m - 1, 1)))
  const to = dayStart(new Date(Date.UTC(y, m, 0)))
  return Attendance.countDocuments({
    personType: 'teacher',
    teacherId,
    date: { $gte: from, $lte: to },
    status: 'absent',
  })
}
