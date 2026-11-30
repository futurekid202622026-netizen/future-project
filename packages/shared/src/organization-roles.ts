import { z } from 'zod'
import { nameSchema, searchSchema, statusSchema } from './common'
import { cursorPageQuerySchema } from './pagination'
import {
  CUSTOM_ROLE_FORBIDDEN_PERMISSIONS,
  CUSTOM_ROLE_SCOPE_MODES,
  PERMISSIONS,
  type Permission,
} from './roles'

export const organizationRoleFields = {
  name: nameSchema.max(80),
  description: z.string().trim().max(500).nullable().optional(),
  permissions: z.array(z.enum(PERMISSIONS)).max(PERMISSIONS.length),
  scopeMode: z.enum(CUSTOM_ROLE_SCOPE_MODES),
  requireMfa: z.boolean(),
  status: statusSchema,
}

type RoleGrants = { permissions: Permission[]; scopeMode: 'branches' | 'classes' }
export function rolePermissionDependencies(key: Permission): Permission[] {
  const required: Permission[] = []
  if (key.includes('.') && !key.startsWith('files.')) required.push(key.split('.')[0] as Permission)
  if (key.endsWith('.write')) required.push(key.replace(/\.write$/, '.read') as Permission)
  if (key === 'learners.create') required.push('learners.read')
  if (key === 'attendance.approve' || key.startsWith('attendance.pickup'))
    required.push('attendance.read')
  if (key === 'attendance.pickup') required.push('attendance.write')
  if (key.startsWith('timetable.') && key !== 'timetable.read') required.push('timetable.read')
  if (key.startsWith('students.') && key !== 'students.read') required.push('students.read')
  if (key === 'students.enrollment.fees')
    required.push('students.enrollment.read', 'students.enrollment.write')
  if (key.startsWith('finance.') && key !== 'finance.read') required.push('finance.read')
  if (key === 'students.export' || key === 'finance.export')
    required.push('reports', 'reports.read')
  if (key === 'attendance.export') required.push('attendance.read', 'reports', 'reports.read')
  if ((key.startsWith('attendance.') && key !== 'attendance.staff.scan') || key.startsWith('lms.'))
    required.push('classes', 'classes.read')
  return [...new Set(required)]
}

export function toggleRolePermission(
  permissions: readonly Permission[],
  key: Permission,
  enabled: boolean,
): Permission[] {
  const granted = new Set(permissions)
  if (enabled) {
    const add = (permission: Permission) => {
      if (granted.has(permission)) return
      granted.add(permission)
      rolePermissionDependencies(permission).forEach(add)
    }
    add(key)
  } else {
    granted.delete(key)
    let removed: boolean
    do {
      removed = false
      for (const permission of granted) {
        if (rolePermissionDependencies(permission).some((dependency) => !granted.has(dependency))) {
          granted.delete(permission)
          removed = true
        }
      }
    } while (removed)
  }
  granted.add('dashboard')
  return PERMISSIONS.filter((permission) => granted.has(permission))
}
/** Reject incomplete capabilities rather than silently adding authority. */
function validateGrants(value: RoleGrants, ctx: z.RefinementCtx): void {
  const granted = new Set(value.permissions)
  if (granted.size !== value.permissions.length) {
    ctx.addIssue({
      code: 'custom',
      path: ['permissions'],
      message: 'Permission keys must be unique',
    })
  }
  for (const key of granted) {
    if (CUSTOM_ROLE_FORBIDDEN_PERMISSIONS.includes(key)) {
      ctx.addIssue({
        code: 'custom',
        path: ['permissions'],
        message: `Custom roles cannot grant ${key}`,
      })
      continue
    }
    if (
      value.scopeMode === 'classes' &&
      (['finance', 'payroll', 'meetings', 'transport'].includes(key.split('.')[0]!) ||
        key === 'attendance.staff.scan' ||
        key === 'learners.create' ||
        key === 'learners.write')
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['permissions'],
        message: `${key} requires branch scope`,
      })
    }
    const required = rolePermissionDependencies(key)
    for (const dependency of required) {
      if (!granted.has(dependency as Permission)) {
        ctx.addIssue({
          code: 'custom',
          path: ['permissions'],
          message: `${key} requires ${dependency}`,
        })
      }
    }
  }
}

export const createOrganizationRoleSchema = z
  .object(organizationRoleFields)
  .strict()
  .superRefine(validateGrants)
export const updateOrganizationRoleSchema = z
  .object({
    ...organizationRoleFields,
    expectedRevision: z.string().regex(/^[1-9]\d{0,18}$/),
  })
  .strict()
  .superRefine(validateGrants)
export const previewOrganizationRoleSchema = updateOrganizationRoleSchema
export const cloneOrganizationRoleSchema = z
  .object({
    name: nameSchema.max(80),
    description: organizationRoleFields.description,
  })
  .strict()
export const roleListQuerySchema = cursorPageQuerySchema
  .extend({
    status: statusSchema.optional(),
    q: searchSchema.optional(),
  })
  .strict()
