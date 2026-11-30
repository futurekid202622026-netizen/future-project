import { beforeAll, afterAll, describe, it, expect } from 'vitest'
import pg from 'pg'
import { withTenant, loadTenantContext } from '../src'
import { buildWorld, insert, adminCtx, type World } from './world'
let w: World
beforeAll(async () => {
  w = await buildWorld()
})
afterAll(async () => w.close())
describe('additive financial account contexts', () => {
  it('attaches each existing invoice and payment exactly once without changing its legacy identity or amount', async () => {
    await withTenant(w.db, await w.as('admin'), async (tx) => {
      const row = (
        await tx.query(
          `SELECT i.student_id,i.amount_minor,a.learner_id,a.kind,a.currency,a.branch_id FROM invoices i JOIN invoice_ledger_accounts l ON l.invoice_id=i.id JOIN finance_ledger_accounts a ON a.id=l.account_id WHERE i.id=$1`,
          [w.id.inv1],
        )
      ).rows[0]!
      expect(row.learner_id).toBe(row.student_id)
      expect(row.kind).toBe('nursery')
      expect(row.branch_id).toBe(w.id.a1)
      expect(
        (
          await tx.query(
            `SELECT count(*)::integer AS n FROM invoices i LEFT JOIN invoice_ledger_accounts l ON l.invoice_id=i.id WHERE l.invoice_id IS NULL`,
          )
        ).rows[0]!.n,
      ).toBe(0)
      expect(
        (
          await tx.query(
            `SELECT count(*)::integer AS n FROM payments p LEFT JOIN payment_ledger_accounts l ON l.payment_id=p.id WHERE l.payment_id IS NULL`,
          )
        ).rows[0]!.n,
      ).toBe(0)
    })
  })
  it('shows only financial labels for allowed branches and keeps independent profiles restricted', async () => {
    const acc = await w.as('acc1')
    await withTenant(w.db, acc, async (tx) => {
      expect((await tx.query('SELECT * FROM learners')).rows).toHaveLength(0)
      const accounts = (await tx.query('SELECT learner_id,branch_id FROM finance_ledger_accounts'))
        .rows
      expect(accounts.length).toBeGreaterThan(0)
      expect(accounts.every((a) => a.branch_id === w.id.a1)).toBe(true)
    })
    for (const key of ['t1', 'p1', 'bAdmin'])
      await withTenant(w.db, await w.as(key), async (tx) => {
        expect(
          (
            await tx.query('SELECT * FROM finance_ledger_accounts WHERE organization_id=$1', [
              w.org.a,
            ])
          ).rows,
        ).toHaveLength(0)
      })
  })
  it('keeps general income separate and preserves account identity for payment reversals', async () => {
    await withTenant(w.db, await w.as('admin'), async (tx) => {
      const id = await insert(tx, 'payments', {
        organization_id: w.org.a,
        branch_id: w.id.a1,
        income_type: 'other',
        amount_minor: 1000,
        currency: 'USD',
      })
      const reversed = await insert(tx, 'payments', {
        organization_id: w.org.a,
        branch_id: w.id.a1,
        income_type: 'other',
        amount_minor: -500,
        currency: 'USD',
        reverses_payment_id: id,
      })
      const rows = (
        await tx.query(
          'SELECT l.payment_id,a.id,a.kind,a.learner_id,a.currency FROM payment_ledger_accounts l JOIN finance_ledger_accounts a ON a.id=l.account_id WHERE l.payment_id=ANY($1::uuid[])',
          [[id, reversed]],
        )
      ).rows
      expect(rows).toHaveLength(2)
      expect(rows[0]!.id).toBe(rows[1]!.id)
      expect(rows[0]).toMatchObject({ kind: 'general', learner_id: null, currency: 'USD' })
    })
  })
  it('serializes concurrent first postings into one account while retaining both ledger entries', async () => {
    const posting = () =>
      withTenant(w.db, adminCtx(w.org.a), (tx) =>
        insert(tx, 'payments', {
          organization_id: w.org.a,
          branch_id: w.id.a1,
          income_type: 'other',
          amount_minor: 123,
          currency: 'EUR',
        }),
      )
    const ids = await Promise.all([posting(), posting()])
    await withTenant(w.db, await w.as('admin'), async (tx) => {
      const row = (
        await tx.query(
          'SELECT count(*)::integer AS n,count(DISTINCT account_id)::integer AS accounts FROM payment_ledger_accounts WHERE payment_id=ANY($1::uuid[])',
          [ids],
        )
      ).rows[0]!
      expect(row).toEqual({ n: 2, accounts: 1 })
    })
  })
  it('rejects forged contexts, direct link insertion and mutation of immutable mappings', async () => {
    const admin = await w.as('admin')
    await expect(
      withTenant(w.db, admin, (tx) =>
        insert(tx, 'finance_ledger_accounts', {
          organization_id: w.org.a,
          learner_id: w.id.s1,
          branch_id: w.id.a1,
          kind: 'nursery',
          currency: 'EGP',
          reason: 'تلاعب',
        }),
      ),
    ).rejects.toThrow('only by the ledger bridge')
    await expect(
      withTenant(w.db, admin, (tx) =>
        tx.query('UPDATE invoice_ledger_accounts SET account_id=account_id'),
      ),
    ).rejects.toThrow()
    await expect(
      withTenant(w.db, admin, (tx) =>
        tx.query(
          'INSERT INTO invoice_ledger_accounts(organization_id,invoice_id,account_id) SELECT organization_id,invoice_id,account_id FROM invoice_ledger_accounts LIMIT 1',
        ),
      ),
    ).rejects.toThrow()
    await expect(
      withTenant(w.db, admin, (tx) => tx.query('DELETE FROM finance_ledger_accounts')),
    ).rejects.toThrow()
  })
  it('does not grant execution of definer bridges or retain financial reads after permission withdrawal', async () => {
    const owner = new pg.Client({ connectionString: process.env.TEST_MIGRATION_DATABASE_URL! })
    await owner.connect()
    try {
      const rows = (
        await owner.query(
          `SELECT p.proname,has_function_privilege('app_user',p.oid,'EXECUTE') AS executable FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='app' AND p.proname IN('guard_finance_ledger_account','attach_finance_ledger_account')`,
        )
      ).rows
      expect(rows).toHaveLength(2)
      expect(rows.every((r) => r.executable === false)).toBe(true)
    } finally {
      await owner.end()
    }
    await withTenant(w.db, await w.as('admin'), (tx) =>
      insert(tx, 'user_permission_overrides', {
        organization_id: w.org.a,
        user_id: w.id.acc1,
        permission: 'finance.read',
        granted: false,
      }),
    )
    const fresh = await loadTenantContext(w.db, w.id.acc1!)
    expect(fresh).not.toBeNull()
    await withTenant(w.db, fresh!.context, async (tx) => {
      expect((await tx.query('SELECT * FROM finance_ledger_accounts')).rows).toHaveLength(0)
    })
  })
})
