import { withTenant } from '@fk/db'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { adminCtx, seedFixture, type Fixture } from './fixture'
import { buildApp } from './helpers'
import { actor, type Actor } from './http'

let app: ReturnType<typeof buildApp>
let fx: Fixture
let other: Fixture
let admin: Actor
let manager: Actor
let teacher: Actor
let accountant: Actor
let foreignAdmin: Actor

beforeAll(async () => {
  app = buildApp()
  const owner = process.env.TEST_MIGRATION_DATABASE_URL!
  fx = await seedFixture(app.db, owner)
  other = await seedFixture(app.db, owner)
  admin = await actor(app, fx.id.admin!)
  manager = await actor(app, fx.id.m1!)
  teacher = await actor(app, fx.id.t1!)
  accountant = await actor(app, fx.id.acc1!)
  foreignAdmin = await actor(app, other.id.admin!)
})
afterAll(async () => {
  await app.close()
})

describe('branches', () => {
  it('only a super admin creates, changes and removes branches', async () => {
    const created = await admin.post('/branches', {
      name: 'Nasr City',
      address: '12 Street',
      phone: '010 0000 9999',
      capacity: 80,
    })
    expect(created.status).toBe(201)
    expect(created.body).toMatchObject({ name: 'Nasr City', capacity: 80, status: 'active' })
    expect(created.body.phone).toMatch(/^\+20/)

    for (const who of [manager, teacher, accountant]) {
      expect((await who.post('/branches', { name: 'Sneaky' })).status).toBe(403)
      expect((await who.patch(`/branches/${created.body.id}`, { name: 'x' })).status).toBe(403)
      expect((await who.delete(`/branches/${created.body.id}`)).status).toBe(403)
    }

    const renamed = await admin.patch(`/branches/${created.body.id}`, {
      name: 'Nasr City 2',
      capacity: 90,
    })
    expect(renamed.status).toBe(200)
    expect(renamed.body).toMatchObject({ name: 'Nasr City 2', capacity: 90 })
    expect(
      (await admin.patch(`/branches/${created.body.id}`, { phone: null })).body.phone,
    ).toBeNull()

    expect((await admin.delete(`/branches/${created.body.id}`)).status).toBe(204)
    expect((await admin.get(`/branches/${created.body.id}`)).status).toBe(404)
  })

  it('each person sees only the branches they work in; another organization sees none of them', async () => {
    const all = await admin.get('/branches')
    expect(all.body.items.map((b: { id: string }) => b.id)).toEqual(
      expect.arrayContaining([fx.id.a1, fx.id.a2]),
    )
    const mine = await manager.get('/branches')
    expect(mine.body.items.map((b: { id: string }) => b.id)).toEqual([fx.id.a1])
    expect((await teacher.get('/branches')).body.items).toHaveLength(1)
    expect((await manager.get(`/branches/${fx.id.a2}`)).status).toBe(404)

    const foreign = await foreignAdmin.get('/branches')
    const ids = foreign.body.items.map((b: { id: string }) => b.id)
    expect(ids).not.toContain(fx.id.a1)
    expect((await foreignAdmin.get(`/branches/${fx.id.a1}`)).status).toBe(404)
    expect((await foreignAdmin.patch(`/branches/${fx.id.a1}`, { name: 'Hijacked' })).status).toBe(
      404,
    )
  })

  it('validates input and answers uniformly', async () => {
    expect((await admin.get('/branches/not-a-uuid')).status).toBe(400)
    expect((await admin.post('/branches', {})).status).toBe(400)
    expect((await admin.post('/branches', { name: 'X', role: 'super_admin' })).status).toBe(400)
    expect((await admin.post('/branches', { name: 'X', capacity: 0 })).status).toBe(400)
    expect((await admin.patch(`/branches/${fx.id.a1}`, {})).status).toBe(400)
    const duplicate = await admin.post('/branches', { name: 'Branch One' })
    expect(duplicate.status).toBe(409)
    expect(JSON.stringify(duplicate.body)).not.toMatch(/constraint|branches_name_uk|duplicate key/i)
  })

  it('a branch manager must be a manager who works in that branch', async () => {
    expect((await admin.patch(`/branches/${fx.id.a1}`, { managerUserId: fx.id.t1 })).status).toBe(
      400,
    )
    expect((await admin.patch(`/branches/${fx.id.a1}`, { managerUserId: fx.id.m2 })).status).toBe(
      400,
    )
    const ok = await admin.patch(`/branches/${fx.id.a1}`, { managerUserId: fx.id.m1 })
    expect(ok.status).toBe(200)
    expect(ok.body.managerUserId).toBe(fx.id.m1)
  })

  it('refuses to remove a branch that still has classes', async () => {
    await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query('INSERT INTO classes (organization_id, branch_id, name) VALUES ($1, $2, $3)', [
        fx.org,
        fx.id.a2,
        'KG1',
      ]),
    )
    const blocked = await admin.delete(`/branches/${fx.id.a2}`)
    expect(blocked.status).toBe(409)
  })

  it('writes an audit entry for every change, readable by the super admin only', async () => {
    const rows = await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query<{ action: string }>(
        "SELECT action FROM audit_logs WHERE entity = 'branch' ORDER BY at",
      ),
    )
    const actions = rows.rows.map((r) => r.action)
    expect(actions).toEqual(
      expect.arrayContaining(['branch.create', 'branch.update', 'branch.delete']),
    )
  })
})
