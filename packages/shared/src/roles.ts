import { FINANCE_OPERATION_PERMISSIONS } from './finance-capabilities'

/**
 * Roles and permission keys — single source of truth for API and web.
 * Ported from the legacy backend (backend/src/modules/users/permissions.ts).
 */
export const ROLES = [
  'super_admin',
  'branch_manager',
  'teacher',
  'accountant',
  'parent',
  'custom_staff',
] as const
export type Role = (typeof ROLES)[number]

export const STAFF_ROLES = [
  'super_admin',
  'branch_manager',
  'teacher',
  'accountant',
  'custom_staff',
] as const
export type StaffRole = (typeof STAFF_ROLES)[number]

export const RESOURCE_OPERATION_PERMISSIONS = [
  'classes.read',
  'classes.write',
  'students.read',
  'students.write',
  'students.evaluations.save',
  'students.guardians.read',
  'students.guardians.write',
  'students.enrollment.read',
  'students.enrollment.write',
  'students.enrollment.fees',
  'students.health.read',
  'students.health.write',
  'students.identity.read',
  'students.identity.write',
  'students.pickup.read',
  'students.pickup.write',
  'students.documents.read',
  'students.documents.write',
  'students.export',
  'learners.read',
  'learners.create',
  'learners.write',
  'services.read',
  'supervision.read',
  'attendance.read',
  'attendance.pickup',
  'attendance.pickup.cards',
  'attendance.pickup.approve',
  'attendance.approve',
  'attendance.write',
  'attendance.export',
  'attendance.scan',
  'attendance.staff.scan',
  'teachers.read',
  'payroll.read',
  'payroll.write',
  'finance.read',
  'reports.read',
  'lms.read',
  'lms.write',
  'meetings.read',
  'meetings.write',
  'transport.read',
  'transport.write',
  'transport.pickup',
  'files.read',
  'files.write',
  'roles.manage',
] as const

export const PERMISSIONS = [
  'timetable',
  'timetable.read',
  'timetable.write',
  'timetable.publish',
  'timetable.cancel',
  'dashboard',
  'users',
  'permissions',
  'branches',
  'classes',
  'students',
  'learners',
  'services',
  'supervision',
  'attendance',
  'teachers',
  'payroll',
  'finance',
  'reports',
  'lms',
  'meetings',
  'transport',
  ...FINANCE_OPERATION_PERMISSIONS,
  ...RESOURCE_OPERATION_PERMISSIONS,
] as const
export type Permission = (typeof PERMISSIONS)[number]

export const ROLE_DEFAULT_PERMISSIONS: Record<Role, readonly Permission[]> = {
  super_admin: PERMISSIONS,
  branch_manager: [
    'timetable',
    'timetable.read',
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
    ...FINANCE_OPERATION_PERMISSIONS,
    ...RESOURCE_OPERATION_PERMISSIONS.filter(
      (key) =>
        key !== 'roles.manage' &&
        key !== 'attendance.approve' &&
        key !== 'transport.pickup' &&
        !key.startsWith('attendance.pickup') &&
        !key.startsWith('learners.') &&
        !key.startsWith('services.') &&
        !key.startsWith('supervision.'),
    ),
  ],
  teacher: [
    'timetable',
    'timetable.read',
    'dashboard',
    'classes',
    'students',
    'attendance',
    'meetings',
    'classes.read',
    'students.read',
    'students.evaluations.save',
    'students.health.read',
    'students.pickup.read',
    'attendance.read',
    'attendance.write',
    'attendance.export',
    'attendance.scan',
    'meetings.read',
    'files.read',
    'files.write',
  ],
  accountant: [
    'dashboard',
    'teachers',
    'payroll',
    'finance',
    'reports',
    'finance.collect',
    'finance.expenses',
    'finance.receipts',
    'finance.export',
    'teachers.read',
    'payroll.read',
    'payroll.write',
    'finance.read',
    'reports.read',
    'files.read',
    'files.write',
  ],
  parent: [],
  custom_staff: ['dashboard'],
}

/** Custom roles cannot delegate organization administration. */
export const CUSTOM_ROLE_FORBIDDEN_PERMISSIONS: readonly Permission[] = [
  'users',
  'permissions',
  'branches',
  'roles.manage',
]

export const CUSTOM_ROLE_SCOPE_MODES = ['branches', 'classes'] as const
export type CustomRoleScopeMode = (typeof CUSTOM_ROLE_SCOPE_MODES)[number]

/** These grants require verified MFA even when a role's optional MFA switch is off. */
export const SENSITIVE_ROLE_PERMISSIONS: readonly Permission[] = [
  'finance.credit',
  'finance.reverse',
  'finance.expenses.reverse',
  'payroll.write',
  'students.identity.write',
  'learners.write',
  'students.health.write',
]

export function requiresMfa(
  role: Role,
  permissions: readonly Permission[],
  roleFlag = false,
): boolean {
  return (
    ROLES_REQUIRING_2FA.includes(role) ||
    (role === 'custom_staff' &&
      (roleFlag || SENSITIVE_ROLE_PERMISSIONS.some((key) => permissions.includes(key))))
  )
}

/** Roles that must use TOTP two-factor authentication (Section 3). */
export const ROLES_REQUIRING_2FA: readonly Role[] = ['super_admin', 'branch_manager']

export const ROLE_LABELS: Record<Role, { ar: string; en: string }> = {
  super_admin: { ar: 'مدير النظام', en: 'System administrator' },
  branch_manager: { ar: 'مدير فرع', en: 'Branch manager' },
  teacher: { ar: 'معلم', en: 'Teacher' },
  accountant: { ar: 'محاسب', en: 'Accountant' },
  parent: { ar: 'ولي أمر', en: 'Parent' },
  custom_staff: { ar: 'دور مخصص', en: 'Custom staff role' },
}
