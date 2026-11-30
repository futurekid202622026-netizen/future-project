import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { loadTenantContext, withTenant } from '../src'
import {
  CHECK_VIOLATION,
  FK_VIOLATION,
  RLS_VIOLATION,
  UNIQUE_VIOLATION,
  adminCtx,
  buildWorld,
  insert,
  rowsAs,
  sqlState,
  type World,
} from './world'

let w: World
let sequence = 0
let defaultsA: { id: string; name: string; age_min: number | null; age_max: number | null }[]

const stage = (fields: Record<string, unknown> = {}, org = w.org.a) =>
  withTenant(w.db, adminCtx(org), (tx) =>
    insert(tx, 'education_stages', {
      organization_id: org,
      name: `Stage ${++sequence}`,
      ...fields,
    }),
  )

beforeAll(async () => {
  w = await buildWorld()
  defaultsA = await rowsAs(
    w,
    'adminA',
    'SELECT id, name, age_min, age_max FROM education_stages ORDER BY sort_order',
  )
  await withTenant(w.db, adminCtx(w.org.a), async (tx) => {
    const roleId = await insert(tx, 'organization_roles', {
      organization_id: w.org.a,
      name: 'Class metadata reader',
      permissions: ['classes', 'classes.read'],
      scope_mode: 'classes',
    })
    w.id.catalogReader = await insert(tx, 'users', {
      organization_id: w.org.a,
      role: 'custom_staff',
      custom_role_id: roleId,
      name: 'Class reader',
      email: w.email('catalogReader').toLowerCase(),
    })
    await insert(tx, 'user_branches', {
      organization_id: w.org.a,
      user_id: w.id.catalogReader,
      branch_id: w.id.a1,
    })
    await tx.query(
      'INSERT INTO user_class_scopes (organization_id, user_id, branch_id, class_id) VALUES ($1, $2, $3, $4)',
      [w.org.a, w.id.catalogReader, w.id.a1, w.id.c1],
    )
  })
})

afterAll(async () => {
  await w?.close()
})

describe('organization education stage catalog', () => {
  it('seeds default names with no inferred ages and does not infer stages from existing class names', async () => {
    expect(defaultsA.map(({ name, age_min, age_max }) => ({ name, age_min, age_max }))).toEqual([
      { name: 'Pre', age_min: null, age_max: null },
      { name: 'KG1', age_min: null, age_max: null },
      { name: 'KG2', age_min: null, age_max: null },
    ])
    const other = await rowsAs<{ id: string; name: string }>(
      w,
      'bAdmin',
      'SELECT id, name FROM education_stages ORDER BY sort_order',
    )
    expect(other.map((row) => row.name)).toEqual(['Pre', 'KG1', 'KG2'])
    expect(other.map((row) => row.id)).not.toEqual(defaultsA.map((row) => row.id))
    expect(
      await rowsAs(w, 'adminA', 'SELECT id FROM classes WHERE education_stage_id IS NOT NULL'),
    ).toEqual([])
  })

  it('lets class readers see their organization catalog without widening class or student scope', async () => {
    for (const actor of ['m1', 't1', 'catalogReader']) {
      expect(
        (await rowsAs<{ id: string }>(w, actor, 'SELECT id FROM education_stages'))
          .map((row) => row.id)
          .sort(),
      ).toEqual(defaultsA.map((row) => row.id).sort())
      expect(
        await rowsAs(w, actor, 'SELECT id FROM education_stages WHERE organization_id = $1', [
          w.org.b,
        ]),
      ).toEqual([])
    }
    expect(await rowsAs(w, 'p1', 'SELECT id FROM education_stages')).toEqual([])
    expect(await rowsAs(w, 'acc1', 'SELECT id FROM education_stages')).toEqual([])
    expect(
      (await rowsAs<{ id: string }>(w, 't1', 'SELECT id FROM classes')).map((row) => row.id),
    ).toEqual([w.id.c1])
    const custom = await loadTenantContext(w.db, w.id.catalogReader!)
    expect(custom).not.toBeNull()
    expect(
      (await withTenant(w.db, custom!.context, (tx) => tx.query('SELECT id FROM classes'))).rows,
    ).toEqual([{ id: w.id.c1 }])
    expect(
      (await withTenant(w.db, custom!.context, (tx) => tx.query('SELECT id FROM students'))).rows,
    ).toEqual([])
  })

  it('restricts global catalog mutations to admins and preserves the organization boundary', async () => {
    for (const actor of ['m1', 't1', 'catalogReader']) {
      const ctx = await w.as(actor)
      expect(
        await sqlState(
          withTenant(w.db, ctx, (tx) =>
            insert(tx, 'education_stages', {
              organization_id: w.org.a,
              name: `Forbidden ${actor}`,
            }),
          ),
        ),
      ).toBe(RLS_VIOLATION)
      expect(
        await rowsAs(w, actor, 'UPDATE education_stages SET name = $1 WHERE id = $2 RETURNING id', [
          'Forbidden rename',
          defaultsA[0]!.id,
        ]),
      ).toEqual([])
      expect(
        await rowsAs(w, actor, 'DELETE FROM education_stages WHERE id = $1 RETURNING id', [
          defaultsA[0]!.id,
        ]),
      ).toEqual([])
    }
    expect(
      await sqlState(
        withTenant(w.db, adminCtx(w.org.a), (tx) =>
          insert(tx, 'education_stages', { organization_id: w.org.b, name: 'Foreign write' }),
        ),
      ),
    ).toBe(RLS_VIOLATION)
    const denied = { ...adminCtx(w.org.a), permissions: [] }
    expect(
      (await withTenant(w.db, denied, (tx) => tx.query('SELECT id FROM education_stages'))).rows,
    ).toEqual([])
    expect(
      await sqlState(
        withTenant(w.db, denied, (tx) =>
          insert(tx, 'education_stages', { organization_id: w.org.a, name: 'No class permission' }),
        ),
      ),
    ).toBe(RLS_VIOLATION)
  })

  it('enforces age pair bounds and normalized unique names in SQL', async () => {
    for (const ages of [
      { age_min: 3 },
      { age_max: 5 },
      { age_min: -1, age_max: 5 },
      { age_min: 5, age_max: 4 },
      { age_min: 0, age_max: 19 },
    ])
      expect(await sqlState(stage(ages))).toBe(CHECK_VIOLATION)
    const named = await stage({ name: 'أطفال المرحلة', age_min: 0, age_max: 18 })
    expect(await sqlState(stage({ name: '  اطفال   المرحله  ' }))).toBe(UNIQUE_VIOLATION)
    expect(await sqlState(stage({ name: 'أطفال المرحلة' }, w.org.b))).toBe('')
    await rowsAs(w, 'adminA', 'UPDATE education_stages SET deleted_at = now() WHERE id = $1', [
      named,
    ])
    expect(await sqlState(stage({ name: 'أطفال المرحلة' }))).toBe('')
  })

  it('bumps revisions and audit attribution on every catalog edit', async () => {
    const id = await stage({ age_min: 3, age_max: 4 })
    expect(
      await rowsAs(w, 'adminA', 'SELECT revision::text FROM education_stages WHERE id = $1', [id]),
    ).toEqual([{ revision: '1' }])
    await rowsAs(w, 'admin', 'UPDATE education_stages SET name = $1 WHERE id = $2', [
      'Renamed stage',
      id,
    ])
    expect(
      await rowsAs(
        w,
        'adminA',
        'SELECT revision::text, updated_by FROM education_stages WHERE id = $1',
        [id],
      ),
    ).toEqual([{ revision: '2', updated_by: w.id.admin }])
  })
})

describe('class education stage integrity', () => {
  it('allows managers to assign active same-organization stages while keeping class ages independent', async () => {
    const id = await stage({ age_min: 4, age_max: 6 })
    await rowsAs(
      w,
      'm1',
      'UPDATE classes SET education_stage_id = $1, age_min = 2, age_max = 5 WHERE id = $2',
      [id, w.id.c1],
    )
    expect(
      await rowsAs(
        w,
        'adminA',
        'SELECT education_stage_id, age_min, age_max FROM classes WHERE id = $1',
        [w.id.c1],
      ),
    ).toEqual([{ education_stage_id: id, age_min: 2, age_max: 5 }])
    await rowsAs(
      w,
      'adminA',
      'UPDATE education_stages SET name = $1, age_min = 5, age_max = 7 WHERE id = $2',
      ['Updated age policy', id],
    )
    expect(
      await rowsAs(w, 'adminA', 'SELECT age_min, age_max FROM classes WHERE id = $1', [w.id.c1]),
    ).toEqual([{ age_min: 2, age_max: 5 }])
    expect(
      await rowsAs(
        w,
        'm2',
        'UPDATE classes SET education_stage_id = $1 WHERE id = $2 RETURNING id',
        [id, w.id.c1],
      ),
    ).toEqual([])
    await rowsAs(w, 'm1', 'UPDATE classes SET education_stage_id = NULL WHERE id = $1', [w.id.c1])
    expect(
      await rowsAs(w, 'adminA', 'SELECT education_stage_id FROM classes WHERE id = $1', [w.id.c1]),
    ).toEqual([{ education_stage_id: null }])
  })

  it('rejects foreign, inactive, removed and nonexistent associations on inserts and updates', async () => {
    const foreign = await stage({}, w.org.b)
    const inactive = await stage({ status: 'inactive' })
    const removed = await stage({ deleted_at: new Date() })
    for (const id of [foreign, inactive, removed, '00000000-0000-4000-8000-000000000001']) {
      expect(
        await sqlState(
          withTenant(w.db, await w.as('m1'), (tx) =>
            tx.query('UPDATE classes SET education_stage_id = $1 WHERE id = $2', [id, w.id.c2]),
          ),
        ),
      ).toBe(CHECK_VIOLATION)
      expect(
        await sqlState(
          withTenant(w.db, await w.as('m1'), (tx) =>
            insert(tx, 'classes', {
              organization_id: w.org.a,
              branch_id: w.id.a1,
              name: `Invalid class ${++sequence}`,
              education_stage_id: id,
            }),
          ),
        ),
      ).toBe(CHECK_VIOLATION)
    }
  })

  it('retains an archived association during class edits but forbids new assignments', async () => {
    const id = await stage()
    await rowsAs(w, 'm1', 'UPDATE classes SET education_stage_id = $1 WHERE id = $2', [id, w.id.c2])
    await rowsAs(w, 'adminA', "UPDATE education_stages SET status = 'inactive' WHERE id = $1", [id])
    await rowsAs(w, 'm1', 'UPDATE classes SET name = $1, education_stage_id = $2 WHERE id = $3', [
      'Archived stage class',
      id,
      w.id.c2,
    ])
    expect(
      await rowsAs(w, 'adminA', 'SELECT name, education_stage_id FROM classes WHERE id = $1', [
        w.id.c2,
      ]),
    ).toEqual([{ name: 'Archived stage class', education_stage_id: id }])
    expect(
      await sqlState(
        withTenant(w.db, await w.as('m1'), (tx) =>
          tx.query('UPDATE classes SET education_stage_id = $1 WHERE id = $2', [id, w.id.c1]),
        ),
      ),
    ).toBe(CHECK_VIOLATION)
  })

  it('blocks removal while any class references a stage, including soft-deleted classes', async () => {
    const id = await stage()
    const cls = await withTenant(w.db, adminCtx(w.org.a), (tx) =>
      insert(tx, 'classes', {
        organization_id: w.org.a,
        branch_id: w.id.a1,
        name: 'History preserved',
        education_stage_id: id,
      }),
    )
    for (const deletedClass of [false, true]) {
      if (deletedClass)
        await rowsAs(w, 'adminA', 'UPDATE classes SET deleted_at = now() WHERE id = $1', [cls])
      expect(
        await sqlState(
          rowsAs(w, 'adminA', 'UPDATE education_stages SET deleted_at = now() WHERE id = $1', [id]),
        ),
      ).toBe(FK_VIOLATION)
      expect(
        await sqlState(rowsAs(w, 'adminA', 'DELETE FROM education_stages WHERE id = $1', [id])),
      ).toBe(FK_VIOLATION)
    }
    await rowsAs(w, 'adminA', 'UPDATE classes SET education_stage_id = NULL WHERE id = $1', [cls])
    await rowsAs(w, 'adminA', 'UPDATE education_stages SET deleted_at = now() WHERE id = $1', [id])
    expect(
      (
        await rowsAs<{ deleted_at: Date | null }>(
          w,
          'adminA',
          'SELECT deleted_at FROM education_stages WHERE id = $1',
          [id],
        )
      )[0]!.deleted_at,
    ).not.toBeNull()
    expect(
      await sqlState(rowsAs(w, 'adminA', 'DELETE FROM education_stages WHERE id = $1', [id])),
    ).toBe('')
  })
})
