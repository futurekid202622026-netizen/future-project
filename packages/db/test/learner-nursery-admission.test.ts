import { randomUUID } from 'node:crypto'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { withTenant, type TenantContext, type TenantTx } from '../src'
import { adminCtx, buildWorld, env, insert, sqlState, type World } from './world'

let w: World
let actor: TenantContext
const operationKey = () => randomUUID()

const makeIndependent = (changes: Record<string, unknown> = {}) =>
  withTenant(w.db, actor, (tx) =>
    insert(tx, 'learners', {
      organization_id: w.org.a,
      origin: 'independent',
      registration_branch_id: w.id.a2,
      name: 'متعلم قبل الحضانة',
      dob: '2022-03-01',
      gender: 'boy',
      address: 'عنوان الهوية',
      ...changes,
    }),
  )

async function receipt(tx: TenantTx, learnerId: string, changes: Record<string, unknown> = {}) {
  const row = {
    organization_id: w.org.a,
    actor_id: w.id.admin,
    operation_key: operationKey(),
    payload_hash: 'a'.repeat(64),
    learner_id: learnerId,
    expected_revision: '1',
    branch_id: w.id.a1,
    class_id: w.id.c1,
    enrollment_date: '2026-10-13',
    ...changes,
  }
  await tx.query(
    `INSERT INTO learner_nursery_admission_commands
      (organization_id, actor_id, operation_key, payload_hash, learner_id,
       expected_revision, branch_id, class_id, enrollment_date)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      row.organization_id,
      row.actor_id,
      row.operation_key,
      row.payload_hash,
      row.learner_id,
      row.expected_revision,
      row.branch_id,
      row.class_id,
      row.enrollment_date,
    ],
  )
  return row.operation_key
}

async function legacyInsert(
  tx: TenantTx,
  learnerId: string,
  changes: Record<string, unknown> = {},
) {
  await insert(tx, 'students', {
    id: learnerId,
    organization_id: w.org.a,
    branch_id: w.id.a1,
    class_id: w.id.c1,
    name: 'متعلم قبل الحضانة',
    dob: '2022-03-01',
    gender: 'boy',
    address: 'عنوان الهوية',
    enrollment_date: '2026-10-13',
    ...changes,
  })
}

async function admission(learnerId: string, target: Record<string, unknown> = {}) {
  return withTenant(w.db, actor, async (tx) => {
    await tx.query('SELECT id FROM students WHERE id = $1 FOR UPDATE', [learnerId])
    await tx.query('SELECT id FROM learners WHERE id = $1 FOR UPDATE', [learnerId])
    const key = await receipt(tx, learnerId, target)
    await legacyInsert(tx, learnerId, target)
    return key
  })
}

const readIdentity = (id: string) =>
  withTenant(w.db, actor, async (tx) => {
    const rows = await tx.query(
      `SELECT id, origin, registration_branch_id, name, dob::text, gender, address,
        photo_file_id, revision::text FROM learners WHERE id = $1`,
      [id],
    )
    return rows.rows[0]
  })

const dependentCounts = (id: string) =>
  withTenant(
    w.db,
    actor,
    async (tx) =>
      (
        await tx.query(
          `SELECT (SELECT count(*)::int FROM students WHERE id = $1) AS students,
          (SELECT count(*)::int FROM nursery_enrollments WHERE learner_id = $1) AS nursery,
          (SELECT count(*)::int FROM learner_nursery_admission_commands WHERE learner_id = $1) AS commands,
          (SELECT count(*)::int FROM attendance_student_identities WHERE id = $1) AS attendance,
          (SELECT count(*)::int FROM student_guardians WHERE student_id = $1) AS guardians,
          (SELECT count(*)::int FROM invoices WHERE student_id = $1) AS invoices,
          (SELECT count(*)::int FROM payments WHERE student_id = $1) AS payments`,
          [id],
        )
      ).rows[0],
  )

beforeAll(async () => {
  w = await buildWorld()
  actor = await w.as('admin')
})
afterAll(async () => w.close())

describe('existing learner nursery admission compatibility', () => {
  it('preserves the UUID, origin, creation branch and identity revision while projecting the actual nursery branch', async () => {
    const id = await makeIndependent()
    const before = await readIdentity(id)
    await admission(id)
    expect(await readIdentity(id)).toEqual(before)
    expect(await dependentCounts(id)).toEqual({
      students: 1,
      nursery: 1,
      commands: 1,
      attendance: 1,
      guardians: 0,
      invoices: 0,
      payments: 0,
    })
    await withTenant(w.db, actor, async (tx) => {
      expect(
        (
          await tx.query(
            `SELECT id, learner_id, legacy_student_id, branch_id, class_id,
              status, enrollment_date::text, revision::text
              FROM nursery_enrollments WHERE id = $1`,
            [id],
          )
        ).rows[0],
      ).toEqual({
        id,
        learner_id: id,
        legacy_student_id: id,
        branch_id: w.id.a1,
        class_id: w.id.c1,
        status: 'active',
        enrollment_date: '2026-10-13',
        revision: '1',
      })
    })
  })

  it('rejects legacy UUID spoofing without the actor-scoped receipt and rolls back the attendance side effect', async () => {
    const id = await makeIndependent()
    const before = await readIdentity(id)
    for (const context of [actor, await w.as('m1')]) {
      expect(await sqlState(withTenant(w.db, context, (tx) => legacyInsert(tx, id)))).toBe('42501')
    }
    expect(await readIdentity(id)).toEqual(before)
    expect(await dependentCounts(id)).toMatchObject({
      students: 0,
      nursery: 0,
      commands: 0,
      attendance: 0,
    })
  })

  it('cannot commit a receipt without its corresponding student row', async () => {
    const id = await makeIndependent()
    expect(await sqlState(withTenant(w.db, actor, (tx) => receipt(tx, id)))).toBe('23503')
    expect(await dependentCounts(id)).toMatchObject({ students: 0, nursery: 0, commands: 0 })
  })

  it('requires every canonical and student capability and the current actor for receipt insertion', async () => {
    const id = await makeIndependent()
    for (const missing of [
      'learners',
      'learners.read',
      'learners.write',
      'students',
      'students.read',
      'students.write',
    ] as const) {
      const context: TenantContext = {
        ...actor,
        permissions: actor.permissions!.filter((key) => key !== missing),
      }
      expect(await sqlState(withTenant(w.db, context, (tx) => receipt(tx, id)))).toBe('42501')
    }
    expect(
      await sqlState(withTenant(w.db, actor, (tx) => receipt(tx, id, { actor_id: w.id.m1 }))),
    ).toBe('42501')
    expect(
      await sqlState(
        withTenant(w.db, await w.as('m1'), (tx) => receipt(tx, id, { actor_id: w.id.m1 })),
      ),
    ).toBe('42501')
  })

  it('rejects a stale receipt or any replaced canonical identity or service field atomically', async () => {
    for (const changes of [
      { name: 'اسم مستبدل' },
      { dob: '2022-03-02' },
      { address: 'عنوان مستبدل' },
      { gender: null },
      { class_id: w.id.c2 },
      { enrollment_date: '2026-10-14' },
      { status: 'inactive' },
      { photo_file_id: w.id.fPhoto },
    ]) {
      const id = await makeIndependent()
      const before = await readIdentity(id)
      expect(
        await sqlState(
          withTenant(w.db, actor, async (tx) => {
            await receipt(tx, id)
            await legacyInsert(tx, id, changes)
          }),
        ),
      ).toBe('23514')
      expect(await readIdentity(id)).toEqual(before)
      expect(await dependentCounts(id)).toMatchObject({
        students: 0,
        nursery: 0,
        commands: 0,
        attendance: 0,
      })
    }
    const stale = await makeIndependent()
    expect(
      await sqlState(
        withTenant(w.db, actor, async (tx) => {
          await receipt(tx, stale)
          await tx.query("UPDATE learners SET name = 'Concurrent change' WHERE id = $1", [stale])
          await legacyInsert(tx, stale, { name: 'Concurrent change' })
        }),
      ),
    ).toBe('23514')
    expect((await readIdentity(stale))?.revision).toBe('1')
  })

  it('keeps historical DOB constraints, rejects enrollment before birth and preserves future enrollment dates', async () => {
    for (const dob of ['1999-12-31', '9999-01-01']) {
      const id = await makeIndependent({ dob })
      expect(
        await sqlState(
          withTenant(w.db, actor, async (tx) => {
            await receipt(tx, id)
            await legacyInsert(tx, id, { dob })
          }),
        ),
      ).toBe('23514')
      expect(await dependentCounts(id)).toMatchObject({ students: 0, commands: 0 })
    }
    const id = await makeIndependent()
    expect(await sqlState(admission(id, { enrollment_date: '2022-02-28' }))).toBe('23514')
    await admission(id, { enrollment_date: '9999-12-31' })
    expect(await dependentCounts(id)).toMatchObject({ students: 1, commands: 1 })
  })

  it('requires an active branch and active same-branch class, with no cross-tenant linkage', async () => {
    const inactiveBranch = await withTenant(w.db, actor, (tx) =>
      insert(tx, 'branches', {
        organization_id: w.org.a,
        name: 'فرع غير متاح',
        status: 'inactive',
      }),
    )
    const inactiveClass = await withTenant(w.db, actor, (tx) =>
      insert(tx, 'classes', {
        organization_id: w.org.a,
        branch_id: w.id.a1,
        name: 'فصل غير متاح',
        status: 'inactive',
      }),
    )
    for (const target of [
      { branch_id: inactiveBranch, class_id: null },
      { class_id: inactiveClass },
    ]) {
      const id = await makeIndependent()
      expect(await sqlState(admission(id, target))).toBe('23514')
      expect(await dependentCounts(id)).toMatchObject({ students: 0, commands: 0 })
    }
    const id = await makeIndependent()
    expect(await sqlState(admission(id, { class_id: w.id.c3 }))).toBe('23503')
    expect(await sqlState(admission(id, { branch_id: w.id.bBranch, class_id: null }))).toBe('23503')
    expect(await sqlState(withTenant(w.db, actor, (tx) => receipt(tx, w.id.bStudent!)))).toBe(
      '42501',
    )
  })

  it('serializes competing admissions to one learner without a second nursery or receipt', async () => {
    const id = await makeIndependent()
    const results = await Promise.allSettled([admission(id), admission(id)])
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1)
    const rejected = results.find((result) => result.status === 'rejected') as PromiseRejectedResult
    expect((rejected.reason as { code: string }).code).toBe('23505')
    expect(await dependentCounts(id)).toMatchObject({
      students: 1,
      nursery: 1,
      commands: 1,
      attendance: 1,
    })
  })

  it('mirrors identity edits through both old and canonical APIs for an attached independent learner', async () => {
    // Same-branch identity remains editable through the legacy capability;
    // cross-branch identities now require the administrator under0164.
    const id = await makeIndependent({ registration_branch_id: w.id.a1 })
    await admission(id)
    await withTenant(w.db, await w.as('m1'), (tx) =>
      tx.query("UPDATE students SET name = 'تعديل من الحضانة' WHERE id = $1", [id]),
    )
    expect(await readIdentity(id)).toMatchObject({
      origin: 'independent',
      name: 'تعديل من الحضانة',
      revision: '2',
    })
    await withTenant(w.db, actor, async (tx) => {
      await tx.query('SELECT id FROM students WHERE id = $1 FOR UPDATE', [id])
      await tx.query("UPDATE learners SET address = 'تعديل من الهوية' WHERE id = $1", [id])
      expect(
        (await tx.query('SELECT name, address FROM students WHERE id = $1', [id])).rows[0],
      ).toEqual({ name: 'تعديل من الحضانة', address: 'تعديل من الهوية' })
    })
    expect(await readIdentity(id)).toMatchObject({ revision: '3' })
    expect(
      await sqlState(
        withTenant(w.db, actor, (tx) =>
          tx.query("UPDATE learners SET dob = '1999-12-31' WHERE id = $1", [id]),
        ),
      ),
    ).toBe('23514')
    expect((await readIdentity(id))?.dob).toBe('2022-03-01')
  })

  it('allows the real legacy student photo mirror but denies direct independent photo replacement', async () => {
    const id = await makeIndependent({ registration_branch_id: w.id.a1 })
    await admission(id)
    expect(
      await sqlState(
        withTenant(w.db, actor, (tx) =>
          tx.query('UPDATE learners SET photo_file_id = $2 WHERE id = $1', [id, w.id.fPhoto]),
        ),
      ),
    ).toBe('23514')
    await withTenant(w.db, await w.as('m1'), (tx) =>
      tx.query('UPDATE students SET photo_file_id = $2 WHERE id = $1', [id, w.id.fPhoto]),
    )
    expect(await readIdentity(id)).toMatchObject({ photo_file_id: w.id.fPhoto, revision: '2' })
    await withTenant(w.db, actor, (tx) =>
      tx.query('UPDATE learners SET photo_file_id = NULL WHERE id = $1', [id]),
    )
    expect(await readIdentity(id)).toMatchObject({ photo_file_id: null, revision: '3' })
    expect(
      await withTenant(
        w.db,
        actor,
        async (tx) =>
          (await tx.query('SELECT photo_file_id FROM students WHERE id = $1', [id])).rows[0]
            ?.photo_file_id,
      ),
    ).toBeNull()
    const standalone = await makeIndependent()
    expect(
      await sqlState(
        withTenant(w.db, actor, (tx) =>
          tx.query('UPDATE learners SET photo_file_id = $2 WHERE id = $1', [
            standalone,
            w.id.fPhoto,
          ]),
        ),
      ),
    ).toBe('23514')
  })

  it('retains identity and mirrored service state after withdrawal and soft archival, without altering the receipt', async () => {
    const id = await makeIndependent()
    const key = await admission(id)
    const before = await readIdentity(id)
    await withTenant(w.db, actor, (tx) =>
      tx.query(
        "UPDATE students SET status = 'withdrawn', withdrawn_on = current_date, deleted_at = now() WHERE id = $1",
        [id],
      ),
    )
    expect(await readIdentity(id)).toEqual(before)
    expect(
      await withTenant(
        w.db,
        actor,
        async (tx) =>
          (
            await tx.query(
              'SELECT status, deleted_at IS NOT NULL AS archived FROM nursery_enrollments WHERE learner_id = $1',
              [id],
            )
          ).rows[0],
      ),
    ).toEqual({ status: 'withdrawn', archived: true })
    expect(
      await withTenant(
        w.db,
        actor,
        async (tx) =>
          (
            await tx.query(
              'SELECT operation_key FROM learner_nursery_admission_commands WHERE learner_id = $1',
              [id],
            )
          ).rows[0]?.operation_key,
      ),
    ).toBe(key)
  })

  it('keeps receipts append-only, actor scoped, invisible to reporting and isolated under FORCE RLS', async () => {
    const id = await makeIndependent()
    const key = await admission(id)
    expect(
      await sqlState(
        withTenant(w.db, actor, (tx) =>
          tx.query(
            'UPDATE learner_nursery_admission_commands SET payload_hash = payload_hash WHERE operation_key = $1',
            [key],
          ),
        ),
      ),
    ).toBe('42501')
    expect(
      await sqlState(
        withTenant(w.db, actor, (tx) =>
          tx.query('DELETE FROM learner_nursery_admission_commands WHERE operation_key = $1', [
            key,
          ]),
        ),
      ),
    ).toBe('42501')
    expect(
      await withTenant(
        w.db,
        adminCtx(w.org.a),
        async (tx) =>
          (await tx.query('SELECT learner_id FROM learner_nursery_admission_commands')).rows,
      ),
    ).toEqual([])
    expect(
      await withTenant(
        w.db,
        await w.as('m1'),
        async (tx) =>
          (await tx.query('SELECT learner_id FROM learner_nursery_admission_commands')).rows,
      ),
    ).toEqual([])
    const owner = new pg.Client({ connectionString: w.ownerUrl })
    const readonly = new pg.Client({ connectionString: env('TEST_READONLY_DATABASE_URL') })
    await owner.connect()
    await readonly.connect()
    try {
      expect(
        (await owner.query('SELECT learner_id FROM learner_nursery_admission_commands')).rows,
      ).toEqual([])
      expect(
        (
          await owner.query(
            "SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE oid = 'learner_nursery_admission_commands'::regclass",
          )
        ).rows[0],
      ).toEqual({ relrowsecurity: true, relforcerowsecurity: true })
      expect(
        await sqlState(readonly.query('SELECT * FROM learner_nursery_admission_commands')),
      ).toBe('42501')
    } finally {
      await readonly.end()
      await owner.end()
    }
  })
})
