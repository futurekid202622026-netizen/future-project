/** Arabic search, UUID v7 and monthly partitions. */
import { normalizeArabic, normalizePhone } from '@fk/shared'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ensurePartitions, withTenant } from '../src'
import { adminCtx, buildWorld, env, insert, rowsAs, sqlState, type World } from './world'

let w: World
beforeAll(async () => {
  w = await buildWorld()
})
afterAll(async () => {
  await w.close()
})

describe('Arabic-aware search', () => {
  const samples = [
    '  أَحْمَـد   إبراهيم  ٢٠٢٦  ',
    'مدرسة المُنى',
    'فاطمة الزهراء',
    'آية ٱلله',
    'ÉCOLE Mixed Case',
    'محمّد   علي',
  ]

  it('the SQL function and the shared TypeScript function agree on every sample', async () => {
    const rows = await rowsAs<{ s: string; n: string }>(
      w,
      'adminA',
      'SELECT s, app.normalize_arabic(s) AS n FROM unnest($1::text[]) AS s',
      [samples],
    )
    for (const row of rows) expect(row.n, row.s).toBe(normalizeArabic(row.s))
    expect(normalizeArabic('أَحْمَـد  إبراهيم ٢٠٢٦')).toBe('احمد ابراهيم 2026')
    expect(normalizeArabic('فاطمة')).toBe('فاطمه')
    expect(normalizeArabic('المُنى')).toBe('المني')
  })

  it('finds names however they are spelled, ignoring tashkeel, alef forms and taa marbuta', async () => {
    await withTenant(w.db, adminCtx(w.org.a), async (tx) => {
      for (const name of ['أحمد إبراهيم', 'فاطمة الزهراء', 'مُحَمَّد علي']) {
        await insert(tx, 'students', {
          organization_id: w.org.a,
          branch_id: w.id.a1,
          name,
          dob: '2022-01-01',
        })
      }
    })
    const find = async (query: string) =>
      (
        await rowsAs<{ name: string }>(
          w,
          'adminA',
          `SELECT name FROM students WHERE name_normalized LIKE '%' || app.normalize_arabic($1) || '%' ORDER BY name`,
          [query],
        )
      ).map((r) => r.name)
    expect(await find('احمد')).toContain('أحمد إبراهيم')
    expect(await find('ابراهيم')).toContain('أحمد إبراهيم')
    expect(await find('فاطمه')).toContain('فاطمة الزهراء')
    expect(await find('محمد')).toContain('مُحَمَّد علي')
    expect(await find('ـأحـمـد')).toContain('أحمد إبراهيم') // with tatweel
    expect(await find('زززز')).toEqual([])
  })

  it('searches only inside the caller’s visible rows (a teacher cannot find other classes’ children)', async () => {
    await withTenant(w.db, adminCtx(w.org.a), async (tx) => {
      await insert(tx, 'students', {
        organization_id: w.org.a,
        branch_id: w.id.a1,
        class_id: w.id.c1,
        name: 'نور الهدى',
        dob: '2022-01-01',
      })
      await insert(tx, 'students', {
        organization_id: w.org.a,
        branch_id: w.id.a1,
        class_id: w.id.c2,
        name: 'نور الدين',
        dob: '2022-01-01',
      })
    })
    const search = async (who: string) =>
      (
        await rowsAs<{ name: string }>(
          w,
          who,
          `SELECT name FROM students WHERE name_normalized LIKE '%' || app.normalize_arabic($1) || '%' ORDER BY name_normalized`,
          ['نور'],
        )
      ).map((r) => r.name)
    expect(await search('t1')).toEqual(['نور الهدى'])
    expect(await search('t1b')).toEqual(['نور الدين'])
    expect((await search('m1')).sort()).toEqual(['نور الدين', 'نور الهدى'])
    expect(await search('m2')).toEqual([])
  })

  it('ranks fuzzy matches with pg_trgm similarity()', async () => {
    const rows = await rowsAs<{ name: string }>(
      w,
      'adminA',
      `SELECT name FROM students WHERE similarity(name_normalized, app.normalize_arabic($1)) > 0.3 ORDER BY similarity(name_normalized, app.normalize_arabic($1)) DESC LIMIT 3`,
      ['فاطمه الزهرا'],
    )
    expect(rows[0]?.name).toBe('فاطمة الزهراء')
  })
})

describe('phone normalisation (shared)', () => {
  it('turns what people type into E.164 and rejects nonsense', () => {
    expect(normalizePhone('01012345678')).toBe('+201012345678')
    expect(normalizePhone('٠١٠١٢٣٤٥٦٧٨')).toBe('+201012345678') // Arabic-Indic digits
    expect(normalizePhone('+20 10 1234 5678')).toBe('+201012345678')
    expect(normalizePhone('0101234')).toBeNull()
    expect(normalizePhone('hello')).toBeNull()
  })
})

describe('UUID v7', () => {
  it('has version 7 and sorts by creation time', async () => {
    const rows = await rowsAs<{ id: string }>(
      w,
      'adminA',
      'SELECT app.uuid_v7() AS id FROM generate_series(1, 5)',
    )
    for (const row of rows) expect(row.id[14]).toBe('7')
    await new Promise((resolve) => setTimeout(resolve, 5))
    const later = (await rowsAs<{ id: string }>(w, 'adminA', 'SELECT app.uuid_v7() AS id'))[0]!.id
    expect(later > rows.at(-1)!.id).toBe(true)
    // the 48-bit prefix is the current unix time in milliseconds
    const ms = parseInt(later.replace(/-/g, '').slice(0, 12), 16)
    expect(Math.abs(ms - Date.now())).toBeLessThan(60_000)
  })
})

describe('monthly partitions', () => {
  const partitionsOf = async (table: string) => {
    const result = await rowsAs<{ child: string }>(
      w,
      'adminA',
      `SELECT c.relname AS child FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid JOIN pg_class p ON p.oid = i.inhparent WHERE p.relname = $1 ORDER BY 1`,
      [table],
    )
    return result.map((r) => r.child)
  }

  it('attendance, audit logs and notifications are partitioned from the start', async () => {
    for (const table of ['student_attendance', 'staff_attendance', 'audit_logs', 'notifications']) {
      const parts = await partitionsOf(table)
      expect(parts.length, table).toBeGreaterThan(24)
      expect(parts, table).toContain(`${table}_default`)
    }
    const thisMonth = new Date().toISOString().slice(0, 7).replace('-', '_')
    expect(await partitionsOf('student_attendance')).toContain(`student_attendance_${thisMonth}`)
    expect(await partitionsOf('audit_logs')).toContain(`audit_logs_${thisMonth}`)
  })

  it('rows land in the partition of their month and never in DEFAULT', async () => {
    const rows = await rowsAs<{ tableoid: string; day: string }>(
      w,
      'adminA',
      `SELECT tableoid::regclass::text AS tableoid, date::text AS day FROM student_attendance`,
    )
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) {
      expect(row.tableoid).toBe(`student_attendance_${row.day.slice(0, 7).replace('-', '_')}`)
    }
  })

  it('queries for one month touch one partition (pruning)', async () => {
    const owner = new pg.Client({ connectionString: w.ownerUrl })
    await owner.connect()
    try {
      await owner.query('BEGIN')
      await owner.query(
        `SELECT set_config('app.org_id', $1, true), set_config('app.role', 'super_admin', true)`,
        [w.org.a],
      )
      const month = new Date().toISOString().slice(0, 7)
      const plan = await owner.query(
        `EXPLAIN SELECT * FROM student_attendance WHERE date >= $1::date AND date < ($1::date + interval '1 month')`,
        [`${month}-01`],
      )
      const text = plan.rows.map((r) => r['QUERY PLAN']).join('\n')
      expect(text).toContain(`student_attendance_${month.replace('-', '_')}`)
      expect(
        (text.match(/student_attendance_\d{4}_\d{2}/g) ?? []).filter(
          (v, i, a) => a.indexOf(v) === i,
        ),
      ).toHaveLength(1)
      await owner.query('ROLLBACK')
    } finally {
      await owner.end()
    }
  })

  it('maintenance creates missing partitions ahead and is idempotent', async () => {
    const created = await ensurePartitions(w.ownerUrl, 30)
    expect(created).toBeGreaterThan(0) // 24 → 30 months ahead, four tables
    expect(await ensurePartitions(w.ownerUrl, 30)).toBe(0)
  })

  it('a row far outside every partition goes to DEFAULT instead of failing', async () => {
    await withTenant(w.db, adminCtx(w.org.a), (tx) =>
      insert(tx, 'student_attendance', {
        organization_id: w.org.a,
        branch_id: w.id.a1,
        class_id: w.id.c1,
        student_id: w.id.s1,
        date: '2001-01-01',
        status: 'present',
      }),
    )
    const [row] = await rowsAs<{ t: string }>(
      w,
      'adminA',
      `SELECT tableoid::regclass::text AS t FROM student_attendance WHERE date = '2001-01-01'`,
    )
    expect(row!.t).toBe('student_attendance_default')
  })

  it('the maintenance function refuses non-partitioned tables and absurd ranges', async () => {
    const owner = new pg.Client({ connectionString: env('TEST_MIGRATION_DATABASE_URL') })
    await owner.connect()
    try {
      expect(
        await sqlState(
          owner.query(
            `SELECT app.ensure_month_partitions('students'::regclass, current_date, current_date)`,
          ),
        ),
      ).toBeTruthy()
      expect(
        await sqlState(
          owner.query(
            `SELECT app.ensure_month_partitions('audit_logs'::regclass, current_date, current_date + interval '30 years')`,
          ),
        ),
      ).toBeTruthy()
    } finally {
      await owner.end()
    }
  })

  it('runtime cannot maintain partitions and owner cannot request more than36 months', async () => {
    const denied = await withTenant(w.db, adminCtx(w.org.a), (tx) =>
      sqlState(
        tx.query(
          `SELECT app.ensure_month_partitions('audit_logs'::regclass,current_date,current_date)`,
        ),
      ),
    )
    expect(denied).toBe('42501')
    const owner = new pg.Client({ connectionString: env('TEST_MIGRATION_DATABASE_URL') })
    await owner.connect()
    try {
      expect(
        await sqlState(
          owner.query(
            `SELECT app.ensure_month_partitions('audit_logs'::regclass,current_date,(current_date+interval '36 months')::date)`,
          ),
        ),
      ).toBe('22023')
      expect(
        await sqlState(
          owner.query(
            `SELECT app.ensure_month_partitions('audit_logs'::regclass,(current_date-interval '11 years')::date,current_date)`,
          ),
        ),
      ).toBe('22023')
    } finally {
      await owner.end()
    }
  })

  it('append-only audit rows also hold on partitions', async () => {
    const owner = new pg.Client({ connectionString: w.ownerUrl })
    await owner.connect()
    try {
      await owner.query('BEGIN')
      await owner.query(
        `SELECT set_config('app.org_id', $1, true), set_config('app.role', 'super_admin', true)`,
        [w.org.a],
      )
      await owner.query(
        `INSERT INTO audit_logs (organization_id, action, entity) VALUES ($1, 'x', 'x')`,
        [w.org.a],
      )
      await owner.query('ALTER TABLE audit_logs DISABLE ROW LEVEL SECURITY')
      await owner.query('SAVEPOINT a')
      expect(await sqlState(owner.query(`UPDATE audit_logs SET action = 'y'`))).toBe('23001')
      await owner.query('ROLLBACK TO a')
      expect(await sqlState(owner.query('DELETE FROM audit_logs'))).toBe('23001')
      await owner.query('ROLLBACK')
    } finally {
      await owner.end()
    }
  })
})
