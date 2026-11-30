import { randomBytes } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { loadTenantContext, withTenant, type TenantContext, type TenantTx } from '../src'
import { adminCtx, buildWorld, insert, sqlState, type World } from './world'

let w: World
let scanner: TenantContext
let otherScanner: TenantContext
let cardId: string
let checkInId: string

async function scanActor(branchId: string, suffix: string): Promise<TenantContext> {
  let userId = ''
  await withTenant(w.db, adminCtx(w.org.a), async (tx) => {
    const roleId = await insert(tx, 'organization_roles', {
      organization_id: w.org.a,
      name: `Clock operator ${suffix}`,
      permissions: ['dashboard', 'attendance', 'attendance.staff.scan'],
      scope_mode: 'branches',
    })
    userId = await insert(tx, 'users', {
      organization_id: w.org.a,
      role: 'custom_staff',
      custom_role_id: roleId,
      name: `Operator ${suffix}`,
      email: w.email(`clock-${suffix}`),
    })
    w.id[`clockRole${suffix}`] = roleId
    await insert(tx, 'user_branches', {
      organization_id: w.org.a,
      user_id: userId,
      branch_id: branchId,
    })
  })
  return (await loadTenantContext(w.db, userId))!.context
}

async function movement(
  tx: TenantTx,
  direction: 'check_in' | 'check_out',
  branchId: string,
  sessionId?: string,
) {
  return tx.query<{ id: string; work_date: string; recorded_at: Date }>(
    `INSERT INTO staff_attendance_movements
      (organization_id,user_id,branch_id,work_date,direction,recorded_at,source,card_id,session_id,actor_id)
     VALUES ($1,$2,$3,'2020-01-01',$4,'2020-01-01T00:00:00Z','qr',$5,$6,$7)
     RETURNING id,work_date,recorded_at`,
    [w.org.a, w.id.t1, branchId, direction, cardId, sessionId ?? w.id.t1, scanner.userId],
  )
}

beforeAll(async () => {
  w = await buildWorld()
  scanner = await scanActor(w.id.a1!, 'one')
  otherScanner = await scanActor(w.id.a2!, 'two')
  await withTenant(w.db, adminCtx(w.org.a), async (tx) => {
    await insert(tx, 'user_branches', {
      organization_id: w.org.a,
      user_id: w.id.t1,
      branch_id: w.id.a2,
    })
    cardId = await insert(tx, 'staff_attendance_cards', {
      organization_id: w.org.a,
      user_id: w.id.t1,
      token_hash: randomBytes(32).toString('hex'),
    })
  })
})
afterAll(async () => w.close())

describe('staff badge isolation and immutable clock events', () => {
  it('minimal scanning reveals no private directory, payroll profiles or photographs', async () => {
    await withTenant(w.db, scanner, async (tx) => {
      const identities = (
        await tx.query('SELECT id,name,role,status FROM attendance_staff_identities')
      ).rows
      expect(identities.map((row) => row.id)).toContain(w.id.t1)
      expect(identities.map((row) => row.id)).not.toContain(w.id.t2)
      expect(identities.map((row) => row.id)).not.toContain(w.id.bAdmin)
      expect((await tx.query('SELECT * FROM users WHERE id<>$1', [scanner.userId])).rows).toEqual(
        [],
      )
      expect((await tx.query('SELECT * FROM staff_profiles')).rows).toEqual([])
      expect((await tx.query('SELECT * FROM staff_badge_profiles')).rows).toEqual([])
    })
    expect(
      await sqlState(
        withTenant(w.db, scanner, (tx) =>
          insert(tx, 'staff_attendance_cards', {
            organization_id: w.org.a,
            user_id: w.id.t1,
            token_hash: randomBytes(32).toString('hex'),
          }),
        ),
      ),
    ).toBe('42501')
    expect(
      await sqlState(
        withTenant(w.db, scanner, (tx) =>
          tx.query(`UPDATE attendance_staff_identities SET role='super_admin' WHERE id=$1`, [
            scanner.userId,
          ]),
        ),
      ),
    ).toBe('23001')
  })
  it('teacher and accountant legacy attendance access does not authorize scanning or other badges', async () => {
    for (const key of ['t1', 'acc1']) {
      const actor = await w.as(key)
      await withTenant(w.db, actor, async (tx) => {
        expect((await tx.query('SELECT * FROM staff_attendance_cards')).rows).toEqual([])
        expect(
          (await tx.query(`SELECT app.staff_attendance_scope($1) AS allowed`, [w.id.a1])).rows[0]
            ?.allowed,
        ).toBe(false)
      })
    }
  })
  it('keeps account self-updates working without granting direct identity projection writes', async () => {
    for (const key of ['t1', 'acc1']) {
      const actor = await w.as(key)
      await withTenant(w.db, actor, async (tx) => {
        const renamed = `Staff account ${key}`
        await tx.query('UPDATE users SET name=$1,last_login_at=now() WHERE id=$2', [
          renamed,
          w.id[key],
        ])
        expect(
          (await tx.query('SELECT name FROM attendance_staff_identities WHERE id=$1', [w.id[key]]))
            .rows[0]?.name,
        ).toBe(renamed)
      })
    }
  })
  it('enforces one active card and an issued card can only be revoked', async () => {
    expect(
      await sqlState(
        withTenant(w.db, adminCtx(w.org.a), (tx) =>
          insert(tx, 'staff_attendance_cards', {
            organization_id: w.org.a,
            user_id: w.id.t1,
            token_hash: randomBytes(32).toString('hex'),
          }),
        ),
      ),
    ).toBe('23505')
    expect(
      await sqlState(
        withTenant(w.db, adminCtx(w.org.a), (tx) =>
          tx.query(`UPDATE staff_attendance_cards SET token_hash=$1 WHERE id=$2`, [
            randomBytes(32).toString('hex'),
            cardId,
          ]),
        ),
      ),
    ).toBe('23001')
  })
  it('records server-clock arrival separately from approved attendance and payroll', async () => {
    const before = Date.now()
    const concurrent = await Promise.allSettled([
      withTenant(w.db, scanner, (tx) => movement(tx, 'check_in', w.id.a1!)),
      withTenant(w.db, scanner, (tx) => movement(tx, 'check_in', w.id.a1!)),
    ])
    expect(concurrent.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
    const rejected = concurrent.find((result) => result.status === 'rejected')
    expect(
      rejected?.status === 'rejected' ? (rejected.reason as { code?: string }).code : null,
    ).toBe('23001')
    await withTenant(w.db, scanner, async (tx) => {
      const recorded = (
        await tx.query<{ id: string; work_date: string; recorded_at: Date }>(
          `SELECT id,work_date,recorded_at FROM staff_attendance_movements WHERE user_id=$1 AND direction='check_in'`,
          [w.id.t1],
        )
      ).rows[0]!
      checkInId = recorded.id
      expect(recorded.recorded_at.getTime()).toBeGreaterThanOrEqual(before - 1000)
      expect(recorded.work_date).not.toBe('2020-01-01')
      const open = (
        await tx.query(`SELECT * FROM staff_attendance_open_sessions WHERE user_id=$1`, [w.id.t1])
      ).rows[0]!
      expect(open.session_id).toBe(checkInId)
    })
    await withTenant(w.db, adminCtx(w.org.a), async (tx) => {
      expect(
        (
          await tx.query(`SELECT count(*)::int AS n FROM staff_attendance WHERE user_id=$1`, [
            w.id.t1,
          ])
        ).rows[0]?.n,
      ).toBe(1)
      expect(
        (await tx.query(`SELECT base_salary_minor FROM staff_profiles WHERE user_id=$1`, [w.id.t1]))
          .rows[0]?.base_salary_minor,
      ).toBe(600000)
    })
  })
  it('keeps staff photographs manager-only even for historical upload ownership', async () => {
    let photoId = ''
    await withTenant(w.db, { ...adminCtx(w.org.a), userId: w.id.acc1! }, async (tx) => {
      photoId = await insert(tx, 'files', {
        organization_id: w.org.a,
        branch_id: w.id.a1,
        purpose: 'staff_photo',
        mime: 'image/png',
        storage_key: randomBytes(16).toString('hex'),
        size_bytes: 100,
        sha256: 'a'.repeat(64),
        scan_status: 'clean',
      })
      await tx.query(
        `INSERT INTO staff_badge_profiles(organization_id,user_id,photo_file_id) VALUES ($1,$2,$3)`,
        [w.org.a, w.id.t1, photoId],
      )
      expect(
        (
          await tx.query(`SELECT photo_file_id FROM staff_badge_profiles WHERE user_id=$1`, [
            w.id.t1,
          ])
        ).rows[0]?.photo_file_id,
      ).toBe(photoId)
    })
    for (const actor of [scanner, await w.as('acc1'), await w.as('t1')]) {
      await withTenant(w.db, actor, async (tx) => {
        expect((await tx.query(`SELECT * FROM files WHERE id=$1`, [photoId])).rows).toEqual([])
        expect((await tx.query('SELECT * FROM staff_badge_profiles')).rows).toEqual([])
      })
    }
    expect(
      await sqlState(
        withTenant(w.db, scanner, (tx) =>
          tx.query(
            `INSERT INTO staff_badge_profiles(organization_id,user_id,photo_file_id) VALUES ($1,$2,$3)`,
            [w.org.a, w.id.t1b, photoId],
          ),
        ),
      ),
    ).toBe('42501')
    await withTenant(w.db, adminCtx(w.org.a), async (tx) => {
      const wrong = await insert(tx, 'files', {
        organization_id: w.org.a,
        branch_id: w.id.a1,
        purpose: 'student_photo',
        mime: 'image/png',
        storage_key: randomBytes(16).toString('hex'),
        size_bytes: 100,
        sha256: 'b'.repeat(64),
        scan_status: 'clean',
      })
      expect(
        await sqlState(
          tx.query(`UPDATE staff_badge_profiles SET photo_file_id=$1 WHERE user_id=$2`, [
            wrong,
            w.id.t1,
          ]),
        ),
      ).toBe('23514')
    })
  })
  it('blocks simultaneous sessions in another branch without exposing that branch history', async () => {
    await withTenant(w.db, otherScanner, async (tx) => {
      expect((await tx.query('SELECT * FROM staff_attendance_movements')).rows).toEqual([])
      expect(
        (
          await tx.query('SELECT branch_id FROM staff_attendance_open_sessions WHERE user_id=$1', [
            w.id.t1,
          ])
        ).rows[0]?.branch_id,
      ).toBe(w.id.a1)
    })
    expect(
      await sqlState(withTenant(w.db, otherScanner, (tx) => movement(tx, 'check_in', w.id.a2!))),
    ).toBe('23001')
    expect(
      await sqlState(
        withTenant(w.db, otherScanner, (tx) => movement(tx, 'check_out', w.id.a2!, checkInId)),
      ),
    ).toBe('23001')
  })
  it('closes the explicit same-branch session and cannot mutate or silently toggle history', async () => {
    await withTenant(w.db, scanner, async (tx) => {
      const departure = (await movement(tx, 'check_out', w.id.a1!, checkInId)).rows[0]!
      const arrival = (
        await tx.query('SELECT work_date,recorded_at FROM staff_attendance_movements WHERE id=$1', [
          checkInId,
        ])
      ).rows[0]!
      expect(departure.work_date).toBe(arrival.work_date)
      expect(departure.recorded_at.getTime()).toBeGreaterThanOrEqual(arrival.recorded_at.getTime())
      expect((await tx.query('SELECT * FROM staff_attendance_open_sessions')).rows).toEqual([])
    })
    expect(
      await sqlState(
        withTenant(w.db, scanner, (tx) => movement(tx, 'check_out', w.id.a1!, checkInId)),
      ),
    ).toBe('23001')
    expect(
      await sqlState(withTenant(w.db, scanner, (tx) => movement(tx, 'check_in', w.id.a1!))),
    ).toBe('23505')
    for (const statement of [
      "UPDATE staff_attendance_movements SET source='usb'",
      'DELETE FROM staff_attendance_movements',
      'TRUNCATE staff_attendance_movements',
    ])
      expect(await sqlState(withTenant(w.db, scanner, (tx) => tx.query(statement)))).toBe('42501')
  })
  it('keeps lost cards revocable for inactive staff and rejects new cards/scans', async () => {
    await withTenant(w.db, adminCtx(w.org.a), (tx) =>
      tx.query(`UPDATE users SET status='inactive' WHERE id=$1`, [w.id.t1]),
    )
    expect(
      await sqlState(withTenant(w.db, scanner, (tx) => movement(tx, 'check_in', w.id.a1!))),
    ).toBe('23514')
    await withTenant(w.db, adminCtx(w.org.a), (tx) =>
      tx.query(`UPDATE staff_attendance_cards SET revoked_at=now() WHERE id=$1`, [cardId]),
    )
    expect(
      await sqlState(
        withTenant(w.db, adminCtx(w.org.a), (tx) =>
          insert(tx, 'staff_attendance_cards', {
            organization_id: w.org.a,
            user_id: w.id.t1,
            token_hash: randomBytes(32).toString('hex'),
          }),
        ),
      ),
    ).toBe('23514')
  })
  it('lets only the original branch manager close an orphan session at server time with a reason', async () => {
    let userId = ''
    let badgeId = ''
    let sessionId = ''
    await withTenant(w.db, adminCtx(w.org.a), async (tx) => {
      userId = await insert(tx, 'users', {
        organization_id: w.org.a,
        role: 'teacher',
        name: 'Reviewed employee',
        email: w.email('reviewed'),
      })
      await insert(tx, 'user_branches', {
        organization_id: w.org.a,
        user_id: userId,
        branch_id: w.id.a1,
      })
      badgeId = await insert(tx, 'staff_attendance_cards', {
        organization_id: w.org.a,
        user_id: userId,
        token_hash: randomBytes(32).toString('hex'),
      })
    })
    await withTenant(w.db, scanner, async (tx) => {
      const row = (
        await tx.query<{ id: string }>(
          `INSERT INTO staff_attendance_movements(organization_id,user_id,branch_id,work_date,direction,source,card_id,session_id,actor_id)
         VALUES ($1,$2,$3,'2020-01-01','check_in','qr',$4,$2,$5) RETURNING id`,
          [w.org.a, userId, w.id.a1, badgeId, scanner.userId],
        )
      ).rows[0]!
      sessionId = row.id
    })
    await withTenant(w.db, adminCtx(w.org.a), async (tx) => {
      await tx.query(`UPDATE users SET status='inactive' WHERE id=$1`, [userId])
      await tx.query(`UPDATE staff_attendance_cards SET revoked_at=now() WHERE id=$1`, [badgeId])
      await tx.query(`DELETE FROM user_branches WHERE user_id=$1`, [userId])
    })
    const close = (context: TenantContext, reason: string | null, originalBadge = badgeId) =>
      withTenant(w.db, context, (tx) =>
        tx.query<{ recorded_at: Date; review_reason: string }>(
          `INSERT INTO staff_attendance_movements(organization_id,user_id,branch_id,work_date,direction,recorded_at,source,review_reason,card_id,session_id,actor_id)
         VALUES ($1,$2,$3,'2020-01-01','check_out','2020-01-01T00:00:00Z','review',$4,$5,$6,$7)
         RETURNING recorded_at,review_reason`,
          [w.org.a, userId, w.id.a1, reason, originalBadge, sessionId, context.userId],
        ),
      )
    const manager = await w.as('m1')
    await withTenant(w.db, manager, async (tx) => {
      expect(
        (
          await tx.query('SELECT session_id FROM staff_attendance_open_sessions WHERE user_id=$1', [
            userId,
          ])
        ).rows[0]?.session_id,
      ).toBe(sessionId)
      expect(
        (await tx.query('SELECT name FROM attendance_staff_identities WHERE id=$1', [userId]))
          .rows[0]?.name,
      ).toBe('Reviewed employee')
    })
    expect(await sqlState(close(scanner, 'Forgot to scan out'))).toBe('42501')
    expect(await sqlState(close(await w.as('m2'), 'Forgot to scan out'))).toBe('42501')
    expect(await sqlState(close(manager, ' '))).toBe('23514')
    expect(await sqlState(close(manager, 'Forgot to scan out', cardId))).toBe('23514')
    const readOnly = {
      ...manager,
      permissions: manager.permissions!.filter((key) => key !== 'attendance.write'),
    }
    expect(await sqlState(close(readOnly, 'Forgot to scan out'))).toBe('42501')
    const before = Date.now()
    const row = (await close(manager, '  Forgot to scan out  ')).rows[0]!
    expect(row.recorded_at.getTime()).toBeGreaterThanOrEqual(before - 1000)
    expect(row.review_reason).toBe('Forgot to scan out')
    await withTenant(w.db, manager, async (tx) => {
      expect(
        (await tx.query('SELECT * FROM staff_attendance_open_sessions WHERE user_id=$1', [userId]))
          .rows,
      ).toEqual([])
      expect(
        (await tx.query('SELECT * FROM staff_attendance WHERE user_id=$1', [userId])).rows,
      ).toEqual([])
    })
    expect(await sqlState(close(manager, 'Duplicate review'))).toBe('23001')
  })
  it('waits for a branch archive and rejects scanning against the newly inactive branch', async () => {
    let userId = ''
    let badgeId = ''
    await withTenant(w.db, adminCtx(w.org.a), async (tx) => {
      userId = await insert(tx, 'users', {
        organization_id: w.org.a,
        role: 'teacher',
        name: 'Branch race employee',
        email: w.email('branch-race'),
      })
      await insert(tx, 'user_branches', {
        organization_id: w.org.a,
        user_id: userId,
        branch_id: w.id.a1,
      })
      badgeId = await insert(tx, 'staff_attendance_cards', {
        organization_id: w.org.a,
        user_id: userId,
        token_hash: randomBytes(32).toString('hex'),
      })
    })
    let releaseArchive!: () => void
    let branchLocked!: () => void
    const archiveGate = new Promise<void>((resolve) => {
      releaseArchive = resolve
    })
    const locked = new Promise<void>((resolve) => {
      branchLocked = resolve
    })
    const archive = withTenant(w.db, adminCtx(w.org.a), async (tx) => {
      await tx.query(`UPDATE branches SET status='inactive' WHERE id=$1`, [w.id.a1])
      branchLocked()
      await archiveGate
    })
    await locked
    let scanFinished = false
    const scan = sqlState(
      withTenant(w.db, scanner, (tx) =>
        tx.query(
          `INSERT INTO staff_attendance_movements(organization_id,user_id,branch_id,work_date,direction,source,card_id,session_id,actor_id)
       VALUES ($1,$2,$3,'2020-01-01','check_in','qr',$4,$2,$5)`,
          [w.org.a, userId, w.id.a1, badgeId, scanner.userId],
        ),
      ),
    ).then((state) => {
      scanFinished = true
      return state
    })
    try {
      await new Promise((resolve) => setTimeout(resolve, 40))
      expect(scanFinished).toBe(false)
    } finally {
      releaseArchive()
    }
    await archive
    try {
      expect(await scan).toBe('23514')
    } finally {
      await withTenant(w.db, adminCtx(w.org.a), (tx) =>
        tx.query(`UPDATE branches SET status='active' WHERE id=$1`, [w.id.a1]),
      )
    }
  })
  it('removing the current custom capability bounds a stale scanner context', async () => {
    await withTenant(w.db, adminCtx(w.org.a), (tx) =>
      tx.query(
        `UPDATE organization_roles SET permissions=array_remove(permissions,'attendance.staff.scan') WHERE id=$1`,
        [w.id.clockRoleone],
      ),
    )
    await withTenant(w.db, scanner, async (tx) => {
      expect((await tx.query('SELECT * FROM staff_attendance_cards')).rows).toEqual([])
      expect((await tx.query('SELECT * FROM staff_attendance_movements')).rows).toEqual([])
    })
  })
})
