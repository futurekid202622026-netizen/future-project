import { beforeEach, afterEach, describe, it, expect } from 'vitest'
import { blankServiceOffer } from '@fk/shared'
import { withTenant, type TenantContext } from '../src'
import { buildWorld, insert, type World } from './world'
let w: World,
  admin: TenantContext,
  service: string,
  group: string,
  offer: string,
  version: string,
  today: string,
  policy: string,
  policyVersion: string
const query = (sql: string, values: unknown[] = []) =>
  withTenant(w.db, admin, (tx) => tx.query(sql, values))
beforeEach(async () => {
  w = await buildWorld()
  admin = await w.as('admin')
  await withTenant(w.db, admin, async (tx) => {
    service = await insert(tx, 'education_services', { organization_id: w.org.a, name: 'خدمة خطط' })
    group = await insert(tx, 'service_groups', {
      organization_id: w.org.a,
      service_id: service,
      branch_id: w.id.a1,
      name: 'المجموعة',
      delivery_mode: 'online',
    })
    offer = await insert(tx, 'service_offers', {
      organization_id: w.org.a,
      service_id: service,
      group_id: group,
      name: 'خطة المجموعة',
    })
    version = await insert(tx, 'service_offer_versions', {
      organization_id: w.org.a,
      offer_id: offer,
      version_number: 1,
      definition: JSON.stringify(blankServiceOffer()),
      reason: 'تجهيز',
    })
    today = (await tx.query('SELECT app.organization_today()::text AS today')).rows[0]!.today
    policy = await insert(tx, 'service_policies', {
      organization_id: w.org.a,
      service_id: service,
      name: 'تسجيل',
      category: 'registration',
    })
    policyVersion = await insert(tx, 'service_policy_versions', {
      organization_id: w.org.a,
      policy_id: policy,
      version_number: 1,
      reason: 'تجهيز',
    })
    await tx.query(
      `UPDATE service_policy_versions SET content='تعليمات',owner_user_id=$2,effective_from=$3,registration_rules='{"schemaVersion":1,"groupSelection":"family_choice","seatConfirmation":"after_payment","learnerAccess":"family_only"}'::jsonb,revision=revision+1 WHERE id=$1`,
      [policyVersion, w.id.admin, today],
    )
    for (const status of ['submitted', 'approved'])
      await tx.query(
        'UPDATE service_policy_versions SET status=$2,revision=revision+1 WHERE id=$1',
        [policyVersion, status],
      )
  })
})
afterEach(async () => w.close())
const complete = () => ({
  ...blankServiceOffer(),
  levelName: 'تمهيدي',
  startsOn: today,
  endsOn: today,
  ageOn: today,
  minAgeMonths: 0,
  ageMaxMode: 'unbounded',
  capacity: 10,
  paymentOptions: 'full_only',
  agreement: {
    ...blankServiceOffer().agreement,
    billingModel: 'fixed_total',
    currency: 'EGP',
    amountMinor: 10000,
    paymentMode: 'full',
  },
})
async function approve() {
  await query(
    'UPDATE service_offer_versions SET definition=$2::jsonb,policy_id=$3,policy_version_id=$4,effective_from=$5,revision=revision+1 WHERE id=$1',
    [version, JSON.stringify(complete()), policy, policyVersion, today],
  )
  for (const status of ['submitted', 'approved'])
    await query('UPDATE service_offer_versions SET status=$2,revision=revision+1 WHERE id=$1', [
      version,
      status,
    ])
}
describe('commercial offer database invariants', () => {
  it('hides offers from staff and other tenants and derives group branch and actor', async () => {
    for (const key of ['m1', 't1', 'acc1', 'p1', 'bAdmin'])
      await withTenant(w.db, await w.as(key), async (tx) => {
        expect((await tx.query('SELECT * FROM service_offers')).rows).toHaveLength(0)
        expect((await tx.query('SELECT * FROM service_offer_versions')).rows).toHaveLength(0)
      })
    expect(
      (await query('SELECT branch_id,created_by FROM service_offers WHERE id=$1', [offer])).rows[0],
    ).toEqual({ branch_id: w.id.a1, created_by: w.id.admin })
  })
  it('rejects incomplete approval, invalid JSON and duplicate group plans', async () => {
    await expect(
      query(
        "UPDATE service_offer_versions SET status='submitted',revision=revision+1 WHERE id=$1",
        [version],
      ),
    ).rejects.toThrow('complete the offer')
    await expect(
      query(
        'UPDATE service_offer_versions SET definition=$2::jsonb,revision=revision+1 WHERE id=$1',
        [version, JSON.stringify({ ...blankServiceOffer(), capacity: 0 })],
      ),
    ).rejects.toThrow()
    await expect(
      withTenant(w.db, admin, (tx) =>
        insert(tx, 'service_offers', {
          organization_id: w.org.a,
          service_id: service,
          group_id: group,
          name: 'مكرر',
        }),
      ),
    ).rejects.toThrow()
  })
  it('locks submitted and approved content and uses organization currency', async () => {
    await query(
      'UPDATE service_offer_versions SET definition=$2::jsonb,policy_id=$3,policy_version_id=$4,effective_from=$5,revision=revision+1 WHERE id=$1',
      [
        version,
        JSON.stringify({ ...complete(), agreement: { ...complete().agreement, currency: 'USD' } }),
        policy,
        policyVersion,
        today,
      ],
    )
    await expect(
      query(
        "UPDATE service_offer_versions SET status='submitted',revision=revision+1 WHERE id=$1",
        [version],
      ),
    ).rejects.toThrow('currency')
    await approve()
    expect(
      (await query('SELECT app.service_offer_current($1) AS current', [version])).rows[0]!.current,
    ).toBe(true)
    await expect(
      query("UPDATE service_offer_versions SET reason='تغيير',revision=revision+1 WHERE id=$1", [
        version,
      ]),
    ).rejects.toThrow('immutable')
  })
  it('uses clamped calendar month anniversaries including leap birthdays', async () => {
    const row = (
      await query(
        `SELECT app.completed_age_months('2020-02-29','2021-02-28') AS leap,app.completed_age_months('2020-01-31','2020-02-28') AS before,app.completed_age_months('2020-01-31','2020-02-29') AS reached,app.completed_age_months('2026-10-26','2026-10-25') AS future`,
      )
    ).rows[0]
    expect(row).toEqual({ leap: 12, before: 0, reached: 1, future: -1 })
  })
  it('requires matching approved references and rejects modified price while deriving its snapshot', async () => {
    await approve()
    await withTenant(w.db, admin, async (tx) => {
      const request = await insert(tx, 'service_registration_requests', {
        organization_id: w.org.a,
        learner_id: w.id.s1,
        service_id: service,
        branch_id: w.id.a1,
        request_key: crypto.randomUUID(),
        request_hash: 'a'.repeat(64),
        created_by: w.id.admin,
      })
      await tx.query(
        `INSERT INTO service_registration_request_versions(organization_id,request_id,revision,group_id,policy_id,policy_version_id,level_name,starts_on,ends_on,agreement,reason,created_by,offer_version_id,offer_snapshot) VALUES($1,$2,1,$3,$4,$5,'تمهيدي',$6,$6,$7::jsonb,'خطة',$8,$9,'{"forged":true}')`,
        [
          w.org.a,
          request,
          group,
          policy,
          policyVersion,
          today,
          JSON.stringify(complete().agreement),
          w.id.admin,
          version,
        ],
      )
      const saved = (
        await tx.query(
          'SELECT offer_snapshot FROM service_registration_request_versions WHERE request_id=$1',
          [request],
        )
      ).rows[0]!
      expect(saved.offer_snapshot.name).toBe('خطة المجموعة')
      expect(saved.offer_snapshot.forged).toBeUndefined()
      await tx.query('SAVEPOINT wrong_price')
      await expect(
        tx.query(
          `INSERT INTO service_registration_request_versions(organization_id,request_id,revision,group_id,policy_id,policy_version_id,level_name,agreement,reason,created_by,offer_version_id) VALUES($1,$2,2,$3,$4,$5,'تمهيدي',$6::jsonb,'محاولة',$7,$8)`,
          [
            w.org.a,
            request,
            group,
            policy,
            policyVersion,
            JSON.stringify({ ...complete().agreement, amountMinor: 1 }),
            w.id.admin,
            version,
          ],
        ),
      ).rejects.toThrow('detach the offer')
      await tx.query('ROLLBACK TO SAVEPOINT wrong_price')
    })
  })
})
