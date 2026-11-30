/** Sessions, one-time tokens, 2FA and share links: who can see and change them. */
import { createHash, randomBytes } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  findAuthTokenByHash,
  findSessionByTokenHash,
  findShareLinkByTokenHash,
  loadTenantContext,
  withTenant,
} from '../src'
import { RLS_VIOLATION, adminCtx, buildWorld, countAs, insert, sqlState, type World } from './world'

let w: World
beforeAll(async () => {
  w = await buildWorld()
})
afterAll(async () => {
  await w.close()
})

const hash = (token: string) => createHash('sha256').update(token).digest('hex')
const future = (ms = 3_600_000) => new Date(Date.now() + ms)

async function makeSession(user: string, token = randomBytes(32).toString('base64url')) {
  const familyId =
    (await w.as('adminA')) &&
    (await withTenant(
      w.db,
      adminCtx(w.org.a),
      async (tx) => (await tx.query<{ id: string }>('SELECT app.uuid_v7() AS id')).rows[0]!.id,
    ))
  await withTenant(w.db, await w.as(user), (tx) =>
    insert(
      tx,
      'sessions',
      {
        organization_id: w.org.a,
        user_id: w.id[user],
        family_id: familyId,
        token_hash: hash(token),
        expires_at: future(),
        family_expires_at: future(86_400_000),
      },
      false,
    ),
  )
  return { token, familyId }
}

describe('refresh-token sessions', () => {
  it('are found by token hash before sign-in, and only that one', async () => {
    const { token } = await makeSession('t1')
    await makeSession('t1b')
    const found = await findSessionByTokenHash(w.db, hash(token))
    expect(found).toMatchObject({
      userId: w.id.t1,
      organizationId: w.org.a,
      rotatedAt: null,
      revokedAt: null,
    })
    expect(await findSessionByTokenHash(w.db, hash('not-a-real-token'))).toBeNull()
    expect(await findSessionByTokenHash(w.db, 'x'.repeat(64))).toBeNull()
  })

  it('a person sees and revokes only their own sessions', async () => {
    await makeSession('t1')
    expect(await countAs(w, 't1', 'sessions')).toBeGreaterThanOrEqual(2)
    expect(await countAs(w, 't1b', 'sessions', 'user_id = $1', [w.id.t1])).toBe(0)
    const stolen = await withTenant(w.db, await w.as('t1b'), (tx) =>
      tx.query(`UPDATE sessions SET revoked_at = now() WHERE user_id = $1`, [w.id.t1]),
    )
    expect(stolen.rowCount).toBe(0)
    const own = await withTenant(w.db, await w.as('t1'), (tx) =>
      tx.query(
        `UPDATE sessions SET revoked_at = now(), revoked_reason = 'logout' WHERE user_id = $1`,
        [w.id.t1],
      ),
    )
    expect(own.rowCount).toBeGreaterThanOrEqual(2)
  })

  it('a branch manager can end the sessions of their own staff, not of managers or other branches', async () => {
    await makeSession('t1')
    await makeSession('t2')
    await makeSession('m2')
    const ctx = await w.as('m1')
    const own = await withTenant(w.db, ctx, (tx) =>
      tx.query(`UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, [
        w.id.t1,
      ]),
    )
    const otherBranch = await withTenant(w.db, ctx, (tx) =>
      tx.query(`UPDATE sessions SET revoked_at = now() WHERE user_id = $1`, [w.id.t2]),
    )
    const manager = await withTenant(w.db, ctx, (tx) =>
      tx.query(`UPDATE sessions SET revoked_at = now() WHERE user_id = $1`, [w.id.m2]),
    )
    expect(own.rowCount).toBeGreaterThanOrEqual(1)
    expect(otherBranch.rowCount).toBe(0)
    expect(manager.rowCount).toBe(0)
  })

  it('cannot be forged for someone else, and parents/reporting cannot read them', async () => {
    const code = await sqlState(
      withTenant(w.db, await w.as('t1'), (tx) =>
        insert(
          tx,
          'sessions',
          {
            organization_id: w.org.a,
            user_id: w.id.m1,
            family_id: w.id.a1,
            token_hash: hash(randomBytes(8).toString('hex')),
            expires_at: future(),
            family_expires_at: future(),
          },
          false,
        ),
      ),
    )
    expect(code).toBe(RLS_VIOLATION)
    expect(await countAs(w, 'p1', 'sessions', 'user_id <> $1', [w.id.p1])).toBe(0)
  })

  it('never outlive their family and store only hashes', async () => {
    const code = await sqlState(
      withTenant(w.db, await w.as('t1'), (tx) =>
        insert(
          tx,
          'sessions',
          {
            organization_id: w.org.a,
            user_id: w.id.t1,
            family_id: w.id.a1,
            token_hash: 'plain-token',
            expires_at: future(),
            family_expires_at: future(),
          },
          false,
        ),
      ),
    )
    expect(code).toBe('23514')
    const late = await sqlState(
      withTenant(w.db, await w.as('t1'), (tx) =>
        insert(
          tx,
          'sessions',
          {
            organization_id: w.org.a,
            user_id: w.id.t1,
            family_id: w.id.a1,
            token_hash: hash('x1'),
            expires_at: future(86_400_000),
            family_expires_at: future(1000),
          },
          false,
        ),
      ),
    )
    expect(late).toBe('23514')
  })
})

describe('activation and reset tokens', () => {
  it('are issued by admin or the branch manager for accounts they manage, found by hash, single-purpose', async () => {
    const token = randomBytes(32).toString('base64url')
    await withTenant(w.db, await w.as('m1'), (tx) =>
      insert(
        tx,
        'auth_tokens',
        {
          organization_id: w.org.a,
          user_id: w.id.t1,
          purpose: 'activation',
          token_hash: hash(token),
          expires_at: future(),
        },
        false,
      ),
    )
    expect(await findAuthTokenByHash(w.db, hash(token))).toMatchObject({
      userId: w.id.t1,
      purpose: 'activation',
      usedAt: null,
    })
    // not for a manager of another branch, an admin, or an unrelated teacher
    for (const target of ['m2', 'admin', 't2']) {
      const code = await sqlState(
        withTenant(w.db, await w.as('m1'), (tx) =>
          insert(
            tx,
            'auth_tokens',
            {
              organization_id: w.org.a,
              user_id: w.id[target],
              purpose: 'activation',
              token_hash: hash(randomBytes(8).toString('hex')),
              expires_at: future(),
            },
            false,
          ),
        ),
      )
      expect(code, target).toBe(RLS_VIOLATION)
    }
  })

  it('a person can only request a password reset for themselves', async () => {
    const own = await sqlState(
      withTenant(w.db, await w.as('p1'), (tx) =>
        insert(
          tx,
          'auth_tokens',
          {
            organization_id: w.org.a,
            user_id: w.id.p1,
            purpose: 'password_reset',
            token_hash: hash('r1'),
            expires_at: future(),
          },
          false,
        ),
      ),
    )
    const activation = await sqlState(
      withTenant(w.db, await w.as('p1'), (tx) =>
        insert(
          tx,
          'auth_tokens',
          {
            organization_id: w.org.a,
            user_id: w.id.p1,
            purpose: 'activation',
            token_hash: hash('r2'),
            expires_at: future(),
          },
          false,
        ),
      ),
    )
    const other = await sqlState(
      withTenant(w.db, await w.as('p1'), (tx) =>
        insert(
          tx,
          'auth_tokens',
          {
            organization_id: w.org.a,
            user_id: w.id.p2,
            purpose: 'password_reset',
            token_hash: hash('r3'),
            expires_at: future(),
          },
          false,
        ),
      ),
    )
    expect([own, activation, other]).toEqual(['', RLS_VIOLATION, RLS_VIOLATION])
  })
})

describe('two-factor secrets', () => {
  it('are private to their owner; the super admin can only remove them (to let someone re-enrol)', async () => {
    await withTenant(w.db, await w.as('m1'), (tx) =>
      insert(
        tx,
        'user_totp',
        { organization_id: w.org.a, user_id: w.id.m1, secret_encrypted: 'v1:a:b:c' },
        false,
      ),
    )
    expect(await countAs(w, 'm1', 'user_totp')).toBe(1)
    for (const who of ['m2', 't1', 'acc1']) expect(await countAs(w, who, 'user_totp'), who).toBe(0)
    expect(
      await sqlState(
        withTenant(w.db, await w.as('m1'), (tx) =>
          insert(
            tx,
            'user_totp',
            { organization_id: w.org.a, user_id: w.id.m1, secret_encrypted: 'plain-secret' },
            false,
          ),
        ),
      ),
    ).toBeTruthy()
    expect(
      await sqlState(
        withTenant(w.db, adminCtx(w.org.a), (tx) =>
          tx.query("UPDATE user_totp SET secret_encrypted = 'v1:x:y:z'"),
        ),
      ),
    ).toBeTruthy() // an admin cannot replace a secret
    const reset = await withTenant(w.db, adminCtx(w.org.a), (tx) =>
      tx.query('DELETE FROM user_totp WHERE user_id = $1', [w.id.m1]),
    )
    expect(reset.rowCount).toBe(1)
  })
})

describe('share links', () => {
  it('are found by hash, revoked automatically when the child withdraws, and managed per branch', async () => {
    const token = randomBytes(32).toString('base64url')
    let linkId = ''
    await withTenant(w.db, await w.as('m1'), async (tx) => {
      linkId = await insert(tx, 'share_links', {
        organization_id: w.org.a,
        branch_id: w.id.a1,
        student_id: w.id.s2,
        scope: 'enrollment_contract',
        token_hash: hash(token),
        expires_at: future(7 * 86_400_000),
      })
    })
    expect(await findShareLinkByTokenHash(w.db, hash(token))).toMatchObject({
      id: linkId,
      studentId: w.id.s2,
      revokedAt: null,
    })
    expect(await findShareLinkByTokenHash(w.db, hash('nope'))).toBeNull()
    expect(await countAs(w, 'm2', 'share_links', 'id = $1', [linkId])).toBe(0)
    expect(await countAs(w, 't1b', 'share_links')).toBe(0)

    await withTenant(w.db, await w.as('m1'), (tx) =>
      tx.query(
        `UPDATE students SET status = 'withdrawn', withdrawn_on = current_date WHERE id = $1`,
        [w.id.s2],
      ),
    )
    const after = await findShareLinkByTokenHash(w.db, hash(token))
    expect(after?.revokedAt).toBeInstanceOf(Date)
  })

  it('a manager cannot create a link for another branch’s child', async () => {
    const code = await sqlState(
      withTenant(w.db, await w.as('m1'), (tx) =>
        insert(
          tx,
          'share_links',
          {
            organization_id: w.org.a,
            branch_id: w.id.a1,
            student_id: w.id.s3,
            scope: 'enrollment_contract',
            token_hash: hash(randomBytes(8).toString('hex')),
            expires_at: future(),
          },
          false,
        ),
      ),
    )
    expect(code).toBe(RLS_VIOLATION)
  })
})

describe('permission overrides are part of the resolved context', () => {
  it('loadTenantContext returns them', async () => {
    await withTenant(w.db, await w.as('m1'), (tx) =>
      insert(
        tx,
        'user_permission_overrides',
        { organization_id: w.org.a, user_id: w.id.t1, permission: 'reports', granted: true },
        false,
      ),
    )
    const loaded = (await loadTenantContext(w.db, w.id.t1))!
    expect(loaded.user.permissionOverrides).toMatchObject({ reports: true })
  })
})
