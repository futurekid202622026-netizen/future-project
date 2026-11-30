import { it, expect } from 'vitest'
import { attendanceApprovalSchema, attendanceCheckoutSchema } from '../src/attendance'
import {
  notificationListQuerySchema,
  notificationPreferencesSchema,
} from '../src/notification-center'
import { toggleRolePermission } from '../src/organization-roles'
import { ROLE_DEFAULT_PERMISSIONS } from '../src/roles'
it('accepts an exact saved review fingerprint without recipient or authority inputs', () => {
  const value = { expectedFingerprint: 'a'.repeat(64) }
  expect(attendanceApprovalSchema.safeParse(value).success).toBe(true)
  expect(attendanceApprovalSchema.safeParse({ ...value, guardianId: 'forged' }).success).toBe(false)
  expect(attendanceApprovalSchema.safeParse({ expectedFingerprint: 'bad' }).success).toBe(false)
})
it('accepts checkout compare state but never a caller-supplied departure timestamp', () => {
  const value = {
    expectedAttendance: {
      status: 'present',
      checkIn: '2026-11-02T08:00:00Z',
      checkOut: null,
      note: '',
    },
  }
  expect(attendanceCheckoutSchema.safeParse(value).success).toBe(true)
  expect(
    attendanceCheckoutSchema.safeParse({ ...value, checkOut: '2026-11-02T09:00:00Z' }).success,
  ).toBe(false)
})
it('keeps attendance preferences independent and backwards compatible', () => {
  const old = { siteRequests: true, homework: true, billing: true }
  expect(notificationPreferencesSchema.parse(old).attendance).toBe(true)
  expect(notificationPreferencesSchema.parse({ ...old, attendance: false }).timetable).toBe(true)
  expect(notificationListQuerySchema.parse({ kind: 'attendance' }).kind).toBe('attendance')
})
it('delegates review without automatically granting attendance writes or scans', () => {
  const grants = toggleRolePermission(['dashboard'], 'attendance.approve', true)
  expect(grants).toEqual(
    expect.arrayContaining([
      'attendance',
      'attendance.read',
      'attendance.approve',
      'classes',
      'classes.read',
    ]),
  )
  expect(grants).not.toContain('attendance.write')
  expect(grants).not.toContain('attendance.scan')
  for (const role of ['branch_manager', 'teacher', 'accountant'] as const)
    expect(ROLE_DEFAULT_PERMISSIONS[role]).not.toContain('attendance.approve')
})
