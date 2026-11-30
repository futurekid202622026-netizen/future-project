import type { AuthUser, UserRole } from '@/types/auth'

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

export const PERMISSION_HINTS_AR: Record<Permission, string> = {
  dashboard: 'الصفحة الرئيسية والإحصائيات',
  users: 'إنشاء المستخدمين وتعطيلهم',
  permissions: 'فتح وإغلاق صلاحيات الأشخاص',
  branches: 'إدارة فروع الحضانة',
  classes: 'عرض الفصول وإدارتها',
  students: 'ملفات الطلاب وعقد الالتحاق',
  attendance: 'تسجيل الحضور اليومي',
  teachers: 'بيانات المعلمين',
  payroll: 'مرتبات المعلمين',
  finance: 'الواردات والكانتين والمصروفات',
  reports: 'التقارير والتصدير',
  lms: 'المنهج والمواد والدروس والواجبات',
  meetings: 'اجتماعات أولياء الأمور والمعلمات',
  transport: 'خطوط السير والحافلات',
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

export const MANAGER_LOCKED_PERMISSIONS: Permission[] = [
  'branches',
  'users',
  'permissions',
]

export const PERMISSION_GROUPS: { title: string; keys: Permission[] }[] = [
  { title: 'الإدارة', keys: ['users', 'permissions', 'branches'] },
  {
    title: 'التشغيل',
    keys: ['classes', 'students', 'attendance', 'teachers', 'lms', 'meetings', 'transport'],
  },
  { title: 'المالية والتقارير', keys: ['payroll', 'finance', 'reports'] },
]

export function roleDefaultPermissions(role: UserRole): Permission[] {
  return ROLE_PERMISSIONS[role] ?? []
}

export function userHasPermission(user: AuthUser | null, key: Permission) {
  if (!user) return false
  if (user.role === 'super_admin') return true
  if (user.role === 'parent') return false
  if (user.permissions?.length) return user.permissions.includes(key)
  return ROLE_PERMISSIONS[user.role].includes(key)
}

export function desiredMapFromUser(user: AuthUser): Record<Permission, boolean> {
  const granted = new Set(
    user.permissions?.length
      ? user.permissions
      : roleDefaultPermissions(user.role),
  )
  return Object.fromEntries(
    PERMISSIONS.map((key) => [key, granted.has(key)]),
  ) as Record<Permission, boolean>
}

export function canEditUserPermissions(actor: AuthUser, target: AuthUser) {
  if (target.role === 'super_admin') return false
  if (!userHasPermission(actor, 'permissions')) return false
  if (actor.role === 'super_admin') return true
  if (actor.id === target.id) return false
  if (target.role !== 'teacher' && target.role !== 'accountant') return false
  return Boolean(actor.branchId && target.branchId === actor.branchId)
}

export function isPermissionLocked(
  actor: AuthUser,
  target: AuthUser,
  key: Permission,
) {
  if (target.role === 'super_admin') return true
  if (key === 'dashboard') return true
  if (key === 'branches') return true
  if (actor.role !== 'super_admin' && MANAGER_LOCKED_PERMISSIONS.includes(key)) {
    return true
  }
  return false
}
