import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Database } from '../src/database'
import { runInTransaction, type ContextSettings } from '../src/tenant'

const fake = vi.hoisted(() => ({ query: vi.fn(), release: vi.fn() }))
vi.mock('../src/database', () => ({ poolOf: () => ({ connect: async () => fake }) }))
vi.mock('drizzle-orm/node-postgres', () => ({ drizzle: () => ({}) }))

const settings: ContextSettings = {
  orgId: null,
  userId: null,
  role: null,
  branchIds: '',
  classIds: '',
  studentIds: '',
  loginIdentifier: null,
  lookupToken: null,
}
const db = {} as Database

describe('transaction failures', () => {
  beforeEach(() => vi.resetAllMocks())

  it('discards a connection when rollback fails while preserving the original operation error', async () => {
    const operationError = new Error('operation failed')
    const rollbackError = new Error('connection lost')
    fake.query.mockImplementation(async (statement: string) => {
      if (statement === 'ROLLBACK') throw rollbackError
      return { rows: [] }
    })
    await expect(
      runInTransaction(db, settings, {}, async () => {
        throw operationError
      }),
    ).rejects.toBe(operationError)
    expect(fake.release).toHaveBeenCalledExactlyOnceWith(rollbackError)
  })

  it('reuses a healthy connection after a successful rollback', async () => {
    fake.query.mockResolvedValue({ rows: [] })
    await expect(
      runInTransaction(db, settings, {}, async () => {
        throw new Error('validation')
      }),
    ).rejects.toThrow('validation')
    expect(fake.release).toHaveBeenCalledExactlyOnceWith(undefined)
    expect(fake.query).toHaveBeenCalledWith('ROLLBACK')
  })
})
