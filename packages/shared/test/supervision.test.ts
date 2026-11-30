import { describe, it, expect } from 'vitest'
import {
  canOperation,
  resolvePermissions,
  ROLE_DEFAULT_PERMISSIONS,
  toggleRolePermission,
  supervisionEntrySchema,
  updateSupervisionSchema,
} from '../src'
const id = '00000000-0000-4000-8000-000000000001'
const entry = {
  domain: 'nursery',
  branchId: id,
  classId: id,
  serviceId: null,
  groupId: null,
  teacherId: null,
  validFrom: '2026-10-24',
  validUntil: null,
}
describe('supervision authority and contracts', () => {
  it('grants no new default authority and requires the independent section and operation', () => {
    for (const role of ['teacher', 'branch_manager', 'accountant', 'parent'] as const)
      expect(ROLE_DEFAULT_PERMISSIONS[role]).not.toContain('supervision.read')
    expect(
      canOperation(
        'custom_staff',
        resolvePermissions('custom_staff', null, ['dashboard', 'supervision.read']),
        'supervision.read',
      ),
    ).toBe(false)
    const grants = toggleRolePermission(['dashboard'], 'supervision.read', true)
    expect(grants).toEqual(['dashboard', 'supervision', 'supervision.read'])
    expect(canOperation('custom_staff', grants, 'supervision.read')).toBe(true)
  })
  it('requires a complete domain-specific scope and real inclusive dates', () => {
    expect(supervisionEntrySchema.safeParse(entry).success).toBe(true)
    for (const patch of [
      { domain: 'service' },
      { serviceId: id },
      { validFrom: '2026-02-30' },
      { validUntil: '2026-01-01' },
    ])
      expect(supervisionEntrySchema.safeParse({ ...entry, ...patch }).success).toBe(false)
  })
  it('rejects duplicate scope entries and keeps bigint revisions lossless', () => {
    const input = {
      expectedRevision: '9223372036854775807',
      expectedRole: { role: 'teacher', customRoleId: null, scopeMode: 'classes' },
      reason: 'قرار مسؤولية',
      entries: [entry],
    }
    expect(updateSupervisionSchema.parse(input).expectedRevision).toBe(input.expectedRevision)
    expect(updateSupervisionSchema.safeParse({ ...input, entries: [entry, entry] }).success).toBe(
      false,
    )
    expect(updateSupervisionSchema.safeParse({ ...input, entries: [] }).success).toBe(true)
  })
})
