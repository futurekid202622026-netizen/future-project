import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedSiteContent, withOrganizationOnly, withTenant } from '../src'
import {
  adminCtx,
  buildWorld,
  CHECK_VIOLATION,
  insert,
  RLS_VIOLATION,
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

describe('site data isolation', () => {
  it('seeds persisted bilingual copy once and preserves operator edits', async () => {
    expect(await seedSiteContent(w.db, adminCtx(w.org.a))).toBe(11)
    await withTenant(w.db, adminCtx(w.org.a), async (tx) => {
      await tx.query("UPDATE site_content SET published=false WHERE slug='home'")
      await tx.query(
        'UPDATE site_settings SET data=data || \'{"email":"office@school.test"}\'::jsonb',
      )
    })
    expect(await seedSiteContent(w.db, adminCtx(w.org.a))).toBe(0)
    const rows = await withTenant(
      w.db,
      adminCtx(w.org.a),
      async (tx) => (await tx.query('SELECT kind,ar,en,published FROM site_content')).rows,
    )
    expect(rows).toHaveLength(11)
    expect(rows.some((r) => r.kind === 'article')).toBe(false)
    expect(rows.filter((r) => !r.published)).toHaveLength(1)
    const saved = await withTenant(
      w.db,
      adminCtx(w.org.a),
      async (tx) =>
        (await tx.query<{ data: { email: string } }>('SELECT data FROM site_settings')).rows[0]!
          .data,
    )
    expect(saved.email).toBe('office@school.test')
  })
  it('gives no raw anonymous access and no CMS access to other staff or parents', async () => {
    for (const key of ['m1', 'acc1', 't1', 'p1']) {
      const ctx = await w.as(key)
      for (const table of ['site_content', 'site_settings', 'site_enquiries']) {
        // Tables are fixed literals; parameter placeholders cannot name tables.
        const query =
          table === 'site_content'
            ? 'SELECT id FROM site_content'
            : table === 'site_settings'
              ? 'SELECT id FROM site_settings'
              : 'SELECT id FROM site_enquiries'
        expect(await withTenant(w.db, ctx, async (tx) => (await tx.query(query)).rows)).toEqual([])
      }
      expect(
        await sqlState(
          withTenant(w.db, ctx, (tx) =>
            tx.query(
              "INSERT INTO site_enquiries (organization_id,kind,email) VALUES ($1,'newsletter','private@example.test')",
              [w.org.a],
            ),
          ),
        ),
      ).toBe(RLS_VIOLATION)
    }
    expect(
      await withOrganizationOnly(
        w.db,
        w.org.a,
        async (tx) => (await tx.query('SELECT id FROM site_content')).rows,
      ),
    ).toEqual([])
    expect(
      await sqlState(
        withOrganizationOnly(w.db, w.org.a, (tx) =>
          tx.query(
            "INSERT INTO site_enquiries (organization_id,kind,email) VALUES ($1,'newsletter','anon@example.test')",
            [w.org.a],
          ),
        ),
      ),
    ).toBe(RLS_VIOLATION)
    expect(
      await withTenant(
        w.db,
        adminCtx(w.org.b),
        async (tx) => (await tx.query('SELECT id FROM site_content')).rows,
      ),
    ).toEqual([])
  })
  it('refuses invalid raw content and submissions or references to a foreign branch', async () => {
    const ctx = adminCtx(w.org.a)
    expect(
      await sqlState(
        withTenant(w.db, ctx, (tx) =>
          tx.query(
            "INSERT INTO site_content (organization_id,kind,slug,ar,en) VALUES ($1,'page','bad','{}','{}')",
            [w.org.a],
          ),
        ),
      ),
    ).toBe(CHECK_VIOLATION)
    expect(
      await sqlState(
        withTenant(w.db, ctx, (tx) =>
          tx.query(
            "INSERT INTO site_enquiries (organization_id,kind,name,email) VALUES ($1,'contact','Parent','parent@example.test')",
            [w.org.a],
          ),
        ),
      ),
    ).toBe(CHECK_VIOLATION)
    expect(
      await sqlState(
        withTenant(w.db, ctx, (tx) =>
          tx.query(
            "INSERT INTO site_enquiries (organization_id,kind,email,branch_id) VALUES ($1,'newsletter','foreign@example.test',$2)",
            [w.org.a, w.id.bBranch],
          ),
        ),
      ),
    ).toBe('23503')
  })
})

describe('original payout reversal cap', () => {
  it('serializes concurrent reversals of one payout even when the record has other paid instalments', async () => {
    const ctx = await w.as('acc1')
    let record = ''
    let original = ''
    await withTenant(w.db, ctx, async (tx) => {
      record = await insert(tx, 'payroll_records', {
        organization_id: w.org.a,
        branch_id: w.id.a1,
        user_id: w.id.t1,
        month: '2020-01-01',
        base_salary_minor: 300_000,
        status: 'finalized',
        finalized_at: new Date(),
      })
      original = await insert(tx, 'payroll_payouts', {
        organization_id: w.org.a,
        record_id: record,
        amount_minor: 100_000,
      })
      await insert(tx, 'payroll_payouts', {
        organization_id: w.org.a,
        record_id: record,
        amount_minor: 100_000,
      })
    })
    const reverse = (amount: number) =>
      withTenant(w.db, ctx, (tx) =>
        insert(tx, 'payroll_payouts', {
          organization_id: w.org.a,
          record_id: record,
          reverses_payout_id: original,
          amount_minor: -amount,
        }),
      )
    const outcomes = await Promise.all([sqlState(reverse(75_000)), sqlState(reverse(75_000))])
    expect(outcomes.sort()).toEqual(['', CHECK_VIOLATION].sort())
    expect(await sqlState(reverse(25_000))).toBe('')
    expect(await sqlState(reverse(1))).toBe(CHECK_VIOLATION)
    const sum = await withTenant(
      w.db,
      ctx,
      async (tx) =>
        (
          await tx.query<{ reversed: number }>(
            'SELECT sum(-amount_minor)::bigint AS reversed FROM payroll_payouts WHERE reverses_payout_id=$1',
            [original],
          )
        ).rows[0]!.reversed,
    )
    expect(sum).toBe(100_000)
  })
})
