import { z } from 'zod'
import mongoose from 'mongoose'
import { TransportRoute, TRANSPORT_KINDS } from './transport.model.js'
import { Branch } from '../branches/branch.model.js'
import { Student } from '../students/student.model.js'
import { User } from '../users/user.model.js'
import type { AuthUser } from '../users/user.types.js'
import { HttpError } from '../users/user.types.js'

export const createTransportSchema = z.object({
  branchId: z.string().min(1),
  name: z.string().min(2),
  busName: z.string().optional().default(''),
  driverId: z.string().nullable().optional(),
  driverName: z.string().optional().default(''),
  kind: z.enum(TRANSPORT_KINDS).default('round_trip'),
  studentIds: z.array(z.string()).optional().default([]),
  feeAmount: z.coerce.number().min(0).optional().default(0),
  durationMonths: z.coerce.number().min(0).optional().default(1),
  notes: z.string().optional().default(''),
  status: z.enum(['active', 'inactive']).optional().default('active'),
})

export const updateTransportSchema = createTransportSchema.partial()

export type TransportRouteDto = {
  id: string
  branchId: string
  branchName: string | null
  name: string
  busName: string
  driverId: string | null
  driverName: string
  kind: (typeof TRANSPORT_KINDS)[number]
  studentIds: string[]
  studentNames: string[]
  feeAmount: number
  durationMonths: number
  notes: string
  status: 'active' | 'inactive'
  createdAt: string
}

function assertObjectId(id: string | null | undefined, field: string) {
  if (id == null || id === '') return null
  if (!mongoose.Types.ObjectId.isValid(id)) throw new HttpError(400, `Invalid ${field}`)
  return id
}

function resolveBranchScope(actor: AuthUser, requested?: string | null) {
  if (actor.role === 'super_admin') return requested ?? null
  if (!actor.branchId) throw new HttpError(403, 'No branch assigned')
  if (requested && requested !== actor.branchId) {
    throw new HttpError(403, 'Insufficient permissions')
  }
  return actor.branchId
}

function assertManager(actor: AuthUser) {
  if (actor.role !== 'super_admin' && actor.role !== 'branch_manager') {
    throw new HttpError(403, 'Insufficient permissions')
  }
}

async function toDto(doc: {
  _id: { toString(): string }
  branchId: { toString(): string }
  name: string
  busName?: string | null
  driverId?: { toString(): string } | null
  driverName?: string | null
  kind: (typeof TRANSPORT_KINDS)[number]
  studentIds?: Array<{ toString(): string }> | null
  feeAmount?: number | null
  durationMonths?: number | null
  notes?: string | null
  status: 'active' | 'inactive'
  createdAt?: Date
}): Promise<TransportRouteDto> {
  const studentIds = (doc.studentIds ?? []).map((id) => id.toString())
  const driverId = doc.driverId ? doc.driverId.toString() : null
  const [branch, driver, students] = await Promise.all([
    Branch.findById(doc.branchId).select('name'),
    driverId ? User.findById(driverId).select('name') : null,
    studentIds.length
      ? Student.find({ _id: { $in: studentIds } }).select('name')
      : [],
  ])
  const nameById = new Map(students.map((s) => [s._id.toString(), s.name]))
  return {
    id: doc._id.toString(),
    branchId: doc.branchId.toString(),
    branchName: branch?.name ?? null,
    name: doc.name,
    busName: doc.busName ?? '',
    driverId,
    driverName: doc.driverName || driver?.name || '',
    kind: doc.kind,
    studentIds,
    studentNames: studentIds.map((id) => nameById.get(id) ?? id),
    feeAmount: Number(doc.feeAmount ?? 0),
    durationMonths: Number(doc.durationMonths ?? 0),
    notes: doc.notes ?? '',
    status: doc.status,
    createdAt: (doc.createdAt ?? new Date()).toISOString(),
  }
}

export async function listRoutes(actor: AuthUser, branchId?: string | null) {
  const scope = resolveBranchScope(actor, branchId)
  const filter: Record<string, unknown> = {}
  if (scope) filter.branchId = scope
  const rows = await TransportRoute.find(filter).sort({ name: 1 })
  return Promise.all(rows.map(toDto))
}

export async function createRoute(
  actor: AuthUser,
  input: z.infer<typeof createTransportSchema>,
) {
  assertManager(actor)
  const branchId = resolveBranchScope(actor, input.branchId)
  if (!branchId) throw new HttpError(400, 'branchId is required')
  assertObjectId(branchId, 'branchId')
  const driverId = assertObjectId(input.driverId ?? null, 'driverId')
  const row = await TransportRoute.create({
    ...input,
    branchId,
    driverId,
    studentIds: input.studentIds ?? [],
  })
  return toDto(row)
}

export async function updateRoute(
  actor: AuthUser,
  id: string,
  input: z.infer<typeof updateTransportSchema>,
) {
  assertManager(actor)
  assertObjectId(id, 'id')
  const row = await TransportRoute.findById(id)
  if (!row) throw new HttpError(404, 'Route not found')
  resolveBranchScope(actor, row.branchId.toString())
  if (input.branchId !== undefined) {
    const branchId = resolveBranchScope(actor, input.branchId)
    if (!branchId) throw new HttpError(400, 'branchId is required')
    row.branchId = new mongoose.Types.ObjectId(branchId) as typeof row.branchId
  }
  if (input.name !== undefined) row.name = input.name
  if (input.busName !== undefined) row.busName = input.busName
  if (input.driverId !== undefined) {
    row.driverId = assertObjectId(input.driverId, 'driverId') as typeof row.driverId
  }
  if (input.driverName !== undefined) row.driverName = input.driverName
  if (input.kind !== undefined) row.kind = input.kind
  if (input.studentIds !== undefined) {
    row.studentIds = input.studentIds.map(
      (sid) => new mongoose.Types.ObjectId(sid),
    ) as typeof row.studentIds
  }
  if (input.feeAmount !== undefined) row.feeAmount = input.feeAmount
  if (input.durationMonths !== undefined) row.durationMonths = input.durationMonths
  if (input.notes !== undefined) row.notes = input.notes
  if (input.status !== undefined) row.status = input.status
  await row.save()
  return toDto(row)
}

export async function deleteRoute(actor: AuthUser, id: string) {
  assertManager(actor)
  assertObjectId(id, 'id')
  const row = await TransportRoute.findById(id)
  if (!row) throw new HttpError(404, 'Route not found')
  resolveBranchScope(actor, row.branchId.toString())
  await row.deleteOne()
  return { id }
}
