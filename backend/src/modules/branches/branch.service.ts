import { z } from 'zod'
import mongoose from 'mongoose'
import { Branch } from './branch.model.js'
import { User } from '../users/user.model.js'
import type { AuthUser } from '../users/user.types.js'
import { HttpError } from '../users/user.types.js'

export const createBranchSchema = z.object({
  name: z.string().min(2),
  nameEn: z.string().optional().default(''),
  address: z.string().min(2),
  phone: z.string().optional().default(''),
  managerId: z.string().nullable().optional(),
  capacity: z.coerce.number().int().min(1).default(50),
  status: z.enum(['active', 'inactive']).optional().default('active'),
})

export const updateBranchSchema = createBranchSchema.partial()

export type BranchDto = {
  id: string
  name: string
  nameEn: string
  address: string
  phone: string
  managerId: string | null
  managerName: string | null
  capacity: number
  status: 'active' | 'inactive'
  createdAt: string
  updatedAt: string
}

function assertObjectId(id: string | null | undefined, field: string) {
  if (id == null || id === '') return null
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new HttpError(400, `Invalid ${field}`)
  }
  return id
}

export function toBranchDto(
  doc: {
    _id: { toString(): string }
    name: string
    nameEn?: string | null
    address: string
    phone?: string | null
    managerId?: { toString(): string } | null
    capacity: number
    status: 'active' | 'inactive'
    createdAt?: Date
    updatedAt?: Date
  },
  managerName: string | null = null,
): BranchDto {
  return {
    id: doc._id.toString(),
    name: doc.name,
    nameEn: doc.nameEn ?? '',
    address: doc.address,
    phone: doc.phone ?? '',
    managerId: doc.managerId ? doc.managerId.toString() : null,
    managerName,
    capacity: doc.capacity,
    status: doc.status,
    createdAt: (doc.createdAt ?? new Date()).toISOString(),
    updatedAt: (doc.updatedAt ?? new Date()).toISOString(),
  }
}

async function resolveManagerName(managerId: string | null) {
  if (!managerId) return null
  const manager = await User.findById(managerId).select('name')
  return manager?.name ?? null
}

async function assertManager(managerId: string | null, branchId?: string) {
  if (!managerId) return
  const manager = await User.findById(managerId)
  if (!manager) throw new HttpError(400, 'Manager user not found')
  if (manager.role !== 'branch_manager' && manager.role !== 'super_admin') {
    throw new HttpError(400, 'Manager must have branch_manager role')
  }
  // Assign manager to this branch
  if (manager.role === 'branch_manager' && branchId) {
    manager.branchId = new mongoose.Types.ObjectId(branchId) as typeof manager.branchId
    await manager.save()
  }
}

export async function listBranches(actor: AuthUser) {
  const filter =
    actor.role === 'super_admin'
      ? {}
      : actor.branchId
        ? { _id: actor.branchId }
        : { _id: null }

  const branches = await Branch.find(filter).sort({ name: 1 })
  const managerIds = branches
    .map((b) => (b.managerId ? b.managerId.toString() : null))
    .filter(Boolean) as string[]

  const managers = managerIds.length
    ? await User.find({ _id: { $in: managerIds } }).select('name')
    : []
  const nameById = new Map(managers.map((m) => [m._id.toString(), m.name]))

  return branches.map((b) =>
    toBranchDto(
      b,
      b.managerId ? nameById.get(b.managerId.toString()) ?? null : null,
    ),
  )
}

export async function getBranch(actor: AuthUser, id: string) {
  assertObjectId(id, 'id')
  const branch = await Branch.findById(id)
  if (!branch) throw new HttpError(404, 'Branch not found')

  if (
    actor.role !== 'super_admin' &&
    actor.branchId !== branch._id.toString()
  ) {
    throw new HttpError(403, 'Insufficient permissions')
  }

  return toBranchDto(
    branch,
    await resolveManagerName(
      branch.managerId ? branch.managerId.toString() : null,
    ),
  )
}

export async function createBranch(
  actor: AuthUser,
  input: z.infer<typeof createBranchSchema>,
) {
  if (actor.role !== 'super_admin') {
    throw new HttpError(403, 'Only super admin can create branches')
  }

  const managerId = assertObjectId(input.managerId ?? null, 'managerId')

  const branch = await Branch.create({
    name: input.name,
    nameEn: input.nameEn ?? '',
    address: input.address,
    phone: input.phone ?? '',
    managerId,
    capacity: input.capacity,
    status: input.status ?? 'active',
  })

  await assertManager(managerId, branch._id.toString())

  return toBranchDto(branch, await resolveManagerName(managerId))
}

export async function updateBranch(
  actor: AuthUser,
  id: string,
  input: z.infer<typeof updateBranchSchema>,
) {
  if (actor.role !== 'super_admin') {
    throw new HttpError(403, 'Only super admin can update branches')
  }

  assertObjectId(id, 'id')
  const branch = await Branch.findById(id)
  if (!branch) throw new HttpError(404, 'Branch not found')

  if (input.name !== undefined) branch.name = input.name
  if (input.nameEn !== undefined) branch.nameEn = input.nameEn
  if (input.address !== undefined) branch.address = input.address
  if (input.phone !== undefined) branch.phone = input.phone
  if (input.capacity !== undefined) branch.capacity = input.capacity
  if (input.status !== undefined) branch.status = input.status

  if (input.managerId !== undefined) {
    const managerId = assertObjectId(input.managerId, 'managerId')
    branch.managerId = managerId as typeof branch.managerId
    await assertManager(managerId, branch._id.toString())
  }

  await branch.save()
  return toBranchDto(
    branch,
    await resolveManagerName(
      branch.managerId ? branch.managerId.toString() : null,
    ),
  )
}

export async function deactivateBranch(actor: AuthUser, id: string) {
  if (actor.role !== 'super_admin') {
    throw new HttpError(403, 'Only super admin can deactivate branches')
  }
  assertObjectId(id, 'id')
  const branch = await Branch.findById(id)
  if (!branch) throw new HttpError(404, 'Branch not found')
  branch.status = 'inactive'
  await branch.save()
  return toBranchDto(
    branch,
    await resolveManagerName(
      branch.managerId ? branch.managerId.toString() : null,
    ),
  )
}
