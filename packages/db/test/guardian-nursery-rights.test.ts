import { randomBytes } from 'node:crypto'
import pg from 'pg'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createDatabase, withTenant, type TenantContext, type TenantTx } from '../src'
import { buildWorld, env, insert, rowsAs, sqlState, type World } from './world'

let w: World
let admin: TenantContext

beforeEach(async () => {
  w = await buildWorld()
  admin = await w.as('admin')
  await withTenant(w.db, admin, async (tx) => {
    for (const teacher of [w.id.t1, w.id.t1b]) {
      await tx.query(
        'INSERT INTO user_permission_overrides(organization_id,user_id,permission,granted) VALUES($1,$2,$3,true)',
        [w.org.a, teacher, 'students.guardians.read'],
      )
    }
    const fileId = await insert(tx, 'files', {
      organization_id: w.org.a,
      branch_id: w.id.a1,
      purpose: 'lms_textbook',
      storage_key: randomBytes(16).toString('hex'),
      mime: 'application/pdf',
      size_bytes: 1024,
      sha256: 'c'.repeat(64),
    })
    await insert(tx, 'lms_textbooks', {
      organization_id: w.org.a,
      branch_id: w.id.a1,
      class_id: w.id.c1,
      subject_id: w.id.sub1,
      title: 'كتاب العربية',
      file_id: fileId,
    })
  })
})
afterEach(async () => {
  await w.close()
})

async function appendIn(tx: TenantTx, changes: Record<string, unknown> = {}) {
  const row: Record<string, unknown> = {
    organization_id: w.org.a,
    student_id: w.id.s1,
    guardian_id: w.id.g1,
    revision: '1',
    education: false,
    attendance: false,
    meetings: false,
    pickup: false,
    reason: 'تحديد صريح لصلاحيات الأسرة',
    ...changes,
  }
  // Column names are a fixed test fixture; values always use parameters.
  await tx.query(
    `INSERT INTO guardian_nursery_rights_versions
      (organization_id, student_id, guardian_id, revision, valid_from, valid_until,
       education, attendance, meetings, pickup, finance, health, submit_work, reason, created_by, created_at)
     VALUES ($1,$2,$3,$4,coalesce($5::date,app.organization_today()),$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,coalesce($16::timestamptz,now()))`,
    [
      row.organization_id,
      row.student_id,
      row.guardian_id,
      row.revision,
      row.valid_from ?? null,
      row.valid_until ?? null,
      row.education,
      row.attendance,
      row.meetings,
      row.pickup,
      row.finance ?? false,
      row.health ?? false,
      row.submit_work ?? false,
      row.reason,
      row.created_by ?? null,
      row.created_at ?? null,
    ],
  )
}
const append = (changes: Record<string, unknown> = {}, ctx = admin) =>
  withTenant(w.db, ctx, (tx) => appendIn(tx, changes))

async function rights(ctx?: TenantContext) {
  return withTenant(w.db, ctx ?? (await w.as('p1')), async (tx) => {
    const result = await tx.query<{ key: string; allowed: boolean }>(
      `SELECT key, app.parent_student_right($1,key) allowed
       FROM unnest(ARRAY['profile','education','attendance','meetings','pickup','photo','finance','health','submit_work','unknown']) key`,
      [w.id.s1],
    )
    return Object.fromEntries(result.rows.map((r) => [r.key, r.allowed]))
  })
}

async function parentCounts() {
  return withTenant(w.db, await w.as('p1'), async (tx) => {
    const result = await tx.query<Record<string, string>>(
      `SELECT
        (SELECT count(*) FROM students) students,
        (SELECT count(*) FROM student_attendance) attendance,
        (SELECT count(*) FROM evaluations) evaluations,
        (SELECT count(*) FROM evaluation_scores) scores,
        (SELECT count(*) FROM behavior_notes) behavior,
        (SELECT count(*) FROM lms_subjects) subjects,
        (SELECT count(*) FROM lms_lessons) lessons,
        (SELECT count(*) FROM lms_textbooks) textbooks,
        (SELECT count(*) FROM meetings) meetings,
        (SELECT count(*) FROM pickup_authorizations) pickups,
        (SELECT count(*) FROM files WHERE purpose='student_photo') photos,
        (SELECT count(*) FROM files WHERE purpose='lms_lesson') lesson_files,
        (SELECT count(*) FROM files WHERE purpose='lms_textbook') textbook_files`,
    )
    return Object.fromEntries(Object.entries(result.rows[0]!).map(([k, v]) => [k, Number(v)]))
  })
}

describe('explicit dated nursery family rights', () => {
  it('preserves existing linked-family access until an explicit version is recorded', async () => {
    expect(await rights()).toEqual({
      profile: true,
      education: true,
      attendance: true,
      meetings: true,
      pickup: true,
      photo: true,
      finance: false,
      health: false,
      submit_work: false,
      unknown: false,
    })
    expect(await parentCounts()).toMatchObject({
      students: 1,
      attendance: 1,
      evaluations: 0,
      scores: 0,
      behavior: 1,
      subjects: 1,
      textbooks: 1,
      lessons: 1,
      meetings: 1,
      pickups: 1,
      photos: 1,
      lesson_files: 1,
      textbook_files: 1,
    })
  })

  it('attendance-only access keeps a child profile and attendance while hiding education, meetings and photo files', async () => {
    await append({ attendance: true })
    expect(await rights()).toMatchObject({
      profile: true,
      attendance: true,
      education: false,
      photo: false,
    })
    expect(await parentCounts()).toMatchObject({
      students: 1,
      attendance: 1,
      evaluations: 0,
      scores: 0,
      behavior: 0,
      subjects: 0,
      lessons: 0,
      textbooks: 0,
      meetings: 0,
      pickups: 0,
      photos: 0,
      lesson_files: 0,
    })
  })

  it('education-only access permits published education and its files but denies attendance and meetings', async () => {
    await append({ education: true })
    expect(await parentCounts()).toMatchObject({
      students: 1,
      attendance: 0,
      evaluations: 0,
      scores: 0,
      behavior: 1,
      subjects: 1,
      lessons: 1,
      meetings: 0,
      pickups: 1,
      photos: 1,
      lesson_files: 1,
    })
    expect((await rowsAs(w, 'p1', 'SELECT id FROM lms_lessons')).map((r) => r.id)).toEqual([
      w.id.lessonPub,
    ])
  })

  it('pickup-only access exposes own collection permission and photo without exposing the third-party collection directory', async () => {
    await append({ pickup: true })
    expect(await rights()).toMatchObject({
      profile: true,
      pickup: true,
      photo: true,
      education: false,
    })
    expect(await parentCounts()).toMatchObject({
      students: 1,
      attendance: 0,
      evaluations: 0,
      subjects: 0,
      lessons: 0,
      meetings: 0,
      pickups: 0,
      photos: 1,
      lesson_files: 0,
    })
    expect(
      await rowsAs(w, 't1', 'SELECT app.guardian_nursery_pickup($1,$2) allowed', [
        w.id.s1,
        w.id.g1,
      ]),
    ).toEqual([{ allowed: true }])
  })

  it('meetings-only access is independent of education and does not expose photos', async () => {
    await append({ meetings: true })
    expect(await parentCounts()).toMatchObject({
      students: 1,
      attendance: 0,
      meetings: 1,
      photos: 0,
      lessons: 0,
    })
  })

  it('an explicit all-denied version hides the profile and all associated parent objects', async () => {
    await append()
    expect(Object.values(await rights())).not.toContain(true)
    expect(Object.values(await parentCounts())).not.toContain(1)
  })

  it('the latest future version immediately replaces the previous active version without falling back', async () => {
    await append({ education: true, pickup: true })
    await append({ revision: '2', attendance: true, valid_from: '2100-01-01' })
    expect(Object.values(await rights())).not.toContain(true)
    expect(Object.values(await parentCounts())).not.toContain(1)
    expect(
      await rowsAs(w, 't1', 'SELECT app.guardian_nursery_pickup($1,$2) allowed', [
        w.id.s1,
        w.id.g1,
      ]),
    ).toEqual([{ allowed: false }])
  })

  it('uses inclusive organization-local validity dates and denies an expired latest version', async () => {
    const day = (
      await rowsAs<{ day: string }>(w, 'admin', 'SELECT app.organization_today()::text AS day')
    )[0]!.day
    await append({ attendance: true, valid_from: day, valid_until: day })
    expect((await rights()).attendance).toBe(true)
    await append({
      revision: '2',
      education: true,
      valid_from: '2000-01-01',
      valid_until: '2000-01-02',
    })
    expect(Object.values(await rights())).not.toContain(true)
  })

  it('checks live links rather than cached student IDs and revokes immediately when the link ends', async () => {
    const cached = await w.as('p1')
    expect(cached.studentIds).toContain(w.id.s1)
    expect((await rights({ ...cached, studentIds: [] })).education).toBe(true)
    await withTenant(w.db, admin, (tx) =>
      tx.query(
        'UPDATE student_guardians SET active=false,is_primary=false,ended_at=now(),ended_reason=$1 WHERE student_id=$2 AND guardian_id=$3',
        ['انتهاء التفويض', w.id.s1, w.id.g1],
      ),
    )
    expect(Object.values(await rights(cached))).not.toContain(true)
    expect((await parentCounts()).students).toBe(0)
  })

  it('rejects future links and hides withdrawn nursery records even with a still-active guardian link', async () => {
    await withTenant(w.db, admin, (tx) =>
      tx.query(
        "UPDATE student_guardians SET started_at=now()+interval '1 day' WHERE student_id=$1 AND guardian_id=$2",
        [w.id.s1, w.id.g1],
      ),
    )
    expect(Object.values(await rights())).not.toContain(true)
    expect(await sqlState(append({ pickup: true }))).toBe('23514')
    await withTenant(w.db, admin, async (tx) => {
      await tx.query(
        'UPDATE student_guardians SET started_at=now() WHERE student_id=$1 AND guardian_id=$2',
        [w.id.s1, w.id.g1],
      )
      await tx.query(
        "UPDATE students SET status='withdrawn',withdrawn_on=app.organization_today() WHERE id=$1",
        [w.id.s1],
      )
    })
    expect(Object.values(await parentCounts())).not.toContain(1)
    expect(await sqlState(append({ education: true }))).toBe('23514')
  })

  it('cannot expand the old guardian pickup ceiling', async () => {
    await withTenant(w.db, admin, (tx) =>
      tx.query(
        'UPDATE student_guardians SET can_pickup=false WHERE student_id=$1 AND guardian_id=$2',
        [w.id.s1, w.id.g1],
      ),
    )
    await append({ pickup: true })
    expect((await rights()).pickup).toBe(false)
    expect((await rights()).profile).toBe(false)
    expect(
      await rowsAs(w, 't1', 'SELECT app.guardian_nursery_pickup($1,$2) allowed', [
        w.id.s1,
        w.id.g1,
      ]),
    ).toEqual([{ allowed: false }])
  })

  it('a deleted guardian immediately loses parent access and staff collection permission', async () => {
    await append({ education: true, pickup: true })
    const cached = await w.as('p1')
    await withTenant(w.db, admin, (tx) =>
      tx.query('UPDATE guardians SET deleted_at=now() WHERE id=$1', [w.id.g1]),
    )
    expect(Object.values(await rights(cached))).not.toContain(true)
    expect(Object.values(await parentCounts())).not.toContain(1)
    expect(
      await rowsAs(w, 't1', 'SELECT app.guardian_nursery_pickup($1,$2) allowed', [
        w.id.s1,
        w.id.g1,
      ]),
    ).toEqual([{ allowed: false }])
  })

  it('separates sibling and guardian rights and prevents one family member reading another version', async () => {
    await withTenant(w.db, admin, async (tx) => {
      await tx.query(
        'INSERT INTO student_guardians(organization_id,student_id,guardian_id,relation) VALUES($1,$2,$3,$4)',
        [w.org.a, w.id.s2, w.id.g1, 'father'],
      )
      await tx.query('UPDATE guardians SET user_id=NULL WHERE id=$1', [w.id.g3])
      await tx.query('UPDATE guardians SET user_id=$1 WHERE id=$2', [w.id.p3, w.id.g1b])
    })
    await append({ attendance: true })
    await append({ guardian_id: w.id.g1b, education: true })
    expect(
      (await rowsAs(w, 'p1', 'SELECT guardian_id FROM guardian_nursery_rights_versions')).map(
        (r) => r.guardian_id,
      ),
    ).toEqual([w.id.g1])
    expect(
      await rowsAs(w, 'p1', 'SELECT app.parent_student_right($1,$2) allowed', [
        w.id.s2,
        'education',
      ]),
    ).toEqual([{ allowed: true }])
    expect(
      await rowsAs(w, 'p3', 'SELECT app.parent_student_right($1,$2) allowed', [
        w.id.s1,
        'education',
      ]),
    ).toEqual([{ allowed: true }])
    expect(
      await rowsAs(w, 'p3', 'SELECT app.parent_student_right($1,$2) allowed', [
        w.id.s1,
        'attendance',
      ]),
    ).toEqual([{ allowed: false }])
  })

  it('the parent file boundary defeats uploader ownership when photo/education rights are absent', async () => {
    await withTenant(w.db, { ...admin, userId: w.id.p1 }, async (tx) => {
      for (const purpose of ['student_photo', 'lms_lesson']) {
        const id = await insert(tx, 'files', {
          organization_id: w.org.a,
          branch_id: w.id.a1,
          purpose,
          storage_key: randomBytes(16).toString('hex'),
          mime: 'image/png',
          size_bytes: 1024,
          sha256: 'b'.repeat(64),
        })
        if (purpose === 'student_photo') {
          await tx.query('UPDATE students SET photo_file_id=$1 WHERE id=$2', [id, w.id.s1])
        } else {
          await tx.query('UPDATE lms_lessons SET pdf_file_id=$1 WHERE id=$2', [id, w.id.lessonPub])
        }
      }
    })
    await append({ attendance: true })
    expect(await rowsAs(w, 'p1', 'SELECT id FROM files')).toEqual([])
  })

  it('allows staff reads only with the exact guardian capability and current branch/class scope', async () => {
    await append({ pickup: true })
    expect(
      (await rowsAs(w, 't1', 'SELECT revision FROM guardian_nursery_rights_versions')).length,
    ).toBe(1)
    expect(await rowsAs(w, 't1b', 'SELECT revision FROM guardian_nursery_rights_versions')).toEqual(
      [],
    )
    expect(await rowsAs(w, 'm2', 'SELECT revision FROM guardian_nursery_rights_versions')).toEqual(
      [],
    )
    const teacher = await w.as('t1')
    const narrowed = {
      ...teacher,
      permissions: teacher.permissions?.filter((p) => p !== 'students.guardians.read'),
    }
    expect(
      await withTenant(w.db, narrowed, (tx) =>
        tx.query('SELECT revision FROM guardian_nursery_rights_versions').then((r) => r.rows),
      ),
    ).toEqual([])
    expect(await sqlState(append({}, await w.as('m1')))).toBe('42501')
    expect(await sqlState(append({}, await w.as('p1')))).toBe('42501')
  })

  it('enforces exact next revisions, actor provenance, reserved domains and date/reason checks in the database', async () => {
    expect(await sqlState(append({ revision: '2' }))).toBe('23514')
    expect(await sqlState(append({ created_by: w.id.p1 }))).toBe('42501')
    for (const reserved of ['finance', 'health']) {
      expect(await sqlState(append({ [reserved]: true }))).toBe('23514')
    }
    expect(await sqlState(append({ education: false, submit_work: true }))).toBe('23514')
    expect(await sqlState(append({ valid_from: '2026-10-14', valid_until: '2026-10-13' }))).toBe(
      '23514',
    )
    expect(await sqlState(append({ reason: '   ' }))).toBe('23514')
    await append({ created_at: '2000-01-01', reason: '  سبب موثق  ' })
    expect(await sqlState(append())).toBe('23514')
    const record = (
      await rowsAs(
        w,
        'admin',
        'SELECT revision::text,reason,created_by FROM guardian_nursery_rights_versions',
      )
    )[0]
    expect(record).toEqual({ revision: '1', reason: 'سبب موثق', created_by: w.id.admin })
    expect(
      await rowsAs(
        w,
        'admin',
        "SELECT created_at > '2001-01-01'::timestamptz stamped FROM guardian_nursery_rights_versions",
      ),
    ).toEqual([{ stamped: true }])
  })

  it('serializes concurrent writers on the guardian link and retains exactly one next version', async () => {
    const outcomes = await Promise.all([
      sqlState(append({ education: true })),
      sqlState(append({ attendance: true })),
    ])
    expect(outcomes.sort()).toEqual(['', '23514'])
    expect(
      (await rowsAs(w, 'admin', 'SELECT revision FROM guardian_nursery_rights_versions')).length,
    ).toBe(1)
  })

  it('pins tenant reads and denies runtime or owner history mutation', async () => {
    await append({ education: true })
    expect(
      await rowsAs(w, 'bAdmin', 'SELECT revision FROM guardian_nursery_rights_versions'),
    ).toEqual([])
    expect(await sqlState(append({ organization_id: w.org.b }))).toBe('42501')
    expect(
      await sqlState(
        rowsAs(w, 'admin', 'UPDATE guardian_nursery_rights_versions SET reason=$1', ['rewrite']),
      ),
    ).toBe('42501')
    const owner = new pg.Client({ connectionString: env('TEST_MIGRATION_DATABASE_URL') })
    await owner.connect()
    try {
      for (const statement of [
        'UPDATE guardian_nursery_rights_versions SET reason=reason',
        'DELETE FROM guardian_nursery_rights_versions',
        'TRUNCATE guardian_nursery_rights_versions',
      ]) {
        await owner.query('BEGIN')
        await owner.query(
          "SELECT set_config('app.org_id',$1,true),set_config('app.user_id',$2,true),set_config('app.role','super_admin',true)",
          [w.org.a, w.id.admin],
        )
        await owner.query(
          "CREATE POLICY test_owner_reaches_append_guard ON guardian_nursery_rights_versions FOR ALL USING(app.role()='super_admin') WITH CHECK(app.role()='super_admin')",
        )
        expect(await sqlState(owner.query(statement))).toBe('23001')
        await owner.query('ROLLBACK')
      }
    } finally {
      await owner.end()
    }
  })

  it('keeps reporting reads within the same parent RLS and never grants writes', async () => {
    await append({ attendance: true })
    const readonly = createDatabase({ connectionString: env('TEST_READONLY_DATABASE_URL'), max: 1 })
    try {
      expect(
        await withTenant(readonly, admin, (tx) =>
          tx
            .query(
              "SELECT has_table_privilege('app_readonly','guardian_nursery_rights_versions','INSERT') AS insert_allowed, has_table_privilege('app_readonly','guardian_nursery_rights_versions','UPDATE') AS update_allowed, has_table_privilege('app_readonly','guardian_nursery_rights_versions','DELETE') AS delete_allowed",
            )
            .then((r) => r.rows),
        ),
      ).toEqual([{ insert_allowed: false, update_allowed: false, delete_allowed: false }])
      const parent = await w.as('p1')
      expect(
        await withTenant(readonly, parent, (tx) =>
          tx.query('SELECT id FROM students').then((r) => r.rows),
        ),
      ).toEqual([{ id: w.id.s1 }])
      expect(
        await withTenant(readonly, parent, (tx) =>
          tx.query('SELECT guardian_id FROM guardian_nursery_rights_versions').then((r) => r.rows),
        ),
      ).toEqual([{ guardian_id: w.id.g1 }])
      expect(
        await withTenant(readonly, await w.as('p2'), (tx) =>
          tx.query('SELECT revision FROM guardian_nursery_rights_versions').then((r) => r.rows),
        ),
      ).toEqual([])
      expect(['42501', '25006']).toContain(
        await sqlState(withTenant(readonly, admin, (tx) => appendIn(tx, { revision: '2' }))),
      )
    } finally {
      await readonly.close()
    }
  })
})
