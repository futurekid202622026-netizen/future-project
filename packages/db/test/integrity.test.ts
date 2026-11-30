/** Constraints that keep the data itself consistent, independent of who writes it. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { withTenant } from '../src'
import {
  CHECK_VIOLATION,
  FK_VIOLATION,
  UNIQUE_VIOLATION,
  adminCtx,
  buildWorld,
  insert,
  sqlState,
  type World,
} from './world'

let w: World
beforeAll(async () => {
  w = await buildWorld()
})
afterAll(async () => {
  await w.close()
})

const admin = () => adminCtx(w.org.a)
const as = (fn: (tx: Parameters<Parameters<typeof withTenant>[2]>[0]) => Promise<unknown>) =>
  sqlState(withTenant(w.db, admin(), fn))

describe('sign-in identifiers are unique per organization (finding M2)', () => {
  it('rejects a second account with the same e-mail or phone', async () => {
    expect(
      await as((tx) =>
        insert(tx, 'users', {
          organization_id: w.org.a,
          role: 'teacher',
          name: 'x',
          email: w.email('t1'),
        }),
      ),
    ).toBe(UNIQUE_VIOLATION)
    expect(
      await as((tx) =>
        insert(tx, 'users', {
          organization_id: w.org.a,
          role: 'parent',
          name: 'x',
          phone_e164: '+201000000201',
        }),
      ),
    ).toBe(UNIQUE_VIOLATION)
  })

  it('allows the same e-mail in another organization, and again after the first account is deleted', async () => {
    const other = await sqlState(
      withTenant(w.db, adminCtx(w.org.b), (tx) =>
        insert(tx, 'users', {
          organization_id: w.org.b,
          role: 'teacher',
          name: 'x',
          email: w.email('t1'),
        }),
      ),
    )
    expect(other).toBe('')
    await withTenant(w.db, admin(), async (tx) => {
      const id = await insert(tx, 'users', {
        organization_id: w.org.a,
        role: 'teacher',
        name: 'مؤقت',
        email: 'temp@fk.test',
      })
      await tx.query('UPDATE users SET deleted_at = now() WHERE id = $1', [id])
    })
    expect(
      await as((tx) =>
        insert(tx, 'users', {
          organization_id: w.org.a,
          role: 'teacher',
          name: 'مؤقت 2',
          email: 'temp@fk.test',
        }),
      ),
    ).toBe('')
  })

  it('stores e-mails lower-case and phones in E.164 only', async () => {
    expect(
      await as((tx) =>
        insert(tx, 'users', {
          organization_id: w.org.a,
          role: 'teacher',
          name: 'x',
          email: 'Mixed@Case.test',
        }),
      ),
    ).toBe(CHECK_VIOLATION)
    for (const phone of ['01000000555', '+20 100 000 0555', '+0100', 'abc']) {
      expect(
        await as((tx) =>
          insert(tx, 'users', {
            organization_id: w.org.a,
            role: 'parent',
            name: 'x',
            phone_e164: phone,
          }),
        ),
        phone,
      ).toBe(CHECK_VIOLATION)
    }
    expect(
      await as((tx) =>
        insert(tx, 'users', { organization_id: w.org.a, role: 'parent', name: 'x' }),
      ),
    ).toBe(CHECK_VIOLATION) // needs an e-mail or a phone
  })
})

describe('guardians', () => {
  it('one person per phone number; a changed phone is a new guardian', async () => {
    expect(
      await as((tx) =>
        insert(tx, 'guardians', {
          organization_id: w.org.a,
          name: 'مكرر',
          phone_e164: '+201000000211',
        }),
      ),
    ).toBe(UNIQUE_VIOLATION)
  })

  it('a child has at most one active primary guardian, and a primary link must be active', async () => {
    expect(
      await as((tx) =>
        insert(tx, 'student_guardians', {
          organization_id: w.org.a,
          student_id: w.id.s1,
          guardian_id: w.id.g2,
          relation: 'guardian',
          is_primary: true,
        }),
      ),
    ).toBe(UNIQUE_VIOLATION)
    // …and an ended link can no longer be the primary one.
    expect(
      await as(async (tx) => {
        const g = await insert(tx, 'guardians', {
          organization_id: w.org.a,
          name: 'جد',
          phone_e164: '+201000000812',
        })
        await insert(
          tx,
          'student_guardians',
          {
            organization_id: w.org.a,
            student_id: w.id.s2,
            guardian_id: g,
            relation: 'other',
            is_primary: true,
            active: false,
            ended_at: new Date(),
          },
          false,
        )
      }),
    ).toBe(CHECK_VIOLATION)
  })

  it('an ended link needs an end time; an active link must not have one', async () => {
    expect(
      await as(async (tx) => {
        const g = await insert(tx, 'guardians', {
          organization_id: w.org.a,
          name: 'عم',
          phone_e164: '+201000000813',
        })
        await insert(
          tx,
          'student_guardians',
          {
            organization_id: w.org.a,
            student_id: w.id.s2,
            guardian_id: g,
            relation: 'other',
            active: false,
          },
          false,
        )
      }),
    ).toBe(CHECK_VIOLATION)
  })

  it('national ids and health notes must be stored encrypted (v<n>: prefix)', async () => {
    expect(
      await as((tx) =>
        tx.query(
          `UPDATE guardian_identity SET national_id_encrypted = '29801011234567' WHERE guardian_id = $1`,
          [w.id.g1],
        ),
      ),
    ).toBe(CHECK_VIOLATION)
    expect(
      await as((tx) =>
        tx.query(`UPDATE student_health SET notes_encrypted = 'asthma' WHERE student_id = $1`, [
          w.id.s1,
        ]),
      ),
    ).toBe(CHECK_VIOLATION)
  })
})

describe('structure', () => {
  it('a student’s class must belong to the student’s branch', async () => {
    expect(
      await as((tx) =>
        insert(tx, 'students', {
          organization_id: w.org.a,
          branch_id: w.id.a1,
          class_id: w.id.c3,
          name: 'x',
          dob: '2022-01-01',
        }),
      ),
    ).toBe(FK_VIOLATION)
  })

  it('class and branch names are unique per parent; capacity and ages are sane', async () => {
    expect(
      await as((tx) =>
        insert(tx, 'classes', { organization_id: w.org.a, branch_id: w.id.a1, name: 'kg1' }),
      ),
    ).toBe(UNIQUE_VIOLATION) // case-insensitive
    expect(
      await as((tx) =>
        insert(tx, 'classes', {
          organization_id: w.org.a,
          branch_id: w.id.a2,
          name: 'KG9',
          capacity: 0,
        }),
      ),
    ).toBe(CHECK_VIOLATION)
    expect(
      await as((tx) =>
        insert(tx, 'classes', {
          organization_id: w.org.a,
          branch_id: w.id.a2,
          name: 'KG8',
          age_min: 6,
          age_max: 3,
        }),
      ),
    ).toBe(CHECK_VIOLATION)
    expect(
      await as((tx) => insert(tx, 'branches', { organization_id: w.org.a, name: 'فرع المعادي' })),
    ).toBe(UNIQUE_VIOLATION)
  })

  it('only teachers who work in the class’s branch can be assigned to it', async () => {
    expect(
      await as((tx) =>
        insert(tx, 'class_teachers', {
          organization_id: w.org.a,
          class_id: w.id.c1,
          user_id: w.id.acc1,
        }),
      ),
    ).toBe(CHECK_VIOLATION) // an accountant
    expect(
      await as((tx) =>
        insert(tx, 'class_teachers', {
          organization_id: w.org.a,
          class_id: w.id.c1,
          user_id: w.id.t2,
        }),
      ),
    ).toBe(CHECK_VIOLATION) // a teacher of another branch
  })

  it('N2 — a transport route only carries students of its own branch', async () => {
    expect(
      await as((tx) =>
        tx.query(
          'INSERT INTO transport_route_students (organization_id, route_id, student_id) VALUES ($1, $2, $3)',
          [w.org.a, w.id.route1, w.id.s3],
        ),
      ),
    ).toBe(CHECK_VIOLATION)
    expect(
      await as((tx) =>
        tx.query(
          'INSERT INTO transport_route_students (organization_id, route_id, student_id) VALUES ($1, $2, $3)',
          [w.org.a, w.id.route1, w.id.s2],
        ),
      ),
    ).toBe('')
  })

  it('a withdrawn child needs a withdrawal date, and only then', async () => {
    expect(
      await as((tx) =>
        tx.query(`UPDATE students SET status = 'withdrawn' WHERE id = $1`, [w.id.s2]),
      ),
    ).toBe(CHECK_VIOLATION)
    expect(
      await as((tx) =>
        tx.query(
          `UPDATE students SET status = 'withdrawn', withdrawn_on = current_date WHERE id = $1`,
          [w.id.s2],
        ),
      ),
    ).toBe('')
  })
})

describe('daily records', () => {
  it('one attendance row per child per day, even across classes', async () => {
    const today = await withTenant(
      w.db,
      admin(),
      async (tx) => (await tx.query('SELECT app.organization_today()::text AS day')).rows[0]!.day,
    )
    expect(
      await as((tx) =>
        insert(tx, 'student_attendance', {
          organization_id: w.org.a,
          branch_id: w.id.a1,
          class_id: w.id.c1,
          student_id: w.id.s1,
          date: today,
          status: 'absent',
        }),
      ),
    ).toBe(UNIQUE_VIOLATION)
  })

  it('check-out cannot precede check-in; attendance class and branch must match', async () => {
    expect(
      await as((tx) =>
        insert(tx, 'student_attendance', {
          organization_id: w.org.a,
          branch_id: w.id.a1,
          class_id: w.id.c1,
          student_id: w.id.s1,
          date: '2020-03-01',
          status: 'present',
          check_in: new Date('2020-03-01T10:00:00Z'),
          check_out: new Date('2020-03-01T08:00:00Z'),
        }),
      ),
    ).toBe(CHECK_VIOLATION)
    expect(
      await as((tx) =>
        insert(tx, 'student_attendance', {
          organization_id: w.org.a,
          branch_id: w.id.a2,
          class_id: w.id.c1,
          student_id: w.id.s1,
          date: '2020-03-02',
          status: 'present',
        }),
      ),
    ).toBe(FK_VIOLATION) // class c1 is not in branch a2
  })

  it('evaluation scores are 0–5 and an evaluation is monthly and unique per child', async () => {
    expect(
      await as((tx) =>
        tx.query(
          `INSERT INTO evaluation_scores (organization_id, evaluation_id, criterion, score) VALUES ($1, $2, 'x', 6)`,
          [w.org.a, w.id.ev1],
        ),
      ),
    ).toBe(CHECK_VIOLATION)
    expect(
      await as((tx) =>
        insert(tx, 'evaluations', {
          organization_id: w.org.a,
          branch_id: w.id.a1,
          student_id: w.id.s1,
          period_month: new Date().toISOString().slice(0, 8) + '01',
        }),
      ),
    ).toBe(UNIQUE_VIOLATION)
    expect(
      await as((tx) =>
        insert(tx, 'evaluations', {
          organization_id: w.org.a,
          branch_id: w.id.a1,
          student_id: w.id.s2,
          period_month: '2026-03-15',
        }),
      ),
    ).toBe(CHECK_VIOLATION)
  })

  it('only https links are accepted for lessons and meetings', async () => {
    expect(
      await as((tx) =>
        tx.query(`UPDATE lms_lessons SET video_url = 'javascript:alert(1)' WHERE id = $1`, [
          w.id.lessonPub,
        ]),
      ),
    ).toBe(CHECK_VIOLATION)
    expect(
      await as((tx) =>
        tx.query(`UPDATE lms_lessons SET video_url = 'http://insecure.test' WHERE id = $1`, [
          w.id.lessonPub,
        ]),
      ),
    ).toBe(CHECK_VIOLATION)
    expect(
      await as((tx) =>
        tx.query(`UPDATE lms_lessons SET video_url = 'https://video.test/1' WHERE id = $1`, [
          w.id.lessonPub,
        ]),
      ),
    ).toBe('')
  })
})

describe('files', () => {
  it('only allow-listed types, bounded size, and random hex storage keys', async () => {
    const base = {
      organization_id: w.org.a,
      branch_id: w.id.a1,
      purpose: 'lms_lesson',
      storage_key: 'e'.repeat(32),
      mime: 'application/pdf',
      size_bytes: 100,
      sha256: 'a'.repeat(64),
    }
    expect(await as((tx) => insert(tx, 'files', { ...base, mime: 'text/html' }))).toBe(
      CHECK_VIOLATION,
    )
    expect(
      await as((tx) =>
        insert(tx, 'files', { ...base, mime: 'image/svg+xml', storage_key: 'f'.repeat(32) }),
      ),
    ).toBe(CHECK_VIOLATION)
    expect(
      await as((tx) =>
        insert(tx, 'files', { ...base, size_bytes: 16 * 1024 * 1024, storage_key: '1'.repeat(32) }),
      ),
    ).toBe(CHECK_VIOLATION)
    expect(
      await as((tx) => insert(tx, 'files', { ...base, storage_key: '../../etc/passwd' })),
    ).toBe(CHECK_VIOLATION)
    expect(await as((tx) => insert(tx, 'files', { ...base, storage_key: '2'.repeat(32) }))).toBe('')
  })
})

describe('organizations', () => {
  it('slugs are lower-case identifiers; currency is a 3-letter code', async () => {
    const owner = await import('../src').then((m) => m.provisionOrganization)
    await expect(owner(w.ownerUrl, { name: 'x', slug: 'Bad Slug' })).rejects.toMatchObject({
      code: CHECK_VIOLATION,
    })
    await expect(
      owner(w.ownerUrl, { name: 'x', slug: 'ok-slug-1', currency: 'eg' }),
    ).rejects.toMatchObject({ code: CHECK_VIOLATION })
  })

  it('the application role cannot create organizations', async () => {
    const code = await sqlState(
      withTenant(w.db, admin(), (tx) =>
        tx.query(`INSERT INTO organizations (name, slug) VALUES ('x', 'sneaky')`),
      ),
    )
    expect(code).toBe('42501')
  })
})
