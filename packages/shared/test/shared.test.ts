import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { appEnvSchema, parseEnv, secretSchema } from '../src/env'
import { idParamsSchema } from '../src/ids'
import { cursorPageQuerySchema, MAX_PAGE_SIZE } from '../src/pagination'

describe('env helpers', () => {
  it('treats missing or unknown APP_ENV as production', () => {
    expect(appEnvSchema.parse(undefined)).toBe('production')
    expect(appEnvSchema.parse('development')).toBe('production')
    expect(appEnvSchema.parse('local')).toBe('local')
  })

  it('rejects missing, short and placeholder secrets without echoing them', () => {
    const schema = z.object({ S: secretSchema })
    expect(() => parseEnv(schema, { S: 'short' })).toThrow(/S must be at least 32 bytes/)
    expect(() => parseEnv(schema, {})).toThrow(/S is required/)
    const placeholder = 'change-me-access-secret-phase2-use-32chars'
    let message = ''
    try {
      parseEnv(schema, { S: placeholder })
    } catch (err) {
      message = String(err)
    }
    expect(message).toMatch(/placeholder/)
    expect(message).not.toContain(placeholder)
  })
})

describe('edge validation', () => {
  it('malformed ids fail validation (→ 400)', () => {
    expect(idParamsSchema.safeParse({ id: 'not-a-uuid' }).success).toBe(false)
    expect(idParamsSchema.safeParse({ id: '0192f1c2-7b3a-7c4d-8e5f-0a1b2c3d4e5f' }).success).toBe(
      true,
    )
  })

  it('page size is capped at 100', () => {
    expect(cursorPageQuerySchema.safeParse({ limit: MAX_PAGE_SIZE + 1 }).success).toBe(false)
    expect(cursorPageQuerySchema.parse({}).limit).toBe(20)
  })
})
