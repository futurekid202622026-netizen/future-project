import { withTenant } from '@fk/db'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedFixture, adminCtx, type Fixture } from './fixture'
import { buildApp } from './helpers'
import { actor, type Actor } from './http'
import type { ServicePolicyVersion, CourseRegistrationRules } from '@fk/shared'
let app: ReturnType<typeof buildApp>,
  fx: Fixture,
  other: Fixture,
  admin: Actor,
  teacher: Actor,
  manager: Actor,
  foreign: Actor,
  service: string,
  second: string,
  today: string,
  tomorrow: string,
  yesterday: string
beforeAll(async () => {
  app = buildApp()
  fx = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  other = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  ;[admin, teacher, manager, foreign] = await Promise.all([
    actor(app, fx.id.admin!),
    actor(app, fx.id.t1!),
    actor(app, fx.id.m1!),
    actor(app, other.id.admin!),
  ])
  service = (await admin.post('/services', { name: 'خدمة السياسات' })).body.id
  second = (await admin.post('/services', { name: 'خدمة أخرى' })).body.id
  ;({ today, tomorrow, yesterday } = await withTenant(
    app.db,
    adminCtx(fx.org),
    async (tx) =>
      (
        await tx.query<{ today: string; tomorrow: string; yesterday: string }>(
          `SELECT app.organization_today()::text AS today,(app.organization_today()+1)::text AS tomorrow,(app.organization_today()-1)::text AS yesterday`,
        )
      ).rows[0]!,
  ))
})
afterAll(async () => app.close())
const base = () => `/services/${service}/policies`
const quickRules = () => ({
  schemaVersion: 1,
  groupSelection: 'family_choice',
  seatConfirmation: 'after_payment',
  learnerAccess: 'family_only',
})
const quickBody = () => ({
  policyId: crypto.randomUUID(),
  name: `قواعد مبسطة ${crypto.randomUUID()}`,
  branchId: null,
  expectedVersionId: null as string | null,
  expectedRevision: null as string | null,
  content: '',
  registrationRules: quickRules(),
})
describe('single-action registration rules', () => {
  it('atomically saves and approves explicit rules with the current administrator and organization date', async () => {
    const b = quickBody(),
      r = await admin.post(`${base()}/quick-registration`, b)
    expect(r.status, JSON.stringify(r.body)).toBe(201)
    expect(r.headers['cache-control']).toContain('no-store')
    expect(r.body.version).toMatchObject({
      status: 'approved',
      ownerUserId: fx.id.admin,
      approvedBy: fx.id.admin,
      effectiveFrom: today,
      registrationRules: quickRules(),
    })
    expect((await admin.get(`${base()}/${b.policyId}`)).body.versions).toHaveLength(1)
  })
  it('replays concurrent creation into one version and audit record', async () => {
    const b = quickBody(),
      rs = await Promise.all([
        admin.post(`${base()}/quick-registration`, b),
        admin.post(`${base()}/quick-registration`, b),
      ])
    expect(rs.map((r) => r.status).sort()).toEqual([200, 201])
    expect(rs[0]!.body.version.id).toBe(rs[1]!.body.version.id)
    const a = await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query(
        "SELECT count(*)::integer AS n FROM audit_logs WHERE entity_id=$1 AND action='policy.quick_registration_activated'",
        [b.policyId],
      ),
    )
    expect(a.rows[0]!.n).toBe(1)
  })
  it('refuses incomplete choices and forged ownership or payment facts before any writes', async () => {
    const b = quickBody()
    expect(
      (
        await admin.post(`${base()}/quick-registration`, {
          ...b,
          registrationRules: { ...b.registrationRules, learnerAccess: null },
        })
      ).status,
    ).toBe(400)
    expect(
      (
        await admin.post(`${base()}/quick-registration`, {
          ...b,
          ownerUserId: fx.id.t1,
          paid: true,
        })
      ).status,
    ).toBe(400)
    expect((await admin.get(`${base()}/${b.policyId}`)).status).toBe(404)
  })
  it('rolls back the head, draft and audit if activation validation fails', async () => {
    const inactive = (
      await admin.post('/services', {
        name: `خدمة متوقفة ${crypto.randomUUID()}`,
        status: 'inactive',
      })
    ).body.id
    const b = quickBody(),
      r = await admin.post(`/services/${inactive}/policies/quick-registration`, b)
    expect(r.status, JSON.stringify(r.body)).toBe(422)
    expect((await admin.get(`/services/${inactive}/policies`)).body.items).toEqual([])
  })
  it('creates a new approved version on an edit while preserving the original version', async () => {
    const b = quickBody(),
      r = await admin.post(`${base()}/quick-registration`, b)
    const edited = await admin.post(`${base()}/quick-registration`, {
      ...b,
      expectedVersionId: r.body.version.id,
      expectedRevision: r.body.version.revision,
      registrationRules: { ...b.registrationRules, seatConfirmation: 'before_payment' },
    })
    expect(edited.status, JSON.stringify(edited.body)).toBe(200)
    expect(edited.body.version.versionNumber).toBe(2)
    const history = (await admin.get(`${base()}/${b.policyId}`)).body
      .versions as ServicePolicyVersion[]
    expect(history.find((v) => v.id === r.body.version.id)).toEqual(r.body.version)
  })
  it('serializes stale concurrent edits instead of overwriting another administrator', async () => {
    const b = quickBody(),
      created = await admin.post(`${base()}/quick-registration`, b),
      payload = {
        ...b,
        expectedVersionId: created.body.version.id,
        expectedRevision: created.body.version.revision,
      }
    const rs = await Promise.all([
      admin.post(`${base()}/quick-registration`, {
        ...payload,
        registrationRules: { ...b.registrationRules, seatConfirmation: 'before_payment' },
      }),
      admin.post(`${base()}/quick-registration`, {
        ...payload,
        registrationRules: { ...b.registrationRules, groupSelection: 'staff_assignment' },
      }),
    ])
    expect(rs.map((r) => r.status).sort()).toEqual([200, 409])
  })
  it('denies staff, other organizations and non-registration policy updates', async () => {
    const b = quickBody(),
      r = await admin.post(`${base()}/quick-registration`, b)
    const edit = {
      ...b,
      expectedVersionId: r.body.version.id,
      expectedRevision: r.body.version.revision,
    }
    expect((await teacher.post(`${base()}/quick-registration`, quickBody())).status).toBe(403)
    expect((await manager.post(`${base()}/quick-registration`, quickBody())).status).toBe(403)
    expect((await foreign.post(`${base()}/quick-registration`, edit)).status).toBe(404)
    const otherPolicy = await admin.post(base(), {
      name: `حضور ${crypto.randomUUID()}`,
      category: 'attendance',
      branchId: null,
      reason: 'تجهيز',
    })
    expect(
      (
        await admin.post(`${base()}/quick-registration`, {
          ...b,
          policyId: otherPolicy.body.policy.id,
          name: otherPolicy.body.policy.name,
          expectedVersionId: otherPolicy.body.version.id,
          expectedRevision: otherPolicy.body.version.revision,
        })
      ).status,
    ).toBe(409)
  })
})
let seq = 0
async function create(branchId: string | null = null) {
  const response = await admin.post(base(), {
    name: `سياسة اختبار ${++seq}`,
    category: 'registration',
    branchId,
    reason: 'إنشاء سياسة',
  })
  expect(response.status, JSON.stringify(response.body)).toBe(201)
  return {
    id: response.body.policy.id as string,
    version: response.body.version as ServicePolicyVersion,
  }
}
async function save(
  policyId: string,
  version: ServicePolicyVersion,
  date = today,
  content = 'نص سياسة تجريبية معتمدة',
) {
  return admin.put(`${base()}/${policyId}/versions/${version.id}`, {
    content,
    ownerUserId: fx.id.admin,
    effectiveFrom: date,
    reason: 'تجهيز المسودة',
    expectedRevision: version.revision,
  })
}
async function action(
  policyId: string,
  version: ServicePolicyVersion,
  action: 'submit' | 'return' | 'approve',
) {
  return admin.post(`${base()}/${policyId}/versions/${version.id}/actions`, {
    action,
    reason: `سبب ${action}`,
    expectedRevision: version.revision,
  })
}
async function approve(policyId: string, version: ServicePolicyVersion, date = today) {
  const saved = await save(policyId, version, date)
  expect(saved.status, JSON.stringify(saved.body)).toBe(200)
  const submitted = await action(policyId, saved.body, 'submit')
  expect(submitted.status, JSON.stringify(submitted.body)).toBe(200)
  const approved = await action(policyId, submitted.body, 'approve')
  expect(approved.status, JSON.stringify(approved.body)).toBe(200)
  return approved.body as ServicePolicyVersion
}
describe('versioned service policies', () => {
  it('revokes policy access immediately after an administrator role changes despite an existing session', async () => {
    await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query("UPDATE users SET role='branch_manager' WHERE id=$1", [fx.id.admin]),
    )
    try {
      expect((await admin.get(base())).status).toBe(403)
    } finally {
      await withTenant(app.db, adminCtx(fx.org), (tx) =>
        tx.query("UPDATE users SET role='super_admin' WHERE id=$1", [fx.id.admin]),
      )
    }
  })
  it('saves incomplete drafts, returns submitted work with a reason, then freezes the approved version', async () => {
    const policy = await create()
    expect(policy.version).toMatchObject({
      status: 'draft',
      content: '',
      ownerUserId: null,
      effectiveFrom: null,
      revision: '1',
    })
    expect((await action(policy.id, policy.version, 'submit')).status).toBe(422)
    const edited = await save(policy.id, policy.version)
    expect(edited.status).toBe(200)
    const submitted = await action(policy.id, edited.body, 'submit')
    expect(submitted.status).toBe(200)
    expect((await save(policy.id, submitted.body)).status).toBe(409)
    const returned = await action(policy.id, submitted.body, 'return')
    expect(returned.body.status).toBe('returned')
    const approved = await approve(policy.id, returned.body)
    expect(approved).toMatchObject({
      status: 'approved',
      approvedBy: fx.id.admin,
      effectiveFrom: today,
    })
    expect(approved.approvedAt).toBeTruthy()
    expect((await save(policy.id, approved)).status).toBe(409)
    const detail = await admin.get(`${base()}/${policy.id}`)
    expect(detail.body.effectiveVersionId).toBe(approved.id)
    const copied = await admin.post(`${base()}/${policy.id}/versions`, {
      expectedLatestVersion: 1,
      reason: 'تحديث السياسة',
    })
    expect(copied.status).toBe(201)
    expect(copied.body).toMatchObject({
      versionNumber: 2,
      status: 'draft',
      content: approved.content,
      effectiveFrom: null,
      approvedAt: null,
    })
    const history = await admin.get(`${base()}/${policy.id}`)
    expect(history.body.versions.find((v: ServicePolicyVersion) => v.id === approved.id)).toEqual(
      approved,
    )
  })
  it('keeps the current approved policy until a future date and lets a newer effective version supersede older schedules', async () => {
    const policy = await create(),
      first = await approve(policy.id, policy.version)
    const secondDraft = await admin.post(`${base()}/${policy.id}/versions`, {
      expectedLatestVersion: 1,
      reason: 'جدولة',
    })
    const future = await approve(policy.id, secondDraft.body, tomorrow)
    expect((await admin.get(`${base()}/${policy.id}`)).body.effectiveVersionId).toBe(first.id)
    const third = await admin.post(`${base()}/${policy.id}/versions`, {
      expectedLatestVersion: 2,
      reason: 'تصحيح أحدث',
    })
    const current = await approve(policy.id, third.body)
    expect((await admin.get(`${base()}/${policy.id}`)).body.effectiveVersionId).toBe(current.id)
    expect(future.versionNumber).toBeLessThan(current.versionNumber)
  })
  it('refuses past dates, inactive owners and inactive service activation while still permitting draft work', async () => {
    const policy = await create()
    const past = await save(policy.id, policy.version, yesterday)
    expect(past.status).toBe(200)
    expect((await action(policy.id, past.body, 'submit')).status).toBe(422)
    const prepared = await save(policy.id, past.body)
    const submitted = await action(policy.id, prepared.body, 'submit')
    expect(submitted.status).toBe(200)
    const serviceRow = await admin.get(`/services/${service}`)
    expect(
      (
        await admin.patch(`/services/${service}`, {
          status: 'inactive',
          expectedRevision: serviceRow.body.revision,
        })
      ).status,
    ).toBe(200)
    expect((await action(policy.id, submitted.body, 'approve')).status).toBe(422)
    const inactive = await admin.get(`/services/${service}`)
    expect(
      (
        await admin.patch(`/services/${service}`, {
          status: 'active',
          expectedRevision: inactive.body.revision,
        })
      ).status,
    ).toBe(200)
    const reset = await action(policy.id, submitted.body, 'return')
    const badOwner = await admin.put(`${base()}/${policy.id}/versions/${reset.body.id}`, {
      content: 'مسودة',
      ownerUserId: fx.id.t1,
      effectiveFrom: today,
      reason: 'مسؤول',
      expectedRevision: reset.body.revision,
    })
    expect(badOwner.status).toBe(200)
    await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query("UPDATE users SET status='inactive' WHERE id=$1", [fx.id.t1]),
    )
    expect((await action(policy.id, badOwner.body, 'submit')).status).toBe(422)
    await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query("UPDATE users SET status='active' WHERE id=$1", [fx.id.t1]),
    )
  })
  it('does not expose drafts to staff, other organizations or mismatched service paths', async () => {
    const policy = await create()
    for (const who of [teacher, manager]) {
      expect((await who.get(base())).status).toBe(403)
      expect((await who.get(`${base()}/${policy.id}`)).status).toBe(403)
      expect(
        (
          await who.post(base(), {
            name: 'مرفوض',
            category: 'other',
            branchId: null,
            reason: 'اختبار',
          })
        ).status,
      ).toBe(403)
    }
    expect((await foreign.get(base())).status).toBe(404)
    expect((await foreign.get(`${base()}/${policy.id}`)).status).toBe(404)
    expect((await admin.get(`/services/${second}/policies/${policy.id}`)).status).toBe(404)
    expect(
      (
        await admin.put(`${base()}/${policy.id}/versions/${policy.version.id}`, {
          content: 'نص',
          ownerUserId: other.id.admin,
          effectiveFrom: today,
          reason: 'اختبار',
          expectedRevision: '1',
        })
      ).status,
    ).toBe(409)
  })
  it('allows only one save or approval from competing stale revisions', async () => {
    const policy = await create()
    const saves = await Promise.all([
      save(policy.id, policy.version),
      save(policy.id, policy.version),
    ])
    expect(saves.map((response) => response.status).sort()).toEqual([200, 409])
    const saved = saves.find((response) => response.status === 200)!.body
    const submitted = await action(policy.id, saved, 'submit')
    const approvals = await Promise.all([
      action(policy.id, submitted.body, 'approve'),
      action(policy.id, submitted.body, 'approve'),
    ])
    expect(approvals.map((response) => response.status).sort()).toEqual([200, 409])
    const drafts = await Promise.all(
      [1, 2].map(() =>
        admin.post(`${base()}/${policy.id}/versions`, {
          expectedLatestVersion: 1,
          reason: 'إصدار لاحق',
        }),
      ),
    )
    expect(drafts.map((response) => response.status).sort()).toEqual([201, 409])
  })
  it('enforces branch scope and hides an effective policy while its branch is inactive', async () => {
    const policy = await create(fx.id.a1!)
    const approved = await approve(policy.id, policy.version)
    expect((await admin.get(`${base()}/${policy.id}`)).body.effectiveVersionId).toBe(approved.id)
    await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query("UPDATE branches SET status='inactive' WHERE id=$1", [fx.id.a1]),
    )
    try {
      expect((await admin.get(`${base()}/${policy.id}`)).body.effectiveVersionId).toBeNull()
      const draft = await create(fx.id.a1!)
      const saved = await save(draft.id, draft.version)
      expect(saved.status).toBe(200)
      expect((await action(draft.id, saved.body, 'submit')).status).toBe(422)
    } finally {
      await withTenant(app.db, adminCtx(fx.org), (tx) =>
        tx.query("UPDATE branches SET status='active' WHERE id=$1", [fx.id.a1]),
      )
    }
    expect(
      (
        await admin.post(base(), {
          name: 'فرع أجنبي',
          category: 'other',
          branchId: other.id.a1,
          reason: 'منع خلط المؤسسات',
        })
      ).status,
    ).toBe(409)
  })
  it('paginates version history with an actor and policy-bound cursor and does not leak policy bodies into audits', async () => {
    const policy = await create(fx.id.a1)
    const confidential = 'RULE_SECRET_FOR_TEST_ONLY'
    const saved = await save(policy.id, policy.version, today, confidential)
    const submitted = await action(policy.id, saved.body, 'submit')
    const approved = await action(policy.id, submitted.body, 'approve')
    expect(approved.status).toBe(200)
    const copied = await admin.post(`${base()}/${policy.id}/versions`, {
      expectedLatestVersion: 1,
      reason: 'إصدار ثانٍ',
    })
    expect(copied.status).toBe(201)
    const firstPage = await admin.get(`${base()}/${policy.id}?limit=1`)
    const nextPage = await admin.get(
      `${base()}/${policy.id}?limit=1&cursor=${encodeURIComponent(firstPage.body.nextCursor)}`,
    )
    expect(nextPage.body.versions[0].id).toBe(approved.body.id)
    const another = await create()
    expect(
      (
        await admin.get(
          `${base()}/${another.id}?cursor=${encodeURIComponent(firstPage.body.nextCursor)}`,
        )
      ).status,
    ).toBe(409)
    const audits = await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query('SELECT after_data FROM audit_logs WHERE entity_id=$1', [policy.id]),
    )
    expect(JSON.stringify(audits.rows)).not.toContain(confidential)
    expect(audits.rows.some((row) => row.after_data?.reason === 'سبب approve')).toBe(true)
    expect(firstPage.headers['cache-control']).toContain('no-store')
  })
})

const completeRules: CourseRegistrationRules = {
  schemaVersion: 1,
  groupSelection: 'family_choice',
  seatConfirmation: 'after_payment',
  learnerAccess: 'family_only',
}
async function saveRules(
  id: string,
  version: ServicePolicyVersion,
  rules: CourseRegistrationRules | null,
) {
  return admin.put(`${base()}/${id}/versions/${version.id}`, {
    content: 'نص قواعد التسجيل',
    ownerUserId: fx.id.admin,
    effectiveFrom: today,
    expectedRevision: version.revision,
    reason: 'إعداد صريح',
    registrationRules: rules,
  })
}
describe('structured registration choices', () => {
  it('stores incomplete choices but requires all decisions before submitting', async () => {
    const policy = await create()
    expect(policy.version.registrationRules).toBeNull()
    const draft = await saveRules(policy.id, policy.version, {
      ...completeRules,
      seatConfirmation: null,
    })
    expect(draft.status).toBe(200)
    expect((await action(policy.id, draft.body, 'submit')).status).toBe(422)
    const ready = await saveRules(policy.id, draft.body, completeRules)
    expect(ready.status).toBe(200)
    const published = await approve(policy.id, ready.body)
    const detail = await admin.get(`${base()}/${policy.id}`)
    expect(detail.body.effectiveRegistrationRulesVersionId).toBe(published.id)
    expect(detail.body.versions[0].registrationRules).toEqual(completeRules)
  })
  it('copies choices into new drafts and preserves the current approved rules before a future effective date', async () => {
    const policy = await create(),
      saved = await saveRules(policy.id, policy.version, completeRules)
    const original = await approve(policy.id, saved.body)
    const next = await admin.post(`${base()}/${policy.id}/versions`, {
      expectedLatestVersion: 1,
      reason: 'نسخة جديدة',
    })
    expect(next.status).toBe(201)
    expect(next.body.registrationRules).toEqual(completeRules)
    expect(next.body.effectiveFrom).toBeNull()
    const edited = await saveRules(policy.id, next.body, {
      ...completeRules,
      groupSelection: 'staff_assignment',
    })
    await approve(policy.id, edited.body, tomorrow)
    const detail = await admin.get(`${base()}/${policy.id}`)
    expect(detail.body.effectiveRegistrationRulesVersionId).toBe(original.id)
    expect(detail.body.versions.find((v: ServicePolicyVersion) => v.id === original.id)).toEqual(
      original,
    )
    expect((await saveRules(policy.id, original, null)).status).toBe(409)
  })
  it('preserves choices when omitted and does not fall back after a document-only replacement', async () => {
    const policy = await create(),
      configured = await saveRules(policy.id, policy.version, completeRules)
    const olderClient = await save(policy.id, configured.body)
    expect(olderClient.body.registrationRules).toEqual(completeRules)
    const original = await approve(policy.id, olderClient.body)
    const next = await admin.post(`${base()}/${policy.id}/versions`, {
      expectedLatestVersion: 1,
      reason: 'وثيقة فقط',
    })
    const cleared = await saveRules(policy.id, next.body, null)
    expect(cleared.body.registrationRules).toBeNull()
    const approved = await approve(policy.id, cleared.body)
    const detail = await admin.get(`${base()}/${policy.id}`)
    expect(detail.body.effectiveVersionId).toBe(approved.id)
    expect(detail.body.effectiveRegistrationRulesVersionId).toBeNull()
    expect(
      detail.body.versions.find((v: ServicePolicyVersion) => v.id === original.id)
        .registrationRules,
    ).toEqual(completeRules)
  })
  it('validates the schema and category without widening tenant or staff access', async () => {
    const policy = await create()
    const path = `${base()}/${policy.id}/versions/${policy.version.id}`
    const body = {
      content: 'نص',
      ownerUserId: fx.id.admin,
      effectiveFrom: today,
      expectedRevision: policy.version.revision,
      reason: 'تجهيز',
      registrationRules: { ...completeRules, price: 10 },
    }
    expect((await admin.put(path, body)).status).toBe(400)
    expect((await teacher.put(path, body)).status).toBe(403)
    expect((await foreign.get(`${base()}/${policy.id}`)).status).toBe(404)
    const otherPolicy = await admin.post(base(), {
      name: `فوترة ${++seq}`,
      category: 'billing',
      branchId: null,
      reason: 'تجهيز',
    })
    expect(
      (await saveRules(otherPolicy.body.policy.id, otherPolicy.body.version, completeRules)).status,
    ).toBe(422)
    expect(
      (await admin.get(`${base()}/${policy.id}`)).body.versions[0].registrationRules,
    ).toBeNull()
  })
  it('serializes concurrent rule writes and audits only a digest of the choices', async () => {
    const policy = await create()
    const results = await Promise.all([
      saveRules(policy.id, policy.version, completeRules),
      saveRules(policy.id, policy.version, {
        ...completeRules,
        seatConfirmation: 'before_payment',
      }),
    ])
    expect(results.map((r) => r.status).sort()).toEqual([200, 409])
    const audit = await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query(
        "SELECT after_data FROM audit_logs WHERE entity_id=$1 AND action='policy.draft_saved'",
        [policy.id],
      ),
    )
    expect(audit.rows).toHaveLength(1)
    expect(audit.rows[0]!.after_data.registrationRulesDigest).toMatch(/^[0-9a-f]{64}$/)
    expect(audit.rows[0]!.after_data).not.toHaveProperty('registrationRules')
  })
})
