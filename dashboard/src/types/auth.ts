export const USER_ROLES = [
  'super_admin',
  'branch_manager',
  'teacher',
  'accountant',
  'parent',
] as const

export type UserRole = (typeof USER_ROLES)[number]

export type AuthUser = {
  id: string
  name: string
  email: string
  phone: string
  role: UserRole
  branchId: string | null
  status: 'active' | 'inactive'
  permissions?: string[]
  permissionOverrides?: Record<string, boolean>
  mustChangePassword?: boolean
}

export const ROLE_LABELS_AR: Record<UserRole, string> = {
  super_admin: 'مدير النظام',
  branch_manager: 'مدير فرع',
  teacher: 'معلم',
  accountant: 'محاسب',
  parent: 'ولي أمر',
}

export const STAFF_ROLES = [
  'super_admin',
  'branch_manager',
  'teacher',
  'accountant',
] as const
