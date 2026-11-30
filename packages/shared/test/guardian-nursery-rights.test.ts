import { describe, expect, it } from 'vitest'
import { updateGuardianNurseryRightsSchema } from '../src/guardian-nursery-rights'

const value = {
  expectedRevision: '0',
  validFrom: '2026-10-14',
  validUntil: null,
  rights: {
    education: true,
    attendance: true,
    meetings: false,
    pickup: false,
    finance: false,
    health: false,
    submitWork: false,
  },
  reason: 'Guardian confirmed',
}

describe('nursery family rights snapshots', () => {
  it('requires a complete explicit snapshot and a reason', () => {
    expect(updateGuardianNurseryRightsSchema.parse(value)).toEqual(value)
    expect(updateGuardianNurseryRightsSchema.safeParse({ ...value, reason: '  ' }).success).toBe(
      false,
    )
    expect(
      updateGuardianNurseryRightsSchema.safeParse({
        ...value,
        rights: { education: true },
      }).success,
    ).toBe(false)
  })

  it('rejects reserved capabilities and unrecognized fields', () => {
    for (const key of ['finance', 'health']) {
      expect(
        updateGuardianNurseryRightsSchema.safeParse({
          ...value,
          rights: { ...value.rights, [key]: true },
        }).success,
      ).toBe(false)
    }
    expect(
      updateGuardianNurseryRightsSchema.safeParse({
        ...value,
        rights: { ...value.rights, submitWork: true },
      }).success,
    ).toBe(true)
    expect(
      updateGuardianNurseryRightsSchema.safeParse({
        ...value,
        rights: { ...value.rights, education: false, submitWork: true },
      }).success,
    ).toBe(false)
    expect(updateGuardianNurseryRightsSchema.safeParse({ ...value, serviceId: 'x' }).success).toBe(
      false,
    )
  })

  it('rejects invalid calendar dates and backwards periods, allowing inclusive same-day grants', () => {
    expect(
      updateGuardianNurseryRightsSchema.safeParse({ ...value, validFrom: '2026-02-30' }).success,
    ).toBe(false)
    expect(
      updateGuardianNurseryRightsSchema.safeParse({ ...value, validUntil: '2026-10-13' }).success,
    ).toBe(false)
    expect(
      updateGuardianNurseryRightsSchema.safeParse({ ...value, validUntil: value.validFrom })
        .success,
    ).toBe(true)
  })

  it('preserves exact bigint revisions and rejects unsafe numbers or values outside PostgreSQL bigint', () => {
    expect(
      updateGuardianNurseryRightsSchema.parse({ ...value, expectedRevision: '9223372036854775807' })
        .expectedRevision,
    ).toBe('9223372036854775807')
    for (const revision of ['9223372036854775808', '01', '-1', 1, '1.0', 'missing']) {
      expect(
        updateGuardianNurseryRightsSchema.safeParse({ ...value, expectedRevision: revision })
          .success,
      ).toBe(false)
    }
  })
})
