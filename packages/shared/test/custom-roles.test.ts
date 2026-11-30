import { describe, expect, it } from 'vitest'
import {
  canFinanceOperation,
  canResource,
  createOrganizationRoleSchema,
  createUserSchema,
  requiresMfa,
  resolvePermissions,
  toggleRolePermission,
  type Permission,
} from '../src'

describe('custom staff authority', () => {
  it('has no inherited capabilities, and user overrides cannot add role grants', () => {
    expect(
      resolvePermissions('custom_staff', { users: true, finance: true, 'finance.collect': true }),
    ).toEqual(['dashboard'])
    const actual = resolvePermissions(
      'custom_staff',
      { 'finance.collect': false, 'finance.reverse': true },
      ['finance', 'finance.read', 'finance.collect'],
    )
    expect(actual).toEqual(['dashboard', 'finance', 'finance.read'])
  })
  it('separates read from write and private child capabilities', () => {
    const grants: Permission[] = ['students', 'students.read', 'finance', 'finance.read']
    expect(canResource('custom_staff', grants, 'students', 'read')).toBe(true)
    expect(canResource('custom_staff', grants, 'students', 'write')).toBe(false)
    expect(canResource('custom_staff', grants, 'guardians', 'read')).toBe(false)
    expect(
      canFinanceOperation({ role: 'custom_staff', permissions: grants }, 'finance.collect'),
    ).toBe(false)
  })
  it('requires MFA for sensitive custom grants without changing legacy accountant requirements', () => {
    expect(requiresMfa('custom_staff', ['finance.collect'])).toBe(false)
    expect(requiresMfa('custom_staff', ['finance.reverse'])).toBe(true)
    expect(requiresMfa('custom_staff', ['students.health.write'])).toBe(true)
    expect(requiresMfa('custom_staff', [], true)).toBe(true)
    expect(requiresMfa('accountant', ['payroll.write'])).toBe(false)
    expect(requiresMfa('super_admin', [])).toBe(true)
  })
  it('rejects administration, financial class scope and incomplete grants', () => {
    const draft = { name: 'Role', scopeMode: 'branches', requireMfa: false, status: 'active' }
    for (const permissions of [
      ['users'],
      ['roles.manage'],
      ['students.health.write'],
      ['finance.collect'],
      ['finance', 'finance'],
    ]) {
      expect(createOrganizationRoleSchema.safeParse({ ...draft, permissions }).success).toBe(false)
    }
    expect(
      createOrganizationRoleSchema.safeParse({
        ...draft,
        scopeMode: 'classes',
        permissions: ['finance', 'finance.read'],
      }).success,
    ).toBe(false)
  })
  it('automatically includes dependencies, and withdrawing a dependency removes dependent operations', () => {
    const cashier = toggleRolePermission([], 'finance.collect', true)
    expect(cashier).toEqual(['dashboard', 'finance', 'finance.collect', 'finance.read'])
    expect(toggleRolePermission(cashier, 'finance.read', false)).not.toContain('finance.collect')
    const attendance = toggleRolePermission([], 'attendance.write', true)
    expect(attendance).toEqual(
      expect.arrayContaining([
        'classes',
        'classes.read',
        'attendance',
        'attendance.read',
        'attendance.write',
      ]),
    )
    expect(attendance).not.toContain('students.read')
  })
  it('requires a custom role id exclusively for custom staff', () => {
    const user = {
      name: 'Cashier',
      email: 'cashier@fk.test',
      branchIds: ['00000000-0000-4000-8000-000000000001'],
    }
    expect(createUserSchema.safeParse({ ...user, role: 'custom_staff' }).success).toBe(false)
    expect(
      createUserSchema.safeParse({ ...user, role: 'accountant', customRoleId: user.branchIds[0] })
        .success,
    ).toBe(false)
    expect(
      createUserSchema.safeParse({ ...user, role: 'custom_staff', customRoleId: user.branchIds[0] })
        .success,
    ).toBe(true)
  })
})
