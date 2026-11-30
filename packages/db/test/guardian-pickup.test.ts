import { beforeEach, afterEach, it, expect } from 'vitest'
import { randomUUID } from 'node:crypto'
import { withTenant } from '../src'
import { buildWorld, insert, sqlState, type World } from './world'
let w: World, today: string
beforeEach(async () => {
  w = await buildWorld()
  today = (await q('SELECT app.organization_today()::text AS day')).rows[0]!.day
})
afterEach(async () => w.close())
const q = async (sql: string, values: unknown[] = []) =>
  withTenant(w.db, await w.as('admin'), (tx) => tx.query(sql, values))
const call = async (
  action: string,
  body: Record<string, unknown> = {},
  who = 'admin',
  sid = w.id.s1,
) =>
  withTenant(
    w.db,
    await w.as(who),
    async (tx) =>
      (
        await tx.query('SELECT app.pickup_workflow($1,$2,$3::jsonb) AS result', [
          action,
          sid,
          JSON.stringify(body),
        ])
      ).rows[0]!.result,
  )
const request = async () =>
  call(
    'delegate',
    {
      name: 'شخص مفوض للاختبار',
      relation: 'خاله',
      validFrom: today,
      validUntil: today,
      reason: 'تفويض بتاريخ محدد',
      commandId: randomUUID(),
    },
    'p1',
  )
const approve = (id: string, revision = '1') =>
  call('approve_delegation', {
    delegationId: id,
    expectedRevision: revision,
    reviewed: true,
    reason: 'تمت مراجعة طلب ولي الأمر',
  })
it('keeps future and rejected delegations unusable and removes a withdrawn staff grant immediately',async()=>{
 const future=new Date(Date.parse(today+'T12:00:00Z')+86400000).toISOString().slice(0,10)
 const d=await call('delegate',{commandId:randomUUID(),name:'مفوض يوم لاحق',relation:'خال',validFrom:future,validUntil:future,reason:'طلب مؤرخ'},'p1');await approve(d.id)
 expect((await call('review')).recipients.some((p:{id:string})=>p.id===d.id)).toBe(false)
 const rejected=await request();await call('reject_delegation',{delegationId:rejected.id,expectedRevision:'1',reviewed:false,reason:'طلب غير مكتمل'});expect((await call('review')).recipients.some((p:{id:string})=>p.id===rejected.id)).toBe(false)
 await q("INSERT INTO user_permission_overrides(organization_id,user_id,permission,granted) VALUES($1,$2,'attendance.pickup',true)",[w.org.a,w.id.m1]);expect((await call('review',{},'m1')).studentId).toBe(w.id.s1)
 await q("UPDATE user_permission_overrides SET granted=false WHERE user_id=$1 AND permission='attendance.pickup'",[w.id.m1]);expect(await sqlState(call('review',{},'m1'))).toBe('42501')
})
it('requires administrative approval before a parent delegation can collect the child and preserves revocation', async () => {
  const d = await request()
  let review = await call('review')
  expect(review.recipients.some((p: { id: string }) => p.id === d.id)).toBe(false)
  expect(
    await sqlState(
      call(
        'approve_delegation',
        { delegationId: d.id, expectedRevision: '1', reviewed: true, reason: 'غير مخول' },
        'p1',
      ),
    ),
  ).toBe('42501')
  await approve(d.id)
  await approve(d.id)
  review = await call('review')
  expect(review.recipients.some((p: { id: string }) => p.id === d.id)).toBe(true)
  await call('revoke_delegation', { delegationId: d.id, reason: 'إلغاء التفويض' }, 'p1')
  expect((await call('review')).recipients.some((p: { id: string }) => p.id === d.id)).toBe(false)
  expect(await sqlState(approve(d.id, '3'))).toBe('40001')
})
it('rotates guardian QR credentials without exposing tokens and resolves only children in the current staff scope', async () => {
  const first = await call('card_issue', { guardianId: w.id.g1, tokenHash: 'a'.repeat(64) }, 'p1')
  expect(first.active).toBe(true)
  expect(JSON.stringify(first)).not.toContain('tokenHash')
  expect(
    (await call('card_resolve', { tokenHash: 'a'.repeat(64) })).children.map(
      (c: { id: string }) => c.id,
    ),
  ).toContain(w.id.s1)
  expect(await sqlState(call('card_resolve', { tokenHash: 'a'.repeat(64) }, 'm1'))).toBe('42501')
  await q(
    "INSERT INTO user_permission_overrides(organization_id,user_id,permission,granted) VALUES($1,$2,'attendance.pickup',true)",
    [w.org.a, w.id.m2],
  )
  expect(await sqlState(call('card_resolve', { tokenHash: 'a'.repeat(64) }, 'm2'))).toBe('P0002')
  await call('card_issue', { guardianId: w.id.g1, tokenHash: 'b'.repeat(64) }, 'p1')
  expect(await sqlState(call('card_resolve', { tokenHash: 'a'.repeat(64) }))).toBe('P0002')
  await call('card_revoke', { guardianId: w.id.g1 }, 'p1')
  expect(await sqlState(call('card_resolve', { tokenHash: 'b'.repeat(64) }))).toBe('P0002')
})
it('records one verified handover, requires identity verification and keeps an audited recipient correction without rewriting departure time', async () => {
  await q(
    'UPDATE student_attendance SET check_in=now() WHERE student_id=$1 AND date=app.organization_today()',
    [w.id.s1],
  )
  const review = await call('review')
  const body = {
    commandId: randomUUID(),
    recipientKind: 'guardian',
    recipientId: w.id.g1,
    expectedFingerprint: review.fingerprint,
    identityVerified: true,
    reason: 'تسليم بعد مطابقة الهوية',
  }
  expect(await sqlState(call('handover', { ...body, identityVerified: false }))).toBe('23514')
  expect(await sqlState(call('handover', body, 'p1'))).toBe('42501')
  const saved = await call('handover', body)
  expect(await call('handover', body)).toEqual(saved)
  const receipt = (await call('receipt', {}, 'p1')).receipt
  expect(receipt.id).toBe(saved.id)
  expect(receipt.recipientName).toBeTruthy()
  expect(receipt.corrected).toBe(false)
  expect(
    await sqlState(
      q(
        'UPDATE student_attendance SET check_out=NULL WHERE student_id=$1 AND date=app.organization_today()',
        [w.id.s1],
      ),
    ),
  ).toBe('23514')
  await q(
    "UPDATE student_attendance SET note='ملاحظة متابعة' WHERE student_id=$1 AND date=app.organization_today()",
    [w.id.s1],
  )
  const other = await withTenant(w.db, await w.as('admin'), (tx) =>
    insert(tx, 'pickup_authorizations', {
      organization_id: w.org.a,
      student_id: w.id.s1,
      name: 'اسم مستلم مصحح',
      relation: 'خاله',
    }),
  )
  const current = await call('review')
  const corrected = await call('correct_handover', {
    ...body,
    commandId: randomUUID(),
    recipientKind: 'authorization',
    recipientId: other,
    expectedFingerprint: current.fingerprint,
    reason: 'تصحيح اسم المستلم بعد مراجعة السجل',
  })
  expect(corrected.id).not.toBe(saved.id)
  expect(corrected.handedOverAt).toBe(saved.handedOverAt)
  expect((await call('receipt')).receipt).toMatchObject({
    corrected: true,
    recipientName: 'اسم مستلم مصحح',
  })
})
it('never revives an old approved delegation when the guardian pickup ceiling or rights are withdrawn and granted again', async () => {
  const d = await request()
  await approve(d.id)
  await q('UPDATE student_guardians SET can_pickup=false WHERE student_id=$1 AND guardian_id=$2', [
    w.id.s1,
    w.id.g1,
  ])
  await q('UPDATE student_guardians SET can_pickup=true WHERE student_id=$1 AND guardian_id=$2', [
    w.id.s1,
    w.id.g1,
  ])
  expect((await call('review')).recipients.some((p: { id: string }) => p.id === d.id)).toBe(false)
  const next = await request()
  await approve(next.id)
  await q(
    `INSERT INTO guardian_nursery_rights_versions(organization_id,student_id,guardian_id,revision,valid_from,education,attendance,meetings,pickup,reason) VALUES($1,$2,$3,1,app.organization_today(),true,true,false,false,'سحب الاستلام')`,
    [w.org.a, w.id.s1, w.id.g1],
  )
  await q(
    `INSERT INTO guardian_nursery_rights_versions(organization_id,student_id,guardian_id,revision,valid_from,education,attendance,meetings,pickup,reason) VALUES($1,$2,$3,2,app.organization_today(),true,true,false,true,'إعادة حق الاستلام')`,
    [w.org.a, w.id.s1, w.id.g1],
  )
  expect((await call('review')).recipients.some((p: { id: string }) => p.id === next.id)).toBe(
    false,
  )
})
