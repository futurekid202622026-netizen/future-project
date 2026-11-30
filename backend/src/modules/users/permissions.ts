import type { UserRole } from './user.constants.js'

export const PERMISSIONS = [
  'dashboard',
  'users',
  'permissions',
  'branches',
  'classes',
  'students',
  'attendance',
  'teachers',
  'payroll',
  'finance',
  'reports',
  'lms',
  'meetings',
  'transport',
] as const

export type Permission = (typeof PERMISSIONS)[number]

export const PERMISSION_LABELS_AR: Record<Permission, string> = {
  dashboard: 'لوحة التحكم',
  users: 'المستخدمون',
  permissions: 'إعدادات الصلاحيات',
  branches: 'الفروع',
  classes: 'الفصول',
  students: 'الطلاب',
  attendance: 'الحضور',
  teachers: 'المعلمون',
  payroll: 'المرتبات',
  finance: 'المالية',
  reports: 'التقارير',
  lms: 'المنهج والدروس',
  meetings: 'الاجتماعات',
  transport: 'الحافلات',
}

export const ROLE_PERMISSIONS: Record<UserRole, Permission[]> = {
  super_admin: [...PERMISSIONS],
  branch_manager: [
    'dashboard',
    'users',
    'permissions',
    'classes',
    'students',
    'attendance',
    'teachers',
    'payroll',
    'finance',
    'reports',
    'lms',
    'meetings',
    'transport',
  ],
  teacher: ['dashboard', 'classes', 'students', 'attendance', 'meetings'],
  accountant: ['dashboard', 'teachers', 'payroll', 'finance', 'reports'],
  parent: [],
}

const PERMISSION_SET = new Set<string>(PERMISSIONS)

export function isPermission(value: string): value is Permission {
  return PERMISSION_SET.has(value)
}

export function roleDefaultPermissions(role: UserRole): Permission[] {
  return ROLE_PERMISSIONS[role] ?? []
}

export function resolvePermissions(
  role: UserRole,
  overrides: Record<string, boolean> | null | undefined,
): Permission[] {
  if (role === 'super_admin') return [...PERMISSIONS]
  if (role === 'parent') return []

  const granted = new Set<Permission>(ROLE_PERMISSIONS[role])
  if (overrides) {
    for (const [key, enabled] of Object.entries(overrides)) {
      if (!isPermission(key)) continue
      if (key === 'branches') continue
      if (enabled) granted.add(key)
      else granted.delete(key)
    }
  }

  granted.add('dashboard')
  return PERMISSIONS.filter((key) => granted.has(key))
}

export function hasPermission(
  actor: { role: UserRole; permissions?: Permission[] },
  key: Permission,
) {
  if (actor.role === 'super_admin') return true
  if (actor.permissions) return actor.permissions.includes(key)
  return ROLE_PERMISSIONS[actor.role].includes(key)
}

export const MANAGER_LOCKED_PERMISSIONS: Permission[] = [
  'branches',
  'users',
  'permissions',
]

export function sanitizeDesiredPermissions(
  actorRole: UserRole,
  targetRole: UserRole,
  desired: Record<string, boolean>,
): Record<string, boolean> {
  const next: Record<string, boolean> = {}
  for (const key of PERMISSIONS) {
    next[key] = desired[key] === true
  }
  next.dashboard = true

  if (targetRole === 'super_admin') {
    for (const key of PERMISSIONS) next[key] = true
    return next
  }

  next.branches = false

  if (actorRole !== 'super_admin') {
    const defaults = new Set(ROLE_PERMISSIONS[targetRole])
    for (const key of MANAGER_LOCKED_PERMISSIONS) {
      next[key] = defaults.has(key)
    }
  }

  return next
}

export function toPermissionOverrides(
  role: UserRole,
  desired: Record<string, boolean>,
): Record<string, boolean> {
  if (role === 'super_admin') return {}
  const defaults = new Set(ROLE_PERMISSIONS[role])
  const overrides: Record<string, boolean> = {}
  for (const key of PERMISSIONS) {
    if (key === 'branches' || key === 'dashboard') continue
    const want = desired[key] === true
    const def = defaults.has(key)
    if (want !== def) overrides[key] = want
  }
  return overrides
}
