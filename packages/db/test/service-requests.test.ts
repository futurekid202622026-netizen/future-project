import { afterEach, beforeEach, describe, it, expect } from 'vitest'
import { withTenant, type TenantTx, type TenantContext } from '../src'
import { buildWorld, insert, type World } from './world'
import { blankServiceAgreement } from '@fk/shared'
let w: World, admin: TenantContext, service: string, request: string
const version = (
  tx: TenantTx,
  id: string,
  revision = 1,
  agreement: unknown = blankServiceAgreement(),
  groupId: string | null = null,
) =>
  tx.query(
    `INSERT INTO service_registration_request_versions(organization_id,request_id,revision,group_id,level_name,agreement,reason,created_by) VALUES($1,$2,$3,$4,'',$5::jsonb,'تجهيز',$6)`,
    [w.org.a, id, revision, groupId, JSON.stringify(agreement), w.id.admin],
  )
async function head(tx: TenantTx) {
  return insert(tx, 'service_registration_requests', {
    organization_id: w.org.a,
    learner_id: w.id.s1,
    service_id: service,
    branch_id: w.id.a1,
    request_key: crypto.randomUUID(),
    request_hash: 'a'.repeat(64),
    created_by: w.id.t1,
  })
}
beforeEach(async () => {
  w = await buildWorld()
  admin = await w.as('admin')
  await withTenant(w.db, admin, async (tx) => {
    service = await insert(tx, 'education_services', {
      organization_id: w.org.a,
      name: 'خدمة الطلب',
    })
    request = await head(tx)
    await version(tx, request)
  })
})
afterEach(async () => w.close())
describe('service registration request database guards', () => {
  it('requires an atomic initial draft and derives trusted labels and actor', async () => {
    await expect(withTenant(w.db, admin, (tx) => head(tx))).rejects.toThrow(
      'initial draft is missing',
    )
    const row = (
      await withTenant(w.db, admin, (tx) =>
        tx.query('SELECT service_name,created_by FROM service_registration_requests WHERE id=$1', [
          request,
        ]),
      )
    ).rows[0]!
    expect(row.service_name).toBe('خدمة الطلب')
    expect(row.created_by).toBe(w.id.admin)
  })
  it('keeps request and financial drafts hidden from staff, parents and other tenants', async () => {
    for (const key of ['m1', 't1', 'acc1', 'p1', 'bAdmin'])
      await withTenant(w.db, await w.as(key), async (tx) => {
        expect((await tx.query('SELECT * FROM service_registration_requests')).rows).toHaveLength(0)
        expect(
          (await tx.query('SELECT agreement FROM service_registration_request_versions')).rows,
        ).toHaveLength(0)
      })
    await expect(
      withTenant(w.db, await w.as('t1'), (tx) => version(tx, request, 2)),
    ).rejects.toThrow()
  })
  it('protects all historical proposals and sequential revisions', async () => {
    await expect(withTenant(w.db, admin, (tx) => version(tx, request, 3))).rejects.toThrow(
      'revision changed',
    )
    await withTenant(w.db, admin, (tx) => version(tx, request, 2))
    await expect(
      withTenant(w.db, admin, (tx) =>
        tx.query('UPDATE service_registration_request_versions SET agreement=$1', [
          JSON.stringify(blankServiceAgreement()),
        ]),
      ),
    ).rejects.toThrow()
    await expect(
      withTenant(w.db, admin, (tx) => tx.query('DELETE FROM service_registration_requests')),
    ).rejects.toThrow()
  })
  it('rejects mismatched groups and invalid financial JSON without advancing the draft', async () => {
    const group = await withTenant(w.db, admin, (tx) =>
      insert(tx, 'service_groups', {
        organization_id: w.org.a,
        service_id: service,
        branch_id: w.id.a2,
        name: 'فرع آخر',
        delivery_mode: 'online',
      }),
    )
    await expect(
      withTenant(w.db, admin, (tx) => version(tx, request, 2, blankServiceAgreement(), group)),
    ).rejects.toThrow('group does not match')
    for (const value of [
      { ...blankServiceAgreement(), amountMinor: -1 },
      { ...blankServiceAgreement(), amountMinor: 1.5 },
      { ...blankServiceAgreement(), currency: 'invalid' },
      { ...blankServiceAgreement(), paid: true },
      { ...blankServiceAgreement(), billingModel: 'monthly', paymentMode: 'installments' },
      {
        ...blankServiceAgreement(),
        paymentMode: 'installments',
        installments: [{ dueOn: '2026-02-30', amountMinor: 1 }],
      },
    ])
      await expect(
        withTenant(w.db, admin, (tx) => version(tx, request, 2, value)),
      ).rejects.toThrow()
    expect(
      (
        await withTenant(w.db, admin, (tx) =>
          tx.query(
            'SELECT count(*)::integer AS count FROM service_registration_request_versions WHERE request_id=$1',
            [request],
          ),
        )
      ).rows[0]!.count,
    ).toBe(1)
  })
  it('captures policy text from the matching service and retains the snapshot after later policy edits', async () => {
    await withTenant(w.db, admin, async (tx) => {
      const policy = await insert(tx, 'service_policies', {
        organization_id: w.org.a,
        service_id: service,
        name: 'سياسة الطلب',
        category: 'registration',
      })
      const v = await insert(tx, 'service_policy_versions', {
        organization_id: w.org.a,
        policy_id: policy,
        version_number: 1,
        reason: 'تجهيز',
      })
      await tx.query(
        `INSERT INTO service_registration_request_versions(organization_id,request_id,revision,policy_id,policy_version_id,level_name,agreement,reason,created_by) VALUES($1,$2,2,$3,$4,'',$5::jsonb,'تثبيت نسخة',$6)`,
        [w.org.a, request, policy, v, JSON.stringify(blankServiceAgreement()), w.id.admin],
      )
      await tx.query(
        "UPDATE service_policy_versions SET content='نص لاحق',revision=revision+1 WHERE id=$1",
        [v],
      )
      expect(
        (
          await tx.query(
            "SELECT policy_snapshot->>'content' AS content FROM service_registration_request_versions WHERE request_id=$1 AND revision=2",
            [request],
          )
        ).rows[0]!.content,
      ).toBe('')
    })
  })
})
