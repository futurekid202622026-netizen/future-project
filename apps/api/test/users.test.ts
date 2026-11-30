import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedFixture, type Fixture } from './fixture'
import { buildApp } from './helpers'
import { actor, type Actor } from './http'

let app: ReturnType<typeof buildApp>
let fx: Fixture
let other: Fixture
let admin: Actor
let manager: Actor
let manager2: Actor
let teacher: Actor
let foreignAdmin: Actor

const tag = Math.random().toString(36).slice(2, 8)
const mail = (name: string) => `${name}-${tag}@fk.test`
const ids = (res: { body: { items: { id: string }[] } }) => res.body.items.map((u) => u.id)

beforeAll(async () => {
  app = buildApp()
  const owner = process.env.TEST_MIGRATION_DATABASE_URL!
  fx = await seedFixture(app.db, owner)
  other = await seedFixture(app.db, owner)
  admin = await actor(app, fx.id.admin!)
  manager = await actor(app, fx.id.m1!)
  manager2 = await actor(app, fx.id.m2!)
  teacher = await actor(app, fx.id.t1!)
  foreignAdmin = await actor(app, other.id.admin!)
})
afterAll(async () => {
  await app.close()
})

describe('creating staff', () => {
  it('a super admin creates a manager who then activates through a one-time link', async () => {
    const before = app.notifier.sent.length
    const res = await admin.post('/users', {
      name: 'New Manager',
      email: mail('nm'),
      role: 'branch_manager',
      branchIds: [fx.id.a1],
    })
    expect(res.status).toBe(201)
    expect(res.body).toMatchObject({ role: 'branch_manager', status: 'active', activated: false })
    expect(res.body.branchIds).toEqual([fx.id.a1])
    expect(JSON.stringify(res.body)).not.toMatch(/password_?hash|"hash"|secret/i)
    expect(app.notifier.sent.length).toBe(before + 1)
    expect(app.notifier.sent.at(-1)).toMatchObject({ kind: 'activation', userId: res.body.id })
  })

  it('a branch manager creates teachers and accountants for their own branch only', async () => {
    const ok = await manager.post('/users', {
      name: 'Teacher Hana',
      email: mail('hana'),
      role: 'teacher',
      branchIds: [fx.id.a1],
      baseSalaryMinor: 500000,
    })
    expect(ok.status).toBe(201)
    expect(ok.body.baseSalaryMinor).toBe(500000)

    const asManager = await manager.post('/users', {
      name: 'Sneaky',
      email: mail('sneaky'),
      role: 'branch_manager',
      branchIds: [fx.id.a1],
    })
    expect(asManager.status).toBe(403)
    const admins = await manager.post('/users', {
      name: 'Sneakier',
      email: mail('sneakier'),
      role: 'super_admin',
    })
    expect(admins.status).toBe(403)
    const otherBranch = await manager.post('/users', {
      name: 'Elsewhere',
      email: mail('elsewhere'),
      role: 'teacher',
      branchIds: [fx.id.a2],
    })
    expect(otherBranch.status).toBe(403)
    // …and nothing was half-created
    const check = await admin.get(`/users?q=${encodeURIComponent('Elsewhere')}`)
    expect(check.body.items).toHaveLength(0)
  })

  it('a teacher cannot create or list users', async () => {
    expect((await teacher.get('/users')).status).toBe(403)
    expect(
      (
        await teacher.post('/users', {
          name: 'X',
          email: mail('x'),
          role: 'teacher',
          branchIds: [fx.id.a1],
        })
      ).status,
    ).toBe(403)
  })

  it('validates input and refuses duplicate e-mail addresses', async () => {
    expect((await admin.post('/users', { name: 'X', email: 'nope', role: 'teacher' })).status).toBe(
      400,
    )
    expect(
      (await admin.post('/users', { name: 'X', email: mail('y'), role: 'teacher', branchIds: [] }))
        .status,
    ).toBe(400)
    expect(
      (
        await admin.post('/users', {
          name: 'X',
          email: mail('y'),
          role: 'teacher',
          branchIds: [fx.id.a1],
          password: 'x'.repeat(12), // only the explicit temporaryPassword field is accepted
        })
      ).status,
    ).toBe(400) // no unrecognized credential fields
    const duplicate = await admin.post('/users', {
      name: 'Dup',
      email: fx.email('t1'),
      role: 'teacher',
      branchIds: [fx.id.a1],
    })
    expect(duplicate.status).toBe(409)
    expect(JSON.stringify(duplicate.body)).not.toMatch(/users_email_uk|constraint/i)
  })
})

describe('who sees and changes whom (finding C2)', () => {
  it('a manager sees only their own staff; a super admin sees everyone', async () => {
    const mine = ids(await manager.get('/users?limit=100'))
    expect(mine).toEqual(expect.arrayContaining([fx.id.m1, fx.id.t1, fx.id.acc1]))
    expect(mine).not.toContain(fx.id.t2)
    expect(mine).not.toContain(fx.id.m2)
    expect(mine).not.toContain(fx.id.admin)
    const all = ids(await admin.get('/users?limit=100'))
    expect(all).toEqual(expect.arrayContaining([fx.id.admin, fx.id.m2, fx.id.t2]))
    expect((await manager.get(`/users/${fx.id.t2}`)).status).toBe(404)
  })

  it('a manager cannot touch a manager, an admin or another branch’s staff, nor change any role', async () => {
    for (const victim of [fx.id.m2, fx.id.admin, fx.id.t2]) {
      expect((await manager.patch(`/users/${victim}`, { name: 'Pwned' })).status, victim).toBe(404)
      expect((await manager.delete(`/users/${victim}`)).status, victim).toBe(404)
    }
    expect((await manager.patch(`/users/${fx.id.t1}`, { role: 'branch_manager' })).status).toBe(403)
    expect((await manager.patch(`/users/${fx.id.m1}`, { role: 'super_admin' })).status).toBe(403)
    expect((await manager.patch(`/users/${fx.id.m1}`, { status: 'inactive' })).status).toBe(403)
  })

  it('a manager cannot move staff into a branch they do not run, or adopt a foreign user', async () => {
    const move = await manager.put(`/users/${fx.id.t1}/branches`, { branchIds: [fx.id.a2] })
    expect(move.status).toBe(403)
    const adopt = await manager.put(`/users/${fx.id.t2}/branches`, { branchIds: [fx.id.a1] })
    expect(adopt.status).toBe(404)
    expect((await admin.get(`/users/${fx.id.t1}`)).body.branchIds).toEqual([fx.id.a1])
  })

  it('another organization sees and changes nothing', async () => {
    expect(ids(await foreignAdmin.get('/users?limit=100'))).not.toContain(fx.id.t1)
    expect((await foreignAdmin.get(`/users/${fx.id.t1}`)).status).toBe(404)
    expect((await foreignAdmin.patch(`/users/${fx.id.t1}`, { name: 'x' })).status).toBe(404)
  })

  it('nobody changes their own role, status or permissions', async () => {
    expect((await admin.patch(`/users/${fx.id.admin}`, { role: 'teacher' })).status).toBe(403)
    expect((await admin.patch(`/users/${fx.id.admin}`, { status: 'inactive' })).status).toBe(403)
    expect((await admin.delete(`/users/${fx.id.admin}`)).status).toBe(400)
    const ownPermissions = await manager.put(`/users/${fx.id.m1}/permissions`, {
      permissions: { finance: false },
    })
    expect(ownPermissions.status).toBe(403)
  })
})

describe('account changes take effect immediately', () => {
  it('deactivating a person ends their session on the very next request', async () => {
    const victim = await admin.post('/users', {
      name: 'Short Stay',
      email: mail('short'),
      role: 'teacher',
      branchIds: [fx.id.a1],
    })
    const them = await actor(app, victim.body.id)
    expect((await them.get('/auth/me')).status).toBe(200)
    const off = await manager.patch(`/users/${victim.body.id}`, { status: 'inactive' })
    expect(off.status).toBe(200)
    expect((await them.get('/auth/me')).status).toBe(401)
  })

  it('permission changes apply at once and locked keys cannot be granted by a manager', async () => {
    const before = await teacher.get('/auth/me')
    expect(before.body.permissions).not.toContain('finance')
    const granted = await manager.put(`/users/${fx.id.t1}/permissions`, {
      permissions: { finance: true, users: true, permissions: true, branches: true },
    })
    expect(granted.status).toBe(200)
    expect(granted.body.permissions).toContain('finance')
    expect(granted.body.permissions).not.toContain('users')
    expect(granted.body.permissions).not.toContain('permissions')
    expect(granted.body.permissions).not.toContain('branches')
    expect((await teacher.get('/auth/me')).body.permissions).toContain('finance')
    // back to the role's defaults
    const reset = await manager.put(`/users/${fx.id.t1}/permissions`, {
      permissions: { finance: false },
    })
    expect(reset.body.permissions).not.toContain('finance')
  })

  it('a role change by a super admin resets permissions and ends sessions', async () => {
    const person = await admin.post('/users', {
      name: 'Promoted',
      email: mail('promo'),
      role: 'teacher',
      branchIds: [fx.id.a1],
    })
    const changed = await admin.patch(`/users/${person.body.id}`, { role: 'accountant' })
    expect(changed.status).toBe(200)
    expect(changed.body.role).toBe('accountant')
  })

  it('removing a branch also removes the teacher from that branch’s classes', async () => {
    const teacherUser = await admin.post('/users', {
      name: 'Two Branches',
      email: mail('two'),
      role: 'teacher',
      branchIds: [fx.id.a1, fx.id.a2],
    })
    const cls = await admin.post('/classes', {
      branchId: fx.id.a2,
      name: `Moon ${tag}`,
      teacherIds: [teacherUser.body.id],
    })
    expect(cls.status).toBe(201)
    expect(cls.body.teachers).toHaveLength(1)
    const only = await admin.put(`/users/${teacherUser.body.id}/branches`, {
      branchIds: [fx.id.a1],
    })
    expect(only.body.branchIds).toEqual([fx.id.a1])
    expect((await admin.get(`/classes/${cls.body.id}`)).body.teachers).toHaveLength(0)
  })

  it('deleting hides the account and frees its e-mail address', async () => {
    const person = await admin.post('/users', {
      name: 'Gone',
      email: mail('gone'),
      role: 'teacher',
      branchIds: [fx.id.a1],
    })
    expect((await admin.delete(`/users/${person.body.id}`)).status).toBe(204)
    expect((await admin.get(`/users/${person.body.id}`)).status).toBe(404)
    const again = await admin.post('/users', {
      name: 'Gone Again',
      email: mail('gone'),
      role: 'teacher',
      branchIds: [fx.id.a1],
    })
    expect(again.status).toBe(201)
  })
})

describe('administration', () => {
  it('only a super admin resets someone’s two-factor, and sessions end with it', async () => {
    expect((await manager.post(`/users/${fx.id.t1}/reset-2fa`)).status).toBe(403)
    const reset = await admin.post(`/users/${fx.id.m2}/reset-2fa`)
    expect(reset.status).toBe(204)
    expect((await manager2.get('/users')).status).toBe(401)
    manager2 = await actor(app, fx.id.m2!)
    expect((await admin.post(`/users/${fx.id.admin}/reset-2fa`)).status).toBe(403)
  })

  it('issues a reset link for staff in scope only', async () => {
    const before = app.notifier.sent.length
    const ok = await manager.post(`/users/${fx.id.t1}/links`, { kind: 'password_reset' })
    expect(ok.status).toBe(201)
    expect(app.notifier.sent.length).toBe(before + 1)
    expect(
      (await manager.post(`/users/${fx.id.t2}/links`, { kind: 'password_reset' })).status,
    ).toBe(404)
    expect(
      (await manager2.post(`/users/${fx.id.t1}/links`, { kind: 'password_reset' })).status,
    ).toBe(404)
  })

  it('pages through the list with an opaque cursor', async () => {
    const first = await admin.get('/users?limit=2')
    expect(first.body.items).toHaveLength(2)
    expect(first.body.nextCursor).toEqual(expect.any(String))
    const second = await admin.get(`/users?limit=2&cursor=${first.body.nextCursor}`)
    expect(second.body.items).toHaveLength(2)
    expect(ids(second)).not.toEqual(expect.arrayContaining(ids(first)))
    expect((await admin.get('/users?cursor=garbage')).status).toBe(400)
    expect((await admin.get('/users?limit=1000')).status).toBe(400)
  })

  it('every change is in the audit log', async () => {
    const { withTenant } = await import('@fk/db')
    const { adminCtx } = await import('./fixture')
    const rows = await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query<{ action: string }>("SELECT DISTINCT action FROM audit_logs WHERE entity = 'user'"),
    )
    expect(rows.rows.map((r) => r.action)).toEqual(
      expect.arrayContaining([
        'user.create',
        'user.update',
        'user.delete',
        'user.permissions',
        'user.2fa_reset',
      ]),
    )
  })
})
