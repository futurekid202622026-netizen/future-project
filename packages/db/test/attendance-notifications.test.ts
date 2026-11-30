import { beforeEach, afterEach, it, expect } from 'vitest'
import { withTenant, loadTenantContext, type TenantContext } from '../src'
import { buildWorld, adminCtx, insert, sqlState, type World } from './world'
let w: World
beforeEach(async () => {
  w = await buildWorld()
})
afterEach(async () => w.close())
const query = async (sql: string, values: unknown[] = []) =>
  withTenant(w.db, await w.as('admin'), (tx) => tx.query(sql, values))
const mark = (sql: string) =>
  query(
    `UPDATE student_attendance SET ${sql} WHERE student_id=$1 AND date=app.organization_today()`,
    [w.id.s1],
  )
const dispatch = () =>
  withTenant(w.db, adminCtx(w.org.a), (tx) =>
    tx.query('SELECT app.dispatch_notification_events(100)'),
  )
type Notice = { id: string; kind: string; studentId: string; entityId: string }
const feed = async (who: string) =>
  withTenant(
    w.db,
    await w.as(who),
    async (tx) =>
      (await tx.query("SELECT app.notification_inbox('list',NULL,'attendance') AS result")).rows[0]!
        .result as { items: Notice[] },
  )
const detail = async (who: string, id: string) =>
  withTenant(
    w.db,
    await w.as(who),
    async (tx) =>
      (await tx.query("SELECT app.notification_inbox('attendance',$1) AS result", [id])).rows[0]!
        .result,
  )
it('delivers real arrival and departure once, isolates families and omits staff/private notes', async () => {
  await mark("check_in=now(),note='private staff note'")
  await dispatch()
  await dispatch()
  let items = (await feed('p1')).items
  expect(items).toHaveLength(1)
  expect(items[0]!.kind).toBe('attendance_arrived')
  expect(await detail('p1', items[0]!.id)).toMatchObject({
    status: 'present',
    absenceApproved: false,
  })
  expect(JSON.stringify(await detail('p1', items[0]!.id))).not.toContain('private staff note')
  for (const who of ['p2', 'p3', 't1', 'm1', 'admin', 'acc1'])
    expect((await feed(who)).items).toHaveLength(0)
  await mark("note='changed note'")
  await dispatch()
  expect((await feed('p1')).items).toHaveLength(1)
  await mark('check_out=now()')
  await dispatch()
  await dispatch()
  items = (await feed('p1')).items
  expect(items.map((n) => n.kind).sort()).toEqual(['attendance_arrived', 'attendance_departed'])
  const out = items.find((n) => n.kind === 'attendance_departed')!
  expect((await detail('p1', out.id)).checkOut).toBeTruthy()
  expect(await sqlState(detail('p2', out.id))).toBe('P0002')
  await withTenant(w.db, await w.as('p1'), (tx) =>
    insert(tx, 'notification_preferences', {
      organization_id: w.org.a,
      user_id: w.id.p1,
      attendance: false,
    }),
  )
  expect((await feed('p1')).items).toHaveLength(0)
  expect(await sqlState(detail('p1', out.id))).toBe('P0002')
})
it('never infers absence, requires an authorized review, and closes outdated notices after correction', async () => {
  await dispatch()
  expect((await feed('p1')).items).toHaveLength(0)
  await mark("status='absent',check_in=NULL,check_out=NULL")
  await dispatch()
  expect((await feed('p1')).items).toHaveLength(0)
  expect(
    await sqlState(
      withTenant(w.db, await w.as('t1'), (tx) =>
        tx.query(
          'UPDATE student_attendance SET absence_approved_revision=attendance_notification_revision WHERE student_id=$1 AND date=app.organization_today()',
          [w.id.s1],
        ),
      ),
    ),
  ).toBe('42501')
  await mark('absence_approved_revision=attendance_notification_revision')
  await dispatch()
  await dispatch()
  let items = (await feed('p1')).items
  expect(items).toHaveLength(1)
  expect(items[0]!.kind).toBe('attendance_absent')
  const absent = items[0]!.id
  expect(await detail('p1', absent)).toMatchObject({ absenceApproved: true, status: 'absent' })
  await mark('absence_approved_revision=attendance_notification_revision')
  await dispatch()
  expect((await feed('p1')).items).toHaveLength(1)
  await mark("status='present',check_in=now()")
  await dispatch()
  expect(await sqlState(detail('p1', absent))).toBe('P0002')
  items = (await feed('p1')).items
  expect(items.map((n) => n.kind)).toEqual(['attendance_arrived'])
  await mark("status='absent',check_in=NULL,check_out=NULL")
  await dispatch()
  expect((await feed('p1')).items.map((n) => n.kind)).toEqual(['attendance_corrected'])
  await mark('absence_approved_revision=attendance_notification_revision')
  await dispatch()
  expect((await feed('p1')).items.map((n) => n.kind)).toEqual(['attendance_absent'])
})
it('rechecks attendance-specific guardian rights even when educational rights stay enabled', async () => {
  await mark('check_in=now()')
  await dispatch()
  const notice = (await feed('p1')).items[0]!
  await query(
    `INSERT INTO guardian_nursery_rights_versions(organization_id,student_id,guardian_id,revision,valid_from,education,attendance,meetings,pickup,reason) VALUES($1,$2,$3,1,app.organization_today(),true,false,false,false,'حقوق حضور مستقلة')`,
    [w.org.a, w.id.s1, w.id.g1],
  )
  expect((await feed('p1')).items).toHaveLength(0)
  expect(await sqlState(detail('p1', notice.id))).toBe('P0002')
})
it('limits approvers to metadata in their live class scope and blocks stale or incomplete approval', async () => {
  await query(
    "INSERT INTO organization_roles(organization_id,id,name,scope_mode,permissions) VALUES($1,app.uuid_v7(),'Attendance approver','classes',ARRAY['dashboard','attendance','attendance.read','attendance.approve','classes','classes.read']) RETURNING id",
    [w.org.a],
  ).then(async (r) => {
    await withTenant(w.db, await w.as('admin'), async (tx) => {
      w.id.approver = await insert(tx, 'users', {
        organization_id: w.org.a,
        name: 'Approver',
        role: 'custom_staff',
        custom_role_id: r.rows[0]!.id,
        email: w.email('approver'),
      })
      await insert(tx, 'user_branches', {
        organization_id: w.org.a,
        user_id: w.id.approver,
        branch_id: w.id.a1,
      })
      await tx.query(
        'INSERT INTO user_class_scopes(organization_id,user_id,branch_id,class_id) VALUES($1,$2,$3,$4)',
        [w.org.a, w.id.approver, w.id.a1, w.id.c1],
      )
    })
  })
  const ctx = (await loadTenantContext(w.db, w.id.approver!))!.context
  await mark("status='absent'")
  expect(
    await sqlState(
      withTenant(w.db, ctx, (tx) =>
        tx.query("UPDATE student_attendance SET note='forged edit' WHERE student_id=$1", [w.id.s1]),
      ),
    ),
  ).toBe('42501')
  const forge: TenantContext = { ...ctx, classIds: [w.id.c1!, w.id.c2!] }
  expect(
    (
      await withTenant(w.db, forge, (tx) =>
        tx.query(
          'UPDATE student_attendance SET absence_approved_revision=attendance_notification_revision WHERE student_id=$1 RETURNING id',
          [w.id.s2],
        ),
      )
    ).rowCount,
  ).toBe(0)
  await withTenant(w.db, ctx, (tx) =>
    tx.query(
      'UPDATE student_attendance SET absence_approved_revision=attendance_notification_revision WHERE student_id=$1',
      [w.id.s1],
    ),
  )
  await query(
    "UPDATE organization_roles SET permissions=ARRAY['dashboard','attendance','attendance.read','classes','classes.read'] WHERE id=(SELECT custom_role_id FROM users WHERE id=$1)",
    [w.id.approver],
  )
  await mark("status='present',check_in=now()")
  await mark("status='absent',check_in=NULL")
  expect(
    (
      await withTenant(w.db, ctx, (tx) =>
        tx.query(
          'UPDATE student_attendance SET absence_approved_revision=attendance_notification_revision WHERE student_id=$1 RETURNING id',
          [w.id.s1],
        ),
      )
    ).rowCount,
  ).toBe(0)
})
it('does not approve an incomplete class and stamps approval with the actual actor', async () => {
  const extra = await withTenant(w.db, await w.as('admin'), (tx) =>
    insert(tx, 'students', {
      organization_id: w.org.a,
      branch_id: w.id.a1,
      class_id: w.id.c1,
      name: 'Additional child',
      dob: '2022-01-01',
    }),
  )
  await mark("status='absent'")
  expect(await sqlState(mark('absence_approved_revision=attendance_notification_revision'))).toBe(
    '23514',
  )
  await withTenant(w.db, await w.as('admin'), (tx) =>
    tx.query(
      "INSERT INTO student_attendance(organization_id,branch_id,class_id,student_id,date,status) VALUES($1,$2,$3,$4,app.organization_today(),'present')",
      [w.org.a, w.id.a1, w.id.c1, extra],
    ),
  )
  await mark('absence_approved_revision=attendance_notification_revision')
  const approval = (
    await query(
      'SELECT absence_approved_by,absence_approved_revision=attendance_notification_revision AS approved FROM student_attendance WHERE student_id=$1 AND date=app.organization_today()',
      [w.id.s1],
    )
  ).rows[0]!
  expect(approval).toMatchObject({ absence_approved_by: w.id.admin, approved: true })
})
it('does not backfill arrival notices or approve a historical absence', async () => {
  await query(
    "INSERT INTO student_attendance(organization_id,branch_id,class_id,student_id,date,status,check_in) VALUES($1,$2,$3,$4,app.organization_today()-1,'present',now()-interval '1 day')",
    [w.org.a, w.id.a1, w.id.c1, w.id.s1],
  )
  await dispatch()
  expect((await feed('p1')).items).toHaveLength(0)
  await query(
    "UPDATE student_attendance SET status='absent',check_in=NULL WHERE student_id=$1 AND date=app.organization_today()-1",
    [w.id.s1],
  )
  expect(
    await sqlState(
      query(
        'UPDATE student_attendance SET absence_approved_revision=attendance_notification_revision WHERE student_id=$1 AND date=app.organization_today()-1',
        [w.id.s1],
      ),
    ),
  ).toBe('23514')
})
