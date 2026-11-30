import { z } from 'zod'
import mongoose from 'mongoose'
import { User } from './user.model.js'
import { STAFF_ROLES, type UserRole } from './user.constants.js'
import type { AuthUser } from './user.types.js'
import { HttpError } from './user.types.js'
import { hashPassword, toAuthUser } from '../auth/auth.tokens.js'
import { paginated, parsePagination, searchFilter } from '../../lib/pagination.js'
import {
  hasPermission,
  sanitizeDesiredPermissions,
  toPermissionOverrides,
} from './permissions.js'

export const createUserSchema = z
  .object({
    name: z.string().min(2),
    email: z.string().email(),
    phone: z.string().optional().default(''),
    password: z.string().min(8),
    role: z.enum(STAFF_ROLES),
    branchId: z.string().nullable().optional(),
    status: z.enum(['active', 'inactive']).optional().default('active'),
    hireDate: z.coerce.date().nullable().optional(),
    baseSalary: z.coerce.number().min(0).optional().default(0),
  })
  .superRefine((data, ctx) => {
    if (data.role !== 'super_admin' && !data.branchId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'branchId is required for non–super-admin roles',
        path: ['branchId'],
      })
    }
    if (data.role === 'super_admin' && data.branchId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Super admin must not be assigned to a branch',
        path: ['branchId'],
      })
    }
  })

export const updateUserSchema = z.object({
  name: z.string().min(2).optional(),
  email: z.string().email().optional(),
  phone: z.string().optional(),
  password: z.string().min(8).optional(),
  role: z.enum(STAFF_ROLES).optional(),
  branchId: z.string().nullable().optional(),
  status: z.enum(['active', 'inactive']).optional(),
  hireDate: z.coerce.date().nullable().optional(),
  baseSalary: z.coerce.number().min(0).optional(),
})

export const updatePermissionsSchema = z.object({
  permissions: z.record(z.string(), z.boolean()),
})

const MANAGER_CREATABLE: UserRole[] = ['teacher', 'accountant']

function assertObjectId(id: string | null | undefined, field: string) {
  if (id == null) return null
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new HttpError(400, `Invalid ${field}`)
  }
  return id
}

function canManageTarget(actor: AuthUser, targetRole: UserRole, targetBranchId: string | null) {
  if (actor.role === 'super_admin') return true

  if (actor.role === 'branch_manager') {
    if (!MANAGER_CREATABLE.includes(targetRole)) return false
    if (!actor.branchId || targetBranchId !== actor.branchId) return false
    return true
  }

  return false
}

export async function listUsers(
  actor: AuthUser,
  query: { page?: unknown; limit?: unknown; search?: unknown } = {},
) {
  const baseFilter =
    actor.role === 'super_admin'
      ? {}
      : actor.branchId
        ? { branchId: actor.branchId }
        : { _id: actor.id }

  const { page, limit, skip, search } = parsePagination(query)
  const filter: Record<string, unknown> = {
    ...baseFilter,
    role: { $ne: 'parent' },
  }
  const searchClause = searchFilter(search, ['name', 'email', 'phone'])
  if (searchClause) Object.assign(filter, searchClause)

  const [total, users] = await Promise.all([
    User.countDocuments(filter),
    User.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
  ])

  const items = users.map(toAuthUser)
  return { ...paginated(items, total, page, limit), users: items }
}

export async function getUser(actor: AuthUser, id: string) {
  assertObjectId(id, 'id')
  const user = await User.findById(id)
  if (!user) throw new HttpError(404, 'User not found')

  const authUser = toAuthUser(user)
  if (actor.role === 'super_admin') return authUser
  if (
    actor.branchId &&
    authUser.branchId === actor.branchId &&
    (hasPermission(actor, 'users') || hasPermission(actor, 'permissions'))
  ) {
    return authUser
  }
  if (actor.id === authUser.id) return authUser

  throw new HttpError(403, 'Insufficient permissions')
}

export async function createUser(actor: AuthUser, input: z.infer<typeof createUserSchema>) {
  if (input.role === 'super_admin' && actor.role !== 'super_admin') {
    throw new HttpError(403, 'Only super admin can create super admins')
  }

  let branchId = assertObjectId(input.branchId ?? null, 'branchId')

  if (actor.role === 'branch_manager') {
    if (!MANAGER_CREATABLE.includes(input.role)) {
      throw new HttpError(403, 'Branch managers can only create teachers and accountants')
    }
    branchId = actor.branchId
  }

  if (!canManageTarget(actor, input.role, branchId)) {
    throw new HttpError(403, 'Insufficient permissions')
  }

  const existing = await User.findOne({ email: input.email.toLowerCase() })
  if (existing) throw new HttpError(409, 'Email already in use')

  const user = await User.create({
    name: input.name,
    email: input.email.toLowerCase(),
    phone: input.phone ?? '',
    passwordHash: await hashPassword(input.password),
    role: input.role,
    branchId,
    status: input.status ?? 'active',
    hireDate: input.role === 'teacher' ? (input.hireDate ?? new Date()) : null,
    baseSalary: input.role === 'teacher' ? (input.baseSalary ?? 0) : 0,
  })

  return toAuthUser(user)
}

export async function updateUser(
  actor: AuthUser,
  id: string,
  input: z.infer<typeof updateUserSchema>,
) {
  assertObjectId(id, 'id')
  const user = await User.findById(id).select('+passwordHash')
  if (!user) throw new HttpError(404, 'User not found')

  const current = toAuthUser(user)

  if (actor.id === id) {
    // Self-update: profile fields only. Password changes go through
    // POST /auth/change-password, which requires the current password (M4).
    if (input.password !== undefined) {
      throw new HttpError(400, 'Use change-password to update your own password')
    }
    input =
      actor.role === 'super_admin'
        ? { ...input, role: undefined, status: undefined, branchId: undefined }
        : { name: input.name, phone: input.phone }
  } else if (actor.role !== 'super_admin') {
    if (actor.role === 'branch_manager') {
      // A branch manager may only manage teachers/accountants of their own
      // branch and may never move anyone out of it, including via branchId: null (C2).
      if (!actor.branchId || current.branchId !== actor.branchId) {
        throw new HttpError(403, 'Insufficient permissions')
      }
      if (!MANAGER_CREATABLE.includes(current.role)) {
        throw new HttpError(403, 'Insufficient permissions')
      }
      if (input.role !== undefined && !MANAGER_CREATABLE.includes(input.role)) {
        throw new HttpError(403, 'Cannot assign this role')
      }
      if (input.branchId !== undefined && input.branchId !== actor.branchId) {
        throw new HttpError(403, 'Cannot move user to another branch')
      }
    } else {
      throw new HttpError(403, 'Insufficient permissions')
    }
  } else if (current.role === 'parent' && input.role !== undefined) {
    throw new HttpError(400, 'Cannot change the role of a parent account')
  }

  if (input.email && input.email.toLowerCase() !== user.email) {
    const taken = await User.findOne({ email: input.email.toLowerCase() })
    if (taken) throw new HttpError(409, 'Email already in use')
    user.email = input.email.toLowerCase()
  }

  if (input.name !== undefined) user.name = input.name
  if (input.phone !== undefined) user.phone = input.phone
  if (input.role !== undefined && input.role !== user.role) {
    user.role = input.role
    user.permissionOverrides = {}
    user.markModified('permissionOverrides')
  }
  if (input.status !== undefined) {
    if (input.status === 'inactive' && actor.id === id) {
      throw new HttpError(400, 'Cannot deactivate your own account')
    }
    user.status = input.status
    if (input.status === 'inactive') user.refreshTokenHash = null
  }
  if (input.branchId !== undefined) {
    const nextRole = input.role ?? user.role
    const nextBranch = assertObjectId(input.branchId, 'branchId')
    if (nextRole !== 'super_admin' && !nextBranch) {
      throw new HttpError(400, 'branchId is required for non–super-admin roles')
    }
    user.branchId = nextBranch as typeof user.branchId
  }
  if (input.hireDate !== undefined) user.hireDate = input.hireDate
  if (input.baseSalary !== undefined) user.baseSalary = input.baseSalary
  if (input.password) {
    user.passwordHash = await hashPassword(input.password)
    user.refreshTokenHash = null
  }

  await user.save()
  return toAuthUser(user)
}

export async function deactivateUser(actor: AuthUser, id: string) {
  assertObjectId(id, 'id')
  if (actor.id === id) {
    throw new HttpError(400, 'Cannot deactivate your own account')
  }

  const user = await User.findById(id)
  if (!user) throw new HttpError(404, 'User not found')

  const target = toAuthUser(user)
  if (!canManageTarget(actor, target.role, target.branchId) && actor.role !== 'super_admin') {
    throw new HttpError(403, 'Insufficient permissions')
  }
  if (actor.role === 'branch_manager' && target.branchId !== actor.branchId) {
    throw new HttpError(403, 'Insufficient permissions')
  }
  if (actor.role === 'branch_manager' && !MANAGER_CREATABLE.includes(target.role)) {
    throw new HttpError(403, 'Insufficient permissions')
  }

  user.status = 'inactive'
  user.refreshTokenHash = null
  await user.save()
  return toAuthUser(user)
}

export async function deleteUser(actor: AuthUser, id: string) {
  assertObjectId(id, 'id')
  if (actor.id === id) {
    throw new HttpError(400, 'لا يمكن حذف حسابك')
  }

  const user = await User.findById(id)
  if (!user) throw new HttpError(404, 'User not found')

  const target = toAuthUser(user)
  if (!canManageTarget(actor, target.role, target.branchId) && actor.role !== 'super_admin') {
    throw new HttpError(403, 'Insufficient permissions')
  }
  if (actor.role === 'branch_manager' && target.branchId !== actor.branchId) {
    throw new HttpError(403, 'Insufficient permissions')
  }
  if (actor.role === 'branch_manager' && !MANAGER_CREATABLE.includes(target.role)) {
    throw new HttpError(403, 'Insufficient permissions')
  }
  if (target.role === 'super_admin' && actor.role !== 'super_admin') {
    throw new HttpError(403, 'Insufficient permissions')
  }

  await user.deleteOne()
  return { id }
}

function assertCanEditPermissions(actor: AuthUser, target: AuthUser) {
  if (!hasPermission(actor, 'permissions')) {
    throw new HttpError(403, 'لا تملك صلاحية تعديل الصلاحيات')
  }
  if (target.role === 'super_admin') {
    throw new HttpError(400, 'صلاحيات مدير النظام مفتوحة دائماً ولا يمكن تغييرها')
  }
  if (actor.role === 'super_admin') return

  if (actor.id === target.id) {
    throw new HttpError(403, 'لا يمكنك تعديل صلاحيات حسابك بنفسك')
  }
  if (target.role !== 'teacher' && target.role !== 'accountant') {
    throw new HttpError(403, 'مدير الفرع يعدّل صلاحيات المعلمين والمحاسبين فقط')
  }
  if (!actor.branchId || target.branchId !== actor.branchId) {
    throw new HttpError(403, 'لا يمكنك تعديل صلاحيات مستخدم خارج فرعك')
  }
}

export async function updatePermissions(
  actor: AuthUser,
  id: string,
  input: z.infer<typeof updatePermissionsSchema>,
) {
  assertObjectId(id, 'id')
  const user = await User.findById(id)
  if (!user) throw new HttpError(404, 'User not found')

  const target = toAuthUser(user)
  assertCanEditPermissions(actor, target)

  const desired = sanitizeDesiredPermissions(
    actor.role,
    target.role,
    input.permissions,
  )
  user.permissionOverrides = toPermissionOverrides(target.role, desired)
  user.markModified('permissionOverrides')
  await user.save()
  return toAuthUser(user)
}
