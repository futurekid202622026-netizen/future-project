import { beforeEach, afterEach, it, expect } from 'vitest'
import { withTenant } from '../src'
import { buildWorld, adminCtx, sqlState, type World } from './world'
let w: World
beforeEach(async () => {
  w = await buildWorld()
})
afterEach(async () => w.close())
const query = async (sql: string, values: unknown[] = []) =>
  withTenant(w.db, await w.as('admin'), (tx) => tx.query(sql, values))
const review = async () =>
  (
    await query(
      'SELECT app.evaluation_fingerprint(id) AS fingerprint,published_report_id AS previous,publication_revision::text AS revision FROM evaluations WHERE id=$1',
      [w.id.ev1],
    )
  ).rows[0]!
const publish = async (r: Awaited<ReturnType<typeof review>>, withdraw = false, who = 'admin') =>
  withTenant(
    w.db,
    await w.as(who),
    async (tx) =>
      (
        await tx.query('SELECT app.publish_evaluation($1,$2,$3,$4,$5) AS result', [
          w.id.ev1,
          r.fingerprint,
          r.previous,
          r.revision,
          withdraw,
        ])
      ).rows[0]!.result,
  )
const dispatch = () =>
  withTenant(w.db, adminCtx(w.org.a), (tx) =>
    tx.query('SELECT app.dispatch_notification_events(100)'),
  )
const feed = async (who = 'p1') =>
  withTenant(
    w.db,
    await w.as(who),
    async (tx) =>
      (await tx.query("SELECT app.notification_inbox('list',NULL,'evaluations') AS result"))
        .rows[0]!.result.items,
  )
const reports = async (who = 'p1') =>
  withTenant(
    w.db,
    await w.as(who),
    async (tx) =>
      (await tx.query("SELECT app.evaluation_report('list',$1) AS result", [w.id.s1])).rows[0]!
        .result.items,
  )
const detail = async (id: string, who = 'p1') =>
  withTenant(
    w.db,
    await w.as(who),
    async (tx) =>
      (await tx.query("SELECT app.notification_inbox('evaluation',$1) AS result", [id])).rows[0]!
        .result,
  )
it('keeps old and new drafts private, requires actual publication and dispatches once to the entitled family', async () => {
  await dispatch()
  expect(await reports()).toEqual([])
  expect(await feed()).toEqual([])
  expect(await sqlState(publish(await review(), false, 't1'))).toBe('42501')
  const r = await review(),
    saved = await publish(r)
  expect((await publish(r)).id).toBe(saved.id)
  await dispatch()
  await dispatch()
  const notices = await feed()
  expect(notices).toHaveLength(1)
  expect(notices[0].kind).toBe('evaluation_published')
  const report = await detail(notices[0].id)
  expect(report.criteria).toEqual([{ name: 'اللغة', score: 4, note: '' }])
  expect(report).not.toHaveProperty('createdBy')
  expect(report).not.toHaveProperty('studentId')
  expect(report.averageScore).toBe(4)
  for (const who of ['p2', 'p3', 't1', 'm1', 'admin', 'acc1']) expect(await feed(who)).toEqual([])
  expect(await sqlState(detail(notices[0].id, 'p2'))).toBe('P0002')
  expect((await reports())[0].id).toBe(saved.id)
  const raw = await withTenant(w.db, await w.as('p1'), (tx) =>
    tx.query('SELECT * FROM evaluations'),
  )
  expect(raw.rows).toEqual([])
})
it('retains reviewed content during draft edits, rejects stale reviews and permanently closes replaced reports', async () => {
  const first = await review()
  await publish(first)
  await dispatch()
  const old = (await feed())[0]
  await query(
    "UPDATE evaluation_scores SET score=5,note='ملاحظة راجعتها الإدارة' WHERE evaluation_id=$1",
    [w.id.ev1],
  )
  expect((await reports())[0].criteria[0].score).toBe(4)
  expect(await sqlState(publish(first))).toBe('40001')
  const next = await review()
  await publish(next)
  await dispatch()
  await dispatch()
  const items = await feed()
  expect(items).toHaveLength(1)
  expect(items[0].kind).toBe('evaluation_changed')
  expect((await detail(items[0].id)).criteria[0].score).toBe(5)
  expect(await sqlState(detail(old.id))).toBe('P0002')
  await query('UPDATE evaluation_scores SET score=4 WHERE evaluation_id=$1', [w.id.ev1])
  await publish(await review())
  await dispatch()
  expect(await sqlState(detail(items[0].id))).toBe('P0002')
  expect(await feed()).toHaveLength(1)
})
it('withdraws immediately, invalidates an old null-pointer publish after withdrawal, and allows reviewed republishing', async () => {
  const initial = await review()
  await publish(initial)
  await dispatch()
  const old = (await feed())[0]
  const current = await review()
  await publish(current, true)
  await publish(current, true)
  expect(await reports()).toEqual([])
  expect(await feed()).toEqual([])
  expect(await sqlState(detail(old.id))).toBe('P0002')
  expect(await sqlState(publish(initial))).toBe('40001')
  await publish(await review())
  await dispatch()
  expect(await reports()).toHaveLength(1)
  expect(await feed()).toHaveLength(1)
})
it('rechecks educational rights and preference separately; attendance rights do not authorize reports', async () => {
  await publish(await review())
  await dispatch()
  const notice = (await feed())[0]
  await withTenant(w.db, await w.as('p1'), (tx) =>
    tx.query(
      'INSERT INTO notification_preferences(organization_id,user_id,evaluations) VALUES($1,$2,false)',
      [w.org.a, w.id.p1],
    ),
  )
  expect(await feed()).toEqual([])
  expect(await sqlState(detail(notice.id))).toBe('P0002')
  expect(await reports()).toHaveLength(1)
  await query(
    `INSERT INTO guardian_nursery_rights_versions(organization_id,student_id,guardian_id,revision,valid_from,education,attendance,meetings,pickup,reason) VALUES($1,$2,$3,1,app.organization_today(),false,true,false,false,'حقوق التعليم مستقلة')`,
    [w.org.a, w.id.s1, w.id.g1],
  )
  expect(await reports()).toEqual([])
})
it('rejects direct publication edits, preserves immutable history and rolls back the report with its notice', async () => {
  await publish(await review())
  const current = await review()
  expect(
    await sqlState(
      query('UPDATE evaluations SET published_report_id=NULL WHERE id=$1', [w.id.ev1]),
    ),
  ).toBe('42501')
  expect(
    await sqlState(
      query('UPDATE evaluation_reports SET content=$1 WHERE id=$2', [{}, current.previous]),
    ),
  ).toBe('42501')
  await query("UPDATE evaluations SET overall_note='راجع قبل النشر' WHERE id=$1", [w.id.ev1])
  const r = await review()
  await expect(
    withTenant(w.db, await w.as('admin'), async (tx) => {
      await tx.query('SELECT app.publish_evaluation($1,$2,$3,$4,false)', [
        w.id.ev1,
        r.fingerprint,
        r.previous,
        r.revision,
      ])
      throw new Error('rollback publication')
    }),
  ).rejects.toThrow('rollback publication')
  expect((await review()).previous).toBe(current.previous)
  await dispatch()
  expect(await feed()).toHaveLength(1)
  await query('UPDATE evaluations SET deleted_at=now() WHERE id=$1', [w.id.ev1])
  expect(await reports()).toEqual([])
  expect(await feed()).toEqual([])
})
