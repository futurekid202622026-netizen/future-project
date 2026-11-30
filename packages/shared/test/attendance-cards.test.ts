import { describe, expect, it } from 'vitest'
import {
  attendanceScanSchema,
  canOperation,
  createOrganizationRoleSchema,
  toggleRolePermission,
  classDayBodySchema,
} from '../src'

describe('minimal attendance grants and scan input', () => {
  it('scan and daily attendance grants never require child profiles', () => {
    for (const key of ['attendance.scan', 'attendance.write', 'attendance.export'] as const) {
      const grants = toggleRolePermission(['dashboard'], key, true)
      expect(grants).not.toContain('students.read')
      expect(canOperation('custom_staff', grants, key)).toBe(true)
      expect(
        createOrganizationRoleSchema.safeParse({
          name: 'Attendance',
          permissions: grants,
          scopeMode: 'classes',
          status: 'active',
          requireMfa: false,
        }).success,
      ).toBe(true)
    }
  })
  it('accepts issued card tokens and explicit scan source only', () => {
    expect(
      attendanceScanSchema.safeParse({ token: `fk-attendance:v1:${'a'.repeat(43)}`, source: 'nfc' })
        .success,
    ).toBe(true)
    expect(
      attendanceScanSchema.safeParse({
        token: '01a10591-c120-71f2-a431-4522bed1b30a',
        source: 'qr',
      }).success,
    ).toBe(false)
    expect(
      attendanceScanSchema.safeParse({
        token: `fk-attendance:v1:${'a'.repeat(43)}`,
        source: 'qr',
        date: '2020-01-01',
      }).success,
    ).toBe(false)
  })
  it('preserves the exact note and offset timestamp in a correction baseline', () => {
    const result = classDayBodySchema.parse({
      records: [
        {
          studentId: '00000000-0000-4000-8000-000000000001',
          status: 'present',
          expectedAttendance: {
            status: 'late',
            note: '  original  ',
            checkIn: '2026-10-08T09:00:00+03:00',
            checkOut: null,
          },
        },
      ],
    })
    expect(result.records[0]?.expectedAttendance?.note).toBe('  original  ')
  })
})
