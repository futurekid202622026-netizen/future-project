'use client'
import {
  weeklyCreateSchema,
  weeklyDefinitionSchema,
  weeklyFeedSchema,
  weeklyPlanSchema,
  weeklyPreviewSchema,
  weeklyWeekSchema,
  notificationWeeklyPlanSchema,
  uuidSchema,
  canOperation,
  type WeeklyDefinition,
  type WeeklyPlan,
  type WeeklyPreview,
  type WeeklySlot,
  type WeeklyPatch,
  type TimetableManaged,
} from '@fk/shared'
import {
  Alert,
  Badge,
  Button,
  Card,
  ConfirmDialog,
  Dialog,
  Field,
  Input,
  PageHeader,
  Select,
  buttonClasses,
} from '@fk/ui'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { useBranch } from '@/lib/branch'
import { useMe } from '@/lib/session'
import { errorMessage } from '@/lib/errors'
import { today } from '@/lib/format'
import { QueryState } from './query-state'

const days = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت']
const weekOrder = [6, 0, 1, 2, 3, 4, 5]
const clockIn = (value: string, timezone: string) =>
  new Intl.DateTimeFormat('ar-EG', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: timezone,
  }).format(new Date(value))
const localTime = (value: string) => {
  const d = new Date(value)
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}
type Scope = {
  branchId: string
  targetKind: 'class' | 'group'
  classId: string | null
  groupId: string | null
}
type Prepared = {
  preview: WeeklyPreview
  id: string
  endpoint: 'apply' | 'week-apply'
  body: object
  summary: { title: string; scope: string; period: string }
}

function Preview({
  prepared,
  back,
  done,
}: {
  prepared: Prepared
  back: () => void
  done: () => void
}) {
  const me = useMe()
  const publish = canOperation(me.role, me.permissions, 'timetable.publish')
  const mayCancel = canOperation(me.role, me.permissions, 'timetable.cancel')
  const p = prepared.preview
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    panel.current?.parentElement?.scrollTo({ top: 0 })
  }, [])
  const save = useMutation({
    mutationFn: () =>
      api(`/timetable/plans/${prepared.id}/${prepared.endpoint}`, {
        method: 'POST',
        body: { ...prepared.body, previewHash: p.previewHash },
      }),
    onSuccess: () => {
      toast.success('تم اعتماد الجدول وإشعار المعنيين')
      done()
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  return (
    <div ref={panel} className="grid min-w-0 gap-4" data-weekly-preview>
      <Card className="min-w-0 break-words">
        <h3 className="font-bold">{prepared.summary.title}</h3>
        <p>{prepared.summary.scope}</p>
        <p>{prepared.summary.period}</p>
      </Card>
      <Alert>
        {p.mode === 'week'
          ? 'هذه التعديلات لهذا الأسبوع فقط. سيظل الأسبوع محفوظًا عند تغيير الجدول لاحقًا.'
          : 'تطبّق التغييرات على الحصص القادمة المرتبطة بالجدول، مع الاحتفاظ بالحصص والأسابيع المعدلة بشكل خاص.'}
      </Alert>
      <div className="grid grid-cols-2 gap-3 text-sm">
        <Card>حصص جديدة: {p.newCount}</Card>
        <Card>حصص يستبدل موعدها أو تحذف: {p.replaceCount}</Card>
        <Card>حصص تعدّل في هذا الأسبوع: {p.changedCount}</Card>
        <Card>حصص خاصة محفوظة: {p.preservedExceptions}</Card>
        <Card>أسابيع خاصة محفوظة: {p.preservedWeeks}</Card>
        <Card>مواعيد مضت أو بدأت: {p.skippedPast}</Card>
      </div>
      {p.noOp ? <Alert>لا توجد تغييرات تحتاج للاعتماد.</Alert> : null}
      {p.requiresCancellation && !mayCancel ? (
        <Alert tone="danger">
          هذه التغييرات تزيل حصصًا؛ يلزم صاحب صلاحية إلغاء الحصص لاعتمادها.
        </Alert>
      ) : null}
      {p.issueCount ? (
        <Alert tone="danger">
          <p>يلزم حل {p.issueCount} مشكلة قبل الاعتماد:</p>
          <ul className="mt-2 list-inside list-disc">
            {p.issues.map((x, i) => (
              <li key={i}>
                {x.date}: {x.message}
              </li>
            ))}
          </ul>
        </Alert>
      ) : null}
      <p className="text-sm text-muted">
        توقيت المعاينة: {p.timezone}. يصل ملخص واحد للمعنيين بهذا الجدول.
      </p>
      <ol className="grid gap-2">
        {p.examples.map((x, i) => (
          <li key={i} className="rounded-xl border border-border p-3 text-sm break-words">
            <b>{x.title}</b>
            {x.action === 'cancelled' ? (
              <p className="font-bold text-danger">إلغاء هذه الحصة</p>
            ) : null}
            <p>المدرس: {x.teacherName}</p>
            <p>
              {clockIn(x.startsAt, p.timezone)} — {clockIn(x.endsAt, p.timezone)}
            </p>
          </li>
        ))}
      </ol>
      {p.examples.length === 100 ? (
        <p className="text-sm text-muted">معروض أول 100 موعد؛ الأعداد بالأعلى تشمل الفترة كلها.</p>
      ) : null}
      {save.isError ? (
        <Alert tone="danger">
          {errorMessage(save.error)} أعد المعاينة، ولو تغير الجدول افتحه من جديد.
        </Alert>
      ) : null}
      <Button
        disabled={
          !publish ||
          (p.requiresCancellation && !mayCancel) ||
          !!p.issueCount ||
          p.noOp ||
          save.isError
        }
        loading={save.isPending}
        onClick={() => save.mutate()}
      >
        تأكيد اعتماد الجدول
      </Button>
      <Button variant="outline" disabled={save.isPending} onClick={back}>
        العودة للتعديل والمعاينة
      </Button>
    </div>
  )
}

function SlotEditor({
  slot,
  scope,
  definition,
  change,
  remove,
  number,
}: {
  slot: WeeklySlot
  scope: Scope
  definition: WeeklyDefinition
  change: (s: WeeklySlot) => void
  remove: () => void
  number: number
}) {
  const valid =
    !!scope.branchId &&
    !!(scope.classId || scope.groupId) &&
    !!definition.startsOn &&
    definition.endsOn >= definition.startsOn
  const teachers = useQuery({
    queryKey: ['weekly-teachers', scope, definition.startsOn, definition.endsOn, slot.weekday],
    queryFn: ({ signal }) =>
      api<{ items: { id: string; name: string }[] }>('/timetable/plans/teachers', {
        signal,
        query: {
          branchId: scope.branchId,
          classId: scope.classId,
          groupId: scope.groupId,
          startsOn: definition.startsOn,
          endsOn: definition.endsOn,
          weekday: slot.weekday,
        },
      }),
    enabled: valid,
    retry: false,
    gcTime: 0,
  })
  return (
    <fieldset className="grid min-w-0 gap-3 rounded-xl border border-border p-3" data-weekly-slot>
      <legend className="px-1 font-bold">الحصة {number}</legend>
      <Field label="اسم الحصة" required>
        {(p) => (
          <Input
            {...p}
            required
            maxLength={200}
            value={slot.title}
            onChange={(e) => change({ ...slot, title: e.target.value })}
          />
        )}
      </Field>
      <Field label="مدرس الحصة الأسبوعية" required>
        {(p) => (
          <Select
            {...p}
            required
            value={slot.teacherId}
            disabled={!valid || teachers.isPending || teachers.isError}
            onChange={(e) => change({ ...slot, teacherId: e.target.value })}
          >
            <option value="">اختر المدرس</option>
            {slot.teacherId && !teachers.data?.items.some((t) => t.id === slot.teacherId) ? (
              <option value={slot.teacherId}>المدرس المحفوظ — راجع توفر تكليفه للفترة</option>
            ) : null}
            {teachers.data?.items.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </Select>
        )}
      </Field>
      {teachers.isError ? (
        <Alert tone="danger">
          تعذر تحميل المدرسين.{' '}
          <Button size="sm" variant="outline" onClick={() => void teachers.refetch()}>
            إعادة المحاولة
          </Button>
        </Alert>
      ) : null}
      {valid && teachers.isSuccess && !teachers.data.items.length ? (
        <p className="text-sm text-muted">
          لا يوجد مدرس مكلف بهذا الفصل أو المجموعة طوال أيام الحصة في الفترة المختارة.
        </p>
      ) : null}
      <div className="grid grid-cols-2 gap-3">
        <Field label="من الساعة" required>
          {(p) => (
            <Input
              {...p}
              type="time"
              required
              value={slot.startTime}
              onChange={(e) => change({ ...slot, startTime: e.target.value })}
            />
          )}
        </Field>
        <Field label="إلى الساعة" required>
          {(p) => (
            <Input
              {...p}
              type="time"
              required
              value={slot.endTime}
              onChange={(e) => change({ ...slot, endTime: e.target.value })}
            />
          )}
        </Field>
      </div>
      <Button variant="ghost" size="sm" onClick={remove}>
        حذف الحصة من الجدول
      </Button>
    </fieldset>
  )
}

function DayCopy({ day, copy }: { day: number; copy: (to: number) => void }) {
  const [to, setTo] = useState('')
  return (
    <div className="flex flex-wrap items-end gap-2">
      <Field label={`نسخ حصص ${days[day]} إلى`}>
        {(p) => (
          <Select {...p} value={to} onChange={(e) => setTo(e.target.value)}>
            <option value="">اختر اليوم</option>
            {weekOrder
              .filter((d) => d !== day)
              .map((d) => (
                <option key={d} value={d}>
                  {days[d]}
                </option>
              ))}
          </Select>
        )}
      </Field>
      <Button
        size="sm"
        variant="outline"
        disabled={to === ''}
        onClick={() => {
          copy(Number(to))
          setTo('')
        }}
      >
        نسخ كحصص إضافية
      </Button>
    </div>
  )
}

function PlanEditor({
  initial,
  timezone,
  initialDate,
  done,
  close,
}: {
  initial: WeeklyPlan | null
  timezone: string
  initialDate: string
  done: () => void
  close: () => void
}) {
  const { branches, defaultBranchId } = useBranch(),
    client = useQueryClient()
  const me = useMe()
  const write = canOperation(me.role, me.permissions, 'timetable.write')
  const publish = canOperation(me.role, me.permissions, 'timetable.publish')
  const [plan, setPlan] = useState(initial)
  const [scope, setScope] = useState<Scope>(
    initial ?? {
      branchId: defaultBranchId ?? '',
      targetKind: 'class',
      classId: null,
      groupId: null,
    },
  )
  const [d, setD] = useState<WeeklyDefinition>(
    initial ?? { title: '', startsOn: initialDate, endsOn: initialDate, slots: [] },
  )
  const [prepared, setPrepared] = useState<Prepared | null>(null)
  const [dayOff, setDayOff] = useState<number | null>(null)
  const definition = { title: d.title, startsOn: d.startsOn, endsOn: d.endsOn, slots: d.slots }
  const validation = weeklyDefinitionSchema.safeParse(definition)
  const problems: string[] = []
  if (!scope.branchId) problems.push('اختر الفرع.')
  if (!(scope.classId || scope.groupId))
    problems.push(scope.targetKind === 'class' ? 'اختر الفصل.' : 'اختر المجموعة.')
  if (!validation.success) {
    for (const issue of validation.error.issues) {
      const [field, index, slotField] = issue.path
      if (field === 'slots' && typeof index === 'number') {
        const slot = d.slots[index]!
        const number = d.slots.filter((s, i) => i <= index && s.weekday === slot.weekday).length
        const message =
          slotField === 'title'
            ? 'أدخل اسم الحصة (حتى 200 حرف).'
            : slotField === 'teacherId'
              ? 'اختر مدرس الحصة؛ النسخ ليوم آخر يتطلب اختيار المدرس من جديد.'
              : slotField === 'startTime'
                ? 'حدد ساعة بداية صحيحة.'
                : slotField === 'endTime'
                  ? 'حدد ساعة نهاية صحيحة.'
                  : 'نهاية الحصة يجب أن تكون بعد بدايتها في نفس اليوم.'
        problems.push(`${days[slot.weekday]}، الحصة ${number}: ${message}`)
      } else {
        problems.push(
          field === 'title'
            ? 'أدخل اسم الجدول (حتى 200 حرف).'
            : field === 'startsOn'
              ? 'حدد تاريخ بداية صحيحًا.'
              : field === 'endsOn'
                ? 'حدد تاريخ نهاية صحيحًا.'
                : field === 'slots'
                  ? 'أضف حصة واحدة على الأقل، وبحد أقصى 70 حصة في الأسبوع.'
                  : issue.message,
        )
      }
    }
  }
  const targets = useQuery({
    queryKey: ['weekly-targets', scope.branchId, scope.targetKind],
    queryFn: ({ signal }) =>
      api<{ items: { id: string; name: string }[] }>('/timetable/manage/targets', {
        signal,
        query: { branchId: scope.branchId, kind: scope.targetKind },
      }),
    enabled: !!scope.branchId,
    retry: false,
    gcTime: 0,
  })
  const review = useMutation({
    mutationFn: async () => {
      const definition = weeklyDefinitionSchema.parse({
        title: d.title,
        startsOn: d.startsOn,
        endsOn: d.endsOn,
        slots: d.slots,
      })
      let saved = plan
      if (!saved)
        saved = weeklyPlanSchema.parse(
          await api('/timetable/plans', {
            method: 'POST',
            body: weeklyCreateSchema.parse({ ...scope, ...definition }),
          }),
        )
      else if (saved.status === 'draft' && write)
        saved = weeklyPlanSchema.parse(
          await api(`/timetable/plans/${saved.id}`, {
            method: 'PUT',
            body: { expectedRevision: saved.revision, definition },
          }),
        )
      setPlan(saved)
      void client.invalidateQueries({ queryKey: ['weekly-plans'] })
      if (!publish) return null
      const body = { expectedRevision: saved.revision, definition }
      return {
        id: saved.id,
        endpoint: 'apply' as const,
        body,
        summary: {
          title: definition.title,
          scope: `${saved.branchName} · ${saved.targetName}`,
          period: `${definition.startsOn} — ${definition.endsOn}`,
        },
        preview: weeklyPreviewSchema.parse(
          await api(`/timetable/plans/${saved.id}/preview`, { method: 'POST', body }),
        ),
      }
    },
    onSuccess: (result) => {
      if (result) setPrepared(result)
      else {
        toast.success('تم حفظ المسودة؛ يستطيع صاحب صلاحية الاعتماد مراجعتها ونشرها.')
        done()
      }
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const changeScope = (v: Scope) => {
    setScope(v)
    setD({ ...d, slots: d.slots.map((s) => ({ ...s, teacherId: '' })) })
  }
  const updateSlot = (s: WeeklySlot) =>
    setD({ ...d, slots: d.slots.map((x) => (x.id === s.id ? s : x)) })
  const addSlot = (day: number) => {
    if (d.slots.length >= 70) {
      toast.error('الحد الأقصى 70 حصة في الأسبوع')
      return
    }
    const previous = d.slots
      .filter((s) => s.weekday === day && s.endTime)
      .sort((a, b) => a.endTime.localeCompare(b.endTime))
      .at(-1)
    const startTime = previous?.endTime ?? '09:00'
    const minutes = Number(startTime.slice(0, 2)) * 60 + Number(startTime.slice(3))
    const end = Math.min(minutes + 60, 1439)
    const available = minutes < 1439
    setD({
      ...d,
      slots: [
        ...d.slots,
        {
          id: crypto.randomUUID(),
          weekday: day,
          title: '',
          teacherId: '',
          startTime: available ? startTime : '',
          endTime: available
            ? `${String(Math.floor(end / 60)).padStart(2, '0')}:${String(end % 60).padStart(2, '0')}`
            : '',
        },
      ],
    })
  }
  return (
    <Dialog
      open
      wide
      onOpenChange={(o) => {
        if (!o && !review.isPending) close()
      }}
      title={
        prepared
          ? 'مراجعة الجدول الأسبوعي'
          : plan?.status === 'active'
            ? 'تعديل الجدول للمواعيد القادمة'
            : plan
              ? write
                ? 'تعديل مسودة الجدول'
                : 'مراجعة مسودة الجدول'
              : 'جدول أسبوعي جديد'
      }
      description={`تكرار أسبوعي بين تاريخين بتوقيت ${plan?.timezone ?? timezone}. لكل حصة مدرس وموعد.`}
    >
      {prepared ? (
        <Preview prepared={prepared} back={() => setPrepared(null)} done={done} />
      ) : (
        <form
          className="grid min-w-0 gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            review.mutate()
          }}
        >
          <fieldset disabled={!write} className="grid min-w-0 gap-4">
            {!publish ? (
              <Alert>يمكنك حفظ المسودة للمراجعة؛ نشر الحصص يحتاج صاحب صلاحية الاعتماد.</Alert>
            ) : !write ? (
              <Alert>
                أنت تراجع النسخة المحفوظة لاعتمادها. تغيير محتواها يحتاج صلاحية إعداد وتعديل
                الجداول.
              </Alert>
            ) : null}
            <Field label="اسم الجدول" required>
              {(p) => (
                <Input
                  {...p}
                  required
                  maxLength={200}
                  value={d.title}
                  onChange={(e) => setD({ ...d, title: e.target.value })}
                />
              )}
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="الفرع" required>
                {(p) => (
                  <Select
                    {...p}
                    required
                    disabled={!!plan}
                    value={scope.branchId}
                    onChange={(e) =>
                      changeScope({
                        ...scope,
                        branchId: e.target.value,
                        classId: null,
                        groupId: null,
                      })
                    }
                  >
                    <option value="">اختر الفرع</option>
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field label="نوع الجدول">
                {(p) => (
                  <Select
                    {...p}
                    disabled={!!plan}
                    value={scope.targetKind}
                    onChange={(e) =>
                      changeScope({
                        ...scope,
                        targetKind: e.target.value as 'class' | 'group',
                        classId: null,
                        groupId: null,
                      })
                    }
                  >
                    <option value="class">فصل حضانة</option>
                    <option value="group">مجموعة خدمة</option>
                  </Select>
                )}
              </Field>
            </div>
            <Field label={scope.targetKind === 'class' ? 'الفصل' : 'المجموعة'} required>
              {(p) => (
                <Select
                  {...p}
                  required
                  disabled={!!plan || !scope.branchId || targets.isPending || targets.isError}
                  value={scope.classId ?? scope.groupId ?? ''}
                  onChange={(e) =>
                    changeScope({
                      ...scope,
                      classId: scope.targetKind === 'class' ? e.target.value : null,
                      groupId: scope.targetKind === 'group' ? e.target.value : null,
                    })
                  }
                >
                  <option value="">
                    اختر {scope.targetKind === 'class' ? 'الفصل' : 'المجموعة'}
                  </option>
                  {plan &&
                  !targets.data?.items.some((t) => t.id === (scope.classId ?? scope.groupId)) ? (
                    <option value={scope.classId ?? scope.groupId ?? ''}>{plan.targetName}</option>
                  ) : null}
                  {targets.data?.items.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            {targets.isError ? (
              <Alert tone="danger">
                تعذر تحميل الفصول أو المجموعات.{' '}
                <Button size="sm" variant="outline" onClick={() => void targets.refetch()}>
                  إعادة المحاولة
                </Button>
              </Alert>
            ) : null}
            <div className="grid grid-cols-2 gap-3">
              <Field label="بداية التكرار" required>
                {(p) => (
                  <Input
                    {...p}
                    type="date"
                    required
                    value={d.startsOn}
                    onChange={(e) => setD({ ...d, startsOn: e.target.value })}
                  />
                )}
              </Field>
              <Field label="نهاية التكرار (شاملة)" required>
                {(p) => (
                  <Input
                    {...p}
                    type="date"
                    required
                    min={d.startsOn}
                    value={d.endsOn}
                    onChange={(e) => setD({ ...d, endsOn: e.target.value })}
                  />
                )}
              </Field>
            </div>
            <p className="text-sm text-muted">
              يمكنك إضافة عدة حصص في كل يوم؛ لكل حصة اسم ومدرس ووقت مستقل. ستتكرر حصص اليوم كلها في
              الفترة المختارة، وتظهر في جدول أسبوعي. النسخ يضيف حصصًا لليوم الآخر ويتطلب اختيار
              المدرس من جديد. اليوم بلا حصص إجازة في هذا الجدول فقط، وليس إغلاقًا للفرع أو إلغاءً
              للحصص ذات التعديل الخاص.
            </p>
            {weekOrder.map((day) => (
              <section
                key={day}
                className="grid min-w-0 gap-3 rounded-xl border border-border p-3"
                aria-label={`حصص ${days[day]}`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-bold">{days[day]}</h3>
                  <Badge>عدد الحصص: {d.slots.filter((s) => s.weekday === day).length}</Badge>
                </div>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-primary"
                    checked={!d.slots.some((s) => s.weekday === day)}
                    onChange={(e) => {
                      if (e.target.checked) setDayOff(day)
                      else addSlot(day)
                    }}
                  />
                  {`إجازة ${days[day]} في هذا الجدول (بلا حصص)`}
                </label>
                {d.slots
                  .filter((s) => s.weekday === day)
                  .map((s, index) => (
                    <SlotEditor
                      key={s.id}
                      slot={s}
                      number={index + 1}
                      scope={scope}
                      definition={d}
                      change={updateSlot}
                      remove={() => setD({ ...d, slots: d.slots.filter((x) => x.id !== s.id) })}
                    />
                  ))}
                <Button
                  size="sm"
                  variant="outline"
                  disabled={d.slots.length >= 70}
                  onClick={() => addSlot(day)}
                >
                  {d.slots.some((s) => s.weekday === day)
                    ? `إضافة حصة أخرى في ${days[day]}`
                    : `إضافة حصة ${days[day]}`}
                </Button>
                {d.slots.some((s) => s.weekday === day) ? (
                  <DayCopy
                    day={day}
                    copy={(to) => {
                      const slots = d.slots
                        .filter((s) => s.weekday === day)
                        .map((s) => ({ ...s, id: crypto.randomUUID(), weekday: to, teacherId: '' }))
                      if (d.slots.length + slots.length > 70) {
                        toast.error('الحد الأقصى 70 حصة في الأسبوع')
                        return
                      }
                      setD({ ...d, slots: [...d.slots, ...slots] })
                    }}
                  />
                ) : null}
              </section>
            ))}
            {review.isError ? <Alert tone="danger">{errorMessage(review.error)}</Alert> : null}
          </fieldset>
          {problems.length ? (
            <div
              id="weekly-validation"
              className="rounded-xl border border-border p-3 text-sm"
              aria-label="البيانات المطلوبة للمعاينة"
            >
              <p className="font-semibold">لإتاحة المعاينة، أكمل الآتي:</p>
              <ul className="mt-2 list-inside list-disc">
                {problems.map((message, i) => (
                  <li key={i}>{message}</li>
                ))}
              </ul>
            </div>
          ) : null}
          <Button
            type="submit"
            aria-describedby={problems.length ? 'weekly-validation' : undefined}
            loading={review.isPending}
            disabled={problems.length > 0}
          >
            {publish ? 'معاينة الحصص قبل الاعتماد' : 'حفظ المسودة للمراجعة'}
          </Button>
          {plan?.status === 'draft' ? (
            <p className="text-sm text-muted">
              المسودة محفوظة؛ الحصص لا تظهر للموظفين والأهل إلا بعد الاعتماد.
            </p>
          ) : null}
        </form>
      )}
      <ConfirmDialog
        open={dayOff !== null}
        onOpenChange={(open) => {
          if (!open) setDayOff(null)
        }}
        title={dayOff !== null ? `تحويل ${days[dayOff]} ليوم إجازة؟` : 'تحويل اليوم لإجازة؟'}
        description="ستُزال حصص هذا اليوم من التكرار الأسبوعي. لن تتغير الحصص المحفوظة قبل المعاينة والاعتماد، وتظل الحصص والأسابيع المعدلة بشكل خاص محفوظة."
        confirmLabel="إزالة حصص اليوم من التكرار"
        danger
        onConfirm={() => {
          setD({ ...d, slots: d.slots.filter((s) => s.weekday !== dayOff) })
          setDayOff(null)
        }}
      />
    </Dialog>
  )
}

function WeekRow({
  item,
  patch,
  change,
}: {
  item: TimetableManaged
  patch: WeeklyPatch
  change: (p: WeeklyPatch) => void
}) {
  const [openedAt] = useState(() => Date.now())
  const editable = item.status === 'scheduled' && new Date(item.startsAt).getTime() > openedAt
  const teachers = useQuery({
    queryKey: ['week-row-teachers', item.id, patch.startsAt, patch.endsAt],
    queryFn: ({ signal }) =>
      api<{ items: { id: string; name: string }[] }>('/timetable/manage/teachers', {
        signal,
        query: {
          branchId: item.branchId,
          classId: item.classId,
          groupId: item.groupId,
          startsAt: patch.startsAt,
          endsAt: patch.endsAt,
        },
      }),
    enabled: editable,
    retry: false,
    gcTime: 0,
  })
  const cancelled = patch.status === 'cancelled'
  return (
    <fieldset
      disabled={!editable}
      className="grid min-w-0 gap-3 rounded-xl border border-border p-3"
      data-weekly-occurrence={item.id}
    >
      <legend className="px-1 text-sm font-bold">
        {item.title} — {new Date(item.startsAt).toLocaleDateString('ar-EG')}
      </legend>
      {item.planException ? <Badge>حصة معدلة بشكل خاص</Badge> : null}
      {!editable ? (
        <p className="text-sm text-muted">
          {item.status === 'cancelled' ? 'حصة ملغاة' : 'الحصة بدأت أو مضت؛ لا يمكن تعديلها'}
        </p>
      ) : null}
      <Field label="حالة الحصة">
        {(p) => (
          <Select
            {...p}
            value={patch.status}
            onChange={(e) => change({ ...patch, status: e.target.value as WeeklyPatch['status'] })}
          >
            <option value="scheduled">تقام كالمعتاد</option>
            <option value="cancelled">إلغاء هذه الحصة فقط</option>
          </Select>
        )}
      </Field>
      <Field label="عنوان الحصة">
        {(p) => (
          <Input
            {...p}
            required
            maxLength={200}
            disabled={cancelled}
            value={patch.title}
            onChange={(e) => change({ ...patch, title: e.target.value })}
          />
        )}
      </Field>
      <Field label="مدرس هذه الحصة">
        {(p) => (
          <Select
            {...p}
            required
            disabled={cancelled || teachers.isPending || teachers.isError}
            value={patch.teacherId}
            onChange={(e) => change({ ...patch, teacherId: e.target.value })}
          >
            {!teachers.data?.items.some((t) => t.id === patch.teacherId) ? (
              <option value={patch.teacherId}>{item.teacherName ?? 'المدرس المحفوظ'}</option>
            ) : null}
            {teachers.data?.items.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </Select>
        )}
      </Field>
      {editable && teachers.isError ? (
        <Alert tone="danger">
          تعذر تحميل المدرسين.{' '}
          <Button size="sm" variant="outline" onClick={() => void teachers.refetch()}>
            إعادة المحاولة
          </Button>
        </Alert>
      ) : null}
      <Field label="بداية الحصة بتوقيت جهازك">
        {(p) => (
          <Input
            {...p}
            type="datetime-local"
            required
            disabled={cancelled}
            value={localTime(patch.startsAt)}
            onChange={(e) => {
              if (e.target.value)
                change({ ...patch, startsAt: new Date(e.target.value).toISOString() })
            }}
          />
        )}
      </Field>
      <Field label="نهاية الحصة بتوقيت جهازك">
        {(p) => (
          <Input
            {...p}
            type="datetime-local"
            required
            disabled={cancelled}
            value={localTime(patch.endsAt)}
            onChange={(e) => {
              if (e.target.value)
                change({ ...patch, endsAt: new Date(e.target.value).toISOString() })
            }}
          />
        )}
      </Field>
    </fieldset>
  )
}
const patchOf = (s: TimetableManaged): WeeklyPatch => ({
  id: s.id,
  expectedRevision: s.revision,
  title: s.title,
  teacherId: s.teacherId,
  startsAt: s.startsAt,
  endsAt: s.endsAt,
  status: s.status === 'cancelled' ? 'cancelled' : 'scheduled',
})

function WeekEditor({
  plan,
  done,
  close,
}: {
  plan: WeeklyPlan
  done: () => void
  close: () => void
}) {
  const [date, setDate] = useState(plan.startsOn > today() ? plan.startsOn : today()),
    [changes, setChanges] = useState<Record<string, WeeklyPatch>>({}),
    [prepared, setPrepared] = useState<Prepared | null>(null)
  const query = useQuery({
    queryKey: ['weekly-week', plan.id, date],
    queryFn: async ({ signal }) =>
      weeklyWeekSchema.parse(
        await api(`/timetable/plans/${plan.id}/week`, { signal, query: { date } }),
      ),
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })
  const review = useMutation({
    mutationFn: async () => {
      const data = query.data!
      const patches = data.items.flatMap((s) => {
        const p = changes[s.id]
        if (!p || JSON.stringify(p) === JSON.stringify(patchOf(s))) return []
        return [p.status === 'cancelled' ? { ...patchOf(s), status: 'cancelled' as const } : p]
      })
      if (!patches.length) throw new Error('عدّل حصة واحدة على الأقل قبل المعاينة')
      const body = {
        expectedRevision: data.plan.revision,
        weekStart: data.weekStart,
        changes: patches,
      }
      return {
        id: plan.id,
        endpoint: 'week-apply' as const,
        body,
        summary: {
          title: plan.title,
          scope: `${plan.branchName} · ${plan.targetName}`,
          period: `الأسبوع الذي يبدأ ${data.weekStart}`,
        },
        preview: weeklyPreviewSchema.parse(
          await api(`/timetable/plans/${plan.id}/week-preview`, { method: 'POST', body }),
        ),
      }
    },
    onSuccess: setPrepared,
    onError: (e) => toast.error(errorMessage(e)),
  })
  return (
    <Dialog
      open
      wide
      title={prepared ? 'مراجعة تعديلات الأسبوع' : 'تعديل أسبوع محدد'}
      description={`${plan.title} · ${plan.targetName}`}
      onOpenChange={(o) => {
        if (!o && !review.isPending) close()
      }}
    >
      {prepared ? (
        <Preview prepared={prepared} back={() => setPrepared(null)} done={done} />
      ) : (
        <div className="grid min-w-0 gap-4">
          <Alert>
            اختر أي يوم داخل الأسبوع المطلوب؛ الأسبوع من السبت للجمعة. يمكنك تغيير المدرس أو الموعد
            أو إلغاء حصة. بعد الاعتماد يظل هذا الأسبوع محفوظًا عند تعديل الجدول.
          </Alert>
          <Field label="يوم داخل الأسبوع المطلوب">
            {(p) => (
              <Input
                {...p}
                type="date"
                value={date}
                onChange={(e) => {
                  if (e.target.value) {
                    setDate(e.target.value)
                    setChanges({})
                  }
                }}
              />
            )}
          </Field>
          <QueryState query={query}>
            {(data) => (
              <form
                className="grid min-w-0 gap-4"
                onSubmit={(e) => {
                  e.preventDefault()
                  review.mutate()
                }}
              >
                <p className="font-bold">الأسبوع الذي يبدأ {data.weekStart}</p>
                {data.protected ? <Badge>أسبوع له تعديلات خاصة</Badge> : null}
                <p className="text-sm text-muted">
                  مواعيد حقول التعديل بتوقيت جهازك. المعاينة النهائية بتوقيت {plan.timezone}.
                </p>
                {!data.items.length ? (
                  <Card>لا توجد حصص لهذا الجدول في الأسبوع المختار.</Card>
                ) : null}
                {data.items.map((s) => (
                  <WeekRow
                    key={s.id}
                    item={s}
                    patch={changes[s.id] ?? patchOf(s)}
                    change={(p) => setChanges({ ...changes, [s.id]: p })}
                  />
                ))}
                {review.isError ? <Alert tone="danger">{errorMessage(review.error)}</Alert> : null}
                <Button
                  type="submit"
                  loading={review.isPending}
                  disabled={!Object.keys(changes).length}
                >
                  معاينة تعديلات هذا الأسبوع
                </Button>
              </form>
            )}
          </QueryState>
        </div>
      )}
    </Dialog>
  )
}

export function WeeklyTimetablePlans() {
  const me = useMe()
  return canOperation(me.role, me.permissions, 'timetable.read') ? (
    <PlansContent />
  ) : (
    <Alert tone="danger">ليس لديك صلاحية عرض الجداول الأسبوعية.</Alert>
  )
}
function PlansContent() {
  const { branchId } = useBranch()
  return <PlansList key={branchId ?? 'all'} branchId={branchId} />
}
function PlansList({ branchId }: { branchId: string | null }) {
  const me = useMe()
  const write = canOperation(me.role, me.permissions, 'timetable.write'),
    publish = canOperation(me.role, me.permissions, 'timetable.publish')
  const client = useQueryClient(),
    [cursor, setCursor] = useState<string | null>(null),
    [editor, setEditor] = useState<WeeklyPlan | 'new' | null>(null),
    [week, setWeek] = useState<WeeklyPlan | null>(null)
  const query = useQuery({
    queryKey: ['weekly-plans', me.id, me.role, me.permissions, branchId, cursor],
    queryFn: async ({ signal }) =>
      weeklyFeedSchema.parse(
        await api('/timetable/plans', { signal, query: { branchId, cursor } }),
      ),
    retry: false,
    gcTime: 0,
    refetchInterval: 5000,
  })
  const meta = useQuery({
    queryKey: ['weekly-plan-meta'],
    queryFn: ({ signal }) =>
      api<{ timezone: string; today: string }>('/timetable/plans/meta', { signal }),
    retry: false,
    gcTime: 0,
  })
  const done = () => {
    setEditor(null)
    setWeek(null)
    void client.invalidateQueries({ queryKey: ['weekly-plans'] })
    void client.invalidateQueries({ queryKey: ['timetable'] })
    void client.invalidateQueries({ queryKey: ['notification-inbox'] })
  }
  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        title="الجداول الأسبوعية"
        description="أدخل الأسبوع مرة واحدة وحدد فترة تكراره. عدّل الجدول أو أسبوعًا بعينه أو حصة واحدة حسب الحاجة."
        actions={
          write ? (
            <Button disabled={!meta.data || meta.isError} onClick={() => setEditor('new')}>
              جدول أسبوعي جديد
            </Button>
          ) : undefined
        }
      />
      <Link href="/app/timetable" className={buttonClasses('outline')}>
        عرض جدول الحصص
      </Link>
      {meta.isError ? (
        <Alert tone="danger">
          تعذر تحميل توقيت المؤسسة.{' '}
          <Button size="sm" variant="outline" onClick={() => void meta.refetch()}>
            إعادة المحاولة
          </Button>
        </Alert>
      ) : null}
      <div className="mt-4">
        <QueryState query={query}>
          {(data) => (
            <>
              {!data.items.length ? (
                <Card>لا توجد جداول أسبوعية في هذا الفرع. ابدأ بإضافة جدول للفصل أو المجموعة.</Card>
              ) : null}
              <div className="grid gap-3 md:grid-cols-2">
                {data.items.map((p) => (
                  <Card key={p.id} className="min-w-0 break-words" data-weekly-plan={p.id}>
                    <Badge>{p.status === 'active' ? 'معتمد' : 'مسودة'}</Badge>
                    <h2 className="mt-2 text-lg font-bold">{p.title}</h2>
                    <p className="text-sm text-muted">
                      {p.branchName} · {p.targetName}
                    </p>
                    <p className="mt-2">
                      {p.startsOn} — {p.endsOn}
                    </p>
                    <p className="text-sm text-muted">
                      {p.slots.length} حصص أسبوعيًا · {p.futureCount} حصة قادمة
                    </p>
                    {p.exceptionCount || p.protectedWeekCount ? (
                      <p className="mt-2 text-sm">
                        {p.exceptionCount} حصة خاصة · {p.protectedWeekCount} أسبوع خاص
                      </p>
                    ) : null}
                    <div className="mt-3 flex flex-wrap gap-2">
                      {(p.status === 'draft' ? write || publish : write && publish) ? (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={query.isFetching}
                          onClick={() => setEditor(p)}
                        >
                          {p.status === 'active'
                            ? 'تعديل الجدول للمواعيد القادمة'
                            : publish
                              ? 'مراجعة المسودة واعتمادها'
                              : 'تعديل المسودة'}
                        </Button>
                      ) : null}
                      {p.status === 'active' && write && publish ? (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={query.isFetching}
                          onClick={() => setWeek(p)}
                        >
                          تعديل أسبوع محدد
                        </Button>
                      ) : null}
                      {p.status === 'active' ? (
                        <Link
                          className={buttonClasses('ghost', 'sm')}
                          href={`/app/timetable?planId=${p.id}&weekOf=${p.startsOn}`}
                        >
                          عرض حصص الجدول
                        </Link>
                      ) : null}
                    </div>
                  </Card>
                ))}
              </div>
              <div className="mt-4 flex gap-2">
                {cursor ? (
                  <Button variant="outline" onClick={() => setCursor(null)}>
                    العودة لأول الجداول
                  </Button>
                ) : null}
                {data.nextCursor ? (
                  <Button variant="outline" onClick={() => setCursor(data.nextCursor)}>
                    الجداول التالية
                  </Button>
                ) : null}
              </div>
            </>
          )}
        </QueryState>
      </div>
      {editor &&
      meta.data &&
      !query.isError &&
      !query.isPaused &&
      (editor === 'new' || query.data?.items.some((p) => p.id === editor.id)) ? (
        <PlanEditor
          initial={editor === 'new' ? null : editor}
          timezone={meta.data.timezone}
          initialDate={meta.data.today}
          close={() => setEditor(null)}
          done={done}
        />
      ) : null}
      {week &&
      !query.isError &&
      !query.isPaused &&
      query.data?.items.some((p) => p.id === week.id) ? (
        <WeekEditor plan={week} close={() => setWeek(null)} done={done} />
      ) : null}
    </div>
  )
}

export function NotificationWeeklyPlanView({ notificationId }: { notificationId: string }) {
  const me = useMe(),
    root = me.role === 'parent' ? '/portal' : '/app'
  const query = useQuery({
    queryKey: ['notification-weekly-plan', me.id, me.role, notificationId],
    queryFn: async ({ signal }) =>
      notificationWeeklyPlanSchema.parse(
        await api(`/notifications/${uuidSchema.parse(notificationId)}/weekly-plan`, { signal }),
      ),
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchInterval: 5000,
    refetchOnWindowFocus: 'always',
    refetchOnReconnect: 'always',
  })
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title="ملخص الجدول الأسبوعي" />
      <Link className={buttonClasses('outline')} href={`${root}/notifications`}>
        العودة للإشعارات
      </Link>
      <div className="mt-4">
        <QueryState query={query}>
          {(d) => (
            <Card className="grid gap-3 break-words" data-notification-weekly-plan>
              <h2 className="text-xl font-bold">{d.title}</h2>
              <p className="text-sm text-muted">
                {d.branchName} · {d.targetName}
              </p>
              <p>
                الفترة المتاحة لك: {d.availableFrom} — {d.availableUntil}
              </p>
              <p>حصص متاحة: {d.sessionCount}</p>
              {d.removedCount ? (
                <Alert>
                  تم استبدال أو حذف {d.removedCount} موعد من الجدول. راجع الجدول الحالي قبل الحضور.
                </Alert>
              ) : null}
              <p className="text-sm text-muted">
                تكرار الجدول بتوقيت {d.timezone}. افتح الجدول للاطلاع على المدرس وموعد كل حصة.
              </p>
              <Link
                className={buttonClasses('primary')}
                href={`${root}/timetable?planId=${d.planId}&weekOf=${d.weekOf}`}
              >
                فتح حصص هذا الجدول
              </Link>
            </Card>
          )}
        </QueryState>
      </div>
    </div>
  )
}
