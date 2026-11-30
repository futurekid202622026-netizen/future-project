import { describe, expect, it } from 'vitest'
import {
  PERMISSIONS,
  ROLES,
  canLearnerOperation,
  canScopedLearnerOperation,
  canOperation,
  createLearnerIdentitySchema,
  createOrganizationRoleSchema,
  learnerIdentityDetailSchema,
  learnerIdentityListQuerySchema,
  learnerRegistryRecordSchema,
  requiresMfa,
  resolvePermissions,
  toggleRolePermission,
  updateLearnerIdentitySchema,
} from '../src'

const id = '00000000-0000-4000-8000-000000000001'
const draft = { registrationBranchId: id, name: '  متعلم خارجي  ', dob: '2018-02-28' }

describe('canonical learner identity contracts', () => {
  it('normalizes identity input without adding any service or family fact', () => {
    expect(createLearnerIdentitySchema.parse(draft)).toEqual({
      ...draft,
      name: 'متعلم خارجي',
      address: '',
    })
  })

  it('rejects admission, private data, family links and photo writes on creation', () => {
    for (const key of [
      'classId',
      'status',
      'enrollment',
      'guardians',
      'health',
      'photoFileId',
      'payment',
      'courseId',
      'orgId',
      'id',
    ]) {
      expect(createLearnerIdentitySchema.safeParse({ ...draft, [key]: id }).success).toBe(false)
    }
  })

  it('accepts real calendar dates and rejects invalid dates and year zero', () => {
    expect(createLearnerIdentitySchema.safeParse({ ...draft, dob: '2024-02-29' }).success).toBe(
      true,
    )
    for (const dob of ['0000-01-01', '2023-02-29', '2024-02-30', '2024-13-01'])
      expect(createLearnerIdentitySchema.safeParse({ ...draft, dob }).success).toBe(false)
    // Future eligibility is a service policy; nonfuture validation uses the API's organization date.
    expect(createLearnerIdentitySchema.safeParse({ ...draft, dob: '0001-01-01' }).success).toBe(
      true,
    )
  })

  it('requires an exact bigint revision and at least one identity field on update', () => {
    expect(updateLearnerIdentitySchema.safeParse({ expectedRevision: '1' }).success).toBe(false)
    for (const expectedRevision of [
      '',
      'missing',
      '0',
      '1.1',
      1,
      '12345678901234567890',
      '9223372036854775808',
      '9999999999999999999',
    ])
      expect(
        updateLearnerIdentitySchema.safeParse({ expectedRevision, name: 'Name' }).success,
      ).toBe(false)
    expect(
      updateLearnerIdentitySchema.parse({ expectedRevision: '9223372036854775807', gender: null }),
    ).toEqual({ expectedRevision: '9223372036854775807', gender: null })
    for (const key of [
      'branchId',
      'registrationBranchId',
      'classId',
      'photoFileId',
      'origin',
      'status',
    ])
      expect(
        updateLearnerIdentitySchema.safeParse({ expectedRevision: '1', name: 'Name', [key]: id })
          .success,
      ).toBe(false)
  })

  it('uses bounded cursor pagination and known origin filters only', () => {
    expect(learnerIdentityListQuerySchema.parse({})).toEqual({ limit: 20 })
    expect(learnerIdentityListQuerySchema.parse({ limit: '100', origin: 'independent' })).toEqual({
      limit: 100,
      origin: 'independent',
    })
    for (const value of [{ limit: 101 }, { limit: 0 }, { origin: 'course' }, { offset: 5 }])
      expect(learnerIdentityListQuerySchema.safeParse(value).success).toBe(false)
  })

  it('does not expose inferred nursery, family or financial fields in an independent profile', () => {
    const response = {
      id,
      name: 'Name',
      dob: '2018-02-28',
      gender: null,
      address: '',
      photoFileId: null,
      revision: '1',
      origin: 'independent',
      registrationBranchId: id,
      registrationBranchName: 'Branch',
      createdAt: '2026-10-13T12:00:00Z',
      updatedAt: '2026-10-13T12:00:00Z',
      nurseryEnrollment: null,
    }
    expect(learnerIdentityDetailSchema.safeParse(response).success).toBe(true)
    for (const key of ['guardians', 'health', 'balanceMinor', 'familyRights', 'courses'])
      expect(learnerIdentityDetailSchema.safeParse({ ...response, [key]: [] }).success).toBe(false)
  })

  it('keeps existing administrator-wide family, admission and service ceilings separate from scoped access', () => {
    expect(canLearnerOperation('super_admin', PERMISSIONS, 'read')).toBe(true)
    expect(canLearnerOperation('super_admin', PERMISSIONS, 'write')).toBe(true)
    expect(canLearnerOperation('super_admin', ['learners', 'learners.write'], 'write')).toBe(false)
    expect(canLearnerOperation('super_admin', ['learners', 'learners.read'], 'write')).toBe(false)
    for (const role of ROLES.filter((value) => value !== 'super_admin')) {
      expect(canLearnerOperation(role, PERMISSIONS, 'read')).toBe(false)
      expect(canLearnerOperation(role, PERMISSIONS, 'write')).toBe(false)
      expect(canOperation(role, PERMISSIONS, 'learners.read')).toBe(false)
    }
  })

  it('adds no learner permissions to existing staff defaults and accepts only explicit eligible grants', () => {
    for (const role of ROLES.filter((value) => value !== 'super_admin'))
      expect(
        resolvePermissions(role, null).some(
          (key) => key === 'learners' || key.startsWith('learners.'),
        ),
      ).toBe(false)
    const overrides = {
      learners: true,
      'learners.read': true,
      'learners.create': true,
      'learners.write': true,
    }
    const manager = resolvePermissions('branch_manager', overrides)
    expect(manager).toEqual(
      expect.arrayContaining(['learners', 'learners.read', 'learners.create', 'learners.write']),
    )
    const teacher = resolvePermissions('teacher', overrides)
    expect(teacher).toEqual(expect.arrayContaining(['learners', 'learners.read']))
    expect(teacher).not.toContain('learners.create')
    expect(teacher).not.toContain('learners.write')
    for (const role of ['accountant', 'parent'] as const)
      expect(resolvePermissions(role, overrides)).not.toContain('learners.read')
  })

  it('distinguishes scoped read, creation and editing and keeps class-scoped staff read only', () => {
    const read = ['learners', 'learners.read'] as const
    for (const role of ['branch_manager', 'teacher'] as const)
      expect(canScopedLearnerOperation(role, read, 'read')).toBe(true)
    expect(canScopedLearnerOperation('custom_staff', read, 'read', 'classes')).toBe(true)
    expect(canScopedLearnerOperation('custom_staff', read, 'read')).toBe(false)
    for (const role of ['parent', 'accountant'] as const)
      for (const action of ['read', 'create', 'write'] as const)
        expect(canScopedLearnerOperation(role, PERMISSIONS, action, 'branches')).toBe(false)
    for (const role of ['branch_manager', 'custom_staff'] as const) {
      expect(
        canScopedLearnerOperation(role, [...read, 'learners.create'], 'create', 'branches'),
      ).toBe(true)
      expect(
        canScopedLearnerOperation(role, [...read, 'learners.create'], 'write', 'branches'),
      ).toBe(false)
      expect(
        canScopedLearnerOperation(role, [...read, 'learners.write'], 'write', 'branches'),
      ).toBe(true)
      expect(
        canScopedLearnerOperation(role, [...read, 'learners.write'], 'create', 'branches'),
      ).toBe(false)
    }
    for (const action of ['create', 'write'] as const) {
      expect(canScopedLearnerOperation('teacher', PERMISSIONS, action)).toBe(false)
      expect(canScopedLearnerOperation('custom_staff', PERMISSIONS, action, 'classes')).toBe(false)
    }
    expect(canScopedLearnerOperation('branch_manager', ['learners.read'], 'read')).toBe(false)
    expect(
      canScopedLearnerOperation('branch_manager', ['learners', 'learners.create'], 'create'),
    ).toBe(false)
  })

  it('accepts valid delegated registry grants but refuses class-scoped writing and missing dependencies', () => {
    const role = { name: 'Identity', requireMfa: false, status: 'active' }
    const read = ['dashboard', 'learners', 'learners.read']
    for (const scopeMode of ['branches', 'classes'])
      expect(
        createOrganizationRoleSchema.safeParse({ ...role, scopeMode, permissions: read }).success,
      ).toBe(true)
    for (const operation of ['learners.create', 'learners.write']) {
      expect(
        createOrganizationRoleSchema.safeParse({
          ...role,
          scopeMode: 'branches',
          permissions: [...read, operation],
        }).success,
      ).toBe(true)
      expect(
        createOrganizationRoleSchema.safeParse({
          ...role,
          scopeMode: 'classes',
          permissions: [...read, operation],
        }).success,
      ).toBe(false)
      expect(
        createOrganizationRoleSchema.safeParse({
          ...role,
          scopeMode: 'branches',
          permissions: ['dashboard', 'learners', operation],
        }).success,
      ).toBe(false)
    }
    expect(requiresMfa('custom_staff', ['learners.write'])).toBe(true)
    expect(requiresMfa('custom_staff', ['learners.create'])).toBe(false)
  })

  it('adds only required dependencies and never lets custom user overrides add registry authority', () => {
    const create = toggleRolePermission([], 'learners.create', true)
    expect(create).toEqual(
      expect.arrayContaining(['dashboard', 'learners', 'learners.read', 'learners.create']),
    )
    expect(create).not.toContain('learners.write')
    expect(toggleRolePermission(create, 'learners.read', false)).not.toContain('learners.create')
    expect(
      resolvePermissions('custom_staff', { 'learners.create': true }, [
        'learners',
        'learners.read',
      ]),
    ).not.toContain('learners.create')
    expect(
      resolvePermissions('custom_staff', { 'learners.read': false }, ['learners', 'learners.read']),
    ).not.toContain('learners.read')
  })

  it('rejects private fields and writable capabilities in a basic learner projection', () => {
    const basic = {
      accessLevel: 'basic',
      id,
      name: 'Learner',
      ageYears: 7,
      gender: null,
      canEdit: false,
      editRestriction: 'read_only_role',
      nurseryEnrollment: null,
    }
    expect(learnerRegistryRecordSchema.safeParse(basic).success).toBe(true)
    for (const key of [
      'dob',
      'address',
      'photoFileId',
      'origin',
      'registrationBranchId',
      'registrationBranchName',
      'revision',
      'createdAt',
      'family',
      'balanceMinor',
    ])
      expect(learnerRegistryRecordSchema.safeParse({ ...basic, [key]: id }).success).toBe(false)
    expect(learnerRegistryRecordSchema.safeParse({ ...basic, canEdit: true }).success).toBe(false)
    expect(
      learnerRegistryRecordSchema.safeParse({ ...basic, nurseryEnrollment: { id } }).success,
    ).toBe(false)
    expect(learnerRegistryRecordSchema.safeParse({ ...basic, ageYears: -1 }).success).toBe(false)
  })
})
