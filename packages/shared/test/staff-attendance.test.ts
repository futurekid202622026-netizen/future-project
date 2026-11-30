import { describe, expect, it } from 'vitest'
import {
  attendanceScanSchema,
  canCustomFilePurpose,
  createOrganizationRoleSchema,
  PURPOSE_MIMES,
  PURPOSE_ROLES,
  ROLE_DEFAULT_PERMISSIONS,
  staffAttendanceCardIssueSchema,
  staffAttendanceScanSchema,
  toggleRolePermission,
} from '../src'

const branchId = '00000000-0000-4000-8000-000000000001'
const token = `fk-staff-attendance:v1:${'a'.repeat(43)}`

describe('staff clock cards', () => {
  it('requires explicit branch and clock direction, and rejects child IDs/tokens/client dates', () => {
    const scan = { token, source: 'qr', branchId, direction: 'check_in' }
    expect(staffAttendanceScanSchema.safeParse(scan).success).toBe(true)
    expect(staffAttendanceScanSchema.safeParse({ ...scan, direction: 'check_out' }).success).toBe(
      true,
    )
    for (const invalid of [
      { ...scan, branchId: undefined },
      { ...scan, direction: undefined },
      { ...scan, token: branchId },
      { ...scan, token: `fk-attendance:v1:${'a'.repeat(43)}` },
      { ...scan, recordedAt: '2020-01-01' },
    ]) {
      expect(staffAttendanceScanSchema.safeParse(invalid).success).toBe(false)
    }
    expect(attendanceScanSchema.safeParse({ token, source: 'qr' }).success).toBe(false)
  })
  it('requires the caller to state the card they are replacing', () => {
    expect(staffAttendanceCardIssueSchema.safeParse({ branchId }).success).toBe(false)
    expect(
      staffAttendanceCardIssueSchema.safeParse({ branchId, expectedCardId: null }).success,
    ).toBe(true)
  })
  it('offers branch scoped scanning without account, payroll, child or class access', () => {
    const permissions = toggleRolePermission([], 'attendance.staff.scan', true)
    expect(permissions).toEqual(['dashboard', 'attendance', 'attendance.staff.scan'])
    const role = { name: 'Clock operator', permissions, requireMfa: false, status: 'active' }
    expect(createOrganizationRoleSchema.safeParse({ ...role, scopeMode: 'branches' }).success).toBe(
      true,
    )
    expect(createOrganizationRoleSchema.safeParse({ ...role, scopeMode: 'classes' }).success).toBe(
      false,
    )
    expect(ROLE_DEFAULT_PERMISSIONS.teacher).not.toContain('attendance.staff.scan')
    expect(ROLE_DEFAULT_PERMISSIONS.accountant).not.toContain('attendance.staff.scan')
  })
  it('keeps employee photographs manager-only and image-only', () => {
    expect(PURPOSE_ROLES.staff_photo).toEqual(['super_admin', 'branch_manager'])
    expect(PURPOSE_MIMES.staff_photo).not.toContain('application/pdf')
    expect(
      canCustomFilePurpose(
        {
          role: 'custom_staff',
          permissions: ['files.read', 'files.write', 'attendance', 'attendance.staff.scan'],
          scopeMode: 'branches',
        },
        'staff_photo',
        true,
      ),
    ).toBe(false)
  })
})
