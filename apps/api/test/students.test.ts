import { loadTenantContext, withTenant } from '@fk/db'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { adminCtx, seedFixture, type Fixture } from './fixture'
import { buildApp } from './helpers'
import { actor, type Actor } from './http'

let app: ReturnType<typeof buildApp>
let fx: Fixture
let other: Fixture
let admin: Actor
let manager: Actor
let manager2: Actor
let teacher: Actor
let accountant: Actor
let foreignAdmin: Actor
let kg1: string
let kg2: string

const tag = Math.random().toString(36).slice(2, 8)
let phoneCounter = 0
/** Valid, unique Egyptian mobile numbers for this run. */
const phone = () =>
  `010${String(Math.floor(Math.random() * 9_000_000) + 1_000_000)}${phoneCounter++ % 10}`

function application(overrides: Record<string, unknown> = {}) {
  return {
    branchId: fx.id.a1,
    classId: kg1,
    name: `يوسف ${tag}`,
    dob: '2022-03-10',
    gender: 'boy',
    address: '12 شارع النيل',
    guardians: [
      {
        name: 'محمد أحمد',
        phone: phone(),
        relation: 'father',
        nationalId: '29001011234567',
        job: 'Engineer',
        isPrimary: true,
      },
      { name: 'منى السيد', phone: phone(), relation: 'mother' },
    ],
    health: { diseases: 'Asthma', allergies: 'Peanuts', notes: 'Inhaler in bag' },
    enrollment: {
      consent: true,
      feeCycle: 'monthly',
      shift: 'morning',
      monthlyFeeMinor: 150000,
      annualFeeMinor: 1500000,
      deliveryMethod: 'guardian',
      receivedUniform: true,
    },
    pickups: [{ name: 'Uncle Samy', relation: 'uncle' }],
    ...overrides,
  }
}

beforeAll(async () => {
  app = buildApp()
  const owner = process.env.TEST_MIGRATION_DATABASE_URL!
  fx = await seedFixture(app.db, owner)
  other = await seedFixture(app.db, owner)
  admin = await actor(app, fx.id.admin!)
  manager = await actor(app, fx.id.m1!)
  manager2 = await actor(app, fx.id.m2!)
  teacher = await actor(app, fx.id.t1!)
  accountant = await actor(app, fx.id.acc1!)
  foreignAdmin = await actor(app, other.id.admin!)
  kg1 = (await admin.post('/classes', { branchId: fx.id.a1, name: 'KG1', teacherIds: [fx.id.t1] }))
    .body.id
  kg2 = (await admin.post('/classes', { branchId: fx.id.a1, name: 'KG2' })).body.id
})
afterAll(async () => {
  await app.close()
})

describe('registering a child', () => {
  it('stores the whole application and keeps sensitive fields encrypted at rest', async () => {
    const res = await manager.post('/students', application())
    expect(res.status).toBe(201)
    const student = res.body
    expect(student).toMatchObject({
      name: `يوسف ${tag}`,
      dob: '2022-03-10',
      status: 'active',
      className: 'KG1',
      branchName: 'Branch One',
    })
    expect(student.guardians).toHaveLength(2)
    expect(student.guardians[0]).toMatchObject({
      relation: 'father',
      isPrimary: true,
      hasNationalId: true,
    })
    expect(student.health).toEqual({
      diseases: 'Asthma',
      allergies: 'Peanuts',
      notes: 'Inhaler in bag',
    })
    expect(student.enrollment).toMatchObject({ monthlyFeeMinor: 150000, shift: 'morning' })
    expect(student.enrollment.consentAt).toBeTruthy()
    expect(student.pickups).toHaveLength(1)
    expect(JSON.stringify(student)).not.toContain('29001011234567') // never returned by default

    const raw = await withTenant(app.db, adminCtx(fx.org), async (tx) => ({
      health: (
        await tx.query<{ diseases_encrypted: string }>(
          'SELECT diseases_encrypted FROM student_health WHERE student_id = $1',
          [student.id],
        )
      ).rows[0],
      identity: (
        await tx.query<{ national_id_encrypted: string }>(
          'SELECT national_id_encrypted FROM guardian_identity WHERE guardian_id = $1',
          [student.guardians[0].id],
        )
      ).rows[0],
    }))
    expect(raw.health!.diseases_encrypted).toMatch(/^v1:/)
    expect(raw.health!.diseases_encrypted).not.toContain('Asthma')
    expect(raw.identity!.national_id_encrypted).toMatch(/^v1:/)
    expect(raw.identity!.national_id_encrypted).not.toContain('29001011234567')
  })

  it('requires the guardian details and the consent', async () => {
    expect((await manager.post('/students', application({ guardians: [] }))).status).toBe(400)
    const noConsent = application()
    ;(noConsent.enrollment as { consent: boolean }).consent = false
    expect((await manager.post('/students', noConsent)).status).toBe(400)
    expect((await manager.post('/students', application({ dob: '2031-01-01' }))).status).toBe(400)
    expect((await manager.post('/students', application({ dob: '1990-01-01' }))).status).toBe(400)
    expect(
      (
        await manager.post(
          '/students',
          application({ name: ' ', guardians: application().guardians }),
        )
      ).status,
    ).toBe(400)
    expect((await manager.post('/students', application({ status: 'withdrawn' }))).status).toBe(400) // unknown field
  })

  it('siblings share one guardian record', async () => {
    const shared = phone()
    const first = await manager.post(
      '/students',
      application({
        name: `Sibling A ${tag}`,
        guardians: [{ name: 'Father', phone: shared, relation: 'father' }],
      }),
    )
    const second = await manager.post(
      '/students',
      application({
        name: `Sibling B ${tag}`,
        guardians: [{ name: 'Father', phone: shared, relation: 'father' }],
      }),
    )
    expect(first.status).toBe(201)
    expect(second.status).toBe(201)
    expect(second.body.guardians[0].id).toBe(first.body.guardians[0].id)
  })

  it('only managers and super admins register children, and only in their own branches', async () => {
    expect((await teacher.post('/students', application())).status).toBe(403)
    expect((await accountant.post('/students', application())).status).toBe(403)
    expect(
      (await manager.post('/students', application({ branchId: fx.id.a2, classId: null }))).status,
    ).toBe(400)
    expect(
      (
        await manager.post(
          '/students',
          application({ classId: '00000000-0000-7000-8000-000000000000' }),
        )
      ).status,
    ).toBe(400)
    expect((await manager2.post('/students', application({ classId: kg1 }))).status).toBe(400) // another branch's class
  })

  it('a family registered in another branch is not silently attached', async () => {
    const number = phone()
    const a2 = await admin.post('/students', {
      ...application({ branchId: fx.id.a2, classId: null, name: `Far ${tag}` }),
      guardians: [{ name: 'Far Father', phone: number, relation: 'father' }],
    })
    expect(a2.status).toBe(201)
    const clash = await manager.post(
      '/students',
      application({ guardians: [{ name: 'Same Person', phone: number, relation: 'father' }] }),
    )
    expect(clash.status).toBe(409)
    expect(clash.body.error.message).toMatch(/another branch/i)
    // the failed registration left nothing behind
    expect(
      (await admin.get(`/students?branchId=${fx.id.a1}&q=${encodeURIComponent('Same Person')}`))
        .body.items,
    ).toHaveLength(0)
  })
})

describe('who sees which part of a child’s file', () => {
  let studentId: string
  let guardianId: string
  beforeAll(async () => {
    const created = await manager.post('/students', application({ name: `Layla ${tag}` }))
    studentId = created.body.id
    guardianId = created.body.guardians[0].id
  })

  it('the class teacher reads the child, the guardians and the health notes, but not fees or identity', async () => {
    const res = await teacher.get(`/students/${studentId}`)
    expect(res.status).toBe(200)
    expect(res.body.health.allergies).toBe('Peanuts')
    expect(res.body.guardians.length).toBeGreaterThan(0)
    expect(res.body.enrollment).toBeNull()
    expect(res.body.guardians[0].hasNationalId).toBe(false)
    expect(JSON.stringify(res.body)).not.toContain('29001011234567')
    expect(
      (await teacher.get(`/students/${studentId}/guardians/${guardianId}/national-id`)).status,
    ).toBe(403)
  })

  it('a teacher sees only the children of their own classes (finding H1 family)', async () => {
    const elsewhere = await manager.post(
      '/students',
      application({ classId: kg2, name: `Other class ${tag}` }),
    )
    expect((await teacher.get(`/students/${elsewhere.body.id}`)).status).toBe(404)
    const list = await teacher.get('/students?limit=100')
    const ids = list.body.items.map((s: { id: string }) => s.id)
    expect(ids).toContain(studentId)
    expect(ids).not.toContain(elsewhere.body.id)
    expect((await teacher.patch(`/students/${studentId}`, { name: 'x' })).status).toBe(403)
  })

  it('another branch’s manager and another organization see nothing', async () => {
    expect((await manager2.get(`/students/${studentId}`)).status).toBe(404)
    expect((await manager2.patch(`/students/${studentId}`, { name: 'Pwned' })).status).toBe(404)
    expect((await foreignAdmin.get(`/students/${studentId}`)).status).toBe(404)
    expect(
      (await manager2.get('/students?limit=100')).body.items.map((s: { id: string }) => s.id),
    ).not.toContain(studentId)
  })

  it('revealing an identity number is allowed for the manager and always audited', async () => {
    const res = await manager.get(`/students/${studentId}/guardians/${guardianId}/national-id`)
    expect(res.status).toBe(200)
    expect(res.body.nationalId).toBe('29001011234567')
    expect(res.headers['cache-control']).toBe('no-store')
    const logged = await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query('SELECT 1 FROM audit_logs WHERE action = $1 AND entity_id = $2', [
        'guardian.national_id_view',
        studentId,
      ]),
    )
    expect(logged.rowCount).toBe(1)
    expect(
      (await manager2.get(`/students/${studentId}/guardians/${guardianId}/national-id`)).status,
    ).toBe(404)
  })

  it('the audit log never contains health data or identity numbers', async () => {
    const rows = await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query<{ blob: string }>(
        `SELECT (coalesce(before_data::text, '') || coalesce(after_data::text, '')) AS blob FROM audit_logs WHERE entity = 'student'`,
      ),
    )
    const all = rows.rows.map((r) => r.blob).join(' ')
    expect(all).not.toContain('Peanuts')
    expect(all).not.toContain('29001011234567')
  })
})

describe('changing a child’s file', () => {
  let studentId: string
  beforeAll(async () => {
    studentId = (await manager.post('/students', application({ name: `Omar ${tag}` }))).body.id
  })

  it('updates basic details with an explicit list of fields (no mass assignment)', async () => {
    const res = await manager.patch(`/students/${studentId}`, {
      address: 'New street',
      classId: kg2,
    })
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ address: 'New street', className: 'KG2' })
    for (const field of [
      { status: 'withdrawn' },
      { organizationId: other.org },
      { createdBy: fx.id.admin },
    ]) {
      expect(
        (await manager.patch(`/students/${studentId}`, field)).status,
        JSON.stringify(field),
      ).toBe(400)
    }
    expect((await manager.patch(`/students/${studentId}`, {})).status).toBe(400)
    expect((await manager.patch(`/students/${studentId}`, { classId: 'nope' })).status).toBe(400)
  })

  it('only a super admin moves a child to another branch, and the class is cleared', async () => {
    expect((await manager.patch(`/students/${studentId}`, { branchId: fx.id.a2 })).status).toBe(400)
    const moved = await admin.patch(`/students/${studentId}`, { branchId: fx.id.a2 })
    expect(moved.status).toBe(200)
    expect(moved.body).toMatchObject({ branchId: fx.id.a2, classId: null })
    await admin.patch(`/students/${studentId}`, { branchId: fx.id.a1, classId: kg1 })
  })

  it('replaces health notes and fees; consent can only ever be added', async () => {
    const h = await manager.put(`/students/${studentId}/health`, {
      diseases: '',
      allergies: 'Eggs',
      notes: '',
      expectedRevision: (await manager.get(`/students/${studentId}/health`)).body.revision,
    })
    expect(h.body.health).toEqual({ diseases: '', allergies: 'Eggs', notes: '' })
    const e = await manager.put(`/students/${studentId}/enrollment`, {
      consent: false,
      feeCycle: 'annual',
      monthlyFeeMinor: 0,
      annualFeeMinor: 2000000,
    })
    expect(e.body.enrollment).toMatchObject({ feeCycle: 'annual', annualFeeMinor: 2000000 })
    expect(e.body.enrollment.consentAt).toBeTruthy() // not withdrawn by a later save
  })

  it('withdrawing records the date and can be undone; the list can filter by status', async () => {
    const out = await manager.post(`/students/${studentId}/status`, {
      status: 'withdrawn',
      reason: 'moved',
    })
    expect(out.body.status).toBe('withdrawn')
    expect(out.body.withdrawnOn).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    const filtered = await manager.get('/students?status=withdrawn&limit=100')
    expect(filtered.body.items.map((s: { id: string }) => s.id)).toContain(studentId)
    const back = await manager.post(`/students/${studentId}/status`, { status: 'active' })
    expect(back.body).toMatchObject({ status: 'active', withdrawnOn: null })
  })

  it('manages pickups and guardians; an ended link is kept as history', async () => {
    const added = await manager.post(`/students/${studentId}/pickups`, {
      name: 'Neighbour',
      relation: 'friend',
    })
    expect(added.body.pickups.map((p: { name: string }) => p.name)).toContain('Neighbour')
    const pickupId = added.body.pickups.find((p: { name: string }) => p.name === 'Neighbour').id
    const removed = await manager.delete(`/students/${studentId}/pickups/${pickupId}`)
    expect(removed.body.pickups.map((p: { name: string }) => p.name)).not.toContain('Neighbour')

    const mother = (await manager.get(`/students/${studentId}`)).body.guardians.find(
      (g: { relation: string }) => g.relation === 'mother',
    )
    const promoted = await manager.patch(`/students/${studentId}/guardians/${mother.id}`, {
      isPrimary: true,
    })
    expect(promoted.body.guardians[0].id).toBe(mother.id)
    expect(promoted.body.guardians.filter((g: { isPrimary: boolean }) => g.isPrimary)).toHaveLength(
      1,
    )

    const ended = await manager.delete(`/students/${studentId}/guardians/${mother.id}`)
    expect(ended.body.guardians.map((g: { id: string }) => g.id)).not.toContain(mother.id)
    // the remaining guardian became primary so the child always has one
    expect(ended.body.guardians.filter((g: { isPrimary: boolean }) => g.isPrimary)).toHaveLength(1)
    const history = await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query(
        'SELECT 1 FROM student_guardians WHERE student_id = $1 AND NOT active AND ended_at IS NOT NULL',
        [studentId],
      ),
    )
    expect(history.rowCount).toBe(1)
  })

  it('a guardian’s phone number is their identity and cannot be edited', async () => {
    const g = (await manager.get(`/students/${studentId}`)).body.guardians[0]
    expect(
      (
        await manager.patch(`/students/${studentId}/guardians/${g.id}/details`, {
          phone: '01099999999',
        })
      ).status,
    ).toBe(400)
    const ok = await manager.patch(`/students/${studentId}/guardians/${g.id}/details`, {
      job: 'Doctor',
      nationalId: '29512011234567',
    })
    expect(ok.status).toBe(200)
    expect(ok.body.guardians.find((x: { id: string }) => x.id === g.id).job).toBe('Doctor')
  })
})

describe('the parent’s portal account', () => {
  it('is created from a guardian, activated by a one-time link, and ends with the guardian link (finding M5)', async () => {
    const created = await manager.post('/students', application({ name: `Portal ${tag}` }))
    const studentId = created.body.id
    expect((await manager.get(`/students/${studentId}/parent-account`)).body).toMatchObject({
      linked: false,
      activated: false,
    })
    const before = app.notifier.sent.length
    const made = await manager.post(`/students/${studentId}/parent-account`, {})
    expect(made.status).toBe(201)
    expect(app.notifier.sent.length).toBe(before + 1)
    const userId = app.notifier.sent.at(-1)!.userId
    expect((await manager.post(`/students/${studentId}/parent-account`, {})).status).toBe(200) // idempotent
    expect((await manager.get(`/students/${studentId}/parent-account`)).body.linked).toBe(true)

    const ctx = (await loadTenantContext(app.db, userId))!
    expect(ctx.user.role).toBe('parent')
    expect(ctx.context.studentIds).toEqual([studentId])

    const guardianId = created.body.guardians[0].id
    await manager.delete(`/students/${studentId}/guardians/${guardianId}`)
    const after = (await loadTenantContext(app.db, userId))!
    expect(after.context.studentIds).toEqual([])
  })
})

describe('finding and paging', () => {
  it('searches names regardless of Arabic spelling variants and by guardian phone', async () => {
    const number = phone()
    await manager.post(
      '/students',
      application({
        name: 'أُسَامَة إبراهيم',
        guardians: [{ name: 'إبراهيم', phone: number, relation: 'father' }],
      }),
    )
    const byName = await manager.get(`/students?q=${encodeURIComponent('اسامه ابراهيم')}`)
    expect(byName.body.items.map((s: { name: string }) => s.name)).toContain('أُسَامَة إبراهيم')
    const byPhone = await manager.get(`/students?q=${encodeURIComponent(number.slice(-8))}`)
    expect(byPhone.body.items.map((s: { name: string }) => s.name)).toContain('أُسَامَة إبراهيم')
  })

  it('pages with an opaque cursor and rejects bad paging input', async () => {
    const first = await manager.get('/students?limit=2')
    expect(first.body.items).toHaveLength(2)
    expect(first.body.nextCursor).toEqual(expect.any(String))
    const second = await manager.get(`/students?limit=2&cursor=${first.body.nextCursor}`)
    expect(second.body.items.map((s: { id: string }) => s.id)).not.toEqual(
      expect.arrayContaining(first.body.items.map((s: { id: string }) => s.id)),
    )
    expect((await manager.get('/students?cursor=bad')).status).toBe(400)
    expect((await manager.get('/students?limit=0')).status).toBe(400)
    expect((await manager.get('/students?branchId=nope')).status).toBe(400)
    expect((await manager.get('/students/not-a-uuid')).status).toBe(400)
  })
})
