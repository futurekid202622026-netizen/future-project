'use client'
import {
  timetableDraftSchema,
  timetableFeedSchema,
  timetableManagedFeedSchema,
  timetableManagedSchema,
  notificationSessionSchema,
  uuidSchema,
  canOperation,
  type TimetableDraft,
  type TimetableManaged,
  type TimetablePublic,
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
import { useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { useBranch } from '@/lib/branch'
import { useMe } from '@/lib/session'
import { errorMessage } from '@/lib/errors'
import { formatDateTime, today } from '@/lib/format'
import { QueryState } from './query-state'
import { TimetableGrid } from './timetable-grid'
const statusLabel = { draft: 'مسودة', scheduled: 'معتمدة', cancelled: 'ملغاة' }
const localTime = (value: string) => {
  const d = new Date(value)
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}
const saturdayOf = (value: string) => {
  const date = new Date(value + 'T00:00:00Z')
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 1) % 7))
  return date.toISOString().slice(0, 10)
}
// Public feeds deliberately expose names, not raw class/group identifiers.
const targetKey = (item: TimetablePublic | TimetableManaged) =>
  JSON.stringify([item.branchName, item.targetKind, item.targetName])
function Details({ item }: { item: TimetablePublic | TimetableManaged }) {
  return (
    <div className="grid min-w-0 gap-2 break-words [overflow-wrap:anywhere] [&>*]:min-w-0">
      <Badge>{statusLabel[item.status]}</Badge>
      <h2 className="text-lg font-bold">{item.title}</h2>
      <p className="text-sm text-muted">
        {item.branchName} · {item.targetName}
      </p>
      <p>المدرس: {item.teacherName ?? 'تراجع الإدارة تكليف المدرس'}</p>
      <p className="font-semibold">البداية: {formatDateTime(item.startsAt)}</p>
      <p>النهاية: {formatDateTime(item.endsAt)}</p>
      {item.previousStartsAt ? (
        <p className="text-sm text-muted">
          الموعد السابق: {formatDateTime(item.previousStartsAt)} —{' '}
          {formatDateTime(item.previousEndsAt)}
        </p>
      ) : null}
      {item.status === 'cancelled' ? (
        <Alert tone="danger">الحصة ملغاة. لا تعتمد هذا الموعد للحضور.</Alert>
      ) : null}
    </div>
  )
}
export function Timetable() {
  const me = useMe()
  return me.role === 'parent' ? (
    <TimetableContent branchId={null} />
  ) : canOperation(me.role, me.permissions, 'timetable.read') ? (
    <StaffTimetable />
  ) : (
    <Alert tone="danger">ليس لديك صلاحية عرض الجداول.</Alert>
  )
}
function StaffTimetable() {
  const { branchId } = useBranch()
  return <TimetableContent key={branchId ?? 'all'} branchId={branchId} />
}
function TimetableContent({ branchId }: { branchId: string | null }) {
  const params = useSearchParams()
  const planId = uuidSchema.safeParse(params.get('planId')).data ?? null
  const requestedWeek = params.get('weekOf')
  const me = useMe(),
    admin = canOperation(me.role, me.permissions, 'timetable.read'),
    write = canOperation(me.role, me.permissions, 'timetable.write'),
    publish = canOperation(me.role, me.permissions, 'timetable.publish'),
    mayCancel = canOperation(me.role, me.permissions, 'timetable.cancel'),
    client = useQueryClient()
  const [weekOf, setWeekOf] = useState(
      requestedWeek &&
        /^\d{4}-\d{2}-\d{2}$/.test(requestedWeek) &&
        Number.isFinite(Date.parse(requestedWeek))
        ? saturdayOf(requestedWeek)
        : saturdayOf(today()),
    ),
    [editor, setEditor] = useState<TimetableManaged | 'new' | null>(null),
    [review, setReview] = useState<TimetableManaged | null>(null),
    [cancel, setCancel] = useState<TimetableManaged | null>(null),
    [history, setHistory] = useState<TimetableManaged | null>(null),
    [detailId, setDetailId] = useState<string | null>(null),
    [target, setTarget] = useState('')
  const query = useQuery({
    queryKey: ['timetable', me.id, me.role, weekOf, branchId, planId],
    queryFn: async ({ signal }) =>
      admin
        ? timetableManagedFeedSchema.parse(
            await api('/timetable/manage', { signal, query: { weekOf, branchId, planId } }),
          )
        : timetableFeedSchema.parse(
            await api('/timetable', { signal, query: { weekOf, branchId, planId } }),
          ),
    gcTime: 0,
    staleTime: 0,
    retry: false,
    refetchInterval: 5000,
    refetchOnWindowFocus: 'always',
    refetchOnReconnect: 'always',
  })
  const refresh = () => {
    void client.invalidateQueries({ queryKey: ['timetable'] })
    void client.invalidateQueries({ queryKey: ['notification-inbox'] })
  }
  // Derive the detail from the latest authorized feed; never retain a detached record after access loss.
  const detail =
    !query.isError && !query.isPaused
      ? query.data?.items.find(
          (item) => item.id === detailId && (!target || targetKey(item) === target),
        )
      : undefined
  const targets = new Map(
    (!query.isError && !query.isPaused ? (query.data?.items ?? []) : []).map((item) => [
      targetKey(item),
      `${item.branchName} · ${item.targetKind === 'class' ? 'فصل' : 'مجموعة'} ${item.targetName}`,
    ]),
  )
  const feedAvailable = !!query.data && !query.isError && !query.isPaused
  const transition = useMutation({
    mutationFn: ({ item, action }: { item: TimetableManaged; action: 'publish' | 'cancel' }) =>
      api(`/timetable/manage/${item.id}/${action}`, {
        method: 'POST',
        body: { expectedRevision: item.revision },
      }),
    onSuccess: () => {
      setReview(null)
      setCancel(null)
      refresh()
      toast.success('تم تحديث الحصة')
    },
    onError: (e) => {
      toast.error(errorMessage(e))
      refresh()
      setReview(null)
      setCancel(null)
    },
  })
  const historyQuery = useQuery({
    queryKey: ['timetable-history', history?.id],
    queryFn: ({ signal }) =>
      api<{
        items: {
          revision: string
          beforeState: { starts_at: string; ends_at: string; title: string; status: string } | null
          afterState: { starts_at: string; ends_at: string; title: string; status: string }
          createdAt: string
        }[]
      }>(`/timetable/manage/${history!.id}/history`, { signal }),
    enabled: admin && !!history,
    retry: false,
    gcTime: 0,
  })
  return (
    <div className="mx-auto min-w-0 max-w-full">
      <PageHeader
        title="جدول الحصص"
        description="الأسبوع من السبت للجمعة. اضغط على الحصة لعرض التفاصيل."
        actions={
          admin ? (
            <div className="flex flex-wrap gap-2">
              <Link className={buttonClasses('outline')} href="/app/timetable/plans">
                الجداول الأسبوعية
              </Link>
              {write ? <Button onClick={() => setEditor('new')}>حصة جديدة</Button> : null}
            </div>
          ) : undefined
        }
      />
      {planId ? (
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <Badge>حصص الجدول المحدد فقط</Badge>
          <Link
            className={buttonClasses('ghost', 'sm')}
            href={me.role === 'parent' ? '/portal/timetable' : '/app/timetable'}
          >
            عرض كل الحصص
          </Link>
        </div>
      ) : null}
      <div className="mb-4 flex flex-wrap items-end gap-2">
        <div className="w-full sm:w-72">
          <Field label="الفصل أو المجموعة">
            {(p) => (
              <Select
                {...p}
                value={feedAvailable ? target : ''}
                disabled={!feedAvailable}
                onChange={(e) => {
                  setTarget(e.target.value)
                  setDetailId(null)
                }}
              >
                <option value="">كل الفصول والمجموعات المتاحة</option>
                {feedAvailable && target && !targets.has(target) ? (
                  <option value={target}>الاختيار السابق — لا حصص متاحة في هذا الأسبوع</option>
                ) : null}
                {[...targets].map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>
        <div className="max-w-xs">
          <Field label="الأسبوع الذي يبدأ يوم السبت">
            {(p) => (
              <Input
                {...p}
                type="date"
                required
                value={weekOf}
                onChange={(e) => {
                  if (e.target.value) {
                    setWeekOf(saturdayOf(e.target.value))
                    setDetailId(null)
                  }
                }}
              />
            )}
          </Field>
        </div>
        <Button
          variant="outline"
          onClick={() =>
            setWeekOf(
              new Date(Date.parse(weekOf + 'T00:00:00Z') - 7 * 86400000).toISOString().slice(0, 10),
            )
          }
        >
          الأسبوع السابق
        </Button>
        <Button
          variant="outline"
          onClick={() =>
            setWeekOf(
              new Date(Date.parse(weekOf + 'T00:00:00Z') + 7 * 86400000).toISOString().slice(0, 10),
            )
          }
        >
          الأسبوع التالي
        </Button>
        <Button
          variant="outline"
          onClick={() => {
            setWeekOf(saturdayOf(today()))
            setDetailId(null)
          }}
        >
          الأسبوع الحالي
        </Button>
      </div>
      <QueryState query={query}>
        {(data) => (
          <>
            {target ? (
              <p className="mb-3 text-sm font-semibold">
                {targets.get(target) ?? 'لا حصص متاحة للاختيار السابق في هذا الأسبوع'}
              </p>
            ) : null}
            <TimetableGrid<TimetablePublic | TimetableManaged>
              weekOf={data.weekOf}
              items={data.items.filter((item) => !target || targetKey(item) === target)}
              renderItem={(item) => (
                <button
                  type="button"
                  data-timetable-session={item.id}
                  aria-label={`تفاصيل الحصة: ${item.title}${item.status !== 'scheduled' ? ` — ${statusLabel[item.status]}` : ''}`}
                  onClick={() => setDetailId(item.id)}
                  className={`grid min-h-16 w-full min-w-0 gap-1 rounded-lg border bg-surface px-3 py-2 text-start transition-colors hover:border-primary focus-visible:outline-2 focus-visible:outline-ring ${item.status === 'cancelled' ? 'border-danger/40' : 'border-border'}`}
                >
                  {item.status !== 'scheduled' ? (
                    <span className="text-xs font-semibold text-muted">
                      {statusLabel[item.status]}
                    </span>
                  ) : null}
                  <span
                    className={`block truncate text-sm font-bold ${item.status === 'cancelled' ? 'line-through' : ''}`}
                    title={item.title}
                  >
                    {item.title}
                  </span>
                  <span
                    className="block truncate text-xs text-muted"
                    title={item.teacherName ?? undefined}
                  >
                    {item.teacherName ?? 'راجع تحديد المدرس'}
                  </span>
                </button>
              )}
            />
          </>
        )}
      </QueryState>
      <Dialog
        open={!!detail}
        onOpenChange={(open) => {
          if (!open) setDetailId(null)
        }}
        title="تفاصيل الحصة"
      >
        {detail ? (
          <div className="grid gap-4">
            <Details item={detail} />
            {'planId' in detail && detail.planId ? (
              <p className="text-sm text-muted">
                {detail.planException ? 'لهذه الحصة تعديل خاص محفوظ.' : 'حصة من جدول أسبوعي متكرر.'}
              </p>
            ) : null}
            {admin && 'revision' in detail ? (
              <div className="flex flex-wrap gap-2">
                {write &&
                detail.status !== 'cancelled' &&
                (detail.status === 'draft' || publish) ? (
                  <Button
                    variant="outline"
                    onClick={() => {
                      setDetailId(null)
                      setEditor(detail)
                    }}
                  >
                    تعديل الحصة
                  </Button>
                ) : null}
                {publish && detail.status === 'draft' ? (
                  <Button
                    onClick={() => {
                      setDetailId(null)
                      setReview(detail)
                    }}
                  >
                    مراجعة واعتماد
                  </Button>
                ) : null}
                {mayCancel && detail.status === 'scheduled' ? (
                  <Button
                    variant="ghost"
                    onClick={() => {
                      setDetailId(null)
                      setCancel(detail)
                    }}
                  >
                    إلغاء الحصة
                  </Button>
                ) : null}
                <Button
                  variant="ghost"
                  onClick={() => {
                    setDetailId(null)
                    setHistory(detail)
                  }}
                >
                  سجل التعديلات
                </Button>
              </div>
            ) : null}
          </div>
        ) : null}
      </Dialog>
      {admin && editor ? (
        <SessionEditor
          key={editor === 'new' ? 'new' : editor.id}
          item={editor === 'new' ? null : editor}
          onClose={() => setEditor(null)}
          onSaved={(item) => {
            setEditor(null)
            refresh()
            setWeekOf(saturdayOf(localTime(item.startsAt).slice(0, 10)))
            if (item.status === 'draft' && publish) setReview(item)
          }}
        />
      ) : null}
      <Dialog
        open={!!review}
        onOpenChange={(open) => {
          if (!open && !transition.isPending) setReview(null)
        }}
        title="مراجعة الحصة قبل الاعتماد"
        description="الاعتماد يثبت الموعد ويُرسل تنبيهًا للمخولين."
      >
        {review ? (
          <>
            <Details item={review} />
            <Button
              className="mt-4"
              loading={transition.isPending}
              onClick={() => transition.mutate({ item: review, action: 'publish' })}
            >
              اعتماد الحصة وإرسال التنبيه
            </Button>
          </>
        ) : null}
      </Dialog>
      <ConfirmDialog
        open={!!cancel}
        onOpenChange={(open) => {
          if (!open && !transition.isPending) setCancel(null)
        }}
        title="إلغاء الحصة؟"
        description="سيظهر الإلغاء للمعنيين ويُغلق التنبيه السابق. الموعد يظل في السجل."
        confirmLabel="تأكيد إلغاء الحصة"
        danger
        loading={transition.isPending}
        onConfirm={() => {
          if (cancel) transition.mutate({ item: cancel, action: 'cancel' })
        }}
      />
      <Dialog
        open={!!history}
        onOpenChange={(open) => {
          if (!open) setHistory(null)
        }}
        title="سجل تعديلات الحصة"
      >
        <QueryState query={historyQuery}>
          {(data) => (
            <ol className="grid gap-4">
              {data.items.map((h) => (
                <li key={h.revision} className="rounded-xl border border-border p-3">
                  <p className="font-bold">
                    النسخة {h.revision} — {formatDateTime(h.createdAt)}
                  </p>
                  <p>
                    {h.afterState.title} ·{' '}
                    {statusLabel[h.afterState.status as keyof typeof statusLabel]}
                  </p>
                  {h.beforeState ? (
                    <p className="mt-2 text-sm text-muted">
                      قبل: {formatDateTime(h.beforeState.starts_at)} —{' '}
                      {formatDateTime(h.beforeState.ends_at)}
                    </p>
                  ) : null}
                  <p className="mt-2 text-sm">
                    بعد: {formatDateTime(h.afterState.starts_at)} —{' '}
                    {formatDateTime(h.afterState.ends_at)}
                  </p>
                </li>
              ))}
            </ol>
          )}
        </QueryState>
      </Dialog>
    </div>
  )
}
function SessionEditor({
  item,
  onClose,
  onSaved,
}: {
  item: TimetableManaged | null
  onClose: () => void
  onSaved: (v: TimetableManaged) => void
}) {
  const { branches, defaultBranchId } = useBranch()
  const [draft, setDraft] = useState<TimetableDraft>(() =>
    item
      ? {
          branchId: item.branchId,
          targetKind: item.targetKind,
          classId: item.classId,
          groupId: item.groupId,
          teacherId: item.teacherId,
          title: item.title,
          startsAt: item.startsAt,
          endsAt: item.endsAt,
        }
      : {
          branchId: defaultBranchId ?? '',
          targetKind: 'class',
          classId: null,
          groupId: null,
          teacherId: '',
          title: '',
          startsAt: new Date(Math.floor((Date.now() + 86400000) / 60000) * 60000).toISOString(),
          endsAt: new Date(Math.floor((Date.now() + 90000000) / 60000) * 60000).toISOString(),
        },
  )
  const [proposed, setProposed] = useState<TimetableDraft | null>(null)
  const targets = useQuery({
    queryKey: ['timetable-targets', draft.branchId, draft.targetKind],
    queryFn: ({ signal }) =>
      api<{ items: { id: string; name: string }[] }>('/timetable/manage/targets', {
        signal,
        query: { branchId: draft.branchId, kind: draft.targetKind },
      }),
    enabled: !!draft.branchId,
    retry: false,
    gcTime: 0,
  })
  const teachers = useQuery({
    queryKey: [
      'timetable-teachers',
      draft.branchId,
      draft.classId,
      draft.groupId,
      draft.startsAt,
      draft.endsAt,
    ],
    queryFn: ({ signal }) =>
      api<{ items: { id: string; name: string }[] }>('/timetable/manage/teachers', {
        signal,
        query: {
          branchId: draft.branchId,
          classId: draft.classId,
          groupId: draft.groupId,
          startsAt: draft.startsAt,
          endsAt: draft.endsAt,
        },
      }),
    enabled: !!draft.branchId && !!(draft.classId || draft.groupId),
    retry: false,
    gcTime: 0,
  })
  const save = useMutation({
    mutationFn: async (body: TimetableDraft) =>
      timetableManagedSchema.parse(
        await api(item ? `/timetable/manage/${item.id}` : '/timetable/manage', {
          method: item ? 'PUT' : 'POST',
          body: item ? { ...body, expectedRevision: item.revision } : body,
        }),
      ),
    onSuccess: onSaved,
    onError: (e) => toast.error(errorMessage(e)),
  })
  const scheduled = item?.status === 'scheduled'
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !save.isPending) onClose()
      }}
      title={proposed ? 'مراجعة التعديل قبل تأكيده' : item ? 'تعديل الحصة' : 'حصة جديدة'}
      description={
        item?.planId
          ? 'التعديل على هذه الحصة فقط، بما فيه المدرس البديل، ويظل محفوظًا عند تغيير الجدول الأسبوعي.'
          : scheduled
            ? 'الموعد المعتمد يظل قائمًا حتى تأكيد التعديل.'
            : 'حفظ المسودة لا يرسل تنبيهًا.'
      }
    >
      {proposed && item ? (
        <div className="grid gap-4">
          <Card>
            <p className="mb-2 font-bold">قبل التعديل</p>
            <Details item={item} />
          </Card>
          <Card>
            <p className="mb-2 font-bold">بعد التعديل</p>
            <h3 className="font-semibold">{proposed.title}</h3>
            <p>
              المدرس:{' '}
              {teachers.data?.items.find((t) => t.id === proposed.teacherId)?.name ??
                item.teacherName}
            </p>
            <p>
              {formatDateTime(proposed.startsAt)} — {formatDateTime(proposed.endsAt)}
            </p>
          </Card>
          <Button loading={save.isPending} onClick={() => save.mutate(proposed)}>
            تأكيد تعديل الحصة وإشعار المعنيين
          </Button>
          <Button variant="outline" disabled={save.isPending} onClick={() => setProposed(null)}>
            العودة للتعديل
          </Button>
        </div>
      ) : (
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            const parsed = timetableDraftSchema.safeParse(draft)
            if (!parsed.success) {
              toast.error('أكمل بيانات الحصة واختر بداية ونهاية صحيحتين')
              return
            }
            if (scheduled) setProposed(parsed.data)
            else save.mutate(parsed.data)
          }}
        >
          <Field label="عنوان الحصة" required>
            {(p) => (
              <Input
                {...p}
                value={draft.title}
                required
                maxLength={200}
                onChange={(e) => setDraft({ ...draft, title: e.target.value })}
              />
            )}
          </Field>
          <Field label="فرع الحصة" required>
            {(p) => (
              <Select
                {...p}
                required
                disabled={!!item}
                value={draft.branchId}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    branchId: e.target.value,
                    classId: null,
                    groupId: null,
                    teacherId: '',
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
          <Field label="نوع الحصة">
            {(p) => (
              <Select
                {...p}
                value={draft.targetKind}
                disabled={!!item}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    targetKind: e.target.value as 'class' | 'group',
                    classId: null,
                    groupId: null,
                    teacherId: '',
                  })
                }
              >
                <option value="class">فصل حضانة</option>
                <option value="group">مجموعة خدمة</option>
              </Select>
            )}
          </Field>
          <QueryState query={targets}>
            {(data) => (
              <Field label="الفصل أو المجموعة" required>
                {(p) => (
                  <Select
                    {...p}
                    disabled={!!item}
                    required
                    value={draft.classId ?? draft.groupId ?? ''}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        classId: draft.targetKind === 'class' ? e.target.value : null,
                        groupId: draft.targetKind === 'group' ? e.target.value : null,
                        teacherId: '',
                      })
                    }
                  >
                    <option value="">اختر الفصل أو المجموعة</option>
                    {data.items.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            )}
          </QueryState>
          <p className="text-xs text-muted">
            أدخل المواعيد بتوقيت جهازك: {Intl.DateTimeFormat().resolvedOptions().timeZone}
          </p>
          {(['startsAt', 'endsAt'] as const).map((key) => (
            <Field key={key} label={key === 'startsAt' ? 'بداية الحصة' : 'نهاية الحصة'} required>
              {(p) => (
                <Input
                  {...p}
                  type="datetime-local"
                  required
                  value={localTime(draft[key])}
                  onChange={(e) => {
                    if (e.target.value) {
                      const date = new Date(e.target.value)
                      if (Number.isFinite(date.getTime()))
                        setDraft({ ...draft, [key]: date.toISOString() })
                    }
                  }}
                />
              )}
            </Field>
          ))}
          {draft.classId || draft.groupId ? (
            <QueryState query={teachers}>
              {(data) => (
                <Field
                  label="مدرس الحصة"
                  required
                  hint={
                    !data.items.length
                      ? 'لا يوجد مدرس مكلّف لهذا النطاق طوال الموعد. راجع تكليفات المدرسين أولًا.'
                      : undefined
                  }
                >
                  {(p) => (
                    <Select
                      {...p}
                      required
                      value={draft.teacherId}
                      onChange={(e) => setDraft({ ...draft, teacherId: e.target.value })}
                    >
                      <option value="">اختر المدرس المكلّف</option>
                      {data.items.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>
              )}
            </QueryState>
          ) : null}
          <Button type="submit" loading={save.isPending}>
            {scheduled ? 'مراجعة التعديل' : 'حفظ المسودة ومراجعتها'}
          </Button>
          <Button type="button" variant="outline" disabled={save.isPending} onClick={onClose}>
            إلغاء
          </Button>
        </form>
      )}
    </Dialog>
  )
}
export function NotificationSessionView({ notificationId }: { notificationId: string }) {
  const me = useMe(),
    root = me.role === 'parent' ? '/portal' : '/app'
  const query = useQuery({
    queryKey: ['notification-session', me.id, me.role, notificationId],
    queryFn: async ({ signal }) =>
      notificationSessionSchema.parse(
        await api(`/notifications/${notificationId}/session`, { signal }),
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
      <PageHeader title="تفاصيل الحصة" />
      <Link className={buttonClasses('outline')} href={`${root}/timetable`}>
        جدول الحصص
      </Link>
      <div className="mt-4">
        <QueryState query={query}>
          {(item) => (
            <Card data-notification-session>
              {item.assignmentStatus === 'assigned' ? (
                <Alert>تم تكليفك بهذه الحصة. راجع المدرس والموعد المعتمدين أدناه.</Alert>
              ) : item.assignmentStatus === 'removed' ? (
                <Alert tone="danger">
                  هذه الحصة لم تعد مسندة إليك بعد تغيير المدرس. لا تعتمدها ضمن تكليفاتك الحالية.
                </Alert>
              ) : null}
              <Details item={item} />
            </Card>
          )}
        </QueryState>
      </div>
    </div>
  )
}
