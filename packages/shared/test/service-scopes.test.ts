import { describe, expect, it } from 'vitest'
import {
  createEducationServiceSchema,
  createServiceGroupSchema,
  updateEducationServiceSchema,
  updateStaffServiceAssignmentsSchema,
  resolvePermissions,
  canOperation,
  createOrganizationRoleSchema,
} from '../src'
const sid = '00000000-0000-4000-8000-000000000001'
const bid = '00000000-0000-4000-8000-000000000002'
const expectedRole = { role: 'teacher', customRoleId: null, scopeMode: 'classes' }
const entry = {
  serviceId: sid,
  branchId: bid,
  groupId: null,
  validFrom: '2026-10-18',
  validUntil: null,
}
describe('service scope contracts', () => {
  it('accepts lossless revision strings, empty revocation and explicit periods only', () => {
    expect(
      updateStaffServiceAssignmentsSchema.safeParse({
        expectedRevision: '9223372036854775807',
        expectedRole,
        reason: ' إلغاء ',
        entries: [],
      }).success,
    ).toBe(true)
    for (const revision of ['01', '-1', '9223372036854775808', 1])
      expect(
        updateStaffServiceAssignmentsSchema.safeParse({
          expectedRevision: revision,
          expectedRole,
          reason: 'سبب',
          entries: [entry],
        }).success,
      ).toBe(false)
    expect(
      updateStaffServiceAssignmentsSchema.safeParse({
        expectedRevision: '0',
        expectedRole,
        reason: 'سبب',
        entries: [{ ...entry, validUntil: '2026-10-17' }],
      }).success,
    ).toBe(false)
  })
  it('rejects duplicate scopes and unknown ownership or commercial fields', () => {
    expect(
      updateStaffServiceAssignmentsSchema.safeParse({
        expectedRevision: '0',
        expectedRole,
        reason: 'سبب',
        entries: [entry, { ...entry, serviceId: sid.toUpperCase() }],
      }).success,
    ).toBe(false)
    expect(createEducationServiceSchema.safeParse({ name: 'برمجة', price: 500 }).success).toBe(
      false,
    )
    expect(
      createServiceGroupSchema.safeParse({
        name: 'مجموعة',
        branchId: bid,
        deliveryMode: 'online',
        organizationId: sid,
      }).success,
    ).toBe(false)
    expect(updateEducationServiceSchema.safeParse({ expectedRevision: '1' }).success).toBe(false)
  })
  it('does not add service capabilities to existing roles and permits explicit custom grants', () => {
    for (const role of ['teacher', 'accountant', 'branch_manager'] as const)
      expect(canOperation(role, resolvePermissions(role, null), 'services.read')).toBe(false)
    expect(
      createOrganizationRoleSchema.safeParse({
        name: 'مدرس كورس',
        permissions: ['dashboard', 'services', 'services.read'],
        scopeMode: 'classes',
        requireMfa: false,
        status: 'active',
      }).success,
    ).toBe(true)
    expect(
      createOrganizationRoleSchema.safeParse({
        name: 'ناقص',
        permissions: ['services.read'],
        scopeMode: 'classes',
        requireMfa: false,
        status: 'active',
      }).success,
    ).toBe(false)
  })
})
