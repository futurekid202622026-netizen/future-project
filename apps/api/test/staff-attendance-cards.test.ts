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
let manager: Actor
let manager2: Actor
let foreign: Actor
let teacher: Actor
let accountant: Actor
let scanner: Actor
let childScanner: Actor
let classScanner: Actor

type Issued = { userId: string; card: { id: string; issuedAt: string }; token: string }

beforeAll(async () => {
  app = buildApp()
  fx = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  other = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  admin = await actor(app, fx.id.admin!)
  manager = await actor(app, fx.id.m1!)
  manager2 = await actor(app, fx.id.m2!)
  foreign = await actor(app, other.id.admin!)
  teacher = await actor(app, fx.id.t1!)
  accountant = await actor(app, fx.id.acc1!)
  const classroom = await admin.post('/classes', {
    name: 'Staff operator class',
    branchId: fx.id.a1,
  })
  expect(classroom.status).toBe(201)
  for (const [kind, scopeMode, operation] of [
    ['staff', 'branches', 'attendance.staff.scan'],
    ['children', 'branches', 'attendance.scan'],
    ['classes', 'classes', 'attendance.scan'],
  ] as const) {
    const role = await admin.post('/roles', {
      name: `Staff scan ${kind} ${randomUUID()}`,
      permissions: [
        'dashboard',
        'attendance',
        operation,
        ...(operation === 'attendance.scan' ? ['classes', 'classes.read'] : []),
      ],
      scopeMode,
      requireMfa: false,
      status: 'active',
    })
    expect(role.status, JSON.stringify(role.body)).toBe(201)
    const user = await admin.post('/users', {
      name: `Attendance operator ${kind}`,
      email: `${randomUUID()}@fk.test`,
      role: 'custom_staff',
      customRoleId: role.body.id,
      branchIds: [fx.id.a1],
      classIds: scopeMode === 'classes' ? [classroom.body.id] : [],
    })
    expect(user.status, JSON.stringify(user.body)).toBe(201)
    const caller = await actor(app, user.body.id)
    if (kind === 'staff') scanner = caller
    else if (kind === 'children') childScanner = caller
    else classScanner = caller
  }
})

afterEach(() => vi.restoreAllMocks())
afterAll(async () => app.close())

async function employee(branchId = fx.id.a1!, name = `Staff card ${randomUUID()}`) {
  return withTenant(app.db, adminCtx(fx.org), async (tx) => {
    const user = (
      await tx.query<{ id: string }>(
        `INSERT INTO users (organization_id, name, role, email, phone_e164)
        VALUES ($1, $2, 'teacher', $3, NULL) RETURNING id`,
        [fx.org, name, `${randomUUID()}@private.test`],
      )
    ).rows[0]!
    await tx.query(
      'INSERT INTO user_branches (organization_id, user_id, branch_id) VALUES ($1, $2, $3)',
      [fx.org, user.id, branchId],
    )
    await tx.query(
      'INSERT INTO staff_profiles (organization_id, user_id, base_salary_minor) VALUES ($1, $2, 987654)',
      [fx.org, user.id],
    )
    return user.id
  })
}
const endpoint = (id: string, branchId = fx.id.a1!) =>
  `/attendance/staff/cards/users/${id}?branchId=${branchId}`
async function issue(
  id: string,
  by = manager,
  expectedCardId: string | null = null,
  branchId = fx.id.a1!,
): Promise<Issued> {
  const response = await by.post(`/attendance/staff/cards/users/${id}`, {
    branchId,
    expectedCardId,
  })
  expect(response.status, JSON.stringify(response.body)).toBe(201)
  return response.body
}
const scan = (
  card: Issued,
  direction: 'check_in' | 'check_out' = 'check_in',
  by = scanner,
  extra: Record<string, unknown> = {},
) =>
  by.post('/attendance/staff/scan', {
    token: card.token,
    source: 'qr',
    direction,
    branchId: fx.id.a1,
    ...extra,
  })
const revoke = (card: Issued, by = manager, branchId = fx.id.a1!) =>
  by.delete(`${endpoint(card.userId, branchId)}&expectedCardId=${card.card.id}`)
async function count(id: string, table = 'staff_attendance_movements') {
  const allowed = new Set(['staff_attendance_movements', 'staff_attendance'])
  if (!allowed.has(table)) throw new Error('Unsupported test count')
  return withTenant(
    app.db,
    adminCtx(fx.org),
    async (tx) =>
      (
        await tx.query<{ count: number }>(
          table === 'staff_attendance_movements'
            ? 'SELECT count(*)::int AS count FROM staff_attendance_movements WHERE user_id = $1'
            : 'SELECT count(*)::int AS count FROM staff_attendance WHERE user_id = $1',
          [id],
        )
      ).rows[0]!.count,
  )
}
async function setTimezone(timezone: string) {
  await withTenant(app.db, adminCtx(fx.org), (tx) =>
    tx.query('UPDATE organizations SET timezone = $2 WHERE id = $1', [fx.org, timezone]),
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
async function waitsForStaffLock(id: string, kind: 'staff' | 'branch' = 'staff') {
  for (let attempt = 0; attempt < 40; attempt++) {
    const probe = await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query<{ waiting: boolean }>(
        `WITH key AS (SELECT hashtextextended($1, 0) AS value)
       SELECT EXISTS (SELECT 1 FROM pg_locks, key WHERE locktype = 'advisory'
         AND NOT granted AND objsubid = 1 AND classid = ((key.value >> 32) & 4294967295)::oid
         AND objid = (key.value & 4294967295)::oid) AS waiting`,
        [kind === 'branch' ? `staff-attendance-branch:${id}` : `staff-attendance:${id}`],
      ),
    )
    if (probe.rows[0]!.waiting) return true
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  return false
}

describe('staff ID cards and immutable arrival/departure movements', () => {
  it('stores only a hash, rotates with CAS, revokes idempotently and keeps credentials out of metadata and audits', async () => {
    const id = await employee()
    const initial = await manager.get(endpoint(id))
    expect(initial.status).toBe(200)
    expect(initial.body).toMatchObject({
      userId: id,
      role: 'teacher',
      userStatus: 'active',
      branchId: fx.id.a1,
      branchName: 'Branch One',
      photoAvailable: false,
      card: null,
    })
    const first = await issue(id)
    expect(first.token).toMatch(/^fk-staff-attendance:v1:[A-Za-z0-9_-]{43}$/)
    const stored = await withTenant(
      app.db,
      adminCtx(fx.org),
      async (tx) =>
        (
          await tx.query<{ token_hash: string }>(
            'SELECT token_hash FROM staff_attendance_cards WHERE id = $1',
            [first.card.id],
          )
        ).rows[0]!,
    )
    expect(stored.token_hash).toBe(createHash('sha256').update(first.token).digest('hex'))
    expect(
      (
        await manager.post(`/attendance/staff/cards/users/${id}`, {
          branchId: fx.id.a1,
          expectedCardId: null,
        })
      ).status,
    ).toBe(409)
    const replacement = await issue(id, manager, first.card.id)
    expect((await scan(first)).status).toBe(404)
    expect((await revoke(first)).status).toBe(409)
    expect((await scan(replacement)).status).toBe(200)
    expect((await revoke(replacement)).status).toBe(204)
    expect((await revoke(replacement)).status).toBe(204)
    expect((await scan(replacement)).status).toBe(404)
    const events = await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query(
        'SELECT action, before_data, after_data FROM audit_logs WHERE entity_id = $1 ORDER BY at',
        [id],
      ),
    )
    expect(events.rows.map((row) => row.action)).toEqual([
      'attendance.staff_card_issue',
      'attendance.staff_card_issue',
      'attendance.staff_scan',
      'attendance.staff_card_revoke',
    ])
    const output = JSON.stringify({ metadata: initial.body, events: events.rows })
    expect(output).not.toContain(first.token)
    expect(output).not.toContain(replacement.token)
    expect(output).not.toContain(stored.token_hash)
    expect(initial.headers['cache-control']).toBe('private, no-store')
  })

  it('limits card administration to assigned managers and keeps staff scan permission separate from child attendance', async () => {
    expect(
      (
        await admin.post('/roles', {
          name: `Invalid class staff scanner ${randomUUID()}`,
          permissions: ['dashboard', 'attendance', 'attendance.staff.scan'],
          scopeMode: 'classes',
          requireMfa: false,
          status: 'active',
        })
      ).status,
    ).toBe(400)
    const card = await issue(await employee())
    for (const caller of [teacher, accountant, scanner, childScanner, classScanner]) {
      expect((await caller.get(endpoint(card.userId))).status).toBe(403)
      expect((await caller.get(`/attendance/staff/cards?branchId=${fx.id.a1}`)).status).toBe(403)
      expect(
        (
          await caller.post(`/attendance/staff/cards/users/${card.userId}`, {
            branchId: fx.id.a1,
            expectedCardId: card.card.id,
          })
        ).status,
      ).toBe(403)
      expect((await revoke(card, caller)).status).toBe(403)
    }
    for (const caller of [teacher, accountant, childScanner, classScanner]) {
      expect((await scan(card, 'check_in', caller)).status).toBe(403)
      expect((await caller.get(`/attendance/staff/movements?branchId=${fx.id.a1}`)).status).toBe(
        403,
      )
    }
    for (const caller of [manager2, foreign]) {
      expect((await caller.get(endpoint(card.userId))).status).toBe(404)
      expect((await scan(card, 'check_in', caller)).status).toBe(404)
      expect((await revoke(card, caller)).status).toBe(404)
    }
    expect((await scan(card, 'check_in', manager)).status).toBe(200)
    expect((await request(app.app).get(`/api${endpoint(card.userId)}`)).status).toBe(401)
  })

  it('pages minimal branch identities, includes inactive staff for revocation and never includes private employment records', async () => {
    const tag = `كروت موظفين ${randomUUID()}`
    const cards: Issued[] = []
    for (const state of ['active', 'inactive', 'deleted'] as const) {
      const id = await employee(fx.id.a1!, `${tag} ${state}`)
      cards.push(await issue(id))
      if (state !== 'active')
        await withTenant(app.db, adminCtx(fx.org), (tx) =>
          tx.query(
            `UPDATE users SET status = CASE WHEN $2 = 'inactive' THEN 'inactive' ELSE 'active' END,
          deleted_at = CASE WHEN $2 = 'deleted' THEN now() ELSE NULL END WHERE id = $1`,
            [id, state],
          ),
        )
    }
    const query = `branchId=${fx.id.a1}&q=${encodeURIComponent(tag)}&limit=1`
    const first = await manager.get(`/attendance/staff/cards?${query}`)
    expect(first.status).toBe(200)
    expect(first.body.items).toHaveLength(1)
    const next = await manager.get(
      `/attendance/staff/cards?${query}&cursor=${encodeURIComponent(first.body.nextCursor)}`,
    )
    expect(next.body.items).toHaveLength(1)
    expect(next.body.nextCursor).toBeNull()
    const rows = [...first.body.items, ...next.body.items]
    expect(rows.map((row) => row.userId).sort()).toEqual(
      cards
        .slice(0, 2)
        .map((card) => card.userId)
        .sort(),
    )
    for (const row of rows)
      expect(Object.keys(row).sort()).toEqual(
        [
          'userId',
          'userName',
          'role',
          'userStatus',
          'branchId',
          'branchName',
          'photoAvailable',
          'card',
        ].sort(),
      )
    const contents = JSON.stringify(rows)
    expect(contents).not.toMatch(/private\.test|987654|phone|salary|hireDate|password/i)
    for (const card of cards) expect(contents).not.toContain(card.token)
    expect((await scan(cards[1]!)).status).toBe(404)
    expect((await revoke(cards[1]!)).status).toBe(204)
    expect((await manager2.get(`/attendance/staff/cards?${query}`)).body.items).toEqual([])
    for (const invalid of ['limit=101', 'cursor=bad', 'q=', 'unknown=1'])
      expect(
        (await manager.get(`/attendance/staff/cards?branchId=${fx.id.a1}&${invalid}`)).status,
      ).toBe(400)
  })

  it('records one arrival and departure under concurrent scans, preserving first times and direction without toggling', async () => {
    const card = await issue(await employee())
    const arrivals = await Promise.all(Array.from({ length: 12 }, () => scan(card)))
    expect(arrivals.every((result) => result.status === 200)).toBe(true)
    expect(arrivals.filter((result) => result.body.outcome === 'recorded')).toHaveLength(1)
    expect(new Set(arrivals.map((result) => result.body.checkIn)).size).toBe(1)
    expect(arrivals.every((result) => result.body.checkOut === null)).toBe(true)
    const departures = await Promise.all(
      Array.from({ length: 8 }, () => scan(card, 'check_out', scanner, { source: 'nfc' })),
    )
    expect(departures.every((result) => result.status === 200)).toBe(true)
    expect(departures.filter((result) => result.body.outcome === 'recorded')).toHaveLength(1)
    expect(new Set(departures.map((result) => result.body.checkOut)).size).toBe(1)
    const departure = departures[0]!.body
    expect(Date.parse(departure.checkOut)).toBeGreaterThanOrEqual(Date.parse(departure.checkIn))
    const again = await scan(card, 'check_in', scanner, { source: 'usb' })
    expect(again.body).toEqual({ ...departure, direction: 'check_in', outcome: 'already_recorded' })
    expect(await count(card.userId)).toBe(2)
    expect(await count(card.userId, 'staff_attendance')).toBe(0)
  })

  it('collects movements independently of manual attendance, absence decisions and payroll', async () => {
    const card = await issue(await employee())
    await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query(
        `INSERT INTO staff_attendance (organization_id, branch_id, user_id, date, status, note)
        VALUES ($1, $2, $3, (now() AT TIME ZONE (SELECT timezone FROM organizations WHERE id = $1))::date,
          'absent', 'Manual register must remain unchanged')`,
        [fx.org, fx.id.a1, card.userId],
      ),
    )
    const arrival = await scan(card)
    expect(arrival.status, JSON.stringify(arrival.body)).toBe(200)
    expect((await scan(card, 'check_out')).status).toBe(200)
    const preserved = await withTenant(
      app.db,
      adminCtx(fx.org),
      async (tx) =>
        (
          await tx.query(
            'SELECT status, check_in, check_out, note FROM staff_attendance WHERE user_id = $1',
            [card.userId],
          )
        ).rows[0],
    )
    expect(preserved).toEqual({
      status: 'absent',
      check_in: null,
      check_out: null,
      note: 'Manual register must remain unchanged',
    })
    expect(arrival.body).not.toHaveProperty('status')
    for (const path of [
      '/users',
      `/users/${card.userId}`,
      '/payroll',
      '/finance/payments',
      '/students',
    ])
      expect((await scanner.get(path)).status, path).toBe(403)
    expect(Object.keys(arrival.body).sort()).toEqual(
      [
        'outcome',
        'workDate',
        'timezone',
        'userId',
        'userName',
        'branchId',
        'direction',
        'checkIn',
        'checkOut',
      ].sort(),
    )
  })

  it('requires an arrival before departure and refuses client timestamps, dates, student tokens and unspecified direction/branch', async () => {
    const card = await issue(await employee())
    expect((await scan(card, 'check_out')).status).toBe(409)
    expect(
      (await manager.post('/attendance/scan', { token: card.token, source: 'qr' })).status,
    ).toBe(400)
    expect(await count(card.userId)).toBe(0)
    for (const extra of [
      { workDate: '2099-01-01' },
      { checkIn: '2000-01-01T00:00:00Z' },
      { source: 'unknown' },
      { direction: 'toggle' },
      { token: card.userId },
      { token: `fk-attendance:v1:${'a'.repeat(43)}` },
      { branchId: undefined },
      { direction: undefined },
    ])
      expect((await scan(card, 'check_in', scanner, extra)).status).toBe(400)
    const before = Date.now()
    const arrival = await scan(card, 'check_in', scanner, { source: 'usb' })
    expect(arrival.status).toBe(200)
    expect(Date.parse(arrival.body.checkIn)).toBeGreaterThanOrEqual(before - 2000)
    expect(Date.parse(arrival.body.checkIn)).toBeLessThanOrEqual(Date.now() + 2000)
    const stored = await withTenant(
      app.db,
      adminCtx(fx.org),
      async (tx) =>
        (
          await tx.query(
            'SELECT source, actor_id, card_id, session_id, id FROM staff_attendance_movements WHERE user_id = $1',
            [card.userId],
          )
        ).rows[0]!,
    )
    expect(stored).toMatchObject({ source: 'usb', card_id: card.card.id })
    expect(stored.actor_id).toEqual(expect.any(String))
    expect(stored.session_id).toBe(stored.id)
  })

  it('uses the organization calendar and closes an overnight session on its original work date', async () => {
    const card = await issue(await employee())
    const original = await withTenant(
      app.db,
      adminCtx(fx.org),
      async (tx) =>
        (
          await tx.query<{ timezone: string }>('SELECT timezone FROM organizations WHERE id = $1', [
            fx.org,
          ])
        ).rows[0]!.timezone,
    )
    try {
      await setTimezone('Etc/GMT+12')
      const arrival = await scan(card)
      expect(arrival.status).toBe(200)
      expect(arrival.body.timezone).toBe('Etc/GMT+12')
      await setTimezone('Pacific/Kiritimati')
      const current = await withTenant(
        app.db,
        adminCtx(fx.org),
        async (tx) =>
          (
            await tx.query<{ date: string }>(
              'SELECT (now() AT TIME ZONE timezone)::date AS date FROM organizations WHERE id = $1',
              [fx.org],
            )
          ).rows[0]!.date,
      )
      expect(current).not.toBe(arrival.body.workDate)
      expect((await scan(card)).status).toBe(409)
      const departure = await scan(card, 'check_out')
      expect(departure.status, JSON.stringify(departure.body)).toBe(200)
      expect(departure.body).toMatchObject({
        workDate: arrival.body.workDate,
        checkIn: arrival.body.checkIn,
        timezone: 'Pacific/Kiritimati',
        outcome: 'recorded',
      })
      expect((await scan(card, 'check_out')).body).toEqual({
        ...departure.body,
        outcome: 'already_recorded',
      })
      const followingArrival = await scan(card)
      expect(followingArrival.status).toBe(200)
      expect(followingArrival.body.workDate).toBe(current)
      const originalSession = await withTenant(
        app.db,
        adminCtx(fx.org),
        async (tx) =>
          (
            await tx.query<{ id: string }>(
              "SELECT id FROM staff_attendance_movements WHERE user_id = $1 AND work_date = $2::date AND direction = 'check_in'",
              [card.userId, arrival.body.workDate],
            )
          ).rows[0]!,
      )
      expect(
        (
          await manager.post(`/attendance/staff/movements/users/${card.userId}/close`, {
            branchId: fx.id.a1,
            expectedSessionId: originalSession.id,
            reason: 'Stale review must preserve the next session',
          })
        ).status,
      ).toBe(409)
    } finally {
      await setTimezone(original)
    }
  })

  it('rejects a second branch session or mismatched departure even when the first branch is hidden by RLS', async () => {
    const id = await employee()
    await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query(
        'INSERT INTO user_branches (organization_id, user_id, branch_id) VALUES ($1, $2, $3)',
        [fx.org, id, fx.id.a2],
      ),
    )
    const card = await issue(id)
    expect((await scan(card)).status).toBe(200)
    expect((await scan(card, 'check_in', manager2, { branchId: fx.id.a2 })).status).toBe(409)
    expect((await scan(card, 'check_out', manager2, { branchId: fx.id.a2 })).status).toBe(409)
    expect((await scan(card, 'check_in', scanner, { branchId: fx.id.a2 })).status).toBe(404)
    expect((await scan(card, 'check_out')).status).toBe(200)
    expect((await scan(card, 'check_in', manager2, { branchId: fx.id.a2 })).status).toBe(409)
    expect(await count(id)).toBe(2)
  })

  it('serializes revocation and current employee assignment changes against waiting scans', async () => {
    for (const mutation of ['revoke', 'unassign', 'inactive'] as const) {
      const id = await employee()
      const card = await issue(id)
      const held = await pauseMutation((tx) =>
        mutation === 'revoke'
          ? tx.query('UPDATE staff_attendance_cards SET revoked_at = now() WHERE id = $1', [
              card.card.id,
            ])
          : mutation === 'unassign'
            ? tx.query('DELETE FROM user_branches WHERE user_id = $1 AND branch_id = $2', [
                id,
                fx.id.a1,
              ])
            : tx.query("UPDATE users SET status = 'inactive' WHERE id = $1", [id]),
      )
      const pending = scan(card).then((response) => response)
      try {
        expect(await waitsForStaffLock(id), mutation).toBe(true)
      } finally {
        held.release()
        await held.transaction
      }
      const result = await pending
      expect(result.status, JSON.stringify(result.body)).toBe(404)
      expect(await count(id)).toBe(0)
    }
  })

  it('waits for branch archiving and refuses an arrival after the branch becomes inactive', async () => {
    const card = await issue(await employee())
    const held = await pauseMutation((tx) =>
      tx.query("UPDATE branches SET status = 'inactive' WHERE id = $1", [fx.id.a1]),
    )
    const pending = scan(card).then((response) => response)
    try {
      try {
        expect(await waitsForStaffLock(fx.id.a1!, 'branch')).toBe(true)
      } finally {
        held.release()
        await held.transaction
      }
      const response = await pending
      expect(response.status, JSON.stringify(response.body)).toBe(404)
      expect(await count(card.userId)).toBe(0)
      expect((await manager.get(endpoint(card.userId))).status).toBe(200)
      expect((await revoke(card)).status).toBe(204)
    } finally {
      await withTenant(app.db, adminCtx(fx.org), (tx) =>
        tx.query("UPDATE branches SET status = 'active' WHERE id = $1", [fx.id.a1]),
      )
    }
  })

  it('rolls back both card changes and movements when their audit cannot commit', async () => {
    const id = await employee()
    vi.spyOn(audit, 'auditInTx').mockRejectedValueOnce(new Error('Simulated audit failure'))
    expect(
      (
        await manager.post(`/attendance/staff/cards/users/${id}`, {
          branchId: fx.id.a1,
          expectedCardId: null,
        })
      ).status,
    ).toBe(500)
    expect((await manager.get(endpoint(id))).body.card).toBeNull()
    const card = await issue(id)
    vi.spyOn(audit, 'auditInTx').mockRejectedValueOnce(new Error('Simulated audit failure'))
    expect((await scan(card)).status).toBe(500)
    expect(await count(id)).toBe(0)
    expect((await scan(card)).status).toBe(200)
  })

  it('exposes current clean staff photo bytes only to scoped managers, without granting scanners file authority', async () => {
    const id = await employee()
    const url = `/attendance/staff/cards/users/${id}/photo`
    const image = await sharp({
      create: { width: 60, height: 80, channels: 3, background: '#d4e4ee' },
    })
      .png()
      .toBuffer()
    const upload = await manager.upload(
      '/files',
      { purpose: 'staff_photo', branchId: fx.id.a1! },
      { buffer: image, filename: 'employee.png', contentType: 'image/png' },
    )
    expect(upload.status, JSON.stringify(upload.body)).toBe(202)
    expect(
      (await manager.put(url, { branchId: fx.id.a1, photoFileId: upload.body.id })).status,
    ).toBe(204)
    expect((await manager.get(endpoint(id))).body.photoAvailable).toBe(false)
    expect((await manager.get(`${url}?branchId=${fx.id.a1}`)).status).toBe(404)
    await app.runScans()
    const metadata = await manager.get(endpoint(id))
    expect(metadata.body.photoAvailable).toBe(true)
    expect(JSON.stringify(metadata.body)).not.toMatch(/storageKey|photoFileId|private\.test|987654/)
    const photo = await manager.get(`${url}?branchId=${fx.id.a1}`)
    expect(photo.status, JSON.stringify(photo.body)).toBe(200)
    expect(photo.headers['content-type']).toBe('image/png')
    expect(photo.headers['cache-control']).toBe('private, no-store')
    expect(photo.headers['x-content-type-options']).toBe('nosniff')
    expect(Buffer.from(photo.body).subarray(1, 4).toString()).toBe('PNG')
    vi.spyOn(app.services.storage, 'get').mockRejectedValueOnce(new Error('Missing stored object'))
    expect((await manager.get(`${url}?branchId=${fx.id.a1}`)).status).toBe(404)
    for (const caller of [teacher, accountant, scanner]) {
      expect((await caller.get(`${url}?branchId=${fx.id.a1}`)).status).toBe(403)
      expect((await caller.get(`/files/${upload.body.id}/url`)).status).toBe(404)
      expect(
        (
          await caller.upload(
            '/files',
            { purpose: 'staff_photo', branchId: fx.id.a1! },
            { buffer: image, filename: 'employee.png', contentType: 'image/png' },
          )
        ).status,
      ).toBe(403)
    }
    for (const caller of [manager2, foreign])
      expect((await caller.get(`${url}?branchId=${fx.id.a1}`)).status).toBe(404)
    await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query("UPDATE files SET scan_status = 'infected' WHERE id = $1", [upload.body.id]),
    )
    expect((await manager.get(endpoint(id))).body.photoAvailable).toBe(false)
    expect((await manager.get(`${url}?branchId=${fx.id.a1}`)).status).toBe(404)
    expect(
      (await manager.put(url, { branchId: fx.id.a1, photoFileId: upload.body.id })).status,
    ).toBe(404)
    expect((await manager.put(url, { branchId: fx.id.a1, photoFileId: null })).status).toBe(204)
  })

  it('rejects foreign-branch and wrong-purpose photo attachments and hides photos immediately after unassignment', async () => {
    const id = await employee()
    const url = `/attendance/staff/cards/users/${id}/photo`
    const image = await sharp({
      create: { width: 50, height: 70, channels: 3, background: '#d4e4ee' },
    })
      .png()
      .toBuffer()
    const wrong = await manager.upload(
      '/files',
      { purpose: 'student_photo', branchId: fx.id.a1! },
      { buffer: image, filename: 'other.png', contentType: 'image/png' },
    )
    const far = await manager2.upload(
      '/files',
      { purpose: 'staff_photo', branchId: fx.id.a2! },
      { buffer: image, filename: 'other.png', contentType: 'image/png' },
    )
    expect(wrong.status).toBe(202)
    expect(far.status).toBe(202)
    for (const photoFileId of [wrong.body.id, far.body.id, randomUUID()])
      expect((await manager.put(url, { branchId: fx.id.a1, photoFileId })).status).toBe(404)
    const valid = await manager.upload(
      '/files',
      { purpose: 'staff_photo', branchId: fx.id.a1! },
      { buffer: image, filename: 'valid.png', contentType: 'image/png' },
    )
    expect(valid.status).toBe(202)
    await app.runScans()
    expect(
      (await manager.put(url, { branchId: fx.id.a1, photoFileId: valid.body.id })).status,
    ).toBe(204)
    await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query('DELETE FROM user_branches WHERE user_id = $1 AND branch_id = $2', [id, fx.id.a1]),
    )
    expect((await manager.get(endpoint(id))).status).toBe(404)
    expect((await manager.get(`${url}?branchId=${fx.id.a1}`)).status).toBe(404)
  })

  it('pages raw movements by branch, date and employee with the institution timezone and no inferred absent rows', async () => {
    const card = await issue(await employee())
    const untouched = await employee()
    const arrival = await scan(card)
    expect(arrival.status).toBe(200)
    expect((await scan(card, 'check_out')).status).toBe(200)
    const base = `/attendance/staff/movements?branchId=${fx.id.a1}&date=${arrival.body.workDate}&userId=${card.userId}&limit=1`
    const first = await scanner.get(base)
    expect(first.status, JSON.stringify(first.body)).toBe(200)
    expect(first.body.timezone).toBe(arrival.body.timezone)
    expect(first.body.items).toHaveLength(1)
    expect(first.body.items[0].direction).toBe('check_out')
    const position = JSON.parse(
      Buffer.from(first.body.nextCursor, 'base64url').toString('utf8'),
    ) as { at: string; id: string }
    const cursorExact = await withTenant(
      app.db,
      adminCtx(fx.org),
      async (tx) =>
        (
          await tx.query<{ exact: boolean }>(
            'SELECT recorded_at = $2::timestamptz AS exact FROM staff_attendance_movements WHERE id = $1',
            [first.body.items[0].id, position.at],
          )
        ).rows[0]!.exact,
    )
    expect(cursorExact).toBe(true)
    const second = await scanner.get(`${base}&cursor=${encodeURIComponent(first.body.nextCursor)}`)
    expect(second.body.items).toHaveLength(1)
    expect(second.body.items[0].direction).toBe('check_in')
    expect(second.body.nextCursor).toBeNull()
    expect(second.body.items[0].sessionId).toBe(second.body.items[0].id)
    for (const row of [...first.body.items, ...second.body.items])
      expect(Object.keys(row).sort()).toEqual(
        [
          'id',
          'userId',
          'userName',
          'branchId',
          'workDate',
          'direction',
          'recordedAt',
          'source',
          'reviewReason',
          'sessionId',
        ].sort(),
      )
    expect(
      (await scanner.get(`/attendance/staff/movements?branchId=${fx.id.a1}&userId=${untouched}`))
        .body.items,
    ).toEqual([])
    expect((await manager2.get(base)).body.items).toEqual([])
    expect((await foreign.get(base)).body.items).toEqual([])
    expect((await scanner.get(`${base}&cursor=bad`)).status).toBe(400)
  })

  it('lets the original branch manager close transferred, inactive, deleted or revoked open sessions with a recorded reason', async () => {
    for (const state of ['transferred', 'inactive', 'deleted', 'revoked'] as const) {
      const id = await employee()
      const card = await issue(id)
      const arrival = await scan(card)
      expect(arrival.status).toBe(200)
      const original = await withTenant(
        app.db,
        adminCtx(fx.org),
        async (tx) =>
          (
            await tx.query<{ id: string }>(
              "SELECT id FROM staff_attendance_movements WHERE user_id = $1 AND direction = 'check_in'",
              [id],
            )
          ).rows[0]!,
      )
      if (state === 'revoked') expect((await revoke(card)).status).toBe(204)
      else if (state === 'transferred')
        await withTenant(app.db, adminCtx(fx.org), async (tx) => {
          await tx.query('DELETE FROM user_branches WHERE user_id = $1 AND branch_id = $2', [
            id,
            fx.id.a1,
          ])
          await tx.query(
            'INSERT INTO user_branches (organization_id,user_id,branch_id) VALUES ($1,$2,$3)',
            [fx.org, id, fx.id.a2],
          )
        })
      else
        await withTenant(app.db, adminCtx(fx.org), (tx) =>
          tx.query(
            `UPDATE users SET status = CASE WHEN $2 = 'inactive' THEN 'inactive' ELSE 'active' END,
          deleted_at = CASE WHEN $2 = 'deleted' THEN now() ELSE NULL END WHERE id = $1`,
            [id, state],
          ),
        )
      const open = await manager.get(
        `/attendance/staff/open-sessions?branchId=${fx.id.a1}&limit=100`,
      )
      expect(open.status, JSON.stringify(open.body)).toBe(200)
      const row = open.body.items.find((item: { userId: string }) => item.userId === id)
      expect(row, state).toMatchObject({
        userId: id,
        sessionId: original.id,
        checkIn: arrival.body.checkIn,
      })
      const before = Date.now()
      const body = {
        branchId: fx.id.a1,
        expectedSessionId: original.id,
        reason: `  Close open session after ${state}  `,
      }
      const closure = await manager.post(`/attendance/staff/movements/users/${id}/close`, body)
      expect(closure.status, JSON.stringify(closure.body)).toBe(200)
      expect(closure.body).toMatchObject({
        outcome: 'recorded',
        direction: 'check_out',
        workDate: arrival.body.workDate,
        checkIn: arrival.body.checkIn,
      })
      expect(Date.parse(closure.body.checkOut)).toBeGreaterThanOrEqual(before - 2000)
      const again = await manager.post(`/attendance/staff/movements/users/${id}/close`, body)
      expect(again.body).toEqual({ ...closure.body, outcome: 'already_recorded' })
      const stored = await withTenant(
        app.db,
        adminCtx(fx.org),
        async (tx) =>
          (
            await tx.query(
              "SELECT source, review_reason, card_id FROM staff_attendance_movements WHERE user_id = $1 AND direction = 'check_out'",
              [id],
            )
          ).rows[0]!,
      )
      expect(stored).toEqual({
        source: 'review',
        review_reason: body.reason.trim(),
        card_id: card.card.id,
      })
      expect(await count(id)).toBe(2)
      expect(await count(id, 'staff_attendance')).toBe(0)
      const after = await manager.get(
        `/attendance/staff/open-sessions?branchId=${fx.id.a1}&limit=100`,
      )
      expect(after.body.items.some((item: { userId: string }) => item.userId === id)).toBe(false)
    }
  })

  it('requires scoped manager authority, the current session and a reason for manual closure, rejecting backdating', async () => {
    const card = await issue(await employee())
    expect((await scan(card)).status).toBe(200)
    const open = await manager.get(`/attendance/staff/open-sessions?branchId=${fx.id.a1}&limit=100`)
    const session = open.body.items.find((item: { userId: string }) => item.userId === card.userId)
    expect(Object.keys(session).sort()).toEqual(
      ['sessionId', 'userId', 'userName', 'branchId', 'workDate', 'checkIn'].sort(),
    )
    const url = `/attendance/staff/movements/users/${card.userId}/close`
    const body = {
      branchId: fx.id.a1,
      expectedSessionId: session.sessionId,
      reason: 'Manager closes forgotten departure',
    }
    for (const caller of [scanner, teacher, accountant, childScanner]) {
      expect((await caller.post(url, body)).status).toBe(403)
      expect(
        (await caller.get(`/attendance/staff/open-sessions?branchId=${fx.id.a1}`)).status,
      ).toBe(403)
    }
    for (const caller of [manager2, foreign]) {
      expect((await caller.post(url, body)).status).toBe(404)
      expect(
        (await caller.get(`/attendance/staff/open-sessions?branchId=${fx.id.a1}`)).body.items,
      ).toEqual([])
    }
    for (const extra of [
      { reason: '' },
      { reason: '   ' },
      { reason: 'short'.repeat(201) },
      { reason: 'tiny' },
      { expectedSessionId: undefined },
      { checkOut: '2000-01-01T00:00:00Z' },
      { workDate: '2000-01-01' },
    ])
      expect((await manager.post(url, { ...body, ...extra })).status).toBe(400)
    expect((await manager.post(url, { ...body, expectedSessionId: randomUUID() })).status).toBe(404)
    const closes = await Promise.all(Array.from({ length: 6 }, () => manager.post(url, body)))
    expect(closes.every((result) => result.status === 200)).toBe(true)
    expect(closes.filter((result) => result.body.outcome === 'recorded')).toHaveLength(1)
    expect(new Set(closes.map((result) => result.body.checkOut)).size).toBe(1)
    expect(await count(card.userId)).toBe(2)
    const history = `/attendance/staff/movements?branchId=${fx.id.a1}&userId=${card.userId}&date=${session.workDate}`
    const managerHistory = await manager.get(history)
    expect(managerHistory.body.items[0].reviewReason).toBe(body.reason)
    const scannerHistory = await scanner.get(history)
    expect(
      scannerHistory.body.items.every(
        (row: { reviewReason: unknown }) => row.reviewReason === null,
      ),
    ).toBe(true)
  })

  it('rolls back a manual closure when its audit fails, leaving the current open session available for review', async () => {
    const card = await issue(await employee())
    expect((await scan(card)).status).toBe(200)
    const open = await manager.get(`/attendance/staff/open-sessions?branchId=${fx.id.a1}&limit=100`)
    const session = open.body.items.find((item: { userId: string }) => item.userId === card.userId)
    const body = {
      branchId: fx.id.a1,
      expectedSessionId: session.sessionId,
      reason: 'Recorded manual closure reason',
    }
    vi.spyOn(audit, 'auditInTx').mockRejectedValueOnce(new Error('Simulated audit failure'))
    expect(
      (await manager.post(`/attendance/staff/movements/users/${card.userId}/close`, body)).status,
    ).toBe(500)
    expect(await count(card.userId)).toBe(1)
    const pending = await manager.get(
      `/attendance/staff/open-sessions?branchId=${fx.id.a1}&limit=100`,
    )
    expect(
      pending.body.items.some(
        (item: { sessionId: string }) => item.sessionId === session.sessionId,
      ),
    ).toBe(true)
    expect(
      (await manager.post(`/attendance/staff/movements/users/${card.userId}/close`, body)).status,
    ).toBe(200)
  })

  it('pages outstanding arrivals in the original branch without guessing attendance status', async () => {
    for (let index = 0; index < 2; index++)
      expect((await scan(await issue(await employee()))).status).toBe(200)
    const complete = await manager.get(
      `/attendance/staff/open-sessions?branchId=${fx.id.a1}&limit=100`,
    )
    expect(complete.status).toBe(200)
    expect(complete.body.nextCursor).toBeNull()
    const first = await manager.get(`/attendance/staff/open-sessions?branchId=${fx.id.a1}&limit=1`)
    expect(first.status).toBe(200)
    expect(first.body.items).toHaveLength(1)
    expect(first.body.timezone).toEqual(expect.any(String))
    expect(first.body.nextCursor).toEqual(expect.any(String))
    const position = JSON.parse(
      Buffer.from(first.body.nextCursor, 'base64url').toString('utf8'),
    ) as { at: string; id: string }
    const cursorExact = await withTenant(
      app.db,
      adminCtx(fx.org),
      async (tx) =>
        (
          await tx.query<{ exact: boolean }>(
            'SELECT check_in = $2::timestamptz AS exact FROM staff_attendance_open_sessions WHERE session_id = $1',
            [first.body.items[0].sessionId, position.at],
          )
        ).rows[0]!.exact,
    )
    expect(cursorExact).toBe(true)
    const second = await manager.get(
      `/attendance/staff/open-sessions?branchId=${fx.id.a1}&limit=1&cursor=${encodeURIComponent(first.body.nextCursor)}`,
    )
    expect(second.body.items).toHaveLength(1)
    expect(second.body.items[0].sessionId).not.toBe(first.body.items[0].sessionId)
    expect(Date.parse(second.body.items[0].checkIn)).toBeGreaterThanOrEqual(
      Date.parse(first.body.items[0].checkIn),
    )
    const traversed = [first.body.items[0].sessionId]
    let cursor: string | null = first.body.nextCursor
    for (let index = 1; index < complete.body.items.length && cursor; index++) {
      const page = await manager.get(
        `/attendance/staff/open-sessions?branchId=${fx.id.a1}&limit=1&cursor=${encodeURIComponent(cursor)}`,
      )
      expect(page.status).toBe(200)
      expect(page.body.items).toHaveLength(1)
      traversed.push(page.body.items[0].sessionId)
      cursor = page.body.nextCursor
    }
    expect(cursor).toBeNull()
    expect(traversed).toEqual(
      complete.body.items.map((item: { sessionId: string }) => item.sessionId),
    )
    expect(
      (await manager.get(`/attendance/staff/open-sessions?branchId=${fx.id.a1}&cursor=invalid`))
        .status,
    ).toBe(400)
    expect(
      (await manager.get(`/attendance/staff/open-sessions?branchId=${fx.id.a1}&limit=101`)).status,
    ).toBe(400)
  })

  it('honors removed granular manager read/write grants before accessing staff card or clock tables', async () => {
    const card = await issue(await employee())
    for (const permission of ['attendance.write', 'attendance.read'] as const) {
      await withTenant(app.db, adminCtx(fx.org), (tx) =>
        tx.query(
          'INSERT INTO user_permission_overrides (organization_id,user_id,permission,granted) VALUES ($1,$2,$3,false)',
          [fx.org, fx.id.m1, permission],
        ),
      )
      try {
        expect((await scan(card, 'check_in', manager)).status).toBe(403)
        expect(
          (
            await manager.post(`/attendance/staff/cards/users/${card.userId}`, {
              branchId: fx.id.a1,
              expectedCardId: card.card.id,
            })
          ).status,
        ).toBe(403)
        expect((await revoke(card)).status).toBe(403)
        expect((await manager.get(endpoint(card.userId))).status).toBe(
          permission === 'attendance.read' ? 403 : 200,
        )
        expect((await manager.get(`/attendance/staff/movements?branchId=${fx.id.a1}`)).status).toBe(
          permission === 'attendance.read' ? 403 : 200,
        )
      } finally {
        await withTenant(app.db, adminCtx(fx.org), (tx) =>
          tx.query('DELETE FROM user_permission_overrides WHERE user_id = $1 AND permission = $2', [
            fx.id.m1,
            permission,
          ]),
        )
      }
    }
  })
})
