/* eslint-disable no-restricted-syntax -- Only fixed SQL fragments are combined; every external value is parameterized. */
import { createHash } from 'node:crypto'
import type { TenantTx } from '@fk/db'
import {
  ERROR_CODES,
  weeklyPlanSchema,
  timetableManagedSchema,
  type WeeklyDefinition,
  type WeeklyPatch,
  type WeeklyPlan,
  type WeeklyPreview,
  type TimetableManaged,
} from '@fk/shared'
import { AppError } from '../http/errors'
import { conflictError, oneOrNotFound } from '../http/kit'
import { timetableSelect } from './timetable'

const PLAN_SELECT = `SELECT p.id,p.branch_id AS "branchId",p.target_kind AS "targetKind",p.class_id AS "classId",p.group_id AS "groupId",p.title,p.starts_on::text AS "startsOn",p.ends_on::text AS "endsOn",p.timezone,p.slots,p.status,p.revision::text,labels.branch_name AS "branchName",labels.target_name AS "targetName",
 (SELECT count(*)::int FROM timetable_sessions s WHERE s.plan_id=p.id AND s.organization_id=p.organization_id AND s.plan_exception AND s.superseded_by_plan_revision IS NULL AND s.starts_at>now()) AS "exceptionCount",
 (SELECT count(DISTINCT w.week_start)::int FROM timetable_plan_weeks w WHERE w.plan_id=p.id AND w.organization_id=p.organization_id) AS "protectedWeekCount",
 (SELECT count(*)::int FROM timetable_sessions s WHERE s.plan_id=p.id AND s.organization_id=p.organization_id AND s.status='scheduled' AND s.superseded_by_plan_revision IS NULL AND s.starts_at>now()) AS "futureCount"
 FROM timetable_plans p CROSS JOIN LATERAL app.timetable_labels(p.branch_id,p.class_id,p.group_id) labels`
export const weeklyPlanSelect = PLAN_SELECT
export async function getWeeklyPlan(tx: TenantTx, id: string): Promise<WeeklyPlan> {
  return weeklyPlanSchema.parse(
    oneOrNotFound((await tx.query(PLAN_SELECT + ' WHERE p.id=$1', [id])).rows, 'Weekly plan'),
  )
}
export async function lockWeeklyPlan(tx: TenantTx, id: string, orgId: string) {
  await tx.query("SELECT pg_advisory_xact_lock(hashtextextended('timetable:'||$1,0))", [orgId])
  oneOrNotFound(
    (await tx.query('SELECT id FROM timetable_plans WHERE id=$1 FOR UPDATE', [id])).rows,
    'Weekly plan',
  )
}
const normalized = <T>(v: unknown): T => JSON.parse(JSON.stringify(v)) as T
function canonical(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v)
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']'
  return (
    '{' +
    Object.entries(v)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, x]) => JSON.stringify(k) + ':' + canonical(x))
      .join(',') +
    '}'
  )
}
const hash = (v: unknown) => createHash('sha256').update(canonical(v)).digest('hex')
export function normalizeDefinition(v: WeeklyDefinition): WeeklyDefinition {
  return {
    ...v,
    slots: [...v.slots].sort(
      (a, b) =>
        a.weekday - b.weekday || a.startTime.localeCompare(b.startTime) || a.id.localeCompare(b.id),
    ),
  }
}
const definitionOf = (p: WeeklyPlan): WeeklyDefinition =>
  normalizeDefinition({ title: p.title, startsOn: p.startsOn, endsOn: p.endsOn, slots: p.slots })
type Expansion = {
  slotId: string
  weekStart: string
  date: string
  teacherId: string
  title: string
  startsAt: string
  endsAt: string
  teacherName: string
  eligible: boolean
  clockValid: boolean
  future: boolean
}
type Snapshot = { item: TimetableManaged; slotId: string; generation: string; future: boolean }
type CalendarRow = {
  id: string
  revision: string
  teacherId: string
  classId: string | null
  groupId: string | null
  startsAt: string
  endsAt: string
}
type Issue = { date: string; message: string }
type Recipe = {
  plan: WeeklyPlan
  definition: WeeklyDefinition
  mode: 'template' | 'week'
  weekStart: string | null
  proposalHash: string
  preview: WeeklyPreview
  replace: Snapshot[]
  add: Expansion[]
  patches: WeeklyPatch[]
}
const occurrenceKey = (week: string, slot: string) => week + ':' + slot
export async function weeklyWeekStart(tx: TenantTx, date: string) {
  return (
    await tx.query<{ day: string }>(
      'SELECT ($1::date-((extract(dow FROM $1::date)::int+1)%7))::text AS day',
      [date],
    )
  ).rows[0]!.day
}
async function snapshots(tx: TenantTx, id: string) {
  const rows = (
    await tx.query(
      timetableSelect.replace(
        'SELECT s.id,',
        'SELECT s.plan_slot_id AS "slotId",s.plan_generation::text AS generation,s.starts_at>now() AS future,s.id,',
      ) + ` WHERE s.plan_id=$1 AND s.superseded_by_plan_revision IS NULL ORDER BY s.id`,
      [id],
    )
  ).rows
  return rows.map((r) => {
    const { slotId, generation, future, ...item } = normalized<Record<string, unknown>>(r)
    return {
      item: timetableManagedSchema.parse(item),
      slotId: slotId as string,
      generation: generation as string,
      future: future as boolean,
    }
  })
}
async function protectedWeeks(tx: TenantTx, id: string) {
  return (
    await tx.query<{ week: string }>(
      'SELECT DISTINCT week_start::text AS week FROM timetable_plan_weeks WHERE plan_id=$1 ORDER BY week',
      [id],
    )
  ).rows.map((r) => r.week)
}
async function expand(tx: TenantTx, p: WeeklyPlan, d: WeeklyDefinition) {
  const rows = (
    await tx.query(
      `SELECT e.slot_id AS "slotId",e.week_start::text AS "weekStart",e.local_date::text AS date,e.teacher_id AS "teacherId",e.title,e.starts_at AS "startsAt",e.ends_at AS "endsAt",coalesce((SELECT name FROM app.timetable_teacher_choices($1,$2,$3,e.local_date,e.local_date) WHERE id=e.teacher_id),'مدرس غير متاح') AS "teacherName",e.clock_valid AS "clockValid",e.starts_at>now() AS future,
 app.timetable_teacher_eligible(e.teacher_id,$1,$2,$3,(e.starts_at AT TIME ZONE org.timezone)::date,((e.ends_at-interval '1 microsecond') AT TIME ZONE org.timezone)::date) AS eligible
 FROM app.expand_timetable_plan(app.org_id(),$4,$5,$6,$7::jsonb) e JOIN organizations org ON org.id=app.org_id() ORDER BY e.starts_at,e.slot_id`,
      [p.branchId, p.classId, p.groupId, d.startsOn, d.endsOn, p.timezone, JSON.stringify(d.slots)],
    )
  ).rows
  return normalized<Expansion[]>(rows)
}
async function calendar(
  tx: TenantTx,
  p: WeeklyPlan,
  rows: { teacherId: string; startsAt: string; endsAt: string }[],
  excluded: string[],
) {
  if (!rows.length) return []
  const from = new Date(Math.min(...rows.map((r) => Date.parse(r.startsAt)))).toISOString(),
    until = new Date(Math.max(...rows.map((r) => Date.parse(r.endsAt)))).toISOString()
  return normalized<CalendarRow[]>(
    (
      await tx.query(`SELECT * FROM app.timetable_busy($7,$5,$6,$2,$1,$3::uuid[],$4::uuid[])`, [
        until,
        from,
        excluded,
        [...new Set(rows.map((r) => r.teacherId))],
        p.classId,
        p.groupId,
        p.branchId,
      ])
    ).rows,
  )
}
const overlap = (
  a: { startsAt: string; endsAt: string },
  b: { startsAt: string; endsAt: string },
) => Date.parse(a.startsAt) < Date.parse(b.endsAt) && Date.parse(a.endsAt) > Date.parse(b.startsAt)
function conflicts(
  rows: { teacherId: string; startsAt: string; endsAt: string; date: string }[],
  others: CalendarRow[],
  p: WeeklyPlan,
  issues: Issue[],
) {
  for (let i = 0; i < rows.length; i++) {
    const a = rows[i]!
    if (rows.slice(0, i).some((b) => overlap(a, b)))
      issues.push({ date: a.date, message: 'حصتان في النموذج تتداخلان لنفس الفصل أو المجموعة' })
    if (
      others.some(
        (b) =>
          overlap(a, b) &&
          (b.teacherId === a.teacherId ||
            (p.classId !== null && b.classId === p.classId) ||
            (p.groupId !== null && b.groupId === p.groupId)),
      )
    )
      issues.push({ date: a.date, message: 'المدرس أو الفصل أو المجموعة مشغول في هذا الموعد' })
  }
}
export async function previewWeeklyTemplate(
  tx: TenantTx,
  id: string,
  expectedRevision: string,
  proposed?: WeeklyDefinition,
): Promise<Recipe> {
  const p = await getWeeklyPlan(tx, id)
  if (p.revision !== expectedRevision) throw conflictError('النموذج تغير؛ أعد تحميله قبل المعاينة')
  const d = normalizeDefinition(proposed ?? definitionOf(p)),
    current = await snapshots(tx, id),
    weeks = await protectedWeeks(tx, id),
    protectedSet = new Set(weeks)
  const all = await expand(tx, p, d),
    future = all.filter((r) => r.future),
    issues: Issue[] = []
  const exceptionKeys = new Set(
    current
      .filter((r) => r.item.planException)
      .map((r) => occurrenceKey(r.item.planWeekStart!, r.slotId)),
  )
  const candidates = future.filter(
    (r) =>
      !protectedSet.has(r.weekStart) && !exceptionKeys.has(occurrenceKey(r.weekStart, r.slotId)),
  )
  const wanted = new Map(candidates.map((r) => [occurrenceKey(r.weekStart, r.slotId), r]))
  const same = (s: Snapshot, r: Expansion) =>
    s.item.status === 'scheduled' &&
    s.item.teacherId === r.teacherId &&
    s.item.title === r.title &&
    Date.parse(s.item.startsAt) === Date.parse(r.startsAt) &&
    Date.parse(s.item.endsAt) === Date.parse(r.endsAt)
  const replace = current.filter(
    (s) =>
      s.future &&
      !s.item.planException &&
      !protectedSet.has(s.item.planWeekStart!) &&
      (!wanted.has(occurrenceKey(s.item.planWeekStart!, s.slotId)) ||
        !same(s, wanted.get(occurrenceKey(s.item.planWeekStart!, s.slotId))!)),
  )
  const unchanged = new Set(
    current
      .filter((s) => !replace.some((r) => r.item.id === s.item.id))
      .map((s) => occurrenceKey(s.item.planWeekStart!, s.slotId)),
  )
  const add = candidates.filter((r) => !unchanged.has(occurrenceKey(r.weekStart, r.slotId)))
  for (const r of candidates) {
    if (!r.clockValid)
      issues.push({
        date: r.date,
        message: 'الموعد غير موجود أو ملتبس بسبب تغيير التوقيت الصيفي؛ اختر ساعة أخرى',
      })
    if (!r.eligible)
      issues.push({ date: r.date, message: 'المدرس غير مكلّف بالنطاق في هذا التاريخ' })
  }
  const outside = await calendar(
    tx,
    p,
    add,
    replace.map((s) => s.item.id),
  )
  conflicts(add, outside, p, issues)
  if (p.status === 'draft' && !add.length)
    issues.push({ date: d.startsOn, message: 'لا توجد حصص قادمة ضمن الفترة المحددة' })
  const noOp =
    p.status === 'active' &&
    canonical(d) === canonical(definitionOf(p)) &&
    !replace.length &&
    !add.length
  const proposalHash = hash({ mode: 'template', id, expectedRevision, definition: d })
  const previewHash = hash({
    proposalHash,
    labels: [p.branchName, p.targetName],
    current,
    weeks,
    outside,
    all,
  })
  return {
    plan: p,
    definition: d,
    mode: 'template',
    weekStart: null,
    proposalHash,
    replace,
    add,
    patches: [],
    preview: {
      requiresCancellation: replace.some(
        (s) => !add.some((r) => r.slotId === s.slotId && r.weekStart === s.item.planWeekStart),
      ),
      previewHash,
      mode: 'template',
      timezone: p.timezone,
      newCount: add.length,
      replaceCount: replace.length,
      changedCount: 0,
      preservedExceptions: current.filter((s) => s.future && s.item.planException).length,
      preservedWeeks: weeks.length,
      skippedPast: all.length - future.length,
      noOp,
      issueCount: issues.length,
      issues: issues.slice(0, 50),
      examples: add.slice(0, 100).map((r) => ({
        date: r.date,
        title: r.title,
        teacherName: r.teacherName,
        action: 'scheduled',
        startsAt: r.startsAt,
        endsAt: r.endsAt,
      })),
    },
  }
}
export async function getWeeklyWeek(tx: TenantTx, id: string, date: string) {
  const p = await getWeeklyPlan(tx, id),
    weekStart = await weeklyWeekStart(tx, date),
    current = await snapshots(tx, id),
    weeks = await protectedWeeks(tx, id)
  return {
    plan: p,
    weekStart,
    protected: weeks.includes(weekStart),
    items: current.filter((s) => s.item.planWeekStart === weekStart).map((s) => s.item),
  }
}
export async function previewWeeklyWeek(
  tx: TenantTx,
  id: string,
  expectedRevision: string,
  weekStart: string,
  changes: WeeklyPatch[],
): Promise<Recipe> {
  const p = await getWeeklyPlan(tx, id)
  if (p.revision !== expectedRevision || p.status !== 'active')
    throw conflictError('النموذج تغير أو لم يعتمد بعد؛ أعد تحميله')
  if ((await weeklyWeekStart(tx, weekStart)) !== weekStart)
    throw new AppError(422, ERROR_CODES.VALIDATION_FAILED, 'اختر بداية الأسبوع الصحيحة')
  const current = await snapshots(tx, id),
    weeks = await protectedWeeks(tx, id),
    issues: Issue[] = [],
    patches: WeeklyPatch[] = []
  for (const input of [...changes].sort((a, b) => a.id.localeCompare(b.id))) {
    const s = current.find((s) => s.item.id === input.id)
    if (!s || s.item.planWeekStart !== weekStart)
      throw new AppError(422, ERROR_CODES.VALIDATION_FAILED, 'الحصة ليست ضمن الأسبوع المحدد')
    if (s.item.revision !== input.expectedRevision)
      throw conflictError('إحدى الحصص تغيرت؛ أعد تحميل الأسبوع')
    const x = {
      ...input,
      startsAt: new Date(input.startsAt).toISOString(),
      endsAt: new Date(input.endsAt).toISOString(),
    }
    const same =
      x.title === s.item.title &&
      x.teacherId === s.item.teacherId &&
      Date.parse(x.startsAt) === Date.parse(s.item.startsAt) &&
      Date.parse(x.endsAt) === Date.parse(s.item.endsAt) &&
      x.status === s.item.status
    if (same) continue
    if (!s.future || s.item.status === 'cancelled') {
      issues.push({ date: weekStart, message: 'حصة بدأت أو ملغاة؛ لا يمكن تعديلها' })
      continue
    }
    if (x.status === 'cancelled') {
      if (
        x.title !== s.item.title ||
        x.teacherId !== s.item.teacherId ||
        Date.parse(x.startsAt) !== Date.parse(s.item.startsAt) ||
        Date.parse(x.endsAt) !== Date.parse(s.item.endsAt)
      )
        issues.push({ date: weekStart, message: 'الإلغاء يحفظ بيانات الحصة المعتمدة' })
    } else {
      const check = (
        await tx.query<{ valid: boolean; eligible: boolean; date: string }>(
          `SELECT $1::timestamptz>now() AND $2::timestamptz>$1::timestamptz AND $2::timestamptz<=$1::timestamptz+interval '24 hours' AND ($1::timestamptz AT TIME ZONE $3)::date>=$4::date AND (($2::timestamptz-interval '1 microsecond') AT TIME ZONE $3)::date<$4::date+7 AS valid,app.timetable_teacher_eligible($5,$6,$7,$8,($1::timestamptz AT TIME ZONE org.timezone)::date,(($2::timestamptz-interval '1 microsecond') AT TIME ZONE org.timezone)::date) AS eligible,($1::timestamptz AT TIME ZONE $3)::date::text AS date FROM organizations org WHERE org.id=app.org_id()`,
          [
            x.startsAt,
            x.endsAt,
            p.timezone,
            weekStart,
            x.teacherId,
            p.branchId,
            p.classId,
            p.groupId,
          ],
        )
      ).rows[0]!
      if (!check.valid)
        issues.push({
          date: check.date,
          message: 'اختر موعدًا قادمًا داخل نفس الأسبوع وبمدة لا تتجاوز24ساعة',
        })
      if (!check.eligible)
        issues.push({ date: check.date, message: 'المدرس غير مكلّف بالنطاق طوال الموعد الجديد' })
    }
    patches.push(x)
  }
  const scheduled = patches.filter((p) => p.status === 'scheduled'),
    outside = await calendar(
      tx,
      p,
      scheduled as any,
      patches.map((p) => p.id),
    )
  conflicts(
    scheduled.map((r) => ({ ...r, date: weekStart })) as any,
    outside,
    p,
    issues,
  )
  const proposalHash = hash({
    mode: 'week',
    id,
    expectedRevision,
    weekStart,
    changes: [...changes]
      .map((c) => ({
        ...c,
        startsAt: new Date(c.startsAt).toISOString(),
        endsAt: new Date(c.endsAt).toISOString(),
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
  })
  const previewHash = hash({ proposalHash, current, weeks, outside })
  const teacherNames = new Map(
    (
      await tx.query<{ id: string; name: string }>(
        'SELECT id,name FROM app.timetable_teacher_choices($2,$3,$4,$5::date,$5::date+6) WHERE id=ANY($1::uuid[])',
        [
          [...new Set(patches.map((p) => p.teacherId))],
          p.branchId,
          p.classId,
          p.groupId,
          weekStart,
        ],
      )
    ).rows.map((t) => [t.id, t.name]),
  )
  return {
    plan: p,
    definition: definitionOf(p),
    mode: 'week',
    weekStart,
    proposalHash,
    replace: [],
    add: [],
    patches,
    preview: {
      requiresCancellation: patches.some((p) => p.status === 'cancelled'),
      previewHash,
      mode: 'week',
      timezone: p.timezone,
      newCount: 0,
      replaceCount: 0,
      changedCount: patches.length,
      preservedExceptions: current.filter((s) => s.future && s.item.planException).length,
      preservedWeeks: weeks.length,
      skippedPast: current.filter((s) => s.item.planWeekStart === weekStart && !s.future).length,
      noOp: patches.length === 0,
      issueCount: issues.length,
      issues: issues.slice(0, 50),
      examples: patches.slice(0, 100).map((r) => ({
        date: weekStart,
        title: r.title,
        teacherName: teacherNames.get(r.teacherId) ?? 'راجع تكليف المدرس',
        action: r.status,
        startsAt: r.startsAt,
        endsAt: r.endsAt,
      })),
    },
  }
}
export async function weeklyReplay(
  tx: TenantTx,
  id: string,
  expectedRevision: string,
  previewHash: string,
  proposalHash: string,
) {
  const row = oneOrNotFound(
    (
      await tx.query<{
        revision: string
        last_preview_hash: string | null
        last_proposal_hash: string | null
      }>(
        'SELECT revision::text,last_preview_hash,last_proposal_hash FROM timetable_plans WHERE id=$1',
        [id],
      )
    ).rows,
    'Weekly plan',
  )
  return (
    BigInt(row.revision) === BigInt(expectedRevision) + 1n &&
    row.last_preview_hash === previewHash &&
    row.last_proposal_hash === proposalHash
  )
}
export function weeklyProposalHash(
  id: string,
  expectedRevision: string,
  definition?: WeeklyDefinition,
  weekStart?: string,
  changes?: WeeklyPatch[],
) {
  return weekStart && changes
    ? hash({
        mode: 'week',
        id,
        expectedRevision,
        weekStart,
        changes: [...changes]
          .map((c) => ({
            ...c,
            startsAt: new Date(c.startsAt).toISOString(),
            endsAt: new Date(c.endsAt).toISOString(),
          }))
          .sort((a, b) => a.id.localeCompare(b.id)),
      })
    : definition
      ? hash({
          mode: 'template',
          id,
          expectedRevision,
          definition: normalizeDefinition(definition),
        })
      : null
}
export async function applyWeeklyRecipe(tx: TenantTx, r: Recipe, previewHash: string) {
  const access = (
    await tx.query<{ publish: boolean; write: boolean; cancel: boolean }>(
      "SELECT app.timetable_actor('publish') AS publish,app.timetable_actor('write') AS write,app.timetable_actor('cancel') AS cancel",
    )
  ).rows[0]!
  if (
    !access.publish ||
    (r.preview.requiresCancellation && !access.cancel) ||
    ((r.mode === 'week' || canonical(r.definition) !== canonical(definitionOf(r.plan))) &&
      !access.write)
  )
    throw new AppError(
      403,
      ERROR_CODES.FORBIDDEN,
      'تحتاج صلاحية الاعتماد، وصلاحية التعديل عند تغيير المحتوى، وصلاحية الإلغاء عند إزالة حصص',
    )
  if (r.preview.previewHash !== previewHash)
    throw conflictError('الجدول أو التكليفات تغيرت؛ اعرض المعاينة مجددًا')
  if (r.preview.issueCount)
    throw new AppError(
      422,
      ERROR_CODES.VALIDATION_FAILED,
      'عالج التعارضات الموضحة في المعاينة أولًا',
    )
  if (r.preview.noOp) return getWeeklyPlan(tx, r.plan.id)
  const next = (BigInt(r.plan.revision) + 1n).toString()
  const teachers = [
    ...new Set([
      ...r.add.map((s) => s.teacherId),
      ...r.patches.filter((p) => p.status === 'scheduled').map((p) => p.teacherId),
    ]),
  ].sort()
  if (teachers.length)
    await tx.query('SELECT app.timetable_lock_teachers($1,$2,$3,$4::uuid[])', [
      r.plan.branchId,
      r.plan.classId,
      r.plan.groupId,
      teachers,
    ])
  if (r.mode === 'week')
    await tx.query(
      'INSERT INTO timetable_plan_weeks(organization_id,plan_id,week_start,revision,changes) VALUES(app.org_id(),$1,$2,$3,$4::jsonb)',
      [r.plan.id, r.weekStart, next, JSON.stringify(r.patches)],
    )
  if (r.mode === 'template')
    await tx.query(
      "UPDATE timetable_plans SET title=$2,starts_on=$3,ends_on=$4,slots=$5::jsonb,status='active',last_preview_hash=$6,last_proposal_hash=$7 WHERE id=$1",
      [
        r.plan.id,
        r.definition.title,
        r.definition.startsOn,
        r.definition.endsOn,
        JSON.stringify(r.definition.slots),
        previewHash,
        r.proposalHash,
      ],
    )
  else
    await tx.query(
      'UPDATE timetable_plans SET last_preview_hash=$2,last_proposal_hash=$3,last_changed_week=$4 WHERE id=$1',
      [r.plan.id, previewHash, r.proposalHash, r.weekStart],
    )
  if (r.replace.length)
    await tx.query(
      "UPDATE timetable_sessions SET status='cancelled',superseded_by_plan_revision=$2 WHERE id=ANY($1::uuid[])",
      [r.replace.map((s) => s.item.id), next],
    )
  for (const s of r.add) {
    const id = (
      await tx.query<{ id: string }>(
        `INSERT INTO timetable_sessions(organization_id,branch_id,target_kind,class_id,group_id,teacher_id,title,starts_at,ends_at,plan_id,plan_slot_id,plan_week_start,plan_generation) VALUES(app.org_id(),$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
        [
          r.plan.branchId,
          r.plan.targetKind,
          r.plan.classId,
          r.plan.groupId,
          s.teacherId,
          s.title,
          s.startsAt,
          s.endsAt,
          r.plan.id,
          s.slotId,
          s.weekStart,
          next,
        ],
      )
    ).rows[0]!.id
    await tx.query("UPDATE timetable_sessions SET status='scheduled' WHERE id=$1", [id])
  }
  for (const x of r.patches)
    await tx.query(
      'UPDATE timetable_sessions SET title=$2,teacher_id=$3,starts_at=$4,ends_at=$5,status=$6 WHERE id=$1',
      [x.id, x.title, x.teacherId, x.startsAt, x.endsAt, x.status],
    )
  return getWeeklyPlan(tx, r.plan.id)
}
