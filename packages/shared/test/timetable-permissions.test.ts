import { describe, it, expect } from 'vitest'
import { resolvePermissions, canOperation } from '../src/permissions'
import { toggleRolePermission, createOrganizationRoleSchema } from '../src/organization-roles'
import { ROLE_DEFAULT_PERMISSIONS } from '../src/roles'
describe('timetable delegation contracts', () => {
  it('does not automatically delegate writing, approval or cancellation to builtin staff', () => {
    for (const role of ['branch_manager', 'teacher', 'accountant'] as const)
      for (const key of ['timetable.write', 'timetable.publish', 'timetable.cancel'] as const)
        expect(ROLE_DEFAULT_PERMISSIONS[role]).not.toContain(key)
  })
  it('adds read dependencies for approval without adding preparation or cancellation', () => {
    const permissions = toggleRolePermission(['dashboard'], 'timetable.publish', true)
    expect(permissions).toEqual(
      expect.arrayContaining(['timetable', 'timetable.read', 'timetable.publish']),
    )
    expect(permissions).not.toContain('timetable.write')
    expect(permissions).not.toContain('timetable.cancel')
    expect(toggleRolePermission(permissions, 'timetable.read', false)).not.toContain(
      'timetable.publish',
    )
    expect(
      createOrganizationRoleSchema.safeParse({
        name: 'Scoped approver',
        permissions,
        scopeMode: 'classes',
        requireMfa: false,
        status: 'active',
      }).success,
    ).toBe(true)
  })
  it('keeps custom user grants subtractive and supports explicit builtin user grants', () => {
    const role = toggleRolePermission(['dashboard'], 'timetable.read', true)
    const custom = resolvePermissions('custom_staff', { 'timetable.publish': true }, role)
    expect(canOperation('custom_staff', custom, 'timetable.publish')).toBe(false)
    const manager = resolvePermissions('branch_manager', { 'timetable.publish': true })
    expect(canOperation('branch_manager', manager, 'timetable.publish')).toBe(true)
    expect(canOperation('branch_manager', manager, 'timetable.write')).toBe(false)
  })
})
