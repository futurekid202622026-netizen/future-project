import { describe, expect, it } from 'vitest'
import {
  canAdmitLearner,
  createLearnerNurseryAdmissionSchema,
  createStudentSchema,
  PERMISSIONS,
  ROLES,
} from '../src'

const id = '00000000-0000-4000-8000-000000000001'
const details = {
  guardians: [{ name: 'ولي الأمر', phone: '01012345678', relation: 'father' }],
  enrollment: { consent: true },
}
const admission = { expectedRevision: '1', branchId: id, ...details }

describe('existing learner nursery admission contracts', () => {
  it('shares registration defaults and normalized guardian data with legacy creation', () => {
    const attached = createLearnerNurseryAdmissionSchema.parse(admission)
    const legacy = createStudentSchema.parse({
      branchId: id,
      name: 'طفل',
      dob: '2022-01-01',
      ...details,
    })
    for (const field of ['guardians', 'enrollment', 'pickups'] as const)
      expect(attached[field]).toEqual(legacy[field])
    expect(attached.guardians[0]!.phone).toBe('+201012345678')
    expect(attached).not.toHaveProperty('name')
  })

  it('rejects identity replacement and unapproved status, family rights and financial instructions', () => {
    for (const field of [
      'id',
      'organizationId',
      'name',
      'dob',
      'gender',
      'address',
      'origin',
      'photoFileId',
      'status',
      'parentAccount',
      'invoice',
      'payment',
      'familyRights',
    ])
      expect(
        createLearnerNurseryAdmissionSchema.safeParse({ ...admission, [field]: id }).success,
      ).toBe(false)
  })

  it('requires a real enrollment date and exact identity revision without imposing an age policy', () => {
    expect(
      createLearnerNurseryAdmissionSchema.safeParse({ ...admission, enrollmentDate: '2099-01-01' })
        .success,
    ).toBe(true)
    for (const enrollmentDate of ['2026-02-29', '2024-02-30', '0000-01-01', '2026-13-01'])
      expect(
        createLearnerNurseryAdmissionSchema.safeParse({ ...admission, enrollmentDate }).success,
      ).toBe(false)
    for (const expectedRevision of [undefined, '0', 'missing', 1, '9223372036854775808'])
      expect(
        createLearnerNurseryAdmissionSchema.safeParse({ ...admission, expectedRevision }).success,
      ).toBe(false)
  })

  it('retains guardian count, consent, normalized phone uniqueness and one-primary constraints', () => {
    const invalid = [
      { guardians: [] },
      { guardians: Array(5).fill(details.guardians[0]) },
      { guardians: [details.guardians[0], { ...details.guardians[0], phone: '+201012345678' }] },
      {
        guardians: [
          { ...details.guardians[0], isPrimary: true },
          { ...details.guardians[0], phone: '01012345679', isPrimary: true },
        ],
      },
      { enrollment: { consent: false } },
    ]
    for (const patch of invalid) {
      expect(
        createLearnerNurseryAdmissionSchema.safeParse({ ...admission, ...patch }).success,
      ).toBe(false)
      expect(
        createStudentSchema.safeParse({
          branchId: id,
          name: 'طفل',
          dob: '2022-01-01',
          ...details,
          ...patch,
        }).success,
      ).toBe(false)
    }
  })

  it('requires both canonical and nursery grants and refuses every non-administrator role', () => {
    expect(canAdmitLearner('super_admin', PERMISSIONS)).toBe(true)
    for (const key of [
      'learners',
      'learners.read',
      'learners.write',
      'students',
      'students.read',
      'students.write',
    ])
      expect(
        canAdmitLearner(
          'super_admin',
          PERMISSIONS.filter((value) => value !== key),
        ),
      ).toBe(false)
    for (const role of ROLES.filter((value) => value !== 'super_admin'))
      expect(canAdmitLearner(role, PERMISSIONS)).toBe(false)
  })
})
