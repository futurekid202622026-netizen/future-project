/**
 * Authorization matrix: role × branch × organization × action × resource.
 *
 * Each row names a resource that lives in branch A1 of organization A and a read
 * and a write probe on it. The expected outcome for every caller is written out
 * by hand (not derived from the code under test):
 *
 *   A  allowed (2xx)    F  refused (403: the role/permission may not)    H  invisible (404: out of scope)
 *
 * Callers, in order:
 *   admin   super admin of A           m1   manager of A1        m2   manager of A2
 *   t1      teacher of the A1 class    t2   teacher in A2        acc  accountant of A1
 *   parent  parent of the A1 child     foreign  super admin of another organization
 *
 * Every F must also be what the shared policy table (`can`) says, so the two
 * layers cannot drift apart.
 */
import { WRITE_ROLES, type Permission, type Resource, type Role } from '@fk/shared'
import sharp from 'sharp'
import type { Response } from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { can } from '../src/auth/middleware'
import { seedFixture, type Fixture } from './fixture'
import { buildApp } from './helpers'
import { actor, type Actor } from './http'

type Who = 'admin' | 'm1' | 'm2' | 't1' | 't2' | 'acc' | 'parent' | 'foreign'
const ORDER: Who[] = ['admin', 'm1', 'm2', 't1', 't2', 'acc', 'parent', 'foreign']

let app: ReturnType<typeof buildApp>
let fx: Fixture
const callers = {} as Record<Who, Actor>
const profiles = {} as Record<Who, { role: Role; permissions: Permission[] }>
const ids: Record<string, string> = {}
const today = new Date().toISOString().slice(0, 10)
const month = `${today.slice(0, 7)}-01`
const lastMonth = (() => {
  const now = new Date()
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1))
    .toISOString()
    .slice(0, 10)
})()

beforeAll(async () => {
  app = buildApp()
  const owner = process.env.TEST_MIGRATION_DATABASE_URL!
  fx = await seedFixture(app.db, owner)
  const other = await seedFixture(app.db, owner)
  const as = (id: string | undefined) => actor(app, id!)
  Object.assign(callers, {
    admin: await as(fx.id.admin),
    m1: await as(fx.id.m1),
    m2: await as(fx.id.m2),
    t1: await as(fx.id.t1),
    t2: await as(fx.id.t2),
    acc: await as(fx.id.acc1),
    foreign: await as(other.id.admin),
  })
  const { admin, m1, acc } = callers

  ids.class = (
    await admin.post('/classes', { branchId: fx.id.a1, name: 'Matrix', teacherIds: [fx.id.t1] })
  ).body.id
  ids.student = (
    await admin.post('/students', {
      branchId: fx.id.a1,
      classId: ids.class,
      name: 'Matrix child',
      dob: '2022-01-01',
      guardians: [{ name: 'Mum', phone: '01033344455', relation: 'mother' }],
      enrollment: { consent: true },
    })
  ).body.id
  await m1.post(`/students/${ids.student}/parent-account`, {})
  callers.parent = await as(app.notifier.sent.at(-1)!.userId)

  ids.evaluation = (
    await admin.put(`/evaluations/students/${ids.student}/months/${month}`, {
      criteria: [{ name: 'Language', score: 3 }],
    })
  ).body.id
  ids.subject = (await admin.post(`/lms/classes/${ids.class}/subjects`, { name: 'Arabic' })).body.id
  ids.meeting = (
    await admin.post('/meetings', {
      branchId: fx.id.a1,
      title: 'All',
      startsAt: new Date(Date.now() + 86_400_000).toISOString(),
    })
  ).body.id
  ids.route = (await admin.post('/transport/routes', { branchId: fx.id.a1, name: 'Route' })).body.id
  ids.payment = (
    await acc.post('/finance/payments', {
      studentId: ids.student,
      incomeType: 'other',
      amountMinor: 100,
    })
  ).body.id
  await m1.put(`/users/${fx.id.t1}/profile`, {
    baseSalaryMinor: 100_000,
    expectedRevision: (await m1.get(`/users/${fx.id.t1}/profile`)).body.revision,
  })
  ids.payroll = (
    await acc.post('/payroll/generate', { branchId: fx.id.a1, month: lastMonth })
  ).body.items.find((r: { userId: string }) => r.userId === fx.id.t1).id
  const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#000' } })
    .png()
    .toBuffer()
  ids.file = (
    await m1.upload(
      '/files',
      { purpose: 'student_photo', branchId: fx.id.a1! },
      { buffer: png, filename: 'p.png', contentType: 'image/png' },
    )
  ).body.id
  for (const key of Object.keys(ids)) expect(ids[key], key).toEqual(expect.any(String))

  for (const who of ORDER) {
    const me = await callers[who].get('/auth/me')
    profiles[who] = { role: me.body.role, permissions: me.body.permissions }
  }
})
afterAll(async () => {
  await app.close()
})

type Probe = {
  name: string
  /** Shared policy resource the route is guarded by (omit for role-only routes). */
  resource?: Resource
  action: 'read' | 'write'
  run: (who: Actor) => Promise<Response>
  /** Expected outcome per caller, in ORDER. */
  expect: string
}

const P = {
  get: (path: () => string) => (who: Actor) => who.get(path()),
  patch: (path: () => string, body: () => unknown) => (who: Actor) => who.patch(path(), body()),
  put: (path: () => string, body: () => unknown) => (who: Actor) => who.put(path(), body()),
  post: (path: () => string, body: () => unknown) => (who: Actor) => who.post(path(), body()),
}

//                                                        admin m1 m2 t1 t2 acc parent foreign
const PROBES: Probe[] = [
  { name: 'branch', action: 'read', run: P.get(() => `/branches/${fx.id.a1}`), expect: 'AAHAHAFH' },
  {
    name: 'branch',
    resource: 'branches',
    action: 'write',
    run: P.patch(
      () => `/branches/${fx.id.a1}`,
      () => ({ capacity: 100 }),
    ),
    expect: 'AFFFFFFH',
  },
  {
    name: 'user',
    resource: 'users',
    action: 'read',
    run: P.get(() => `/users/${fx.id.t1}`),
    expect: 'AAHFFFFH',
  },
  {
    name: 'user',
    resource: 'users',
    action: 'write',
    run: P.patch(
      () => `/users/${fx.id.t1}`,
      () => ({ name: 'User t1' }),
    ),
    expect: 'AAHFFFFH',
  },
  {
    name: 'class',
    resource: 'classes',
    action: 'read',
    run: P.get(() => `/classes/${ids.class}`),
    expect: 'AAHAHFFH',
  },
  {
    name: 'class',
    resource: 'classes',
    action: 'write',
    run: P.patch(
      () => `/classes/${ids.class}`,
      () => ({ capacity: 20 }),
    ),
    expect: 'AAHFFFFH',
  },
  {
    name: 'student',
    resource: 'students',
    action: 'read',
    run: P.get(() => `/students/${ids.student}`),
    expect: 'AAHAHFFH',
  },
  {
    name: 'student',
    resource: 'students',
    action: 'write',
    run: P.patch(
      () => `/students/${ids.student}`,
      () => ({ address: 'Same street' }),
    ),
    expect: 'AAHFFFFH',
  },
  {
    name: 'attendance',
    resource: 'attendance',
    action: 'read',
    run: P.get(() => `/attendance/roster?classId=${ids.class}`),
    expect: 'AAHAHFFH',
  },
  {
    name: 'attendance',
    resource: 'attendance',
    action: 'write',
    run: P.put(
      () => `/attendance/classes/${ids.class}/days/${today}`,
      () => ({ records: [{ studentId: ids.student, status: 'present' }] }),
    ),
    expect: 'AAHAHFFH',
  },
  {
    name: 'evaluation',
    resource: 'evaluations',
    action: 'read',
    run: P.get(() => `/evaluations/${ids.evaluation}`),
    expect: 'AAHAHFFH',
  },
  {
    name: 'evaluation',
    resource: 'evaluations',
    action: 'write',
    run: P.put(
      () => `/evaluations/students/${ids.student}/months/${month}`,
      () => ({ criteria: [{ name: 'Language', score: 3 }] }),
    ),
    expect: 'AAHAHFFH',
  },
  {
    name: 'curriculum',
    resource: 'lms',
    action: 'read',
    run: P.get(() => `/lms/subjects/${ids.subject}`),
    expect: 'AAHFFFFH',
  },
  {
    name: 'curriculum',
    resource: 'lms',
    action: 'write',
    run: P.patch(
      () => `/lms/subjects/${ids.subject}`,
      () => ({ sortOrder: 0 }),
    ),
    expect: 'AAHFFFFH',
  },
  {
    name: 'meeting',
    resource: 'meetings',
    action: 'read',
    run: P.get(() => `/meetings/${ids.meeting}`),
    expect: 'AAHAHFFH',
  },
  {
    name: 'meeting',
    resource: 'meetings',
    action: 'write',
    run: P.patch(
      () => `/meetings/${ids.meeting}`,
      () => ({ notes: '' }),
    ),
    expect: 'AAHFFFFH',
  },
  {
    name: 'transport',
    resource: 'transport',
    action: 'read',
    run: P.get(() => `/transport/routes/${ids.route}`),
    expect: 'AAHFFFFH',
  },
  {
    name: 'transport',
    resource: 'transport',
    action: 'write',
    run: P.patch(
      () => `/transport/routes/${ids.route}`,
      () => ({ notes: '' }),
    ),
    expect: 'AAHFFFFH',
  },
  {
    name: 'payment',
    resource: 'payments',
    action: 'read',
    run: P.get(() => `/finance/payments/${ids.payment}`),
    expect: 'AAHFFAFH',
  },
  {
    name: 'payment',
    resource: 'payments',
    action: 'write',
    run: P.post(
      () => '/finance/payments',
      () => ({ studentId: ids.student, incomeType: 'other', amountMinor: 1 }),
    ),
    expect: 'AAHFFAFH',
  },
  {
    name: 'payroll',
    resource: 'payroll',
    action: 'read',
    run: P.get(() => `/payroll/${ids.payroll}`),
    expect: 'AAHFFAFH',
  },
  {
    name: 'payroll',
    resource: 'payroll',
    action: 'write',
    run: P.patch(
      () => `/payroll/${ids.payroll}`,
      () => ({ notes: 'checked' }),
    ),
    expect: 'AAHFFAFH',
  },
  { name: 'file', action: 'read', run: P.get(() => `/files/${ids.file}`), expect: 'AAHHHHFH' },
  { name: 'audit log', action: 'read', run: P.get(() => '/audit?limit=1'), expect: 'AAAFFFFA' },
  {
    name: 'parent portal',
    action: 'read',
    run: P.get(() => `/portal/children/${ids.student}`),
    expect: 'FFFFFFAF',
  },
]

const outcome = (status: number) =>
  status >= 200 && status < 300 ? 'A' : status === 403 ? 'F' : status === 404 ? 'H' : `?${status}`

describe('authorization matrix', () => {
  for (const probe of PROBES) {
    it(`${probe.name} — ${probe.action}`, async () => {
      const actual: string[] = []
      for (const who of ORDER) {
        const res = await probe.run(callers[who])
        actual.push(outcome(res.status))
      }
      const table = ORDER.map((who, index) => `${who}=${actual[index]}`).join(' ')
      expect(actual.join(''), table).toBe(probe.expect)
    })
  }

  it('every refusal (403) on a guarded resource is exactly what the shared policy table says', () => {
    for (const probe of PROBES.filter((p) => p.resource)) {
      ORDER.forEach((who, index) => {
        const allowedByPolicy = can(
          { user: { role: profiles[who].role } as never, permissions: profiles[who].permissions },
          probe.resource!,
          probe.action,
        )
        const refused = probe.expect[index] === 'F'
        expect(refused, `${probe.name}/${probe.action}/${who}`).toBe(!allowedByPolicy)
      })
    }
  })

  it('the write table names exactly the roles that may write each resource', () => {
    expect(WRITE_ROLES.payments).toEqual(['super_admin', 'branch_manager', 'accountant'])
    expect(WRITE_ROLES.branches).toEqual(['super_admin'])
    expect(WRITE_ROLES.students).not.toContain('teacher')
    expect(WRITE_ROLES.attendance).toContain('teacher')
  })
})
