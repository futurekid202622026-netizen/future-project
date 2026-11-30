/**
 * C1 — an empty database must not get a default super admin with a published
 * password (previously admin@futurekid.local / Admin123!, created on first boot).
 */
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startApp, stopApp, type TestContext } from './helpers.js'

let ctx: TestContext

beforeAll(async () => {
  ctx = await startApp()
})

afterAll(async () => {
  await stopApp(ctx)
})

describe('C1 — first boot on an empty database', () => {
  it('creates no users and the old default credentials do not work', async () => {
    const { User } = await import('../src/modules/users/user.model.js')
    await request(ctx.app).get('/api/branches') // any request runs bootstrap
    expect(await User.countDocuments()).toBe(0)
    const res = await request(ctx.app)
      .post('/api/auth/login')
      .send({ identifier: 'admin@futurekid.local', password: 'Admin123!' })
    expect(res.status).toBe(401)
  })
})
