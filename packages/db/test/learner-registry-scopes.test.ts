import { randomUUID } from 'node:crypto'
import {
  PERMISSIONS,
  blankServiceAgreement,
  learnerRegistryRecordSchema,
  type Permission,
} from '@fk/shared'
import pg from 'pg'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { loadTenantContext, withTenant, type TenantContext, type TenantTx } from '../src'
import { buildWorld, insert, sqlState, type World } from './world'

let w: World
let admin: TenantContext
beforeEach(async () => {
  w = await buildWorld()
  admin = await w.as('admin')
})
afterEach(async () => w.close())

const fresh = async (key: string) => (await loadTenantContext(w.db, w.id[key]!))!.context

/** Runtime has no TEMP privilege. Probe definer resolution in a rollback-only
 * owner session with the real staff context; inside the RPC its database role
 * is app_owner in both this probe and a normal app_user invocation. */
async function ownerProbe<T>(
  ctx: TenantContext,
  fn: (client: pg.Client) => Promise<T>,
): Promise<T> {
  const client = new pg.Client({ connectionString: w.ownerUrl })
  await client.connect()
  try {
    await client.query('BEGIN')
    await client.query(
      `SELECT set_config('app.org_id',$1,true),set_config('app.user_id',$2,true),
       set_config('app.role',$3,true),set_config('app.permissions',$4,true),
       set_config('app.branch_ids',$5,true),set_config('app.class_ids',$6,true),
       set_config('app.student_ids',$7,true),set_config('app.custom_role_id',$8,true),
       set_config('app.scope_mode',$9,true)`,
      [
        ctx.orgId,
        ctx.userId ?? '',
        ctx.role,
        JSON.stringify(ctx.permissions ?? []),
        ctx.branchIds.join(','),
        ctx.classIds.join(','),
        ctx.studentIds.join(','),
        ctx.customRoleId ?? '',
        ctx.scopeMode ?? '',
      ],
    )
    return await fn(client)
  } finally {
    await client.query('ROLLBACK').catch(() => undefined)
    await client.end()
  }
}
const readGrants: Permission[] = ['learners', 'learners.read']
const writeGrants: Permission[] = [...readGrants, 'learners.write']
const allGrants: Permission[] = [...writeGrants, 'learners.create']
async function grant(key: string, permissions: Permission[] = readGrants) {
  await withTenant(w.db, admin, async (tx) => {
    for (const permission of permissions)
      await tx.query(
        `INSERT INTO user_permission_overrides(organization_id,user_id,permission,granted)
         VALUES($1,$2,$3,true) ON CONFLICT(user_id,permission) DO UPDATE SET granted=true`,
        [w.org.a, w.id[key], permission],
      )
  })
  return fresh(key)
}
const detail = (ctx: TenantContext, id: string) =>
  withTenant(
    w.db,
    ctx,
    async (tx) =>
      (await tx.query('SELECT app.learner_registry_detail($1) AS record', [id])).rows[0]!.record,
  )
const list = (ctx: TenantContext, branch: string | null = null, origin: string | null = null) =>
  withTenant(w.db, ctx, async (tx) =>
    (
      await tx.query<{ record: unknown; sort_key: string }>(
        'SELECT * FROM app.learner_registry_list(NULL,$1,$2,NULL,NULL,100)',
        [branch, origin],
      )
    ).rows.map((row) => learnerRegistryRecordSchema.parse(row.record)),
  )
const branches = (ctx: TenantContext) =>
  withTenant(
    w.db,
    ctx,
    async (tx) => (await tx.query('SELECT * FROM app.learner_registry_branches()')).rows,
  )
const change = (ctx: TenantContext, id: string, revision: string, patch: unknown) =>
  withTenant(w.db, ctx, (tx) =>
    tx.query('SELECT app.learner_registry_update($1,$2::bigint,$3::jsonb) AS id', [
      id,
      revision,
      JSON.stringify(patch),
    ]),
  )
const create = (
  ctx: TenantContext,
  branch = w.id.a1!,
  key = randomUUID(),
  name = 'متعلم مستقل ضمن النطاق',
) =>
  withTenant(
    w.db,
    ctx,
    async (tx) =>
      (
        await tx.query<{ result: { id: string; created: boolean } }>(
          'SELECT app.learner_registry_create($1,$2,$3,$4,NULL,$5) AS result',
          [key, branch, name, '2022-03-01', 'عنوان خاص'],
        )
      ).rows[0]!.result,
  )
const independent = (branch = w.id.a1!) =>
  withTenant(w.db, admin, (tx) =>
    insert(tx, 'learners', {
      organization_id: w.org.a,
      origin: 'independent',
      registration_branch_id: branch,
      name: 'متعلم مستقل لا يظهر خارج نطاقه',
      dob: '2022-03-01',
      address: 'عنوان لا يصل للمعلم',
    }),
  )

async function custom(scopeMode: 'branches' | 'classes', permissions: Permission[]) {
  return withTenant(w.db, admin, async (tx) => {
    const role = await insert(tx, 'organization_roles', {
      organization_id: w.org.a,
      name: `دور متعلمين ${randomUUID()}`,
      permissions: ['dashboard', ...permissions],
      scope_mode: scopeMode,
      require_mfa: permissions.includes('learners.write'),
    })
    const user = await insert(tx, 'users', {
      organization_id: w.org.a,
      role: 'custom_staff',
      custom_role_id: role,
      name: 'موظف متعلمين مخصص',
      email: `${randomUUID()}@fk.test`,
    })
    await insert(tx, 'user_branches', {
      organization_id: w.org.a,
      user_id: user,
      branch_id: w.id.a1,
    })
    if (scopeMode === 'classes')
      await insert(
        tx,
        'user_class_scopes',
        {
          organization_id: w.org.a,
          user_id: user,
          branch_id: w.id.a1,
          class_id: w.id.c1,
        },
        false,
      )
    return { role, user }
  })
}

async function service() {
  return withTenant(w.db, admin, (tx) =>
    insert(tx, 'education_services', {
      organization_id: w.org.a,
      name: `خدمة نطاق ${randomUUID()}`,
    }),
  )
}
async function requestIn(tx: TenantTx, learner: string, course: string, branch: string) {
  const id = await insert(tx, 'service_registration_requests', {
    organization_id: w.org.a,
    learner_id: learner,
    service_id: course,
    branch_id: branch,
    request_key: randomUUID(),
    request_hash: 'a'.repeat(64),
  })
  await tx.query(
    `INSERT INTO service_registration_request_versions
     (organization_id,request_id,revision,level_name,agreement,reason,created_by)
     VALUES($1,$2,1,'',$3::jsonb,'طلب تجريبي للنطاق',$4)`,
    [w.org.a, id, JSON.stringify(blankServiceAgreement()), w.id.admin],
  )
  return id
}
const request = (learner: string, course: string, branch: string) =>
  withTenant(w.db, admin, (tx) => requestIn(tx, learner, course, branch))

async function serviceAssignment(
  key: string,
  course: string,
  branch: string,
  group: string | null,
) {
  await withTenant(w.db, admin, async (tx) => {
    const role = key === 't1' ? 'teacher' : 'branch_manager'
    await tx.query(
      `INSERT INTO staff_service_assignment_versions
       (organization_id,user_id,revision,role,scope_mode,entry_count,reason)
       VALUES($1,$2,1,$3,$4,1,'نطاق خدمة للاختبار')`,
      [w.org.a, w.id[key], role, role === 'teacher' ? 'classes' : 'branches'],
    )
    await tx.query(
      `INSERT INTO staff_service_assignment_entries
       (organization_id,user_id,revision,entry_index,service_id,branch_id,group_id,valid_from)
       VALUES($1,$2,1,0,$3,$4,$5,app.organization_today())`,
      [w.org.a, w.id[key], course, branch, group],
    )
  })
}

async function teacherPeriod(revision: number, from: number, until: number | null) {
  await withTenant(w.db, admin, async (tx) => {
    await tx.query(
      `INSERT INTO staff_nursery_assignment_versions
       (organization_id,user_id,revision,role,scope_mode,entry_count,reason)
       VALUES($1,$2,$3,'teacher','classes',1,'فترة فصل للاختبار')`,
      [w.org.a, w.id.t1, revision],
    )
    await tx.query(
      `INSERT INTO staff_nursery_assignment_entries
       (organization_id,user_id,revision,entry_index,branch_id,class_id,valid_from,valid_until)
       VALUES($1,$2,$3,0,$4,$5,app.organization_today()+$6::integer,
        CASE WHEN $7::integer IS NULL THEN NULL ELSE app.organization_today()+$7::integer END)`,
      [w.org.a, w.id.t1, revision, w.id.a1, w.id.c1, from, until],
    )
  })
}

describe('scoped learner registry database boundary', () => {
  it('requires an explicit live grant and rejects forged permissions, role and tenant contexts', async () => {
    for (const key of ['m1', 't1', 'acc1', 'p1']) {
      const context = { ...(await w.as(key)), permissions: PERMISSIONS }
      expect(await sqlState(detail(context, w.id.s1!))).toBe('42501')
    }
    const manager = await grant('m1')
    expect(await sqlState(detail({ ...manager, role: 'super_admin' }, w.id.s1!))).toBe('42501')
    expect(await sqlState(detail({ ...manager, orgId: w.org.b }, w.id.s1!))).toBe('42501')
    expect(await detail(await w.as('bAdmin'), w.id.s1!)).toBeNull()
  })

  it('returns only a teaching projection while raw identity, nursery and private helpers stay closed', async () => {
    const teacher = await grant('t1')
    const records = await list(teacher)
    expect(records.map((row) => row.id)).toEqual([w.id.s1])
    expect(records[0]).toEqual({
      accessLevel: 'basic',
      id: w.id.s1,
      name: 'يوسف محمد',
      ageYears: expect.any(Number),
      gender: 'boy',
      canEdit: false,
      editRestriction: 'read_only_role',
      nurseryEnrollment: null,
    })
    await withTenant(w.db, teacher, async (tx) => {
      await tx.query("SELECT set_config('app.learner_registry_bypass','true',true)")
      expect((await tx.query('SELECT dob,address,photo_file_id FROM learners')).rows).toEqual([])
      expect((await tx.query('SELECT * FROM nursery_enrollments')).rows).toEqual([])
      expect((await tx.query('SELECT * FROM service_registration_requests')).rows).toEqual([])
    })
    expect(await detail(teacher, w.id.s2!)).toBeNull()
    expect(await detail(teacher, w.id.s3!)).toBeNull()
    expect(await list(teacher, w.id.a2!)).toEqual([])
    expect(await sqlState(list(teacher, null, 'legacy_nursery'))).toBe('23514')
    expect(
      await sqlState(
        withTenant(w.db, teacher, (tx) =>
          tx.query('SELECT app.learner_registry_shared($1)', [w.id.s1]),
        ),
      ),
    ).toBe('42501')
  })

  it('gives a branch reader only its current branch identity records, without a write capability', async () => {
    const own = await independent()
    const foreign = await independent(w.id.a2!)
    const manager = await grant('m1')
    const records = await list(manager)
    expect(records.map((row) => row.id).sort()).toEqual([own, w.id.s1, w.id.s2].sort())
    expect(await detail(manager, own)).toMatchObject({
      accessLevel: 'identity',
      address: 'عنوان لا يصل للمعلم',
      photoFileId: null,
      canEdit: false,
      editRestriction: 'missing_permission',
    })
    expect(await detail(manager, foreign)).toBeNull()
    expect(await list({ ...manager, branchIds: [w.id.a2!] })).toEqual([])
    for (const query of ['%', '_'])
      expect(
        await withTenant(
          w.db,
          manager,
          async (tx) =>
            (
              await tx.query(
                'SELECT * FROM app.learner_registry_list($1,NULL,NULL,NULL,NULL,100)',
                [query],
              )
            ).rows,
        ),
      ).toEqual([])
    expect(await branches(manager)).toEqual([
      { id: w.id.a1, name: 'فرع المعادي', can_create: false },
    ])
    expect(await sqlState(change(manager, own, '1', { name: 'غير مسموح' }))).toBe('42501')
  })

  it('rechecks dated class assignments with inclusive dates even for an already loaded context', async () => {
    const teacher = await grant('t1')
    await teacherPeriod(1, 1, null)
    expect(await detail(teacher, w.id.s1!)).toBeNull()
    await teacherPeriod(2, 0, 0)
    expect(await detail(teacher, w.id.s1!)).toMatchObject({ accessLevel: 'basic' })
    await teacherPeriod(3, -2, -1)
    expect(await detail(teacher, w.id.s1!)).toBeNull()
  })

  it('uses actual custom-role grants and scope, and fails closed after role revocation', async () => {
    const definition = await custom('classes', readGrants)
    const context = (await loadTenantContext(w.db, definition.user))!.context
    expect((await list(context)).map((row) => row.id)).toEqual([w.id.s1])
    expect(await sqlState(create(context))).toBe('42501')
    await withTenant(w.db, admin, (tx) =>
      tx.query("UPDATE organization_roles SET status='inactive' WHERE id=$1", [definition.role]),
    )
    expect(await sqlState(list(context))).toBe('42501')
    expect(await loadTenantContext(w.db, definition.user)).toBeNull()
  })

  it('separates creation from editing, preserves retries and produces no nursery or financial records', async () => {
    const manager = await grant('m1', [...readGrants, 'learners.create'])
    const key = randomUUID()
    const first = await create(manager, w.id.a1!, key)
    expect(first.created).toBe(true)
    expect(await create(manager, w.id.a1!, key)).toEqual({ id: first.id, created: false })
    expect(await sqlState(create(manager, w.id.a1!, key, 'محتوى مختلف'))).toBe('23001')
    expect(await sqlState(create(manager, w.id.a2!))).toBe('42501')
    expect(await sqlState(change(manager, first.id, '1', { name: 'لا يملك التعديل' }))).toBe(
      '42501',
    )
    expect(
      await withTenant(
        w.db,
        admin,
        async (tx) =>
          (
            await tx.query(
              `SELECT (SELECT count(*)::int FROM students WHERE id=$1) students,
             (SELECT count(*)::int FROM nursery_enrollments WHERE learner_id=$1) nursery,
             (SELECT count(*)::int FROM finance_ledger_accounts WHERE learner_id=$1) accounts,
             (SELECT count(*)::int FROM learner_family_versions WHERE learner_id=$1) family`,
              [first.id],
            )
          ).rows[0],
      ),
    ).toEqual({ students: 0, nursery: 0, accounts: 0, family: 0 })
    await withTenant(w.db, admin, (tx) =>
      tx.query('DELETE FROM user_branches WHERE user_id=$1', [w.id.m1]),
    )
    expect(await sqlState(create(manager, w.id.a1!, key))).toBe('42501')
  })

  it('edits the same canonical identity with revision protection and keeps create unavailable', async () => {
    const own = await independent()
    const manager = await grant('m1', writeGrants)
    expect(await sqlState(create(manager))).toBe('42501')
    expect(await detail(manager, own)).toMatchObject({ canEdit: true, editRestriction: null })
    await change(manager, own, '1', { name: 'اسم محفوظ', address: 'العنوان المعدل' })
    expect(await detail(manager, own)).toMatchObject({ id: own, name: 'اسم محفوظ', revision: '2' })
    expect(await sqlState(change(manager, own, '1', { name: 'تعديل قديم' }))).toBe('23001')
    expect(await sqlState(change(manager, own, '2', { photoFileId: randomUUID() }))).toBe('23514')
    expect(await sqlState(change(manager, own, '2', { dob: '9999-01-01' }))).toBe('23514')
  })

  it('blocks shared identity edits through both the registry and the legacy student bridge', async () => {
    const manager = await grant('m1', allGrants)
    const course = await service()
    await request(w.id.s1!, course, w.id.a2!)
    const before = await detail(admin, w.id.s1!)
    expect(await detail(manager, w.id.s1!)).toMatchObject({
      canEdit: false,
      editRestriction: 'shared_branches',
    })
    expect(await sqlState(change(manager, w.id.s1!, before.revision, { name: 'محظور' }))).toBe(
      '42501',
    )
    expect(
      await sqlState(
        withTenant(w.db, manager, (tx) =>
          tx.query("UPDATE students SET name='تجاوز قديم' WHERE id=$1", [w.id.s1]),
        ),
      ),
    ).toBe('42501')
    expect(await detail(admin, w.id.s1!)).toEqual(before)
    await change(admin, w.id.s1!, before.revision, { name: 'تعديل الإدارة' })
    expect(await detail(admin, w.id.s1!)).toMatchObject({ name: 'تعديل الإدارة' })
  })

  it('does not let managers delegate or revoke learner grants directly through SQL', async () => {
    const manager = await grant('m1')
    await grant('t1')
    expect(
      await sqlState(
        withTenant(w.db, manager, (tx) =>
          tx.query(
            `INSERT INTO user_permission_overrides(organization_id,user_id,permission,granted)
             VALUES($1,$2,'learners.write',true)`,
            [w.org.a, w.id.t1],
          ),
        ),
      ),
    ).toBe('42501')
    await withTenant(w.db, manager, async (tx) => {
      expect(
        (
          await tx.query(
            "DELETE FROM user_permission_overrides WHERE user_id=$1 AND permission='learners.read'",
            [w.id.t1],
          )
        ).rowCount,
      ).toBe(0)
      expect(
        (
          await tx.query(
            "UPDATE user_permission_overrides SET granted=false WHERE user_id=$1 AND permission='learners'",
            [w.id.t1],
          )
        ).rowCount,
      ).toBe(0)
    })
    expect((await list(await fresh('t1'))).map((row) => row.id)).toEqual([w.id.s1])
  })

  it('requires branch scope for custom creation and editing grants at the SQL definition boundary', async () => {
    for (const permission of ['learners.create', 'learners.write'] as const)
      expect(await sqlState(custom('classes', [...readGrants, permission]))).toBe('23514')
    const definition = await custom('branches', allGrants)
    const context = (await loadTenantContext(w.db, definition.user))!.context
    const created = await create(context)
    expect(await detail(context, created.id)).toMatchObject({
      canEdit: true,
      accessLevel: 'identity',
    })
    await withTenant(w.db, admin, (tx) =>
      tx.query(
        `INSERT INTO user_permission_overrides(organization_id,user_id,permission,granted)
         VALUES($1,$2,'learners.write',false)`,
        [w.org.a, definition.user],
      ),
    )
    expect(await sqlState(change(context, created.id, '1', { name: 'سحبت الصلاحية' }))).toBe(
      '42501',
    )
  })

  it('prevents indirect delegation by assigning a learner role or extending its class scope', async () => {
    const manager = await grant('m1')
    const definition = await custom('classes', readGrants)
    expect(
      await withTenant(
        w.db,
        manager,
        async (tx) =>
          (
            await tx.query('SELECT app.manager_can_create_custom_role($1) AS allowed', [
              definition.role,
            ])
          ).rows[0]!.allowed,
      ),
    ).toBe(false)
    expect(
      await sqlState(
        withTenant(w.db, manager, (tx) =>
          insert(tx, 'users', {
            organization_id: w.org.a,
            role: 'custom_staff',
            custom_role_id: definition.role,
            name: 'تفويض غير مسموح',
            email: `${randomUUID()}@fk.test`,
          }),
        ),
      ),
    ).toBe('42501')
    expect(
      await sqlState(
        withTenant(w.db, manager, (tx) =>
          insert(
            tx,
            'user_class_scopes',
            {
              organization_id: w.org.a,
              user_id: definition.user,
              branch_id: w.id.a1,
              class_id: w.id.c2,
            },
            false,
          ),
        ),
      ),
    ).toBe('42501')
  })

  it('supports service-only branch ownership without expanding nursery access or exposing other placements', async () => {
    const course = await service()
    const remote = await independent(w.id.a2!)
    await serviceAssignment('m1', course, w.id.a2!, null)
    const manager = await grant('m1', [...allGrants, 'services', 'services.read'])
    expect(manager.branchIds).toEqual([w.id.a1])
    expect(await detail(manager, remote)).toMatchObject({
      id: remote,
      canEdit: true,
      nurseryEnrollment: null,
    })
    expect(await branches(manager)).toEqual(
      expect.arrayContaining([{ id: w.id.a2, name: 'فرع التجمع', can_create: true }]),
    )
    expect(
      (
        await withTenant(w.db, manager, (tx) => tx.query('SELECT id FROM students ORDER BY id'))
      ).rows
        .map((row) => row.id)
        .sort(),
    ).toEqual([w.id.s1, w.id.s2].sort())
  })

  it('does not turn a group assignment or an administrative draft into a learner roster', async () => {
    const course = await service()
    const remote = await independent(w.id.a2!)
    const group = await withTenant(w.db, admin, (tx) =>
      insert(tx, 'service_groups', {
        organization_id: w.org.a,
        service_id: course,
        branch_id: w.id.a2,
        name: 'مجموعة تعليمية',
        delivery_mode: 'online',
      }),
    )
    await serviceAssignment('t1', course, w.id.a2!, group)
    const teacher = await grant('t1', [...readGrants, 'services', 'services.read'])
    await request(remote, course, w.id.a2!)
    expect(await detail(teacher, remote)).toBeNull()
    expect(await branches(teacher)).toEqual(
      expect.arrayContaining([{ id: w.id.a2, name: 'فرع التجمع', can_create: false }]),
    )
    expect((await list(teacher)).map((row) => row.id)).toEqual([w.id.s1])
  })

  it('grants runtime only the bounded RPCs and retains fixed owner/search-path boundaries', async () => {
    const rows = await withTenant(
      w.db,
      admin,
      async (tx) =>
        (
          await tx.query(
            `SELECT p.proname,p.prosecdef,r.rolname,p.proconfig,
           has_function_privilege('app_user',p.oid,'EXECUTE') runtime,
           has_function_privilege('app_readonly',p.oid,'EXECUTE') reporting
           FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
           JOIN pg_roles r ON r.oid=p.proowner WHERE n.nspname='app' AND p.proname LIKE 'learner_registry_%'`,
          )
        ).rows,
    )
    const publicEntries = new Set([
      'learner_registry_list',
      'learner_registry_detail',
      'learner_registry_branches',
      'learner_registry_create',
      'learner_registry_update',
    ])
    expect(rows).toHaveLength(14)
    for (const row of rows) {
      expect(row.rolname).toBe('app_owner')
      expect(row.proconfig).toContain('search_path=pg_catalog, public, pg_temp')
      expect(row.runtime).toBe(publicEntries.has(row.proname))
      expect(row.reporting).toBe(false)
      if (publicEntries.has(row.proname)) expect(row.prosecdef).toBe(true)
    }
  })

  it('resists temporary override grants in a rollback-only owner definer-resolution probe', async () => {
    const manager = { ...(await w.as('m1')), permissions: PERMISSIONS }
    expect(
      await sqlState(
        ownerProbe(manager, async (tx) => {
          await tx.query(`CREATE TEMP TABLE user_permission_overrides(
          organization_id uuid,user_id uuid,permission text,granted boolean) ON COMMIT DROP`)
          await tx.query('GRANT SELECT ON pg_temp.user_permission_overrides TO app_owner')
          for (const permission of readGrants)
            await tx.query('INSERT INTO pg_temp.user_permission_overrides VALUES($1,$2,$3,true)', [
              w.org.a,
              w.id.m1,
              permission,
            ])
          await tx.query('SELECT app.learner_registry_detail($1)', [w.id.s1])
        }),
      ),
    ).toBe('42501')
  })

  it('ignores temporary actor and dated-scope relations in rollback-only owner resolution probes', async () => {
    const teacher = await grant('t1')
    await ownerProbe(teacher, async (tx) => {
      await tx.query('CREATE TEMP TABLE users (LIKE public.users) ON COMMIT DROP')
      await tx.query('GRANT SELECT ON pg_temp.users TO app_owner')
      expect(
        (await tx.query('SELECT app.learner_registry_detail($1) record', [w.id.s1])).rows[0]!
          .record,
      ).toMatchObject({ id: w.id.s1, accessLevel: 'basic' })
    })
    await teacherPeriod(1, 1, null)
    await ownerProbe(teacher, async (tx) => {
      await tx.query(`CREATE TEMP TABLE staff_nursery_assignment_versions
        (LIKE public.staff_nursery_assignment_versions) ON COMMIT DROP`)
      await tx.query('GRANT SELECT ON pg_temp.staff_nursery_assignment_versions TO app_owner')
      expect(
        (await tx.query('SELECT app.learner_registry_detail($1) record', [w.id.s1])).rows[0]!
          .record,
      ).toBeNull()
    })
  })

  it('checks shared references after a concurrent association commits ahead of a waiting legacy edit', async () => {
    const manager = await grant('m1', writeGrants)
    const course = await service()
    const before = await detail(admin, w.id.s1!)
    let inserted!: () => void
    const ready = new Promise<void>((resolve) => {
      inserted = resolve
    })
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const association = withTenant(w.db, admin, async (tx) => {
      await requestIn(tx, w.id.s1!, course, w.id.a2!)
      inserted()
      await gate
    })
    // Surface fixture/guard failures instead of waiting indefinitely for a signal.
    await Promise.race([ready, association])
    let started!: () => void
    const running = new Promise<void>((resolve) => {
      started = resolve
    })
    let pid = 0
    const edit = sqlState(
      withTenant(w.db, manager, async (tx) => {
        pid = (await tx.query('SELECT pg_backend_pid() pid')).rows[0]!.pid
        started()
        await tx.query("UPDATE students SET name='تعديل انتظر القفل' WHERE id=$1", [w.id.s1])
      }),
    )
    await running
    try {
      await expect
        .poll(async () =>
          withTenant(
            w.db,
            admin,
            async (tx) =>
              (await tx.query('SELECT cardinality(pg_blocking_pids($1))>0 waiting', [pid])).rows[0]!
                .waiting,
          ),
        )
        .toBe(true)
    } finally {
      release()
    }
    await association
    expect(await edit).toBe('42501')
    expect(await detail(admin, w.id.s1!)).toEqual(before)
  })
})
