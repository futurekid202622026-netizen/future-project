import { createHash, randomUUID } from 'node:crypto'
import { withTenant, type TenantTx } from '@fk/db'
import request from 'supertest'
import sharp from 'sharp'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import * as audit from '../src/auth/audit'
import { adminCtx, seedFixture, type Fixture } from './fixture'
import { buildApp } from './helpers'
import { actor, type Actor } from './http'

let app: ReturnType<typeof buildApp>
let fx: Fixture
let other: Fixture
let admin: Actor
let foreign: Actor
let manager: Actor
let manager2: Actor
let teacher: Actor
let teacher2: Actor
let accountant: Actor
let customWrite: Actor
let customRead: Actor
let customManual: Actor
let branchWriter: Actor
let classId: string
let farClassId: string
let siblingClassId: string

type Issued = { studentId: string; card: { id: string; issuedAt: string }; token: string }

beforeAll(async () => {
  app = buildApp()
  fx = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  other = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  admin = await actor(app, fx.id.admin!)
  foreign = await actor(app, other.id.admin!)
  manager = await actor(app, fx.id.m1!)
  manager2 = await actor(app, fx.id.m2!)
  teacher = await actor(app, fx.id.t1!)
  teacher2 = await actor(app, fx.id.t2!)
  accountant = await actor(app, fx.id.acc1!)
  for (const [name, branchId, teacherId] of [
    ['Scanned class', fx.id.a1, fx.id.t1],
    ['Other branch class', fx.id.a2, fx.id.t2],
    ['Other class same branch', fx.id.a1, null],
  ] as const) {
    const cls = await admin.post('/classes', {
      name,
      branchId,
      teacherIds: teacherId ? [teacherId] : [],
    })
    expect(cls.status).toBe(201)
    if (teacherId === fx.id.t1) classId = cls.body.id
    else if (teacherId === fx.id.t2) farClassId = cls.body.id
    else siblingClassId = cls.body.id
  }
  for (const [scopeMode, write] of [
    ['classes', true],
    ['classes', false],
    ['branches', true],
  ] as const) {
    const role = await admin.post('/roles', {
      name: `Attendance scanner ${randomUUID()}`,
      permissions: [
        'dashboard',
        'classes',
        'classes.read',
        'attendance',
        ...(write ? ['attendance.scan'] : ['attendance.read']),
      ],
      scopeMode,
      requireMfa: false,
      status: 'active',
    })
    expect(role.status, JSON.stringify(role.body)).toBe(201)
    const user = await admin.post('/users', {
      name: `Scanner ${scopeMode} ${write}`,
      email: `${randomUUID()}@fk.test`,
      role: 'custom_staff',
      customRoleId: role.body.id,
      branchIds: [fx.id.a1],
      classIds: scopeMode === 'classes' ? [classId] : [],
    })
    expect(user.status, JSON.stringify(user.body)).toBe(201)
    const caller = await actor(app, user.body.id)
    if (scopeMode === 'branches') branchWriter = caller
    else if (write) customWrite = caller
    else customRead = caller
  }
  const manualRole = await admin.post('/roles', {
    name: `Attendance recorder ${randomUUID()}`,
    permissions: [
      'dashboard',
      'classes',
      'classes.read',
      'attendance',
      'attendance.read',
      'attendance.write',
      'attendance.export',
      'reports',
      'reports.read',
    ],
    scopeMode: 'classes',
    requireMfa: false,
    status: 'active',
  })
  expect(manualRole.status, JSON.stringify(manualRole.body)).toBe(201)
  const manualUser = await admin.post('/users', {
    name: 'Attendance recorder without child profiles',
    email: `${randomUUID()}@fk.test`,
    role: 'custom_staff',
    customRoleId: manualRole.body.id,
    branchIds: [fx.id.a1],
    classIds: [classId],
  })
  expect(manualUser.status).toBe(201)
  customManual = await actor(app, manualUser.body.id)
})

afterEach(() => vi.restoreAllMocks())
afterAll(async () => app.close())

async function student(cls = classId, branch = fx.id.a1!, fixture = fx) {
  return withTenant(app.db, adminCtx(fixture.org), async (tx) => {
    const created = await tx.query<{ id: string }>(
      `INSERT INTO students (organization_id, branch_id, class_id, name, dob, address)
        VALUES ($1, $2, $3, 'Attendance card child', '2022-01-01', 'Private address') RETURNING id`,
      [fixture.org, branch, cls],
    )
    return created.rows[0]!.id
  })
}

async function issue(
  studentId: string,
  by = manager,
  expectedCardId: string | null = null,
): Promise<Issued> {
  const response = await by.post(`/attendance/cards/students/${studentId}`, { expectedCardId })
  expect(response.status, JSON.stringify(response.body)).toBe(201)
  return response.body
}

const scan = (card: Issued, by = teacher, extra: Record<string, unknown> = {}) =>
  by.post('/attendance/scan', { token: card.token, source: 'qr', ...extra })

async function today() {
  return withTenant(
    app.db,
    adminCtx(fx.org),
    async (tx) =>
      (
        await tx.query<{ date: string }>(
          `SELECT (now() AT TIME ZONE (SELECT timezone FROM organizations WHERE id = $1))::date AS date`,
          [fx.org],
        )
      ).rows[0]!.date,
  )
}

async function pauseMutation(mutate: (tx: TenantTx) => Promise<unknown>) {
  let markHeld!: () => void
  let release!: () => void
  const held = new Promise<void>((resolve) => {
    markHeld = resolve
  })
  const barrier = new Promise<void>((resolve) => {
    release = resolve
  })
  const transaction = withTenant(app.db, adminCtx(fx.org), async (tx) => {
    await mutate(tx)
    markHeld()
    await barrier
  })
  await Promise.race([held, transaction])
  return { release, transaction }
}

async function waitsForAttendanceLock(kind: 'card' | 'class', id: string) {
  for (let attempt = 0; attempt < 40; attempt++) {
    const probe = await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query<{ waiting: boolean }>(
        `WITH key AS (SELECT hashtextextended($1, 0) AS value)
         SELECT EXISTS (SELECT 1 FROM pg_locks, key
           WHERE locktype = 'advisory' AND NOT granted AND objsubid = 1
             AND classid = ((key.value >> 32) & 4294967295)::oid
             AND objid = (key.value & 4294967295)::oid) AS waiting`,
        [`attendance-${kind}:${id}`],
      ),
    )
    if (probe.rows[0]!.waiting) return true
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  return false
}

async function arrivalCount(studentId: string) {
  return withTenant(
    app.db,
    adminCtx(fx.org),
    async (tx) =>
      (
        await tx.query<{ count: number }>(
          'SELECT count(*)::int AS count FROM student_attendance WHERE student_id = $1',
          [studentId],
        )
      ).rows[0]!.count,
  )
}

describe('authenticated attendance cards and check-in scans', () => {
  it('issues one-time plaintext, stores only its hash, rotates with a stale-state guard and revokes idempotently', async () => {
    const id = await student()
    const initial = await manager.get(`/attendance/cards/students/${id}`)
    expect(initial.status).toBe(200)
    expect(initial.body).toEqual({
      studentId: id,
      studentName: 'Attendance card child',
      branchId: fx.id.a1,
      branchName: 'Branch One',
      classId,
      className: 'Scanned class',
      educationStageName: null,
      photoAvailable: false,
      card: null,
    })
    const first = await issue(id)
    expect(first.token).toMatch(/^fk-attendance:v1:[A-Za-z0-9_-]{43}$/)
    expect((await manager.get(`/attendance/cards/students/${id}`)).body).toEqual({
      ...initial.body,
      card: first.card,
    })
    const stored = await withTenant(
      app.db,
      adminCtx(fx.org),
      async (tx) =>
        (
          await tx.query('SELECT token_hash FROM student_attendance_cards WHERE id = $1', [
            first.card.id,
          ])
        ).rows[0],
    )
    expect(stored!.token_hash).toBe(createHash('sha256').update(first.token).digest('hex'))
    expect(
      (await manager.post(`/attendance/cards/students/${id}`, { expectedCardId: null })).status,
    ).toBe(409)
    const second = await issue(id, manager, first.card.id)
    expect(second.card.id).not.toBe(first.card.id)
    expect((await scan(first)).status).toBe(404)
    expect((await scan(second)).status).toBe(200)
    for (let i = 0; i < 2; i++)
      expect((await manager.post(`/attendance/cards/${second.card.id}/revoke`)).status).toBe(204)
    expect((await scan(second)).status).toBe(404)
    const events = await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query(
        'SELECT action, before_data, after_data FROM audit_logs WHERE entity_id = $1 ORDER BY at',
        [id],
      ),
    )
    expect(events.rows.map((row) => row.action)).toEqual([
      'attendance.card_issue',
      'attendance.card_issue',
      'attendance.scan',
      'attendance.card_revoke',
    ])
    expect(JSON.stringify(events.rows)).not.toContain(first.token)
    expect(JSON.stringify(events.rows)).not.toContain(second.token)
    expect(JSON.stringify(events.rows)).not.toContain(stored!.token_hash)
    expect(initial.headers['cache-control']).toBe('private, no-store')
  })

  it('reserves issuance for administrators and scoped branch managers, even when other roles can scan', async () => {
    const id = await student()
    const card = await issue(id)
    for (const caller of [teacher, customWrite, customRead, accountant]) {
      expect((await caller.get(`/attendance/cards/students/${id}`)).status).toBe(403)
      expect(
        (await caller.post(`/attendance/cards/students/${id}`, { expectedCardId: card.card.id }))
          .status,
      ).toBe(403)
      expect((await caller.post(`/attendance/cards/${card.card.id}/revoke`)).status).toBe(403)
    }
    for (const caller of [manager2, foreign]) {
      expect((await caller.get(`/attendance/cards/students/${id}`)).status).toBe(404)
      expect(
        (await caller.post(`/attendance/cards/students/${id}`, { expectedCardId: card.card.id }))
          .status,
      ).toBe(404)
      expect((await caller.post(`/attendance/cards/${card.card.id}/revoke`)).status).toBe(404)
    }
    expect((await manager.post(`/attendance/cards/students/${id}`)).status).toBe(400)
    expect(
      (await accountant.post('/attendance/scan', { token: card.token, source: 'qr' })).status,
    ).toBe(403)
  })

  it('pages a minimal card directory including inactive and unassigned children without exposing student profiles', async () => {
    const tag = randomUUID()
    const archivedClass = await admin.post('/classes', {
      branchId: fx.id.a1,
      name: 'Card directory archived class',
    })
    expect(archivedClass.status).toBe(201)
    const cards: Issued[] = []
    for (const state of ['active', 'inactive', 'unassigned', 'archived', 'deleted'] as const) {
      const id = await student(state === 'archived' ? archivedClass.body.id : classId)
      cards.push(await issue(id))
      await withTenant(app.db, adminCtx(fx.org), (tx) =>
        tx.query(
          `UPDATE students SET name = $2,
             status = CASE WHEN $3 = 'inactive' THEN 'inactive' ELSE 'active' END,
             class_id = CASE WHEN $3 = 'unassigned' THEN NULL ELSE class_id END,
             deleted_at = CASE WHEN $3 = 'deleted' THEN now() ELSE NULL END
           WHERE id = $1`,
          [id, `إدارة كروت ${tag} ${state}`, state],
        ),
      )
    }
    await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query("UPDATE classes SET status = 'inactive', deleted_at = now() WHERE id = $1", [
        archivedClass.body.id,
      ]),
    )
    const query = `q=${encodeURIComponent(`اداره كروت ${tag}`)}&branchId=${fx.id.a1}&limit=2`
    const first = await manager.get(`/attendance/cards?${query}`)
    expect(first.status, JSON.stringify(first.body)).toBe(200)
    expect(first.headers['cache-control']).toBe('private, no-store')
    expect(first.body.items).toHaveLength(2)
    expect(first.body.nextCursor).toEqual(expect.any(String))
    const second = await manager.get(
      `/attendance/cards?${query}&cursor=${encodeURIComponent(first.body.nextCursor)}`,
    )
    expect(second.status).toBe(200)
    expect(second.body.items).toHaveLength(2)
    expect(second.body.nextCursor).toBeNull()
    const rows = [...first.body.items, ...second.body.items] as {
      studentId: string
      studentName: string
      studentStatus: string
      classId: string | null
      classStatus: string | null
      card: { id: string; issuedAt: string }
    }[]
    expect(rows.map((row) => row.studentId).sort()).toEqual(
      cards
        .slice(0, 4)
        .map((card) => card.studentId)
        .sort(),
    )
    expect(rows.find((row) => row.studentName.endsWith('inactive'))?.studentStatus).toBe('inactive')
    expect(rows.find((row) => row.studentName.endsWith('unassigned'))?.classId).toBeNull()
    expect(rows.find((row) => row.studentName.endsWith('archived'))?.classStatus).toBe('inactive')
    for (const row of rows) {
      expect(Object.keys(row).sort()).toEqual(
        [
          'studentId',
          'studentName',
          'studentStatus',
          'branchId',
          'branchName',
          'classId',
          'className',
          'classStatus',
          'educationStageName',
          'card',
        ].sort(),
      )
      const metadata = await manager.get(`/attendance/cards/students/${row.studentId}`)
      expect(metadata.status, JSON.stringify(metadata.body)).toBe(200)
      expect(metadata.body.card.id).toBe(row.card.id)
    }
    const contents = JSON.stringify(rows)
    expect(contents).not.toContain('Private address')
    expect(contents).not.toContain('2022-01-01')
    for (const card of cards) expect(contents).not.toContain(card.token)
    const classFiltered = await manager.get(`/attendance/cards?${query}&classId=${classId}`)
    expect(classFiltered.body.items).toHaveLength(2)
    expect(classFiltered.body.nextCursor).toBeNull()
    for (const caller of [manager2, foreign])
      expect((await caller.get(`/attendance/cards?${query}`)).body.items).toEqual([])
    expect(
      (await manager.get(`/attendance/cards?branchId=${fx.id.a2}&q=${tag}`)).body.items,
    ).toEqual([])
    for (const caller of [teacher, customWrite, customRead, accountant])
      expect((await caller.get('/attendance/cards')).status).toBe(403)
    for (const invalid of ['limit=101', 'cursor=invalid', 'q=', 'studentId=not-supported'])
      expect((await manager.get(`/attendance/cards?${invalid}`)).status).toBe(400)
    expect((await manager.get('/attendance/cards?q=%25')).body.items).toEqual([])
  })

  it('provides current ID card labels and attached clean photo bytes only to scoped managers', async () => {
    const stage = await admin.post('/education-stages', { name: `Card KG2 ${randomUUID()}` })
    expect(stage.status, JSON.stringify(stage.body)).toBe(201)
    const classroom = await admin.post('/classes', {
      branchId: fx.id.a1,
      name: 'ID card classroom',
      stageId: stage.body.id,
    })
    expect(classroom.status, JSON.stringify(classroom.body)).toBe(201)
    const id = await student(classroom.body.id)
    const endpoint = `/attendance/cards/students/${id}`
    const image = await sharp({
      create: { width: 80, height: 100, channels: 3, background: '#5a8bc9' },
    })
      .png()
      .toBuffer()
    const upload = await manager.upload(
      '/files',
      { purpose: 'student_photo', branchId: fx.id.a1! },
      { buffer: image, filename: 'child.png', contentType: 'image/png' },
    )
    expect(upload.status, JSON.stringify(upload.body)).toBe(202)
    await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query('UPDATE students SET photo_file_id = $2 WHERE id = $1', [id, upload.body.id]),
    )
    expect((await manager.get(endpoint)).body.photoAvailable).toBe(false)
    expect((await manager.get(`${endpoint}/photo`)).status).toBe(404)
    await app.runScans()
    const card = await issue(id)
    const metadata = await manager.get(endpoint)
    expect(metadata.status).toBe(200)
    expect(metadata.body).toEqual({
      studentId: id,
      studentName: 'Attendance card child',
      branchId: fx.id.a1,
      branchName: 'Branch One',
      classId: classroom.body.id,
      className: 'ID card classroom',
      educationStageName: stage.body.name,
      photoAvailable: true,
      card: card.card,
    })
    expect(JSON.stringify(metadata.body)).not.toMatch(
      /Private address|2022-01-01|photoFileId|storageKey/,
    )
    expect(JSON.stringify(metadata.body)).not.toContain(card.token)
    const directory = await manager.get(`/attendance/cards?classId=${classroom.body.id}`)
    expect(directory.body.items[0]).toMatchObject({
      studentId: id,
      branchId: fx.id.a1,
      branchName: 'Branch One',
      educationStageName: stage.body.name,
    })
    const photo = await manager.get(`${endpoint}/photo`)
    expect(photo.status, JSON.stringify(photo.body)).toBe(200)
    expect(photo.headers['content-type']).toBe('image/png')
    expect(photo.headers['cache-control']).toBe('private, no-store')
    expect(photo.headers['x-content-type-options']).toBe('nosniff')
    expect(Buffer.from(photo.body).subarray(1, 4).toString()).toBe('PNG')
    vi.spyOn(app.services.storage, 'get').mockRejectedValueOnce(new Error('Missing stored object'))
    expect((await manager.get(`${endpoint}/photo`)).status).toBe(404)
    const arrival = await scan(card, manager)
    expect(arrival.status).toBe(200)
    for (const field of ['photoAvailable', 'branchName', 'educationStageName', 'photoFileId'])
      expect(arrival.body).not.toHaveProperty(field)
    for (const caller of [teacher, customWrite, customRead, accountant]) {
      expect((await caller.get(endpoint)).status).toBe(403)
      expect((await caller.get(`${endpoint}/photo`)).status).toBe(403)
    }
    for (const caller of [manager2, foreign]) {
      expect((await caller.get(endpoint)).status).toBe(404)
      expect((await caller.get(`${endpoint}/photo`)).status).toBe(404)
    }
    expect((await request(app.app).get(`/api${endpoint}/photo`)).status).toBe(401)
    const moved = await admin.patch(`/students/${id}`, {
      branchId: fx.id.a2,
      classId: farClassId,
    })
    expect(moved.status, JSON.stringify(moved.body)).toBe(200)
    expect((await manager.get(endpoint)).status).toBe(404)
    expect((await manager.get(`${endpoint}/photo`)).status).toBe(404)
    expect((await manager2.get(endpoint)).body).toMatchObject({
      branchName: 'Branch Two',
      className: 'Other branch class',
      photoAvailable: false,
    })
    // A stale photo still attached after moving branches never crosses the branch boundary.
    expect((await manager2.get(`${endpoint}/photo`)).status).toBe(404)
    expect((await admin.get(endpoint)).body.photoAvailable).toBe(false)
    expect((await admin.get(`${endpoint}/photo`)).status).toBe(404)
  })

  it('withholds missing, quarantined, deleted or invalid student images from the ID card endpoint', async () => {
    const id = await student()
    const endpoint = `/attendance/cards/students/${id}`
    expect((await manager.get(endpoint)).body.photoAvailable).toBe(false)
    expect((await manager.get(`${endpoint}/photo`)).status).toBe(404)
    const image = await sharp({
      create: { width: 60, height: 80, channels: 3, background: '#d4e4ee' },
    })
      .png()
      .toBuffer()
    const upload = await manager.upload(
      '/files',
      { purpose: 'student_photo', branchId: fx.id.a1! },
      { buffer: image, filename: 'child.png', contentType: 'image/png' },
    )
    expect(upload.status).toBe(202)
    await app.runScans()
    await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query('UPDATE students SET photo_file_id = $2 WHERE id = $1', [id, upload.body.id]),
    )
    expect((await manager.get(`${endpoint}/photo`)).status).toBe(200)
    for (const state of ['infected', 'failed', 'deleted', 'other-purpose', 'pdf'] as const) {
      await withTenant(app.db, adminCtx(fx.org), (tx) =>
        tx.query(
          `UPDATE files SET scan_status = CASE WHEN $2 IN ('infected', 'failed') THEN $2 ELSE 'clean' END,
             deleted_at = CASE WHEN $2 = 'deleted' THEN now() ELSE NULL END,
             purpose = CASE WHEN $2 = 'other-purpose' THEN 'guardian_id' ELSE 'student_photo' END,
             mime = CASE WHEN $2 = 'pdf' THEN 'application/pdf' ELSE 'image/png' END
           WHERE id = $1`,
          [upload.body.id, state],
        ),
      )
      expect((await manager.get(endpoint)).body.photoAvailable, state).toBe(false)
      expect((await manager.get(`${endpoint}/photo`)).status, state).toBe(404)
    }
    await withTenant(app.db, adminCtx(fx.org), async (tx) => {
      await tx.query(
        "UPDATE files SET scan_status = 'clean', deleted_at = NULL, purpose = 'student_photo', mime = 'image/png' WHERE id = $1",
        [upload.body.id],
      )
      await tx.query('UPDATE students SET deleted_at = now() WHERE id = $1', [id])
    })
    expect((await manager.get(endpoint)).body.photoAvailable).toBe(false)
    expect((await manager.get(`${endpoint}/photo`)).status).toBe(404)
  })

  it('gives attendance-only custom roles minimal scoped identity without student, family or finance access', async () => {
    const near = await issue(await student())
    const sibling = await issue(await student(siblingClassId))
    const far = await issue(await student(farClassId, fx.id.a2!), manager2)
    for (const caller of [teacher, customWrite]) {
      expect((await scan(near, caller)).status).toBe(200)
      expect((await scan(sibling, caller)).status).toBe(404)
      expect((await scan(far, caller)).status).toBe(404)
    }
    expect((await scan(sibling, branchWriter)).status).toBe(200)
    expect((await scan(far, branchWriter)).status).toBe(404)
    expect((await scan(near, customRead)).status).toBe(403)
    const result = await scan(near, customWrite)
    expect(Object.keys(result.body).sort()).toEqual([
      'attendance',
      'branchId',
      'classId',
      'className',
      'date',
      'outcome',
      'studentId',
      'studentName',
      'timezone',
    ])
    expect(JSON.stringify(result.body)).not.toContain('Private address')
    for (const path of [
      '/students',
      `/students/${near.studentId}`,
      `/students/${near.studentId}/health`,
      `/students/${near.studentId}/guardians/${randomUUID()}/national-id`,
      '/finance/payments',
    ])
      expect((await customWrite.get(path)).status, path).toBe(403)
    expect((await customWrite.get(`/attendance/roster?classId=${classId}`)).status).toBe(403)
    const roster = await customRead.get(`/attendance/roster?classId=${classId}`)
    expect(roster.status, JSON.stringify(roster.body)).toBe(200)
    expect(
      roster.body.roster.some((row: { studentId: string }) => row.studentId === near.studentId),
    ).toBe(true)
  })

  it('uses server time in the organization timezone and accepts neither a client date nor a foreign or selected-class mismatch', async () => {
    const card = await issue(await student())
    await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query("UPDATE organizations SET timezone = 'Pacific/Kiritimati' WHERE id = $1", [fx.org]),
    )
    const before = Date.now()
    const result = await scan(card, teacher, { source: 'nfc', classId })
    expect(result.status, JSON.stringify(result.body)).toBe(200)
    expect(result.body.date).toBe(await today())
    expect(result.body.timezone).toBe('Pacific/Kiritimati')
    expect(Date.parse(result.body.attendance.checkIn)).toBeGreaterThanOrEqual(before - 2000)
    expect(Date.parse(result.body.attendance.checkIn)).toBeLessThanOrEqual(Date.now() + 2000)
    expect((await scan(card, foreign)).status).toBe(404)
    expect((await scan(card, teacher2)).status).toBe(404)
    expect((await scan(card, teacher, { classId: siblingClassId })).status).toBe(422)
    expect((await scan(card, teacher, { branchId: fx.id.a2 })).status).toBe(422)
    for (const extra of [
      { date: '2099-01-01' },
      { checkIn: '2000-01-01T00:00:00Z' },
      { source: 'unknown' },
      { token: card.studentId },
    ])
      expect((await scan(card, teacher, extra)).status).toBe(400)
  })

  it('deduplicates concurrent scans and preserves the first arrival, late state, note and completed departure', async () => {
    const card = await issue(await student())
    const results = await Promise.all(Array.from({ length: 12 }, () => scan(card)))
    expect(results.every((result) => result.status === 200)).toBe(true)
    expect(results.filter((result) => result.body.outcome === 'recorded')).toHaveLength(1)
    expect(results.filter((result) => result.body.outcome === 'already_recorded')).toHaveLength(11)
    expect(new Set(results.map((result) => result.body.attendance.id)).size).toBe(1)
    expect(new Set(results.map((result) => result.body.attendance.checkIn)).size).toBe(1)
    const checkIn = results[0]!.body.attendance.checkIn
    const checkOut = new Date(Date.parse(checkIn) + 60_000).toISOString()
    await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query(
        "UPDATE student_attendance SET status = 'late', note = 'Keep original note', check_out = $2 WHERE student_id = $1 AND date = $3::date",
        [card.studentId, checkOut, results[0]!.body.date],
      ),
    )
    const again = await scan(card, customWrite, { source: 'usb' })
    expect(again.status).toBe(200)
    expect(again.body.outcome).toBe('already_recorded')
    expect(again.body.attendance).toMatchObject({ status: 'late', checkIn, checkOut })
    expect(again.body.attendance).not.toHaveProperty('note')
    const preserved = await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query('SELECT note FROM student_attendance WHERE student_id = $1 AND date = $2::date', [
        card.studentId,
        again.body.date,
      ]),
    )
    expect(preserved.rows[0]!.note).toBe('Keep original note')
  })

  it('changes an absent mark to present on arrival and fills a missing late arrival without erasing notes', async () => {
    for (const status of ['absent', 'late'] as const) {
      const card = await issue(await student())
      const date = await today()
      await withTenant(app.db, adminCtx(fx.org), (tx) =>
        tx.query(
          `INSERT INTO student_attendance (organization_id, branch_id, class_id, student_id, date, status, note)
          VALUES ($1, $2, $3, $4, $5::date, $6, 'Keep manual note')`,
          [fx.org, fx.id.a1, classId, card.studentId, date, status],
        ),
      )
      const result = await scan(card)
      expect(result.status, JSON.stringify(result.body)).toBe(200)
      expect(result.body.outcome).toBe('recorded')
      expect(result.body.attendance).toMatchObject({
        status: status === 'late' ? 'late' : 'present',
        checkOut: null,
      })
      expect(result.body.attendance).not.toHaveProperty('note')
      expect(result.body.attendance.checkIn).not.toBeNull()
      const preserved = await withTenant(app.db, adminCtx(fx.org), (tx) =>
        tx.query('SELECT note FROM student_attendance WHERE student_id = $1 AND date = $2::date', [
          card.studentId,
          date,
        ]),
      )
      expect(preserved.rows[0]!.note).toBe('Keep manual note')
    }
  })

  it('rejects same-day class transfers for manual review instead of reporting a new class against the old register', async () => {
    const card = await issue(await student())
    const first = await scan(card, manager)
    expect(first.status).toBe(200)
    await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query('UPDATE students SET class_id = $2 WHERE id = $1', [card.studentId, siblingClassId]),
    )
    const moved = await scan(card, manager)
    expect(moved.status).toBe(409)
    expect(moved.body.error.message).toMatch(/another class today/)
    const stored = await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query(
        'SELECT class_id, branch_id, check_in FROM student_attendance WHERE student_id = $1 AND date = $2::date',
        [card.studentId, first.body.date],
      ),
    )
    expect(stored.rows[0]).toMatchObject({
      class_id: classId,
      branch_id: fx.id.a1,
    })
    expect(new Date(stored.rows[0]!.check_in).toISOString()).toBe(first.body.attendance.checkIn)
  })

  it('refuses inactive, deleted, unassigned and transferred students and inactive classes on the next scan', async () => {
    for (const column of ['status', 'deleted_at', 'class_id'] as const) {
      const card = await issue(await student())
      await withTenant(app.db, adminCtx(fx.org), (tx) =>
        tx.query(
          column === 'status'
            ? "UPDATE students SET status = 'withdrawn', withdrawn_on = current_date WHERE id = $1"
            : column === 'deleted_at'
              ? 'UPDATE students SET deleted_at = now() WHERE id = $1'
              : 'UPDATE students SET class_id = NULL WHERE id = $1',
          [card.studentId],
        ),
      )
      expect((await scan(card)).status).toBe(404)
    }
    const transferred = await issue(await student())
    await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query('UPDATE students SET branch_id = $2, class_id = $3 WHERE id = $1', [
        transferred.studentId,
        fx.id.a2,
        farClassId,
      ]),
    )
    expect((await scan(transferred, teacher)).status).toBe(404)
    expect((await scan(transferred, teacher2)).status).toBe(200)
    const inactiveClass = await admin.post('/classes', {
      branchId: fx.id.a1,
      name: 'Archived scanned class',
    })
    expect(inactiveClass.status).toBe(201)
    const inactive = await issue(await student(inactiveClass.body.id))
    await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query("UPDATE classes SET status = 'inactive' WHERE id = $1", [inactiveClass.body.id]),
    )
    expect((await scan(inactive, manager)).status).toBe(404)
  })

  it('keeps lost cards revocable after inactivation, withdrawal, deletion, unassignment or class archiving', async () => {
    for (const state of ['inactive', 'withdrawn', 'deleted', 'unassigned', 'archived'] as const) {
      const cls = await admin.post('/classes', {
        branchId: fx.id.a1,
        name: `Revocation eligibility ${state}`,
      })
      expect(cls.status).toBe(201)
      const id = await student(cls.body.id)
      const card = await issue(id)
      await withTenant(app.db, adminCtx(fx.org), (tx) =>
        tx.query(
          state === 'archived'
            ? "UPDATE classes SET status = 'inactive', deleted_at = now() WHERE id = $1"
            : state === 'unassigned'
              ? 'UPDATE students SET class_id = NULL WHERE id = $1'
              : state === 'deleted'
                ? 'UPDATE students SET deleted_at = now() WHERE id = $1'
                : "UPDATE students SET status = $2, withdrawn_on = CASE WHEN $2 = 'withdrawn' THEN current_date ELSE NULL END WHERE id = $1",
          state === 'archived'
            ? [cls.body.id]
            : state === 'inactive' || state === 'withdrawn'
              ? [id, state]
              : [id],
        ),
      )
      expect((await scan(card, manager)).status).toBe(404)
      expect((await manager2.post(`/attendance/cards/${card.card.id}/revoke`)).status).toBe(404)
      for (let attempt = 0; attempt < 2; attempt++)
        expect((await manager.post(`/attendance/cards/${card.card.id}/revoke`)).status).toBe(204)
      await withTenant(app.db, adminCtx(fx.org), async (tx) => {
        await tx.query("UPDATE classes SET status = 'active', deleted_at = NULL WHERE id = $1", [
          cls.body.id,
        ])
        await tx.query(
          "UPDATE students SET status = 'active', withdrawn_on = NULL, deleted_at = NULL, class_id = $2 WHERE id = $1",
          [id, cls.body.id],
        )
      })
      expect((await manager.get(`/attendance/cards/students/${id}`)).body.card).toBeNull()
      expect((await scan(card, manager)).status).toBe(404)
      expect(await arrivalCount(id)).toBe(0)
    }
  })

  it('revalidates class eligibility after an in-progress class archival commits', async () => {
    const cls = await admin.post('/classes', {
      branchId: fx.id.a1,
      name: 'Class archival during arrival',
    })
    expect(cls.status).toBe(201)
    const card = await issue(await student(cls.body.id))
    const changing = await pauseMutation((tx) =>
      tx.query("UPDATE classes SET status = 'inactive' WHERE id = $1", [cls.body.id]),
    )
    const pending = scan(card, manager).then((response) => response)
    let waiting: boolean
    try {
      waiting = await waitsForAttendanceLock('class', cls.body.id)
    } finally {
      changing.release()
      await changing.transaction
    }
    const response = await pending
    expect(waiting).toBe(true)
    expect(response.status).toBe(404)
    expect(await arrivalCount(card.studentId)).toBe(0)
  })

  it('revalidates current student scope after an in-progress cross-branch transfer commits', async () => {
    const card = await issue(await student())
    const changing = await pauseMutation((tx) =>
      tx.query('UPDATE students SET branch_id = $2, class_id = $3 WHERE id = $1', [
        card.studentId,
        fx.id.a2,
        farClassId,
      ]),
    )
    const pending = scan(card, customWrite).then((response) => response)
    let waiting: boolean
    try {
      waiting = await waitsForAttendanceLock('card', card.studentId)
    } finally {
      changing.release()
      await changing.transaction
    }
    const response = await pending
    expect(waiting).toBe(true)
    expect(response.status).toBe(404)
    expect(await arrivalCount(card.studentId)).toBe(0)
    expect((await scan(card, teacher2)).status).toBe(200)
  })

  it('revalidates membership after a concurrent transfer before saving any manual class mark', async () => {
    const movedChild = await student()
    const unchangedChild = await student()
    const date = await today()
    const changing = await pauseMutation((tx) =>
      tx.query('UPDATE students SET class_id = $2 WHERE id = $1', [movedChild, siblingClassId]),
    )
    const pending = customManual
      .put(`/attendance/classes/${classId}/days/${date}`, {
        records: [
          { studentId: unchangedChild, status: 'present', expectedAttendance: null },
          { studentId: movedChild, status: 'absent', expectedAttendance: null },
        ],
      })
      .then((response) => response)
    let waiting: boolean
    try {
      waiting = await waitsForAttendanceLock('card', movedChild)
    } finally {
      changing.release()
      await changing.transaction
    }
    const response = await pending
    expect(waiting).toBe(true)
    expect(response.status).toBe(400)
    expect(response.body.error.message).toMatch(/not active members/)
    expect(await arrivalCount(movedChild)).toBe(0)
    expect(await arrivalCount(unchangedChild)).toBe(0)
  })

  it('allows exactly one concurrent replacement and rolls issuance and check-in back if audit fails', async () => {
    const id = await student()
    const first = await issue(id)
    const replacements = await Promise.all(
      Array.from({ length: 6 }, () =>
        manager.post(`/attendance/cards/students/${id}`, { expectedCardId: first.card.id }),
      ),
    )
    expect(replacements.filter((result) => result.status === 201)).toHaveLength(1)
    expect(replacements.filter((result) => result.status === 409)).toHaveLength(5)
    const fresh = replacements.find((result) => result.status === 201)!.body as Issued
    const originalAudit = audit.auditInTx
    const spy = vi.spyOn(audit, 'auditInTx').mockImplementation(async (...args) => {
      if (args[2].action.startsWith('attendance.')) throw new Error('Synthetic audit failure')
      return originalAudit(...args)
    })
    expect(
      (await manager.post(`/attendance/cards/students/${id}`, { expectedCardId: fresh.card.id }))
        .status,
    ).toBe(500)
    expect((await manager.get(`/attendance/cards/students/${id}`)).body.card.id).toBe(fresh.card.id)
    expect((await scan(fresh)).status).toBe(500)
    const count = await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query<{ count: number }>(
        'SELECT count(*)::int AS count FROM student_attendance WHERE student_id = $1',
        [id],
      ),
    )
    expect(count.rows[0]!.count).toBe(0)
    spy.mockRestore()
    expect((await scan(fresh)).status).toBe(200)
  })

  it('rechecks a card after an in-progress revocation commits before recording arrival', async () => {
    const card = await issue(await student())
    let markHeld!: () => void
    let release!: () => void
    const held = new Promise<void>((resolve) => {
      markHeld = resolve
    })
    const barrier = new Promise<void>((resolve) => {
      release = resolve
    })
    const revoking = withTenant(app.db, adminCtx(fx.org), async (tx) => {
      await tx.query(
        `SELECT pg_advisory_xact_lock(hashtextextended('attendance-card:' || $1::uuid::text, 0))`,
        [card.studentId],
      )
      await tx.query('UPDATE student_attendance_cards SET revoked_at = now() WHERE id = $1', [
        card.card.id,
      ])
      markHeld()
      await barrier
    })
    await held
    const pending = scan(card).then((response) => response)
    let waiting = false
    try {
      for (let attempt = 0; attempt < 40; attempt++) {
        const probe = await withTenant(app.db, adminCtx(fx.org), (tx) =>
          tx.query<{ waiting: boolean }>(
            "SELECT EXISTS (SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND NOT granted) AS waiting",
          ),
        )
        if (probe.rows[0]!.waiting) {
          waiting = true
          break
        }
        await new Promise((resolve) => setTimeout(resolve, 25))
      }
    } finally {
      release()
      await revoking
    }
    const response = await pending
    expect(waiting).toBe(true)
    expect(response.status).toBe(404)
    const stored = await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query<{ count: number }>(
        'SELECT count(*)::int AS count FROM student_attendance WHERE student_id = $1',
        [card.studentId],
      ),
    )
    expect(stored.rows[0]!.count).toBe(0)
  })

  it('rejects stale manual drafts after arrival and preserves the whole class save atomically', async () => {
    const staleChild = await student()
    const untouchedChild = await student()
    const card = await issue(staleChild)
    const arrived = await scan(card)
    expect(arrived.status).toBe(200)
    const date = arrived.body.date
    const stale = await teacher.put(`/attendance/classes/${classId}/days/${date}`, {
      records: [
        {
          studentId: untouchedChild,
          status: 'absent',
          note: 'Do not partially save',
          expectedAttendance: null,
        },
        { studentId: staleChild, status: 'absent', expectedAttendance: null },
      ],
    })
    expect(stale.status).toBe(409)
    const register = await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query(
        'SELECT student_id, status, check_in FROM student_attendance WHERE student_id = ANY($1::uuid[]) AND date = $2::date',
        [[staleChild, untouchedChild], date],
      ),
    )
    expect(
      register.rows.map((row) => ({ ...row, check_in: new Date(row.check_in).toISOString() })),
    ).toEqual([
      {
        student_id: staleChild,
        status: 'present',
        check_in: arrived.body.attendance.checkIn,
      },
    ])
    const originalArrival = arrived.body.attendance.checkIn as string
    const equivalentOffset = new Date(Date.parse(originalArrival) + 3 * 60 * 60 * 1000)
      .toISOString()
      .replace(/Z$/, '+03:00')
    const saved = await teacher.put(`/attendance/classes/${classId}/days/${date}`, {
      records: [
        {
          studentId: staleChild,
          status: 'late',
          note: 'Reviewed after scan',
          expectedAttendance: {
            status: 'present',
            checkIn: equivalentOffset,
            checkOut: null,
            note: '',
          },
        },
      ],
    })
    expect(saved.status, JSON.stringify(saved.body)).toBe(200)
    const secondDraft = await teacher.put(`/attendance/classes/${classId}/days/${date}`, {
      records: [
        {
          studentId: staleChild,
          status: 'absent',
          expectedAttendance: {
            status: 'present',
            checkIn: originalArrival,
            checkOut: null,
            note: '',
          },
        },
      ],
    })
    expect(secondDraft.status).toBe(409)
    const reviewed = saved.body.roster.find(
      (row: { studentId: string }) => row.studentId === staleChild,
    )
    expect(reviewed.attendance).toMatchObject({
      status: 'late',
      note: 'Reviewed after scan',
    })
    expect(Date.parse(reviewed.attendance.checkIn)).toBe(Date.parse(originalArrival))
  })

  it('reads and writes the manual register through attendance authority without gaining access to student profiles', async () => {
    const id = await student()
    const date = await today()
    const first = await customManual.get(`/attendance/roster?classId=${classId}&date=${date}`)
    expect(first.status, JSON.stringify(first.body)).toBe(200)
    expect(first.body.roster.find((row: { studentId: string }) => row.studentId === id)).toEqual({
      studentId: id,
      studentName: 'Attendance card child',
      attendance: null,
    })
    const saved = await customManual.put(`/attendance/classes/${classId}/days/${date}`, {
      records: [{ studentId: id, status: 'present', expectedAttendance: null }],
    })
    expect(saved.status, JSON.stringify(saved.body)).toBe(200)
    const list = await customManual.get(
      `/attendance/students?classId=${classId}&date=${date}&studentId=${id}`,
    )
    expect(list.status).toBe(200)
    expect(list.body.items).toEqual([
      expect.objectContaining({
        studentId: id,
        studentName: 'Attendance card child',
        status: 'present',
      }),
    ])
    const summary = await customManual.get(
      `/attendance/summary?month=${date.slice(0, 7)}&studentId=${id}`,
    )
    expect(summary.status).toBe(200)
    expect(summary.body.byStudent).toEqual([
      expect.objectContaining({ studentId: id, studentName: 'Attendance card child', present: 1 }),
    ])
    expect((await customManual.get(`/attendance/roster?classId=${farClassId}`)).status).toBe(404)
    for (const path of [
      '/students',
      `/students/${id}`,
      `/students/${id}/health`,
      '/finance/payments',
    ])
      expect((await customManual.get(path)).status).toBe(403)
    const card = await issue(id)
    expect((await scan(card, customManual)).status).toBe(403)
  })
})
