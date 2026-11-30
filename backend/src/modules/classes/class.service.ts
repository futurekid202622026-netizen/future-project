import { z } from 'zod'
import mongoose from 'mongoose'
import { ClassRoom } from './class.model.js'
import { Branch } from '../branches/branch.model.js'
import { User } from '../users/user.model.js'
import type { AuthUser } from '../users/user.types.js'
import { HttpError } from '../users/user.types.js'

export const createClassSchema = z
  .object({
    name: z.string().min(2),
    branchId: z.string().min(1),
    teacherIds: z.array(z.string()).optional().default([]),
    capacity: z.coerce.number().int().min(1).default(20),
    ageRange: z
      .object({
        min: z.coerce.number().min(0),
        max: z.coerce.number().min(0),
      })
      .default({ min: 2, max: 5 }),
    status: z.enum(['active', 'inactive']).optional().default('active'),
  })
  .superRefine((data, ctx) => {
    if (data.ageRange.max < data.ageRange.min) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'ageRange.max must be >= ageRange.min',
        path: ['ageRange', 'max'],
      })
    }
  })

export const updateClassSchema = z
  .object({
    name: z.string().min(2).optional(),
    branchId: z.string().min(1).optional(),
    teacherIds: z.array(z.string()).optional(),
    capacity: z.coerce.number().int().min(1).optional(),
    ageRange: z
      .object({
        min: z.coerce.number().min(0),
        max: z.coerce.number().min(0),
      })
      .optional(),
    status: z.enum(['active', 'inactive']).optional(),
  })
  .superRefine((data, ctx) => {
    if (
      data.ageRange &&
      data.ageRange.max < data.ageRange.min
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'ageRange.max must be >= ageRange.min',
        path: ['ageRange', 'max'],
      })
    }
  })

export type ClassRoomDto = {
  id: string
  name: string
  branchId: string
  branchName: string | null
  teacherIds: string[]
  teacherNames: string[]
  capacity: number
  ageRange: { min: number; max: number }
  status: 'active' | 'inactive'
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

async function assertTeachersInBranch(teacherIds: string[], branchId: string) {
  if (teacherIds.length === 0) return
  for (const id of teacherIds) assertObjectId(id, 'teacherIds')

  const teachers = await User.find({
    _id: { $in: teacherIds },
    role: 'teacher',
    status: 'active',
  })

  if (teachers.length !== teacherIds.length) {
    throw new HttpError(400, 'One or more teachers are invalid')
  }

  const outside = teachers.filter(
    (t) => !t.branchId || t.branchId.toString() !== branchId,
  )
  if (outside.length > 0) {
    throw new HttpError(400, 'Teachers must belong to the class branch')
  }
}

export async function toClassDto(doc: {
  _id: { toString(): string }
  name: string
  branchId: { toString(): string }
  teacherIds?: Array<{ toString(): string }> | null
  capacity: number
  ageRange?: { min: number; max: number } | null
  status: 'active' | 'inactive'
  createdAt?: Date
  updatedAt?: Date
}): Promise<ClassRoomDto> {
  const branchId = doc.branchId.toString()
  const teacherIds = (doc.teacherIds ?? []).map((t) => t.toString())
  const ageRange = {
    min: doc.ageRange?.min ?? 2,
    max: doc.ageRange?.max ?? 5,
  }

  const [branch, teachers] = await Promise.all([
    Branch.findById(branchId).select('name'),
    teacherIds.length
      ? User.find({ _id: { $in: teacherIds } }).select('name')
      : Promise.resolve([]),
  ])

  const nameById = new Map(teachers.map((t) => [t._id.toString(), t.name]))

  return {
    id: doc._id.toString(),
    name: doc.name,
    branchId,
    branchName: branch?.name ?? null,
    teacherIds,
    teacherNames: teacherIds.map((id) => nameById.get(id) ?? id),
    capacity: doc.capacity,
    ageRange,
    status: doc.status,
    createdAt: (doc.createdAt ?? new Date()).toISOString(),
    updatedAt: (doc.updatedAt ?? new Date()).toISOString(),
  }
}

export async function listClasses(
  actor: AuthUser,
  queryBranchId?: string | null,
) {
  const branchId = resolveBranchScope(actor, queryBranchId ?? null)
  const filter = branchId ? { branchId } : {}
  const classes = await ClassRoom.find(filter).sort({ name: 1 })
  return Promise.all(classes.map((c) => toClassDto(c)))
}

export async function getClass(actor: AuthUser, id: string) {
  assertObjectId(id, 'id')
  const classroom = await ClassRoom.findById(id)
  if (!classroom) throw new HttpError(404, 'Class not found')

  resolveBranchScope(actor, classroom.branchId.toString())
  return toClassDto(classroom)
}

export async function createClass(
  actor: AuthUser,
  input: z.infer<typeof createClassSchema>,
) {
  if (actor.role !== 'super_admin' && actor.role !== 'branch_manager') {
    throw new HttpError(403, 'Insufficient permissions')
  }

  const branchId = resolveBranchScope(actor, input.branchId)
  if (!branchId) throw new HttpError(400, 'branchId is required')
  assertObjectId(branchId, 'branchId')

  const branch = await Branch.findById(branchId)
  if (!branch || branch.status !== 'active') {
    throw new HttpError(400, 'Branch not found or inactive')
  }

  const teacherIds = input.teacherIds ?? []
  await assertTeachersInBranch(teacherIds, branchId)

  try {
    const classroom = await ClassRoom.create({
      name: input.name,
      branchId,
      teacherIds,
      capacity: input.capacity,
      ageRange: input.ageRange,
      status: input.status ?? 'active',
    })
    return toClassDto(classroom)
  } catch (err) {
    if (
      typeof err === 'object' &&
      err !== null &&
      'code' in err &&
      (err as { code: number }).code === 11000
    ) {
      throw new HttpError(409, 'Class name already exists in this branch')
    }
    throw err
  }
}

export async function updateClass(
  actor: AuthUser,
  id: string,
  input: z.infer<typeof updateClassSchema>,
) {
  if (actor.role !== 'super_admin' && actor.role !== 'branch_manager') {
    throw new HttpError(403, 'Insufficient permissions')
  }

  assertObjectId(id, 'id')
  const classroom = await ClassRoom.findById(id)
  if (!classroom) throw new HttpError(404, 'Class not found')

  resolveBranchScope(actor, classroom.branchId.toString())

  if (input.branchId !== undefined && input.branchId !== classroom.branchId.toString()) {
    if (actor.role !== 'super_admin') {
      throw new HttpError(403, 'Cannot move class to another branch')
    }
    assertObjectId(input.branchId, 'branchId')
    const branch = await Branch.findById(input.branchId)
    if (!branch) throw new HttpError(400, 'Branch not found')
    classroom.branchId = new mongoose.Types.ObjectId(
      input.branchId,
    ) as typeof classroom.branchId
  }

  if (input.name !== undefined) classroom.name = input.name
  if (input.capacity !== undefined) classroom.capacity = input.capacity
  if (input.status !== undefined) classroom.status = input.status
  if (input.ageRange !== undefined) classroom.ageRange = input.ageRange

  if (input.teacherIds !== undefined) {
    await assertTeachersInBranch(
      input.teacherIds,
      classroom.branchId.toString(),
    )
    classroom.teacherIds = input.teacherIds.map(
      (id) => new mongoose.Types.ObjectId(id),
    ) as typeof classroom.teacherIds
  }

  try {
    await classroom.save()
  } catch (err) {
    if (
      typeof err === 'object' &&
      err !== null &&
      'code' in err &&
      (err as { code: number }).code === 11000
    ) {
      throw new HttpError(409, 'Class name already exists in this branch')
    }
    throw err
  }

  return toClassDto(classroom)
}

export async function deactivateClass(actor: AuthUser, id: string) {
  if (actor.role !== 'super_admin' && actor.role !== 'branch_manager') {
    throw new HttpError(403, 'Insufficient permissions')
  }
  assertObjectId(id, 'id')
  const classroom = await ClassRoom.findById(id)
  if (!classroom) throw new HttpError(404, 'Class not found')
  resolveBranchScope(actor, classroom.branchId.toString())
  classroom.status = 'inactive'
  await classroom.save()
  return toClassDto(classroom)
}
