import type { Permission, Role } from './roles'

/** Finance operations are granted independently from access to the finance screens. */
export const FINANCE_OPERATION_PERMISSIONS = [
  'finance.collect',
  'finance.issue',
  'finance.credit',
  'finance.reverse',
  'finance.expenses',
  'finance.expenses.reverse',
  'finance.receipts',
  'finance.export',
] as const

export type FinanceOperationPermission = (typeof FINANCE_OPERATION_PERMISSIONS)[number]

export function isFinanceOperationPermission(value: string): value is FinanceOperationPermission {
  return (FINANCE_OPERATION_PERMISSIONS as readonly string[]).includes(value)
}

/** A section override cannot give teachers or parents authority over money. */
export function canFinanceOperation(
  me: { role: Role | string; permissions: readonly Permission[] },
  permission: FinanceOperationPermission,
): boolean {
  return (
    ['super_admin', 'branch_manager', 'accountant', 'custom_staff'].includes(me.role) &&
    me.permissions.includes('finance') &&
    (me.role !== 'custom_staff' || me.permissions.includes('finance.read')) &&
    me.permissions.includes(permission)
  )
}
