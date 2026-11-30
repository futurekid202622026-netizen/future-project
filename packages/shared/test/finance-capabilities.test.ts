import { describe, expect, it } from 'vitest'
import {
  FINANCE_OPERATION_PERMISSIONS,
  canFinanceOperation,
  isFinanceOperationPermission,
  resolvePermissions,
  userPermissionsSchema,
} from '../src'

describe('financial operation permissions', () => {
  it('separates ordinary accountant collection from issuing, crediting and reversing', () => {
    const me = { role: 'accountant', permissions: resolvePermissions('accountant', null) }
    for (const key of [
      'finance.collect',
      'finance.expenses',
      'finance.receipts',
      'finance.export',
    ] as const) {
      expect(canFinanceOperation(me, key), key).toBe(true)
    }
    for (const key of [
      'finance.issue',
      'finance.credit',
      'finance.reverse',
      'finance.expenses.reverse',
    ] as const) {
      expect(canFinanceOperation(me, key), key).toBe(false)
    }
    expect(me.permissions).not.toContain('students')
  })

  it('requires both section access and the particular operation after overrides', () => {
    const revoked = {
      role: 'accountant',
      permissions: resolvePermissions('accountant', { 'finance.collect': false }),
    }
    expect(canFinanceOperation(revoked, 'finance.collect')).toBe(false)
    expect(canFinanceOperation(revoked, 'finance.receipts')).toBe(true)
    const hidden = {
      role: 'accountant',
      permissions: resolvePermissions('accountant', { finance: false, 'finance.issue': true }),
    }
    expect(canFinanceOperation(hidden, 'finance.issue')).toBe(false)
    const granted = {
      role: 'accountant',
      permissions: resolvePermissions('accountant', { 'finance.issue': true }),
    }
    expect(canFinanceOperation(granted, 'finance.issue')).toBe(true)
  })

  it('a teacher or parent cannot gain authority over money through section and operation overrides', () => {
    for (const role of ['teacher', 'parent'] as const) {
      const overrides = Object.fromEntries(
        ['finance', ...FINANCE_OPERATION_PERMISSIONS].map((key) => [key, true]),
      )
      const me = { role, permissions: resolvePermissions(role, overrides) }
      for (const key of FINANCE_OPERATION_PERMISSIONS)
        expect(canFinanceOperation(me, key), key).toBe(false)
    }
  })

  it('admits all default manager operations while a manager-specific revocation remains effective', () => {
    const me = { role: 'branch_manager', permissions: resolvePermissions('branch_manager', null) }
    for (const key of FINANCE_OPERATION_PERMISSIONS)
      expect(canFinanceOperation(me, key), key).toBe(true)
    const revoked = {
      ...me,
      permissions: resolvePermissions('branch_manager', { 'finance.reverse': false }),
    }
    expect(canFinanceOperation(revoked, 'finance.reverse')).toBe(false)
  })

  it('validates the exact operation catalog in permission changes', () => {
    expect(
      userPermissionsSchema.safeParse({
        permissions: { 'finance.collect': true, 'finance.reverse': false },
      }).success,
    ).toBe(true)
    expect(
      userPermissionsSchema.safeParse({ permissions: { 'finance.delete': true } }).success,
    ).toBe(false)
    expect(isFinanceOperationPermission('finance.expenses.reverse')).toBe(true)
    expect(isFinanceOperationPermission('finance')).toBe(false)
  })
})
