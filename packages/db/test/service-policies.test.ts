import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { withTenant, type TenantContext } from '../src'
import { buildWorld, insert, type World } from './world'
let w: World, admin: TenantContext, service: string, policy: string, version: string, today: string
beforeEach(async () => {
  w = await buildWorld()
  admin = await w.as('admin')
  await withTenant(w.db, admin, async (tx) => {
    service = await insert(tx, 'education_services', {
      organization_id: w.org.a,
      name: 'خدمة السياسات',
    })
    policy = await insert(tx, 'service_policies', {
      organization_id: w.org.a,
      service_id: service,
      branch_id: null,
      name: 'السياسة',
      category: 'other',
    })
    version = await insert(tx, 'service_policy_versions', {
      organization_id: w.org.a,
      policy_id: policy,
      version_number: 1,
      reason: 'إنشاء مسودة',
    })
    today = (await tx.query<{ today: string }>('SELECT app.organization_today()::text AS today'))
      .rows[0]!.today
  })
})
afterEach(async () => w.close())
const update = (sql: string, values: unknown[] = []) =>
  withTenant(w.db, admin, (tx) => tx.query(sql, values))
describe('policy database guards', () => {
  it('hides policy records from staff even when they know IDs', async () => {
    for (const key of ['m1', 't1', 'acc1', 'p1'])
      await withTenant(w.db, await w.as(key), async (tx) => {
        expect(
          (await tx.query('SELECT id FROM service_policies WHERE id=$1', [policy])).rows,
        ).toHaveLength(0)
        expect(
          (await tx.query('SELECT id FROM service_policy_versions WHERE id=$1', [version])).rows,
        ).toHaveLength(0)
      })
  })
  it('rejects forced approval, skipped version numbers, identity changes and duplicate open versions', async () => {
    await expect(
      update(
        "UPDATE service_policy_versions SET status='approved',revision=revision+1 WHERE id=$1",
        [version],
      ),
    ).rejects.toThrow()
    await expect(
      update(
        'UPDATE service_policy_versions SET version_number=3,revision=revision+1 WHERE id=$1',
        [version],
      ),
    ).rejects.toThrow()
    await expect(
      withTenant(w.db, admin, (tx) =>
        insert(tx, 'service_policy_versions', {
          organization_id: w.org.a,
          policy_id: policy,
          version_number: 3,
          reason: 'تجاوز',
        }),
      ),
    ).rejects.toThrow()
    await expect(
      withTenant(w.db, admin, (tx) =>
        insert(tx, 'service_policy_versions', {
          organization_id: w.org.a,
          policy_id: policy,
          version_number: 2,
          reason: 'مكرر',
        }),
      ),
    ).rejects.toThrow()
  })
  it('prevents editing submitted content and any mutation of approved content', async () => {
    await update(
      'UPDATE service_policy_versions SET content=$2,owner_user_id=$3,effective_from=$4,revision=revision+1 WHERE id=$1',
      [version, 'وثيقة محفوظة', w.id.admin, today],
    )
    await update(
      "UPDATE service_policy_versions SET status='submitted',revision=revision+1 WHERE id=$1",
      [version],
    )
    await expect(
      update(
        "UPDATE service_policy_versions SET content='تغيير مخفي',revision=revision+1 WHERE id=$1",
        [version],
      ),
    ).rejects.toThrow()
    await update(
      "UPDATE service_policy_versions SET status='approved',revision=revision+1 WHERE id=$1",
      [version],
    )
    await expect(
      update("UPDATE service_policy_versions SET reason='تغيير',revision=revision+1 WHERE id=$1", [
        version,
      ]),
    ).rejects.toThrow()
    await expect(
      update('DELETE FROM service_policy_versions WHERE id=$1', [version]),
    ).rejects.toThrow()
    await expect(
      update("UPDATE service_policies SET name='تغيير' WHERE id=$1", [policy]),
    ).rejects.toThrow()
  })
  it('stamps the approving administrator and refuses incomplete submission', async () => {
    await expect(
      update(
        "UPDATE service_policy_versions SET status='submitted',revision=revision+1 WHERE id=$1",
        [version],
      ),
    ).rejects.toThrow()
    await update(
      'UPDATE service_policy_versions SET content=$2,owner_user_id=$3,effective_from=$4,revision=revision+1 WHERE id=$1',
      [version, 'محتوى', w.id.admin, today],
    )
    await update(
      "UPDATE service_policy_versions SET status='submitted',revision=revision+1 WHERE id=$1",
      [version],
    )
    await update(
      "UPDATE service_policy_versions SET status='approved',revision=revision+1 WHERE id=$1",
      [version],
    )
    const row = (
      await update(
        'SELECT approved_by,created_by,updated_by,approved_at FROM service_policy_versions WHERE id=$1',
        [version],
      )
    ).rows[0]!
    expect(row.approved_by).toBe(w.id.admin)
    expect(row.created_by).toBe(w.id.admin)
    expect(row.updated_by).toBe(w.id.admin)
    expect(row.approved_at).not.toBeNull()
  })
})
