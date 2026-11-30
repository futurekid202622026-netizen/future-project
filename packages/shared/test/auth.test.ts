import { describe, expect, it } from 'vitest'
import { passwordProblems, loginRequestSchema, changePasswordSchema } from '../src/auth'
import { resolvePermissions, MANAGER_LOCKED_PERMISSIONS } from '../src/permissions'

describe('password policy', () => {
  it('accepts long passphrases, rejects short, common and account-derived ones', () => {
    expect(passwordProblems('correct horse battery staple')).toEqual([])
    expect(passwordProblems('short1')).toContain('too_short')
    expect(passwordProblems('password123')).toContain('too_common')
    expect(passwordProblems('aaaaaaaaaaaa')).toContain('too_common')
    expect(passwordProblems('x'.repeat(129))).toContain('too_long')
    expect(passwordProblems('sara.ahmed-2026-ok', ['sara.ahmed@school.test'])).toContain(
      'contains_identifier',
    )
    expect(passwordProblems('a very different phrase', ['sara.ahmed@school.test'])).toEqual([])
  })
})

describe('request schemas are strict', () => {
  it('rejects unknown fields (no mass assignment)', () => {
    expect(
      loginRequestSchema.safeParse({ identifier: 'a@b.test', password: 'x', role: 'super_admin' })
        .success,
    ).toBe(false)
    expect(
      changePasswordSchema.safeParse({
        currentPassword: 'x',
        newPassword: 'a long enough pass',
        userId: 'other',
      }).success,
    ).toBe(false)
    expect(loginRequestSchema.safeParse({ identifier: 'a@b.test', password: 'x' }).success).toBe(
      true,
    )
  })
})

describe('permissions', () => {
  it('resolves role defaults with overrides; branches stays super-admin only', () => {
    expect(resolvePermissions('parent', { students: true })).toEqual([])
    expect(resolvePermissions('super_admin', {})).toContain('branches')
    const teacher = resolvePermissions('teacher', {
      finance: true,
      students: false,
      branches: true,
    })
    expect(teacher).toEqual(expect.arrayContaining(['dashboard', 'finance', 'attendance']))
    expect(teacher).not.toContain('students')
    expect(teacher).not.toContain('branches')
    expect(resolvePermissions('accountant', { dashboard: false })).toContain('dashboard')
    expect(MANAGER_LOCKED_PERMISSIONS).toEqual([
      'attendance.pickup',
      'attendance.pickup.cards',
      'attendance.pickup.approve',
      'attendance.approve',
      'timetable',
      'timetable.read',
      'timetable.write',
      'timetable.publish',
      'timetable.cancel',
      'supervision',
      'supervision.read',
      'services',
      'services.read',
      'branches',
      'users',
      'permissions',
      'roles.manage',
      'learners',
      'learners.read',
      'learners.create',
      'learners.write',
    ])
  })
})
