export const USER_ROLES = [
  'super_admin',
  'branch_manager',
  'teacher',
  'accountant',
  'parent',
] as const

export type UserRole = (typeof USER_ROLES)[number]

export const STAFF_ROLES = [
  'super_admin',
  'branch_manager',
  'teacher',
  'accountant',
] as const

export type StaffRole = (typeof STAFF_ROLES)[number]

export const USER_STATUSES = ['active', 'inactive'] as const
export type UserStatus = (typeof USER_STATUSES)[number]

export const ROLE_LABELS_AR: Record<UserRole, string> = {
  super_admin: 'مدير النظام',
  branch_manager: 'مدير فرع',
  teacher: 'معلم',
  accountant: 'محاسب',
  parent: 'ولي أمر',
}
