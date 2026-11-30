import { describe, expect, it } from 'vitest'
import { createUserSchema, temporaryPasswordSchema } from '../src/users'

describe('temporary staff password contracts', () => {
  const user = { name: 'Staff User', email: 'staff@example.test', role: 'super_admin' }
  it('keeps activation links available and accepts an explicit temporary password', () => {
    expect(createUserSchema.safeParse(user).success).toBe(true)
    expect(
      createUserSchema.safeParse({ ...user, temporaryPassword: 'a long temporary phrase' }).success,
    ).toBe(true)
  })
  it('refuses short passwords and client attempts to turn off the forced change', () => {
    expect(temporaryPasswordSchema.safeParse({ temporaryPassword: 'short' }).success).toBe(false)
    expect(
      createUserSchema.safeParse({
        ...user,
        temporaryPassword: 'a long temporary phrase',
        mustChangePassword: false,
      }).success,
    ).toBe(false)
    expect(
      temporaryPasswordSchema.safeParse({
        temporaryPassword: 'a long temporary phrase',
        mustChangePassword: false,
      }).success,
    ).toBe(false)
    expect(temporaryPasswordSchema.safeParse({ password: 'a long temporary phrase' }).success).toBe(
      false,
    )
  })
})
