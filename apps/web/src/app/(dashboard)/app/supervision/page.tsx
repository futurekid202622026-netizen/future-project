'use client'

import {
  canOperation,
  supervisionEntryInput,
  updateSupervisionSchema,
  uuidSchema,
  type SupervisionDetail,
  type SupervisionEntry,
  type SupervisionEntryView,
} from '@fk/shared'
import {
  Alert,
  Badge,
  Button,
  Card,
  Dialog,
  Field,
  Input,
  PageHeader,
  Select,
  Spinner,
} from '@fk/ui'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { useRef, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { api, ApiError } from '@/lib/api'
import { useMe } from '@/lib/session'
import { useBranch } from '@/lib/branch'
import { serviceActorKey } from '@/lib/service-scopes'
import { readAllPages } from '@/lib/hooks'
import { errorMessage } from '@/lib/errors'
import { formatDate, formatDateTime, ROLE_LABELS } from '@/lib/format'
import {
  applyResponsibilityChange,
  responsibilityStatus,
} from '@/lib/supervision-responsibilities.mjs'
import { DraftGuard } from '@/components/draft-guard'
import styles from '@/components/staff-service-assignments.module.css'

type Staff = { id: string; name: string; role: string; status: string }
type Catalog = { id: string; name: string; status: string; branchId?: string }
type Selection = { type: 'add' } | { type: 'edit' | 'remove'; original: SupervisionEntryView }
type Status = 'current' | 'upcoming' | 'ended'
const STATUSES: Record<Status, string> = {
  current: 'حالية',
  upcoming: 'تبدأ لاحقًا',
  ended: 'منتهية',
}

export default function SupervisionPage() {
  const me = useMe(),
    actor = serviceActorKey(me),
    params = useSearchParams(),
    router = useRouter(),
    { branchId } = useBranch()
  const admin = me.role === 'super_admin',
    allowed = canOperation(me.role, me.permissions, 'supervision.read'),
    target = admin ? (params.get('userId') ?? me.id) : me.id
  const valid = uuidSchema.safeParse(target).success
  const ownerKey = `${target}:${actor}`
  const [editor, setEditor] = useState<{ ownerKey: string; selection: Selection | null }>({
    ownerKey,
    selection: null,
  })
  // Back/forward navigation and identity changes must never carry a selected
  // responsibility into another employee's editor.
  if (editor.ownerKey !== ownerKey) setEditor({ ownerKey, selection: null })
  const selection = editor.ownerKey === ownerKey ? editor.selection : null
  const setSelection = (value: Selection | null) => setEditor({ ownerKey, selection: value })
  const [status, setStatus] = useState<Status>('current')
  const staff = useQuery({
    queryKey: ['supervision-staff', actor],
    queryFn: ({ signal }) => readAllPages<Staff>('/users', {}, signal),
    enabled: admin,
  })
  const path = admin ? `/users/${target}/supervision` : '/supervision/mine'
  const query = useInfiniteQuery({
    queryKey: ['supervision', target, actor],
    queryFn: ({ pageParam, signal }) =>
      api<SupervisionDetail>(path, { query: { limit: 20, cursor: pageParam }, signal }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled: allowed && valid,
    refetchInterval: 30000,
    refetchOnWindowFocus: 'always',
    refetchOnReconnect: 'always',
    gcTime: 0,
  })
  const data = query.data?.pages[0],
    history = [
      ...new Map(
        query.data?.pages.flatMap((p) => p.history).map((v) => [v.revision, v]) ?? [],
      ).values(),
    ]
  if (!allowed) return <Alert tone="danger">ليست لديك صلاحية عرض تكليفات الإشراف.</Alert>
  if (!valid) return <Alert tone="warning">رابط الموظف غير صالح.</Alert>
  if (query.isError || staff.isError)
    return (
      <Alert tone="danger">
        <p>{errorMessage(query.error ?? staff.error)}</p>
        <Button
          onClick={() => {
            void query.refetch()
            if (admin) void staff.refetch()
          }}
        >
          إعادة المحاولة
        </Button>
      </Alert>
    )
  const entries = data?.current?.entries.filter((e) => !branchId || e.branchId === branchId) ?? [],
    shown = entries.filter((e) => data && responsibilityStatus(e, data.today) === status)
  const refresh = async () => {
    await query.refetch()
  }
  return (
    <div className="min-w-0 space-y-5">
      <PageHeader
        title="المشرفون ومسؤولياتهم"
        description="حدد مين مسؤول عن متابعة الفصل أو المجموعة، وفي أي فرع ومن إمتى."
      />
      <Card>
        <p className="text-sm">مثال: الأستاذة سارة تتابع فصل KG1 في فرع المعادي من أول نوفمبر.</p>
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer font-semibold">الإشراف بيعمل إيه؟</summary>
          <p className="mt-2 text-muted">
            هنا نحدد مسؤولية المتابعة. الزيارات والتقييمات والتقارير تُستكمل لاحقًا. عرض ملفات
            الأطفال والمعلمين يحتاج صلاحياته الخاصة، وتحديد المسؤولية لا يمنحها تلقائيًا.
          </p>
        </details>
      </Card>
      {admin ? (
        <Card>
          <Field label="المشرف">
            {(p) => (
              <Select
                {...p}
                value={target}
                disabled={!!selection || staff.isPending}
                onChange={(e) => {
                  setStatus('current')
                  router.replace(`/app/supervision?userId=${encodeURIComponent(e.target.value)}`)
                }}
              >
                {staff.data
                  ?.filter((s) => s.role !== 'parent')
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                      {s.status !== 'active' ? ' (غير نشط)' : ''}
                    </option>
                  ))}
              </Select>
            )}
          </Field>
        </Card>
      ) : null}
      {!data ? (
        <Spinner />
      ) : (
        <>
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="wrap-break-word font-bold">{data.user.name}</h2>
                <p className="text-sm text-muted">
                  {ROLE_LABELS[data.user.role]} · {formatDate(data.today)}
                </p>
              </div>
              {admin ? (
                <Button
                  disabled={
                    !!selection ||
                    data.user.status !== 'active' ||
                    (data.current?.entries.length ?? 0) >= 100
                  }
                  onClick={() => setSelection({ type: 'add' })}
                >
                  تحديد مسؤولية إشراف
                </Button>
              ) : null}
            </div>
            {!data.hasReadPermission ? (
              <Alert tone="warning" className="mt-3">
                <p>
                  الموظف لا يستطيع عرض مسؤولياته حاليًا. فعّل صلاحية الإشراف وعرض تكليفاته من ملفه
                  أو دوره.
                </p>
                {admin && target !== me.id && data.user.role !== 'super_admin' ? (
                  <Link
                    className="mt-2 inline-block underline"
                    href={`/app/users/${target}#user-permissions`}
                  >
                    فتح ملف الموظف لضبط الصلاحيات
                  </Link>
                ) : null}
              </Alert>
            ) : null}
            {!data.configurationMatchesRole ? (
              <Alert tone="warning" className="mt-3">
                دور الموظف تغير. راجع المسؤوليات واحفظها بما يناسب دوره الحالي قبل الاعتماد عليها.
              </Alert>
            ) : null}
            <p className="mt-4 text-sm text-muted">
              المسؤوليات المحفوظة حسب تاريخها{branchId ? ' في الفرع المختار' : ''}. إتاحة المتابعة
              تحتاج صلاحية الموظف الحالية.
            </p>
            <div role="group" aria-label="حالة المسؤوليات" className="my-4 flex flex-wrap gap-2">
              {(Object.keys(STATUSES) as Status[]).map((s) => (
                <Button
                  key={s}
                  aria-pressed={status === s}
                  aria-controls={`supervision-${s}`}
                  variant={status === s ? 'primary' : 'outline'}
                  onClick={() => setStatus(s)}
                >
                  {STATUSES[s]} (
                  {entries.filter((e) => responsibilityStatus(e, data.today) === s).length})
                </Button>
              ))}
            </div>
            <section id={`supervision-${status}`} aria-label={STATUSES[status]}>
              {shown.length ? (
                <div className="grid gap-3 lg:grid-cols-2">
                  {shown.map((e, i) => (
                    <ScopeSummary key={i} entry={e}>
                      {admin ? (
                        <div className="mt-3 flex flex-wrap gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={!!selection || data.user.status !== 'active'}
                            onClick={() => setSelection({ type: 'edit', original: e })}
                          >
                            تعديل المسؤولية
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={!!selection || data.user.status !== 'active'}
                            onClick={() => setSelection({ type: 'remove', original: e })}
                          >
                            {status === 'ended'
                              ? 'أرشفة المسؤولية'
                              : status === 'upcoming'
                                ? 'إلغاء المسؤولية القادمة'
                                : 'إيقاف المسؤولية'}
                          </Button>
                        </div>
                      ) : null}
                    </ScopeSummary>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-muted">
                  {status === 'current'
                    ? 'لا توجد مسؤوليات حالية في الفرع المختار.'
                    : status === 'upcoming'
                      ? 'لا توجد مسؤوليات تبدأ لاحقًا في الفرع المختار.'
                      : 'لا توجد مسؤوليات منتهية في القائمة الحالية.'}
                </p>
              )}
            </section>
          </Card>
          {admin && selection ? (
            <ResponsibilityEditor
              key={`${target}:${actor}`}
              initial={data}
              selection={selection}
              staff={staff.data ?? []}
              path={path}
              refresh={refresh}
              reload={() => api<SupervisionDetail>(path)}
              onClose={() => setSelection(null)}
            />
          ) : null}
          <Card>
            <details>
              <summary className="cursor-pointer font-bold">التغييرات السابقة</summary>
              <p className="my-3 text-sm text-muted">
                كل حفظ يحتفظ بالقائمة السابقة. إيقاف مسؤولية لا يمحو سجلها.
              </p>
              {history.length ? (
                history.map((v) => (
                  <details key={v.revision} className="mt-3 rounded-xl border border-border p-3">
                    <summary className="cursor-pointer text-sm font-semibold">
                      {formatDateTime(v.createdAt)} · {v.entries.length} مسؤولية
                    </summary>
                    <p className="my-2 wrap-break-word text-sm text-muted">{v.reason}</p>
                    <div className="space-y-2">
                      {v.entries.map((e, i) => (
                        <ScopeSummary key={i} entry={e} />
                      ))}
                    </div>
                  </details>
                ))
              ) : (
                <p className="text-sm text-muted">لم تُحفظ مسؤوليات لهذا الموظف بعد.</p>
              )}
              {query.hasNextPage ? (
                <Button
                  variant="outline"
                  className="mt-3"
                  loading={query.isFetchingNextPage}
                  onClick={() => void query.fetchNextPage()}
                >
                  تغييرات أقدم
                </Button>
              ) : null}
            </details>
          </Card>
        </>
      )}
    </div>
  )
}

function ScopeSummary({
  entry: e,
  children,
}: {
  entry: SupervisionEntryView
  children?: ReactNode
}) {
  return (
    <article
      aria-label={`مسؤولية ${e.scopeName} في ${e.branchName}`}
      className="min-w-0 rounded-xl border border-border p-3 text-sm"
    >
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="neutral">{e.domain === 'nursery' ? 'حضانة' : 'كورس أو خدمة'}</Badge>
        <span className="wrap-break-word font-bold">{e.scopeName}</span>
      </div>
      <p className="mt-2 wrap-break-word">
        {e.branchName} ·{' '}
        {e.teacherName ? `متابعة المعلم: ${e.teacherName}` : 'متابعة الفصل أو المجموعة'}
      </p>
      <p className="mt-1 text-muted">
        من {formatDate(e.validFrom)}
        {e.validUntil
          ? ` إلى ${formatDate(e.validUntil)} (يشمل يوم النهاية)`
          : ' · بدون تاريخ نهاية'}
      </p>
      {children}
    </article>
  )
}

function ResponsibilityEditor({
  initial,
  selection,
  staff,
  path,
  refresh,
  reload,
  onClose,
}: {
  initial: SupervisionDetail
  selection: Selection
  staff: Staff[]
  path: string
  refresh: () => Promise<void>
  reload: () => Promise<SupervisionDetail>
  onClose: () => void
}) {
  const { branches, branchId } = useBranch(),
    actor = serviceActorKey(useMe()),
    removing = selection.type === 'remove'
  const original = selection.type === 'add' ? undefined : selection.original
  const ended = original && responsibilityStatus(original, initial.today) === 'ended'
  const initialEntry: SupervisionEntry = original
    ? supervisionEntryInput(original)
    : {
        domain: 'nursery',
        branchId: branchId ?? '',
        classId: null,
        serviceId: null,
        groupId: null,
        teacherId: null,
        validFrom: initial.today,
        validUntil: null,
      }
  const defaultReason =
    selection.type === 'add'
      ? 'إضافة مسؤولية إشراف'
      : removing
        ? ended
          ? 'أرشفة مسؤولية إشراف منتهية'
          : 'إيقاف مسؤولية إشراف'
        : 'تعديل مسؤولية إشراف'
  const [entry, setEntry] = useState(initialEntry),
    [reason, setReason] = useState(defaultReason),
    [revision, setRevision] = useState(initial.revision),
    [latestEntries, setLatestEntries] = useState(
      initial.current?.entries.map(supervisionEntryInput) ?? [],
    ),
    [busy, setBusy] = useState(false),
    [locked, setLocked] = useState(false),
    [error, setError] = useState<string | null>(null),
    [notice, setNotice] = useState<string | null>(null),
    [conflict, setConflict] = useState(false),
    [discard, setDiscard] = useState(false)
  const [baseline] = useState({
    entry: initialEntry,
    role: {
      role: initial.user.role,
      customRoleId: initial.user.customRoleId,
      scopeMode: initial.user.scopeMode,
    },
  })
  const sending = useRef(false)
  const classes = useQuery({
    queryKey: ['supervision-classes', actor],
    queryFn: async ({ signal }) => (await api<{ items: Catalog[] }>('/classes', { signal })).items,
    enabled: !removing && entry.domain === 'nursery',
  })
  const services = useQuery({
    queryKey: ['supervision-services', actor],
    queryFn: ({ signal }) => readAllPages<Catalog>('/services', {}, signal),
    enabled: !removing && entry.domain === 'service',
  })
  const groups = useQuery({
    queryKey: ['supervision-groups', entry.serviceId, actor],
    queryFn: ({ signal }) =>
      readAllPages<Catalog>(`/services/${entry.serviceId}/groups`, {}, signal),
    enabled: !removing && entry.domain === 'service' && !!entry.serviceId,
  })
  const failed =
    !removing && (entry.domain === 'nursery' ? classes.isError : services.isError || groups.isError)
  const dirty = reason !== defaultReason || JSON.stringify(entry) !== JSON.stringify(baseline.entry)
  const intent = () =>
    selection.type === 'add'
      ? { type: 'add' as const, entry }
      : selection.type === 'edit'
        ? { type: 'edit' as const, original: supervisionEntryInput(selection.original), entry }
        : { type: 'remove' as const, original: supervisionEntryInput(selection.original) }
  const save = async () => {
    if (sending.current || locked || failed || conflict)
      throw new Error('راجع المسؤولية والبيانات الحالية قبل الحفظ.')
    let fullEntries: SupervisionEntry[]
    try {
      fullEntries = applyResponsibilityChange(latestEntries, intent())
    } catch {
      setError('تغيرت هذه المسؤولية أو أضيفت بالفعل. أغلق النافذة وراجع القائمة الحالية.')
      setLocked(true)
      throw new Error('راجع المسؤولية الحالية')
    }
    const parsed = updateSupervisionSchema.safeParse({
      expectedRevision: revision,
      expectedRole: baseline.role,
      reason,
      entries: fullEntries,
    })
    if (!parsed.success) {
      setError('اختر الفرع والفصل أو المجموعة، وراجع التواريخ وسبب التغيير.')
      throw new Error('راجع بيانات المسؤولية')
    }
    sending.current = true
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      await api(path, { method: 'PUT', body: parsed.data })
      await refresh()
      toast.success(
        removing
          ? ended
            ? 'أُرشفت المسؤولية وحُفظ سجلها'
            : 'تم إيقاف المسؤولية وحفظ سجلها'
          : 'حُفظت مسؤولية الإشراف',
      )
      onClose()
    } catch (err) {
      setError(errorMessage(err))
      setConflict(!(err instanceof ApiError) || err.status === 409 || err.status >= 500)
      throw err
    } finally {
      sending.current = false
      setBusy(false)
    }
  }
  const update = async () => {
    setBusy(true)
    setNotice(null)
    try {
      const fresh = await reload()
      const same =
        fresh.user.role === baseline.role.role &&
        fresh.user.customRoleId === baseline.role.customRoleId &&
        fresh.user.scopeMode === baseline.role.scopeMode
      if (!same) {
        setLocked(true)
        setError('دور الموظف تغير. مسودتك محفوظة للنسخ؛ أغلقها وراجع مسؤوليات الدور الحالي.')
        await refresh()
        return
      }
      const freshEntries = fresh.current?.entries.map(supervisionEntryInput) ?? []
      try {
        applyResponsibilityChange(freshEntries, intent())
      } catch {
        setLocked(true)
        setError(
          'تغيرت هذه المسؤولية أو أضيفت بالفعل. مسودتك محفوظة؛ أغلق النافذة وراجع القائمة الحالية.',
        )
        await refresh()
        return
      }
      setLatestEntries(freshEntries)
      setRevision(fresh.revision)
      setConflict(false)
      setError(null)
      setNotice('حُمّلت أحدث البيانات. مسودتك محفوظة وباقي المسؤوليات محفوظة؛ راجع الملخص ثم احفظ.')
      await refresh()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }
  const patch = (value: Partial<SupervisionEntry>) => setEntry((old) => ({ ...old, ...value }))
  const scopeOptions = entry.domain === 'nursery' ? (classes.data ?? []) : (groups.data ?? []),
    scopeId = entry.domain === 'nursery' ? entry.classId : entry.groupId
  const branchName =
    branches.find((b) => b.id === entry.branchId)?.name ??
    (entry.branchId === original?.branchId ? original.branchName : 'اختر الفرع')
  const scopeName =
    scopeOptions.find((s) => s.id === scopeId)?.name ??
    (scopeId && scopeId === (original?.classId ?? original?.groupId)
      ? original?.scopeName
      : 'اختر الفصل أو المجموعة')
  const teacherName =
    staff.find((s) => s.id === entry.teacherId)?.name ??
    (entry.teacherId === original?.teacherId ? original?.teacherName : null)
  const upcoming = original && responsibilityStatus(original, initial.today) === 'upcoming'
  const title =
    selection.type === 'add'
      ? 'تحديد مسؤولية إشراف'
      : removing
        ? ended
          ? 'أرشفة المسؤولية المنتهية'
          : upcoming
            ? 'إلغاء المسؤولية القادمة'
            : 'إيقاف المسؤولية'
        : 'تعديل المسؤولية'
  const close = () => {
    if (!busy) {
      if (dirty) setDiscard(true)
      else onClose()
    }
  }
  return (
    <>
      <DraftGuard
        dirty={dirty && !busy}
        save={save}
        discard={onClose}
        canSave={!locked && !failed && !conflict}
      />
      <Dialog
        open
        title={title}
        description={
          removing
            ? ended
              ? 'ستُزال المسؤولية المنتهية من القائمة الحالية، وتبقى محفوظة في التغييرات السابقة.'
              : 'ستتوقف هذه المسؤولية بعد الحفظ، وتبقى بقية المسؤوليات وسجل التغييرات محفوظين.'
            : 'حدد مسؤولية واحدة. باقي مسؤوليات المشرف تظل محفوظة.'
        }
        onOpenChange={(open) => {
          if (!open) close()
        }}
        footer={
          <>
            <Button variant="outline" disabled={busy} onClick={close}>
              إلغاء
            </Button>
            <Button
              variant={removing ? 'danger' : 'primary'}
              loading={busy}
              disabled={locked || failed || conflict}
              onClick={() => void save().catch(() => undefined)}
            >
              {removing
                ? ended
                  ? 'تأكيد الأرشفة'
                  : upcoming
                    ? 'تأكيد الإلغاء'
                    : 'تأكيد الإيقاف'
                : 'حفظ المسؤولية'}
            </Button>
          </>
        }
      >
        <div className="min-w-0 space-y-4">
          {error ? <Alert tone={conflict || locked ? 'warning' : 'danger'}>{error}</Alert> : null}
          {notice ? <Alert>{notice}</Alert> : null}
          {conflict && !locked ? (
            <Button variant="outline" loading={busy} onClick={() => void update()}>
              تحديث البيانات مع الاحتفاظ بالمسودة
            </Button>
          ) : null}
          {!removing ? (
            <fieldset disabled={busy || locked} className="min-w-0 space-y-4">
              <Field label="هتتابع إيه؟">
                {(p) => (
                  <Select
                    {...p}
                    value={entry.domain}
                    onChange={(e) =>
                      patch({
                        domain: e.target.value as 'nursery' | 'service',
                        classId: null,
                        serviceId: null,
                        groupId: null,
                      })
                    }
                  >
                    <option value="nursery">فصل حضانة</option>
                    <option value="service">مجموعة كورس أو خدمة</option>
                  </Select>
                )}
              </Field>
              <Field label="الفرع" required>
                {(p) => (
                  <Select
                    {...p}
                    value={entry.branchId}
                    onChange={(e) =>
                      patch({ branchId: e.target.value, classId: null, groupId: null })
                    }
                  >
                    <option value="">اختر الفرع</option>
                    {entry.branchId && !branches.some((b) => b.id === entry.branchId) ? (
                      <option value={entry.branchId}>
                        {original?.branchName ?? 'الفرع المحفوظ'}
                      </option>
                    ) : null}
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              {entry.domain === 'service' ? (
                <Field label="الخدمة" required>
                  {(p) => (
                    <Select
                      {...p}
                      value={entry.serviceId ?? ''}
                      disabled={services.isPending || busy || locked}
                      onChange={(e) => patch({ serviceId: e.target.value || null, groupId: null })}
                    >
                      <option value="">اختر الكورس أو الخدمة</option>
                      {entry.serviceId && !services.data?.some((s) => s.id === entry.serviceId) ? (
                        <option value={entry.serviceId}>الخدمة المحفوظة</option>
                      ) : null}
                      {services.data?.map((s) => (
                        <option key={s.id} value={s.id} disabled={s.status !== 'active'}>
                          {s.name}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>
              ) : null}
              <Field label={entry.domain === 'nursery' ? 'الفصل' : 'المجموعة'} required>
                {(p) => (
                  <Select
                    {...p}
                    value={scopeId ?? ''}
                    disabled={
                      !entry.branchId ||
                      (entry.domain === 'nursery'
                        ? classes.isPending
                        : !entry.serviceId || groups.isFetching) ||
                      busy ||
                      locked
                    }
                    onChange={(e) =>
                      patch(
                        entry.domain === 'nursery'
                          ? { classId: e.target.value || null }
                          : { groupId: e.target.value || null },
                      )
                    }
                  >
                    <option value="">
                      {entry.domain === 'nursery' ? 'اختر الفصل' : 'اختر المجموعة'}
                    </option>
                    {scopeId && !scopeOptions.some((s) => s.id === scopeId) ? (
                      <option value={scopeId}>{original?.scopeName ?? 'المسؤولية المحفوظة'}</option>
                    ) : null}
                    {scopeOptions
                      .filter((s) => s.branchId === entry.branchId)
                      .map((s) => (
                        <option key={s.id} value={s.id} disabled={s.status !== 'active'}>
                          {s.name}
                        </option>
                      ))}
                  </Select>
                )}
              </Field>
              <Field label="تبدأ من" required>
                {(p) => (
                  <Input
                    {...p}
                    className={styles.date}
                    type="date"
                    value={entry.validFrom}
                    onChange={(e) => patch({ validFrom: e.target.value })}
                  />
                )}
              </Field>
              {failed ? (
                <Alert tone="danger">
                  {errorMessage(classes.error ?? services.error ?? groups.error)}
                  <Button
                    onClick={() => {
                      if (entry.domain === 'nursery') void classes.refetch()
                      else {
                        void services.refetch()
                        if (entry.serviceId) void groups.refetch()
                      }
                    }}
                  >
                    إعادة تحميل الاختيارات
                  </Button>
                </Alert>
              ) : null}
            </fieldset>
          ) : null}
          <details className="rounded-xl border border-border p-3 text-sm">
            <summary className="cursor-pointer font-semibold">تفاصيل إضافية</summary>
            <div className="mt-4 space-y-4">
              {!removing ? (
                <>
                  <Field
                    label="المعلم"
                    hint="اختياري؛ اتركه فارغًا لمتابعة الفصل أو المجموعة كلها."
                  >
                    {(p) => (
                      <Select
                        {...p}
                        disabled={busy || locked}
                        value={entry.teacherId ?? ''}
                        onChange={(e) => patch({ teacherId: e.target.value || null })}
                      >
                        <option value="">الفصل أو المجموعة كلها</option>
                        {entry.teacherId && !staff.some((s) => s.id === entry.teacherId) ? (
                          <option value={entry.teacherId}>
                            {original?.teacherName ?? 'المعلم المحفوظ'}
                          </option>
                        ) : null}
                        {staff
                          .filter((s) => s.role === 'teacher' && s.id !== initial.user.id)
                          .map((s) => (
                            <option key={s.id} value={s.id} disabled={s.status !== 'active'}>
                              {s.name}
                            </option>
                          ))}
                      </Select>
                    )}
                  </Field>
                  <Field
                    label="تنتهي في"
                    hint="اختياري؛ يشمل يوم النهاية. اتركه فارغًا بدون موعد انتهاء."
                  >
                    {(p) => (
                      <Input
                        {...p}
                        className={styles.date}
                        type="date"
                        min={entry.validFrom || undefined}
                        disabled={busy || locked}
                        value={entry.validUntil ?? ''}
                        onChange={(e) => patch({ validUntil: e.target.value || null })}
                      />
                    )}
                  </Field>
                </>
              ) : null}
              <Field label="سبب التغيير" required>
                {(p) => (
                  <Input
                    {...p}
                    maxLength={1000}
                    disabled={busy || locked}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                )}
              </Field>
            </div>
          </details>
          <div className="rounded-xl bg-bg p-3 text-sm" aria-label="ملخص المسؤولية">
            <p className="font-semibold">
              {initial.user.name}{' '}
              {removing ? (ended ? '· أرشفة المسؤولية عن' : 'سيتوقف عن متابعة') : 'هيتابع'}{' '}
              {scopeName}
            </p>
            <p className="mt-2">
              {branchName}
              {teacherName ? ` · المعلم: ${teacherName}` : ''}
            </p>
            {!removing ? (
              <p className="mt-2">
                من {formatDate(entry.validFrom)}
                {entry.validUntil
                  ? ` إلى ${formatDate(entry.validUntil)}، ويشمل يوم النهاية`
                  : '، بدون تاريخ نهاية'}
              </p>
            ) : (
              <p className="mt-2">التغييرات السابقة ستظل محفوظة.</p>
            )}
          </div>
        </div>
      </Dialog>
      <Dialog
        open={discard}
        onOpenChange={setDiscard}
        title="ترك مسؤولية غير محفوظة؟"
        footer={
          <Button variant="danger" onClick={onClose}>
            تجاهل التعديلات
          </Button>
        }
      >
        <Button variant="outline" onClick={() => setDiscard(false)}>
          متابعة التحرير
        </Button>
      </Dialog>
    </>
  )
}
