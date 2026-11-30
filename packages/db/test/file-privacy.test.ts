import { randomBytes } from 'node:crypto'
import { resolvePermissions, type FilePurpose } from '@fk/shared'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { withTenant, type TenantContext } from '../src'
import { adminCtx, buildWorld, countAs, insert, RLS_VIOLATION, sqlState, type World } from './world'

let w: World
const historical: Partial<Record<FilePurpose, string>> = {}
const privatePurposes: FilePurpose[] = [
  'student_photo',
  'birth_certificate',
  'guardian_id',
  'lms_lesson',
  'lms_textbook',
]

const fileRow = (purpose: FilePurpose, branchId: string) => ({
  organization_id: w.org.a,
  branch_id: branchId,
  purpose,
  storage_key: randomBytes(16).toString('hex'),
  mime: 'application/pdf',
  size_bytes: 10,
  sha256: 'b'.repeat(64),
})

async function visible(ctx: TenantContext, id: string): Promise<number> {
  return withTenant(
    w.db,
    ctx,
    async (tx) => (await tx.query('SELECT id FROM files WHERE id=$1', [id])).rowCount ?? 0,
  )
}

beforeAll(async () => {
  w = await buildWorld()
  // Simulate pre-fix uploads. The stamp uses this actor ID, while the privileged
  // fixture context creates rows which the accountant may never create/read now.
  await withTenant(w.db, { ...adminCtx(w.org.a), userId: w.id.acc1! }, async (tx) => {
    for (const purpose of privatePurposes)
      historical[purpose] = await insert(tx, 'files', fileRow(purpose, w.id.a1!))
    await tx.query(
      'UPDATE student_enrollment SET birth_certificate_file_id=$1 WHERE student_id=$2',
      [historical.birth_certificate, w.id.s1],
    )
  })
})

afterAll(async () => {
  await w.close()
})

describe('financial file privacy boundary', () => {
  it('denies known private file IDs even when the accountant originally uploaded them', async () => {
    const ctx = await w.as('acc1')
    for (const purpose of privatePurposes)
      expect(await visible(ctx, historical[purpose]!), purpose).toBe(0)
    expect(await visible(ctx, w.id.fPhoto!)).toBe(0)
    expect(await visible(ctx, w.id.fIdCard!)).toBe(0)
    expect(await visible(ctx, w.id.fReceipt!)).toBe(1)
    expect(await visible(ctx, w.id.fExpense!)).toBe(1)
  })

  it('refuses accountant INSERT for every private purpose; permits only authorized financial uploads', async () => {
    const ctx = await w.as('acc1')
    for (const purpose of privatePurposes)
      expect(
        await sqlState(
          withTenant(w.db, ctx, (tx) => insert(tx, 'files', fileRow(purpose, w.id.a1!))),
        ),
        purpose,
      ).toBe(RLS_VIOLATION)
    for (const purpose of ['payment_receipt', 'expense_attachment'] as const) {
      const id = await withTenant(w.db, ctx, (tx) =>
        insert(tx, 'files', fileRow(purpose, w.id.a1!)),
      )
      expect(await visible(ctx, id)).toBe(1)
      expect(await visible({ ...ctx, branchIds: [] }, id)).toBe(0)
      expect(
        await sqlState(
          withTenant(w.db, ctx, (tx) => insert(tx, 'files', fileRow(purpose, w.id.a2!))),
        ),
      ).toBe(RLS_VIOLATION)
    }
  })

  it('separates receipt and expense access and fails closed without the finance section', async () => {
    const ctx = await w.as('acc1')
    const defaults = resolvePermissions('accountant', null)
    const withoutReceipts = {
      ...ctx,
      permissions: defaults.filter((p) => p !== 'finance.receipts'),
    }
    expect(await visible(withoutReceipts, w.id.fReceipt!)).toBe(0)
    expect(await visible(withoutReceipts, w.id.fExpense!)).toBe(1)
    const withoutExpenses = {
      ...ctx,
      permissions: defaults.filter((p) => p !== 'finance.expenses'),
    }
    expect(await visible(withoutExpenses, w.id.fExpense!)).toBe(0)
    expect(await visible(withoutExpenses, w.id.fReceipt!)).toBe(1)
    const withoutFinance = { ...ctx, permissions: defaults.filter((p) => p !== 'finance') }
    expect(await visible(withoutFinance, w.id.fReceipt!)).toBe(0)
    expect(await visible(withoutFinance, w.id.fExpense!)).toBe(0)
    expect(await visible({ ...ctx, permissions: [] }, w.id.fReceipt!)).toBe(0)
    for (const blocked of [withoutReceipts, withoutFinance])
      expect(
        await sqlState(
          withTenant(w.db, blocked, (tx) =>
            insert(tx, 'files', fileRow('payment_receipt', w.id.a1!)),
          ),
        ),
      ).toBe(RLS_VIOLATION)
  })

  it('receipt read remains possible without collect, but receipt upload does not', async () => {
    const ctx = {
      ...(await w.as('acc1')),
      permissions: resolvePermissions('accountant', { 'finance.collect': false }),
    }
    expect(await visible(ctx, w.id.fReceipt!)).toBe(1)
    expect(
      await sqlState(
        withTenant(w.db, ctx, (tx) => insert(tx, 'files', fileRow('payment_receipt', w.id.a1!))),
      ),
    ).toBe(RLS_VIOLATION)
  })

  it('manager permissive branch access cannot bypass revoked financial capabilities', async () => {
    const ctx = {
      ...(await w.as('m1')),
      permissions: resolvePermissions('branch_manager', { finance: false }),
    }
    expect(await visible(ctx, w.id.fReceipt!)).toBe(0)
    expect(await visible(ctx, w.id.fExpense!)).toBe(0)
    expect(await visible(ctx, w.id.fPhoto!)).toBe(1)
  })

  it('an unrelated visible reference cannot grant access to a receipt', async () => {
    let id = ''
    await withTenant(w.db, adminCtx(w.org.a), async (tx) => {
      id = await insert(tx, 'files', fileRow('payment_receipt', w.id.a1!))
      await insert(tx, 'students', {
        organization_id: w.org.a,
        branch_id: w.id.a1,
        name: 'Wrong reference',
        dob: '2022-01-01',
        photo_file_id: id,
      })
    })
    expect(await visible(await w.as('acc1'), id)).toBe(0)
  })

  it('preserves teacher class photo/lesson and parent own-child/published-lesson access', async () => {
    for (const who of ['t1', 'p1']) {
      expect(await countAs(w, who, 'files', 'id=$1', [w.id.fPhoto]), who).toBe(1)
      expect(await countAs(w, who, 'files', 'id=$1', [w.id.fLesson]), who).toBe(1)
      expect(await countAs(w, who, 'files', 'id=$1', [w.id.fReceipt]), who).toBe(0)
      expect(await countAs(w, who, 'files', 'id=$1', [historical.birth_certificate]), who).toBe(0)
    }
    expect(await countAs(w, 't1b', 'files', 'id=$1', [w.id.fPhoto])).toBe(0)
    expect(await countAs(w, 'p2', 'files', 'id=$1', [w.id.fPhoto])).toBe(0)
  })
})
