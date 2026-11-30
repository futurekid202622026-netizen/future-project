import {
  CUSTOM_ROLE_FORBIDDEN_PERMISSIONS,
  PERMISSIONS,
  ROLE_DEFAULT_PERMISSIONS,
  type Permission,
  type Role,
} from './roles'
import { rolePermissionDependencies } from './organization-roles'

/**
 * Application-level permissions: role defaults plus per-user overrides.
 * This decides what a person is OFFERED and can ask the API for; row-level
 * security in the database still decides which ROWS they may touch, and can
 * only ever be stricter or equal, never looser (ADR-023).
 */

/** Keys a branch manager may never grant or revoke (ported from the legacy model). */
export const MANAGER_LOCKED_PERMISSIONS: readonly Permission[] = [
  'attendance.pickup',
  'attendance.pickup.cards',
  'attendance.pickup.approve',
  'attendance.approve',
  'timetable',
  'timetable.read',
  'timetable.write',
  'timetable.publish',
  'timetable.cancel',
  'supervision',
  'supervision.read',
  'services',
  'services.read',
  'branches',
  'users',
  'permissions',
  'roles.manage',
  'learners',
  'learners.read',
  'learners.create',
  'learners.write',
]

export function isPermission(value: string): value is Permission {
  return (PERMISSIONS as readonly string[]).includes(value)
}

export function resolvePermissions(
  role: Role,
  overrides: Record<string, boolean> | null | undefined,
  rolePermissions?: readonly Permission[] | null,
): Permission[] {
  if (role === 'super_admin') return [...PERMISSIONS]
  if (role === 'parent') return []
  const granted = new Set<Permission>(
    role === 'custom_staff'
      ? (rolePermissions ?? []).filter(
          (key) => isPermission(key) && !CUSTOM_ROLE_FORBIDDEN_PERMISSIONS.includes(key),
        )
      : ROLE_DEFAULT_PERMISSIONS[role],
  )
  for (const [key, enabled] of Object.entries(overrides ?? {})) {
    if (
      !isPermission(key) ||
      key === 'branches' ||
      key === 'roles.manage' ||
      ((key === 'learners' || key.startsWith('learners.')) &&
        (role === 'accountant' ||
          (role === 'teacher' && key !== 'learners' && key !== 'learners.read')))
    )
      continue
    if (role === 'custom_staff' && enabled) continue // Custom user overrides may only remove grants.
    if (enabled) granted.add(key)
    else granted.delete(key)
  }
  granted.add('dashboard')
  return PERMISSIONS.filter((key) => granted.has(key))
}

/** Named operation checks preserve existing role ceilings; custom staff use explicit grants. */
export function canOperation(
  role: Role,
  permissions: readonly Permission[],
  key: Permission,
): boolean {
  if (role === 'parent') return false
  // Existing family/admission/service operations use this administrator ceiling.
  // Scoped registry routes use canScopedLearnerOperation and their separate SQL projection.
  if (key === 'learners' || key.startsWith('learners.')) {
    return (
      role === 'super_admin' &&
      permissions.includes('learners') &&
      permissions.includes('learners.read') &&
      (key !== 'learners.write' || permissions.includes('learners.write')) &&
      (key !== 'learners.create' || permissions.includes('learners.create'))
    )
  }
  if (key === 'roles.manage') return role === 'super_admin' && permissions.includes(key)
  if (role === 'custom_staff' && CUSTOM_ROLE_FORBIDDEN_PERMISSIONS.includes(key)) return false
  if (
    role === 'custom_staff' &&
    rolePermissionDependencies(key).some((dependency) => !permissions.includes(dependency))
  )
    return false
  const section = key.startsWith('files.') ? undefined : (key.split('.')[0] as Permission)
  return permissions.includes(key) && (section === undefined || permissions.includes(section))
}

export function hasPermission(permissions: readonly Permission[], key: Permission): boolean {
  return permissions.includes(key)
}

/**
 * What each role may WRITE per resource. The database enforces the same rule
 * (policies); this table makes the API refuse earlier with a clean 403 and lets
 * the matrix test compare both layers.
 */
export type Resource =
  | 'branches'
  | 'users'
  | 'classes'
  | 'students'
  | 'guardians'
  | 'attendance'
  | 'evaluations'
  | 'behavior'
  | 'lms'
  | 'meetings'
  | 'transport'
  | 'payments'
  | 'expenses'
  | 'payroll'
  | 'files'

export const WRITE_ROLES: Record<Resource, readonly Role[]> = {
  branches: ['super_admin'],
  users: ['super_admin', 'branch_manager'],
  classes: ['super_admin', 'branch_manager'],
  students: ['super_admin', 'branch_manager'],
  guardians: ['super_admin', 'branch_manager'],
  attendance: ['super_admin', 'branch_manager', 'teacher'],
  evaluations: ['super_admin', 'branch_manager', 'teacher'],
  behavior: ['super_admin', 'branch_manager', 'teacher'],
  lms: ['super_admin', 'branch_manager', 'teacher'],
  meetings: ['super_admin', 'branch_manager'],
  transport: ['super_admin', 'branch_manager'],
  payments: ['super_admin', 'branch_manager', 'accountant'],
  expenses: ['super_admin', 'branch_manager', 'accountant'],
  payroll: ['super_admin', 'branch_manager', 'accountant'],
  files: ['super_admin', 'branch_manager', 'accountant', 'teacher'],
}

/** The permission key that unlocks a resource's screens. */
export const RESOURCE_PERMISSION: Record<Resource, Permission> = {
  branches: 'branches',
  users: 'users',
  classes: 'classes',
  students: 'students',
  guardians: 'students',
  attendance: 'attendance',
  evaluations: 'students',
  behavior: 'students',
  lms: 'lms',
  meetings: 'meetings',
  transport: 'transport',
  payments: 'finance',
  expenses: 'finance',
  payroll: 'payroll',
  files: 'students',
}

const RESOURCE_OPERATION: Record<Resource, { read: Permission | null; write: Permission | null }> =
  {
    branches: { read: null, write: null },
    users: { read: null, write: null },
    classes: { read: 'classes.read', write: 'classes.write' },
    students: { read: 'students.read', write: 'students.write' },
    guardians: { read: 'students.guardians.read', write: 'students.guardians.write' },
    attendance: { read: 'attendance.read', write: 'attendance.write' },
    evaluations: { read: 'students.read', write: 'students.evaluations.save' },
    behavior: { read: 'students.read', write: 'students.write' },
    lms: { read: 'lms.read', write: 'lms.write' },
    meetings: { read: 'meetings.read', write: 'meetings.write' },
    transport: { read: 'transport.read', write: 'transport.write' },
    payments: { read: 'finance.read', write: 'finance.collect' },
    expenses: { read: 'finance.read', write: 'finance.expenses' },
    payroll: { read: 'payroll.read', write: 'payroll.write' },
    files: { read: 'files.read', write: 'files.write' },
  }

export function canResource(
  role: Role,
  permissions: readonly Permission[],
  resource: Resource,
  action: 'read' | 'write',
): boolean {
  if (role === 'parent') return false
  const operation = RESOURCE_OPERATION[resource][action]
  if (role === 'custom_staff') {
    if (!operation || !canOperation(role, permissions, operation)) return false
    // Files have purpose-specific authorization in addition to this generic gate.
    if (resource === 'files') return true
    return (
      permissions.includes(RESOURCE_PERMISSION[resource]) &&
      (action === 'read' ||
        Boolean(
          RESOURCE_OPERATION[resource].read &&
          permissions.includes(RESOURCE_OPERATION[resource].read!),
        ))
    )
  }
  return (
    permissions.includes(RESOURCE_PERMISSION[resource]) &&
    (action === 'read' ||
      (WRITE_ROLES[resource].includes(role) &&
        (resource !== 'evaluations' ||
          canOperation(role, permissions, 'students.evaluations.save'))))
  )
}
