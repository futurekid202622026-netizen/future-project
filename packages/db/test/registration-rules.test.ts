import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { withTenant, type TenantContext } from '../src'
import { buildWorld, insert, type World } from './world'
let w: World, admin: TenantContext, policy: string, version: string
const blank = {
  schemaVersion: 1,
  groupSelection: null,
  seatConfirmation: null,
  learnerAccess: null,
}
const complete = {
  ...blank,
  groupSelection: 'family_choice',
  seatConfirmation: 'after_payment',
  learnerAccess: 'family_only',
}
beforeEach(async () => {
  w = await buildWorld()
  admin = await w.as('admin')
  await withTenant(w.db, admin, async (tx) => {
    const service = await insert(tx, 'education_services', {
      organization_id: w.org.a,
      name: 'قواعد التسجيل',
    })
    policy = await insert(tx, 'service_policies', {
      organization_id: w.org.a,
      service_id: service,
      name: 'تسجيل',
      category: 'registration',
    })
    version = await insert(tx, 'service_policy_versions', {
      organization_id: w.org.a,
      policy_id: policy,
      version_number: 1,
      reason: 'إنشاء',
    })
    await tx.query(
      "UPDATE service_policy_versions SET content='وثيقة',owner_user_id=$2,effective_from=app.organization_today(),revision=revision+1 WHERE id=$1",
      [version, w.id.admin],
    )
  })
})
afterEach(async () => w.close())
const rules = (value: unknown) =>
  withTenant(w.db, admin, (tx) =>
    tx.query(
      'UPDATE service_policy_versions SET registration_rules=$2::jsonb,revision=revision+1 WHERE id=$1',
      [version, JSON.stringify(value)],
    ),
  )
const status = (value: string) =>
  withTenant(w.db, admin, (tx) =>
    tx.query('UPDATE service_policy_versions SET status=$2,revision=revision+1 WHERE id=$1', [
      version,
      value,
    ]),
  )
describe('course registration rule guards', () => {
  it('preserves document-only NULL and permits incomplete choices only in drafts', async () => {
    await withTenant(w.db, admin, async (tx) =>
      expect(
        (
          await tx.query('SELECT registration_rules FROM service_policy_versions WHERE id=$1', [
            version,
          ])
        ).rows[0].registration_rules,
      ).toBeNull(),
    )
    await rules(blank)
    await expect(status('submitted')).rejects.toThrow('complete the course registration choices')
    await rules(complete)
    await status('submitted')
    await status('approved')
  })
  it('locks submitted choices including return/approval actions and approved history', async () => {
    await rules(complete)
    await status('submitted')
    await expect(rules({ ...complete, seatConfirmation: 'before_payment' })).rejects.toThrow(
      'rules are locked',
    )
    await expect(
      withTenant(w.db, admin, (tx) =>
        tx.query(
          "UPDATE service_policy_versions SET status='returned',registration_rules=NULL,revision=revision+1 WHERE id=$1",
          [version],
        ),
      ),
    ).rejects.toThrow('rules are locked')
    await status('returned')
    await rules(blank)
    await rules(complete)
    await status('submitted')
    await status('approved')
    await expect(rules(null)).rejects.toThrow()
  })
  it('rejects unknown schema values, fields and rules attached to other categories', async () => {
    for (const value of [
      { ...blank, schemaVersion: 2 },
      { ...blank, price: 10 },
      { ...blank, learnerAccess: true },
      { schemaVersion: 1 },
      null,
    ])
      await expect(rules(value)).rejects.toThrow()
    await expect(
      withTenant(w.db, admin, async (tx) => {
        const service = (
          await tx.query('SELECT service_id FROM service_policies WHERE id=$1', [policy])
        ).rows[0].service_id
        const other = await insert(tx, 'service_policies', {
          organization_id: w.org.a,
          service_id: service,
          name: 'فوترة',
          category: 'billing',
        })
        await insert(tx, 'service_policy_versions', {
          organization_id: w.org.a,
          policy_id: other,
          version_number: 1,
          reason: 'تجهيز',
          registration_rules: JSON.stringify(complete),
        })
      }),
    ).rejects.toThrow('require a registration policy')
  })
  it('keeps structured choices private under the existing tenant and administrator RLS', async () => {
    await rules(complete)
    for (const key of ['m1', 't1', 'acc1', 'p1', 'bAdmin'])
      await withTenant(w.db, await w.as(key), async (tx) =>
        expect(
          (
            await tx.query('SELECT registration_rules FROM service_policy_versions WHERE id=$1', [
              version,
            ])
          ).rows,
        ).toHaveLength(0),
      )
  })
})
