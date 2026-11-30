import pg from 'pg'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  createDatabase,
  loadTenantContext,
  withTenant,
  type TenantContext,
  type TenantTx,
} from '../src'
import { buildWorld, env, insert, rowsAs, sqlState, type World } from './world'

let w: World
let admin: TenantContext
beforeEach(async () => {
  w = await buildWorld()
  admin = await w.as('admin')
})
afterEach(async () => {
  await w.close()
})

type Entry = { branchId: string; classId?: string | null; from?: string; until?: string | null }
async function fresh(key: string): Promise<TenantContext> {
  // World.as caches a context so RLS suites can exercise stale requests. This
  // suite also verifies the authoritative loader's result on a new request.
  return (await loadTenantContext(w.db, w.id[key]!))!.context
}
async function appendIn(
  tx: TenantTx,
  target: string,
  entries: Entry[],
  revision = '1',
  overrides: Record<string, unknown> = {},
) {
  const role = (
    await tx.query<{ role: string; custom_role_id: string | null; scope_mode: string | null }>(
      `SELECT u.role,u.custom_role_id,r.scope_mode FROM users u LEFT JOIN organization_roles r
       ON r.id=u.custom_role_id WHERE u.id=$1`,
      [target],
    )
  ).rows[0]!
  await tx.query(
    `INSERT INTO staff_nursery_assignment_versions(organization_id,user_id,revision,role,custom_role_id,scope_mode,reason,created_by,created_at,entry_count)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,coalesce($9::timestamptz,now()),$10)`,
    [
      overrides.organization_id ?? w.org.a,
      target,
      revision,
      overrides.role ?? role.role,
      overrides.custom_role_id ?? role.custom_role_id,
      overrides.scope_mode ?? role.scope_mode ?? (role.role === 'teacher' ? 'classes' : 'branches'),
      overrides.reason ?? 'تحديد نطاق عمل الموظف',
      overrides.created_by ?? null,
      overrides.created_at ?? null,
      overrides.entry_count ?? entries.length,
    ],
  )
  for (const [index, entry] of entries.entries()) {
    await tx.query(
      `INSERT INTO staff_nursery_assignment_entries(organization_id,user_id,revision,entry_index,branch_id,class_id,valid_from,valid_until)
        VALUES($1,$2,$3,$4,$5,$6,coalesce($7::date,app.organization_today()),$8)`,
      [
        w.org.a,
        target,
        revision,
        index,
        entry.branchId,
        entry.classId ?? null,
        entry.from ?? null,
        entry.until ?? null,
      ],
    )
  }
  const branches = [...new Set(entries.map((entry) => entry.branchId))]
  const classes = entries.flatMap((entry) => (entry.classId ? [entry.classId] : []))
  const teacherClasses = role.role === 'teacher' ? classes : []
  const customClasses = role.role === 'custom_staff' ? classes : []
  await tx.query(
    'DELETE FROM user_class_scopes WHERE user_id=$1 AND NOT(class_id=ANY($2::uuid[]))',
    [target, customClasses],
  )
  await tx.query('DELETE FROM class_teachers WHERE user_id=$1 AND NOT(class_id=ANY($2::uuid[]))', [
    target,
    teacherClasses,
  ])
  await tx.query('DELETE FROM user_branches WHERE user_id=$1 AND NOT(branch_id=ANY($2::uuid[]))', [
    target,
    branches,
  ])
  for (const branchId of branches)
    await tx.query(
      'INSERT INTO user_branches(organization_id,user_id,branch_id) VALUES($1,$2,$3) ON CONFLICT(user_id,branch_id) DO NOTHING',
      [w.org.a, target, branchId],
    )
  for (const classId of teacherClasses)
    await tx.query(
      'INSERT INTO class_teachers(organization_id,user_id,class_id) VALUES($1,$2,$3) ON CONFLICT(class_id,user_id) DO NOTHING',
      [w.org.a, target, classId],
    )
  for (const classId of customClasses)
    await tx.query(
      'INSERT INTO user_class_scopes(organization_id,user_id,branch_id,class_id) VALUES($1,$2,$3,$4) ON CONFLICT(user_id,class_id) DO NOTHING',
      [w.org.a, target, entries.find((entry) => entry.classId === classId)!.branchId, classId],
    )
}
const append = (
  target: string,
  entries: Entry[],
  revision = '1',
  overrides: Record<string, unknown> = {},
  ctx = admin,
) => withTenant(w.db, ctx, (tx) => appendIn(tx, target, entries, revision, overrides))
async function scope(ctx: TenantContext) {
  return withTenant(
    w.db,
    ctx,
    async (tx) =>
      (
        await tx.query<{ branches: string[]; classes: string[] }>(
          'SELECT app.branch_ids() branches,app.class_ids() classes',
        )
      ).rows[0]!,
  )
}

describe('dated nursery staff assignments', () => {
  it('preserves legacy scopes and staff visibility until an explicit snapshot is recorded', async () => {
    const teacher = await fresh('t1')
    expect(await scope(teacher)).toEqual({ branches: [w.id.a1], classes: [w.id.c1] })
    expect((await rowsAs(w, 't1', 'SELECT id FROM students')).map((r) => r.id)).toEqual([w.id.s1])
  })

  it('loads explicit branches/classes per request and synchronizes the compatibility projection', async () => {
    await append(w.id.t1!, [{ branchId: w.id.a2!, classId: w.id.c3! }])
    const teacher = await fresh('t1')
    expect(teacher.branchIds).toEqual([w.id.a2])
    expect(teacher.classIds).toEqual([w.id.c3])
    expect(await scope(teacher)).toEqual({ branches: [w.id.a2], classes: [w.id.c3] })
    expect((await rowsAs(w, 't1', 'SELECT id FROM students')).map((r) => r.id)).toEqual([w.id.s3])
    expect(
      (
        await rowsAs(w, 'admin', 'SELECT branch_id FROM user_branches WHERE user_id=$1', [w.id.t1])
      ).map((r) => r.branch_id),
    ).toEqual([w.id.a2])
  })

  it('checks the latest snapshot against stale scope GUCs and never expands a narrowed authenticated context', async () => {
    const old = await fresh('t1')
    await append(w.id.t1!, [{ branchId: w.id.a2!, classId: w.id.c3! }])
    expect(await scope(old)).toEqual({ branches: [], classes: [] })
    const current = await fresh('t1')
    expect(await scope({ ...current, branchIds: [], classIds: [] })).toEqual({
      branches: [],
      classes: [],
    })
    expect(
      await scope({ ...current, branchIds: [w.id.a1!, w.id.a2!], classIds: [w.id.c1!, w.id.c3!] }),
    ).toEqual({ branches: [w.id.a2], classes: [w.id.c3] })
  })

  it('an explicit empty latest snapshot denies scopes without falling back to old links or versions', async () => {
    await append(w.id.t1!, [{ branchId: w.id.a1!, classId: w.id.c1! }])
    const cached = await fresh('t1')
    await append(w.id.t1!, [], '2')
    expect(await scope(cached)).toEqual({ branches: [], classes: [] })
    expect((await fresh('t1')).branchIds).toEqual([])
    expect(await rowsAs(w, 't1', 'SELECT id FROM students')).toEqual([])
  })

  it('loads the numerically latest revision after the schedule reaches two digits', async () => {
    for (let revision = 1; revision <= 9; revision++)
      await append(w.id.t1!, [{ branchId: w.id.a1!, classId: w.id.c1! }], String(revision))
    await append(w.id.t1!, [], '10')
    const current = await fresh('t1')
    expect(current.branchIds).toEqual([])
    expect(current.classIds).toEqual([])
    expect(await scope(current)).toEqual({ branches: [], classes: [] })
  })

  it('uses inclusive organization-local dates and a future or expired latest snapshot grants nothing', async () => {
    const day = (
      await rowsAs<{ day: string }>(w, 'admin', 'SELECT app.organization_today()::text AS "day"')
    )[0]!.day
    await append(w.id.t1!, [{ branchId: w.id.a1!, classId: w.id.c1!, from: day, until: day }])
    const cached = await fresh('t1')
    expect((await scope(cached)).classes).toEqual([w.id.c1])
    await append(w.id.t1!, [{ branchId: w.id.a1!, classId: w.id.c1!, from: '2100-01-01' }], '2')
    expect(await scope(cached)).toEqual({ branches: [], classes: [] })
    await append(
      w.id.t1!,
      [{ branchId: w.id.a1!, classId: w.id.c1!, from: '2000-01-01', until: '2000-01-02' }],
      '3',
    )
    expect(await scope(cached)).toEqual({ branches: [], classes: [] })
  })

  it('allows several periods for one target and evaluates employment on the requested date', async () => {
    const day = (
      await rowsAs<{ day: string }>(w, 'admin', 'SELECT app.organization_today()::text AS "day"')
    )[0]!.day
    await append(w.id.t1!, [
      { branchId: w.id.a1!, classId: w.id.c1!, from: '2000-01-01', until: '2000-01-02' },
      { branchId: w.id.a1!, classId: w.id.c1!, from: day, until: day },
      { branchId: w.id.a1!, classId: w.id.c1!, from: '2100-01-01', until: '2100-01-02' },
    ])
    expect(await scope(await fresh('t1'))).toEqual({ branches: [w.id.a1], classes: [w.id.c1] })
    expect(
      await rowsAs(
        w,
        'admin',
        `SELECT
      app.staff_nursery_teacher_in_class($1,$2) teaching,
      app.staff_nursery_user_in_branch($1,$3,'2000-01-02') past,
      app.staff_nursery_user_in_branch($1,$3,'2099-01-01') gap,
      app.staff_nursery_user_in_branch($1,$3,'2100-01-01') future`,
        [w.id.t1, w.id.c1, w.id.a1],
      ),
    ).toEqual([{ teaching: true, past: true, gap: false, future: true }])
    expect(
      await rowsAs(
        w,
        'admin',
        'SELECT count(*)::integer count FROM class_teachers WHERE user_id=$1',
        [w.id.t1],
      ),
    ).toEqual([{ count: 1 }])
  })

  it('rejects incomplete snapshots and missing compatibility projections at commit', async () => {
    expect(
      await sqlState(
        append(w.id.t1!, [{ branchId: w.id.a1!, classId: w.id.c1! }], '1', { entry_count: 2 }),
      ),
    ).toBe('23514')
    expect(
      await sqlState(
        withTenant(w.db, admin, (tx) =>
          tx.query(
            `INSERT INTO staff_nursery_assignment_versions(organization_id,user_id,revision,role,scope_mode,reason,entry_count)
       VALUES($1,$2,1,'teacher','classes','missing projection sync',0)`,
            [w.org.a, w.id.t1],
          ),
        ),
      ),
    ).toBe('23514')
    expect(
      await rowsAs(w, 'admin', 'SELECT revision FROM staff_nursery_assignment_versions'),
    ).toEqual([])
    expect(
      await rowsAs(w, 'admin', 'SELECT revision FROM staff_nursery_assignment_markers'),
    ).toEqual([])
  })

  it('keeps teacher branch employment independent from class teaching access', async () => {
    await append(w.id.t1!, [{ branchId: w.id.a2! }])
    const current = await fresh('t1')
    expect(await scope(current)).toEqual({ branches: [w.id.a2], classes: [] })
    expect(await rowsAs(w, 't1', 'SELECT id FROM classes')).toEqual([])
    expect(await rowsAs(w, 't1', 'SELECT id FROM students')).toEqual([])
  })

  it('enforces branch-only accountant/manager ceilings and matching active branches/classes', async () => {
    expect(await sqlState(append(w.id.acc1!, [{ branchId: w.id.a1!, classId: w.id.c1! }]))).toBe(
      '23514',
    )
    expect(await sqlState(append(w.id.m1!, [{ branchId: w.id.a1!, classId: w.id.c1! }]))).toBe(
      '23514',
    )
    expect(await sqlState(append(w.id.t1!, [{ branchId: w.id.a1!, classId: w.id.c3! }]))).toBe(
      '23514',
    )
    await withTenant(w.db, admin, (tx) =>
      tx.query("UPDATE branches SET status='inactive' WHERE id=$1", [w.id.a2]),
    )
    expect(await sqlState(append(w.id.t1!, [{ branchId: w.id.a2! }]))).toBe('23514')
    await withTenant(w.db, admin, (tx) =>
      tx.query("UPDATE classes SET status='inactive' WHERE id=$1", [w.id.c1]),
    )
    expect(await sqlState(append(w.id.t1!, [{ branchId: w.id.a1!, classId: w.id.c1! }]))).toBe(
      '23514',
    )
    await append(w.id.acc1!, [{ branchId: w.id.a1! }])
    expect((await w.as('acc1')).classIds).toEqual([])
  })

  it('role changes require a new fingerprint rather than inferring broader authority', async () => {
    await append(w.id.t1!, [{ branchId: w.id.a1!, classId: w.id.c1! }])
    await withTenant(w.db, admin, (tx) =>
      tx.query("UPDATE users SET role='accountant' WHERE id=$1", [w.id.t1]),
    )
    const current = await fresh('t1')
    expect(current.role).toBe('accountant')
    expect(await scope(current)).toEqual({ branches: [], classes: [] })
    expect(
      await rowsAs(
        w,
        'admin',
        'SELECT app.staff_nursery_teacher_in_class($1,$2) teaching,app.staff_nursery_user_in_branch($1,$3) employed',
        [w.id.t1, w.id.c1, w.id.a1],
      ),
    ).toEqual([{ teaching: false, employed: false }])
    await append(w.id.t1!, [{ branchId: w.id.a2! }], '2')
    expect((await fresh('t1')).branchIds).toEqual([w.id.a2])
  })

  it('custom role label/permission updates preserve scopes while scope mode changes deny them', async () => {
    let customRole: string
    let customUser: string
    await withTenant(w.db, admin, async (tx) => {
      customRole = await insert(tx, 'organization_roles', {
        organization_id: w.org.a,
        name: 'Staff assignment custom',
        permissions: ['classes', 'classes.read', 'students', 'students.read'],
        scope_mode: 'classes',
      })
      customUser = await insert(tx, 'users', {
        organization_id: w.org.a,
        role: 'custom_staff',
        custom_role_id: customRole,
        name: 'Custom dated staff',
        email: w.email('custom'),
      })
    })
    await append(customUser!, [{ branchId: w.id.a1!, classId: w.id.c1! }])
    expect((await loadTenantContext(w.db, customUser!))!.context.classIds).toEqual([w.id.c1])
    await withTenant(w.db, admin, (tx) =>
      tx.query('UPDATE organization_roles SET name=$1,permissions=$2 WHERE id=$3', [
        'Renamed role',
        ['classes', 'classes.read'],
        customRole!,
      ]),
    )
    expect((await loadTenantContext(w.db, customUser!))!.context.classIds).toEqual([w.id.c1])
    await withTenant(w.db, admin, (tx) =>
      tx.query("UPDATE organization_roles SET scope_mode='branches' WHERE id=$1", [customRole!]),
    )
    expect((await loadTenantContext(w.db, customUser!))!.context.branchIds).toEqual([])
    expect(
      await sqlState(append(customUser!, [{ branchId: w.id.a1!, classId: w.id.c1! }], '2')),
    ).toBe('23514')
    await append(customUser!, [{ branchId: w.id.a2! }], '2')
    expect((await loadTenantContext(w.db, customUser!))!.context.branchIds).toEqual([w.id.a2])
    await withTenant(w.db, admin, (tx) =>
      tx.query("UPDATE organization_roles SET status='inactive' WHERE id=$1", [customRole!]),
    )
    expect(await loadTenantContext(w.db, customUser!)).toBeNull()
  })

  it('requires an administrator, current role fingerprint, exact next revision, dates and actor provenance', async () => {
    expect(await sqlState(append(w.id.admin!, []))).toBe('23514')
    expect(await sqlState(append(w.id.p1!, []))).toBe('23514')
    expect(await sqlState(append(w.id.t1!, [], '2'))).toBe('23514')
    expect(await sqlState(append(w.id.t1!, [], '1', { role: 'accountant' }))).toBe('23514')
    expect(await sqlState(append(w.id.t1!, [], '1', { created_by: w.id.p1 }))).toBe('42501')
    expect(await sqlState(append(w.id.t1!, [], '1', { reason: ' ' }))).toBe('23514')
    expect(
      await sqlState(
        append(w.id.t1!, [{ branchId: w.id.a1!, from: '2026-10-15', until: '2026-10-14' }]),
      ),
    ).toBe('23514')
    expect(await sqlState(append(w.id.t1!, [], '1', {}, await w.as('m1')))).toBe('42501')
    await append(w.id.t1!, [], '1', { created_at: '2000-01-01', reason: '  documented reason  ' })
    expect(
      await rowsAs(
        w,
        'admin',
        "SELECT revision::text,reason,created_by,created_at>'2001-01-01'::timestamptz stamped FROM staff_nursery_assignment_versions",
      ),
    ).toEqual([
      { revision: '1', reason: 'documented reason', created_by: w.id.admin, stamped: true },
    ])
  })

  it('prevents expanding a previously accepted snapshot by appending entries in a later transaction', async () => {
    await append(w.id.t1!, [])
    expect(
      await sqlState(
        withTenant(w.db, admin, (tx) =>
          tx.query(
            `INSERT INTO staff_nursery_assignment_entries(organization_id,user_id,revision,entry_index,branch_id,valid_from)
       VALUES($1,$2,1,0,$3,app.organization_today())`,
            [w.org.a, w.id.t1, w.id.a1],
          ),
        ),
      ),
    ).toBe('23514')
  })

  it('rejects duplicate entries and protects class branch history with the composite foreign key', async () => {
    expect(
      await sqlState(
        append(w.id.t1!, [
          { branchId: w.id.a1!, classId: w.id.c1! },
          { branchId: w.id.a1!, classId: w.id.c1! },
        ]),
      ),
    ).toBe('23514')
    const emptyClass = await withTenant(w.db, admin, (tx) =>
      insert(tx, 'classes', {
        organization_id: w.org.a,
        branch_id: w.id.a1,
        name: 'Assignment history only',
      }),
    )
    await append(w.id.t1!, [{ branchId: w.id.a1!, classId: emptyClass }])
    expect(
      await sqlState(
        withTenant(w.db, admin, (tx) =>
          tx.query('UPDATE classes SET branch_id=$1 WHERE id=$2', [w.id.a2, emptyClass]),
        ),
      ),
    ).toBe('23503')
  })

  it('serializes simultaneous same-revision writers and records exactly one winner', async () => {
    const outcomes = await Promise.all([
      sqlState(append(w.id.t1!, [])),
      sqlState(append(w.id.t1!, [{ branchId: w.id.a1! }])),
    ])
    expect(outcomes.sort()).toEqual(['', '23514'])
    expect(
      await rowsAs(
        w,
        'admin',
        'SELECT count(*)::integer count FROM staff_nursery_assignment_versions',
      ),
    ).toEqual([{ count: 1 }])
  })

  it('serializes a custom class writer without users-update rights against the first snapshot', async () => {
    const customUser = await withTenant(w.db, admin, async (tx) => {
      const roleId = await insert(tx, 'organization_roles', {
        organization_id: w.org.a,
        name: 'Legacy class writer',
        permissions: ['classes', 'classes.read', 'classes.write', 'teachers', 'teachers.read'],
        scope_mode: 'branches',
      })
      const userId = await insert(tx, 'users', {
        organization_id: w.org.a,
        role: 'custom_staff',
        custom_role_id: roleId,
        name: 'Scoped class writer',
        email: w.email('class-writer'),
      })
      await insert(tx, 'user_branches', {
        organization_id: w.org.a,
        user_id: userId,
        branch_id: w.id.a1,
      })
      return userId
    })
    const classWriter = (await loadTenantContext(w.db, customUser))!.context
    expect(
      await withTenant(w.db, classWriter, (tx) =>
        tx
          .query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [w.id.t1])
          .then((result) => result.rows),
      ),
    ).toEqual([])
    let releaseWriter!: () => void
    let reportWriter!: (pid: number) => void
    let reportLegacy!: (pid: number) => void
    const release = new Promise<void>((resolve) => {
      releaseWriter = resolve
    })
    const writerReady = new Promise<number>((resolve) => {
      reportWriter = resolve
    })
    const legacyReady = new Promise<number>((resolve) => {
      reportLegacy = resolve
    })
    const writer = withTenant(w.db, admin, async (tx) => {
      const pid = (await tx.query<{ pid: number }>('SELECT pg_backend_pid() pid')).rows[0]!.pid
      await appendIn(tx, w.id.t1!, [{ branchId: w.id.a2!, classId: w.id.c3! }])
      reportWriter(pid)
      await release
    })
    const writerPid = await writerReady
    const legacy = sqlState(
      withTenant(w.db, classWriter, async (tx) => {
        reportLegacy((await tx.query<{ pid: number }>('SELECT pg_backend_pid() pid')).rows[0]!.pid)
        await tx.query(
          'INSERT INTO class_teachers(organization_id,user_id,class_id) VALUES($1,$2,$3)',
          [w.org.a, w.id.t1, w.id.c1],
        )
      }),
    )
    try {
      const legacyPid = await legacyReady
      let blocked = false
      for (let attempt = 0; attempt < 200; attempt++) {
        blocked = (
          await rowsAs<{ blocked: boolean }>(
            w,
            'admin',
            'SELECT $2::integer=ANY(pg_blocking_pids($1::integer)) blocked',
            [legacyPid, writerPid],
          )
        )[0]!.blocked
        if (blocked) break
        await new Promise((resolve) => setTimeout(resolve, 10))
      }
      expect(blocked, 'legacy insert must actually wait on the uncommitted snapshot').toBe(true)
    } finally {
      releaseWriter()
    }
    await writer
    expect(await legacy).toBe('23001')
    expect(
      await rowsAs(w, 'admin', 'SELECT class_id FROM class_teachers WHERE user_id=$1', [w.id.t1]),
    ).toEqual([{ class_id: w.id.c3 }])
  })

  it('denies legacy branch/class link mutations after configuration, including manager edits of another user', async () => {
    await append(w.id.t1!, [{ branchId: w.id.a1!, classId: w.id.c1! }])
    for (const actor of [admin, await w.as('m1')]) {
      expect(
        await sqlState(
          withTenant(w.db, actor, (tx) =>
            tx.query('DELETE FROM class_teachers WHERE user_id=$1 AND class_id=$2', [
              w.id.t1,
              w.id.c1,
            ]),
          ),
        ),
      ).toBe('23001')
      expect(
        await sqlState(
          withTenant(w.db, actor, (tx) =>
            tx.query(
              'INSERT INTO user_branches(organization_id,user_id,branch_id) VALUES($1,$2,$3)',
              [w.org.a, w.id.t1, w.id.a2],
            ),
          ),
        ),
      ).toBe('23001')
    }
  })

  it('pins tenant reads, keeps self history private and denies runtime/owner mutation', async () => {
    await append(w.id.t1!, [{ branchId: w.id.a1!, classId: w.id.c1! }])
    expect(
      await rowsAs(w, 't1', 'SELECT revision::text FROM staff_nursery_assignment_versions'),
    ).toEqual([{ revision: '1' }])
    expect(
      await rowsAs(w, 't1b', 'SELECT revision FROM staff_nursery_assignment_versions'),
    ).toEqual([])
    expect(
      await rowsAs(w, 'bAdmin', 'SELECT revision FROM staff_nursery_assignment_versions'),
    ).toEqual([])
    expect(
      await rowsAs(w, 't1b', 'SELECT user_id,revision::text FROM staff_nursery_assignment_markers'),
    ).toEqual([{ user_id: w.id.t1, revision: '1' }])
    expect(await rowsAs(w, 'p1', 'SELECT user_id FROM staff_nursery_assignment_markers')).toEqual(
      [],
    )
    expect(
      await rowsAs(w, 'bAdmin', 'SELECT user_id FROM staff_nursery_assignment_markers'),
    ).toEqual([])
    expect(
      await sqlState(
        withTenant(w.db, admin, (tx) =>
          tx.query('UPDATE staff_nursery_assignment_versions SET reason=reason'),
        ),
      ),
    ).toBe('42501')
    const owner = new pg.Client({ connectionString: env('TEST_MIGRATION_DATABASE_URL') })
    await owner.connect()
    try {
      for (const table of [
        'staff_nursery_assignment_versions',
        'staff_nursery_assignment_entries',
        'staff_nursery_assignment_markers',
      ]) {
        for (const statement of [
          `UPDATE ${table} SET revision=revision`,
          `DELETE FROM ${table}`,
          table === 'staff_nursery_assignment_versions'
            ? 'TRUNCATE staff_nursery_assignment_versions,staff_nursery_assignment_entries,staff_nursery_assignment_markers'
            : `TRUNCATE ${table}`,
        ]) {
          await owner.query('BEGIN')
          await owner.query(
            "SELECT set_config('app.org_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role','super_admin',true)",
            [w.org.a, w.id.admin],
          )
          await owner.query(
            // eslint-disable-next-line no-restricted-syntax -- hardcoded security-test table identifiers only
            `CREATE POLICY test_owner_append_guard ON ${table} FOR ALL USING(app.role()='super_admin') WITH CHECK(app.role()='super_admin')`,
          )
          expect(await sqlState(owner.query(statement))).toBe('23001')
          await owner.query('ROLLBACK')
        }
      }
    } finally {
      await owner.end()
    }
  })

  it('reports through the same effective RLS and has no reporting write grant', async () => {
    await append(w.id.t1!, [{ branchId: w.id.a2!, classId: w.id.c3! }])
    const readonly = createDatabase({ connectionString: env('TEST_READONLY_DATABASE_URL'), max: 1 })
    try {
      expect(
        await withTenant(readonly, await fresh('t1'), (tx) =>
          tx.query('SELECT id FROM students').then((r) => r.rows),
        ),
      ).toEqual([{ id: w.id.s3 }])
      expect(
        await withTenant(readonly, admin, (tx) =>
          tx
            .query(
              "SELECT has_table_privilege('app_readonly','staff_nursery_assignment_entries','INSERT') allowed",
            )
            .then((r) => r.rows),
        ),
      ).toEqual([{ allowed: false }])
      expect(
        await withTenant(readonly, admin, (tx) =>
          tx
            .query(
              'SELECT app.staff_nursery_teacher_in_class($1,$2) teaching,app.staff_nursery_user_in_branch($1,$3) employed',
              [w.id.t1, w.id.c3, w.id.a2],
            )
            .then((r) => r.rows),
        ),
      ).toEqual([{ teaching: true, employed: true }])
    } finally {
      await readonly.close()
    }
  })
})
