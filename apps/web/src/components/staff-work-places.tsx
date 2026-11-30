'use client'

import {
  updateStaffNurseryAssignmentsSchema,
  type StaffNurseryAssignmentsDetail,
  type StaffNurseryAssignmentEntry,
} from '@fk/shared'
import { Alert, Badge, Button, Card, Checkbox, Dialog, Field, Input, Select, Spinner } from '@fk/ui'
import { useQuery } from '@tanstack/react-query'
import { useRef, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { api, ApiError } from '@/lib/api'
import { errorMessage } from '@/lib/errors'
import { formatDate, formatDateTime } from '@/lib/format'
import { readClassOptions } from '@/lib/hooks'
import { readBranchOptions } from '@/lib/branch-options'
import { canWrite, useMe } from '@/lib/session'
import { DraftGuard } from '@/components/draft-guard'
import {
  applyWorkPlaceChange,
  sameWorkPlaceRole,
  workPlaceStatus,
  WorkPlaceDraftError,
  type WorkPlaceChange,
} from '@/lib/nursery-work-places.mjs'
import styles from '@/components/staff-service-assignments.module.css'

type Detail = StaffNurseryAssignmentsDetail
type Entry = StaffNurseryAssignmentEntry
type Branch = { id: string; name: string; status: string }
type Class = Branch & { branchId: string }
type Action = { type: 'add' | 'setup' } | { type: 'edit' | 'remove'; original: Entry }
type Status = 'current' | 'upcoming' | 'ended'
const STATUS: Record<Status, string> = {
  current: 'حالية',
  upcoming: 'تبدأ لاحقًا',
  ended: 'منتهية',
}
const sourceKey = (entries: Detail['legacyEntries']) =>
  JSON.stringify(entries.map((e) => `${e.branchId}:${e.classId ?? ''}`).sort())
const workPlaceErrorMessage = (error: unknown) =>
  error instanceof WorkPlaceDraftError ? error.message : errorMessage(error)

function actorScope(me: ReturnType<typeof useMe>) {
  return JSON.stringify([
    me.id,
    me.role,
    me.customRoleId,
    me.scopeMode,
    me.permissions,
    me.branchIds,
    me.classIds,
  ])
}

export function StaffAssignmentsCard({
  userId,
  onSaved,
}: {
  userId: string
  onSaved: () => Promise<void>
}) {
  const me = useMe(),
    actor = actorScope(me),
    owner = `${userId}:${actor}`,
    allowed = me.role === 'super_admin',
    endpoint = `/users/${userId}/assignments`
  const [dialog, setDialog] = useState({ owner, open: false })
  if (dialog.owner !== owner) setDialog({ owner, open: false })
  const open = dialog.owner === owner && dialog.open
  const query = useQuery({
    queryKey: ['staff-nursery-assignments', userId, actor],
    queryFn: ({ signal }) => api<Detail>(endpoint, { signal }),
    enabled: allowed,
    staleTime: 0,
    refetchOnWindowFocus: 'always',
  })
  if (!allowed) return null
  const refresh = async () => {
    const result = await query.refetch()
    if (result.isError) throw result.error
    if (!result.data) throw new WorkPlaceDraftError('تعذر تحميل أماكن العمل الحالية.')
    return result.data
  }
  return (
    <Card
      id="user-assignments"
      role="region"
      aria-labelledby="user-assignments-heading"
      className="min-w-0 scroll-mt-24 lg:col-span-2"
    >
      <h2 id="user-assignments-heading" className="mb-2 font-bold">
        أماكن عمل الموظف
      </h2>
      <p className="mb-3 text-sm text-muted">
        الفروع والفصول المسموح له بالعمل على بياناتها، وخلال أي فترة. دوره يحدد العمليات المتاحة له.
      </p>
      {query.isPending ? (
        <Spinner label="جارٍ تحميل أماكن العمل…" />
      ) : query.isError ? (
        <Alert tone="danger">
          {errorMessage(query.error)}
          <Button variant="outline" size="sm" className="mt-2" onClick={() => void query.refetch()}>
            إعادة المحاولة
          </Button>
        </Alert>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap gap-2">
            <Badge tone={query.data.assignmentConfigured ? 'info' : 'neutral'}>
              {query.data.assignmentConfigured ? 'أماكن محددة بفترات' : 'يعمل بالتعيينات السابقة'}
            </Badge>
            <Badge>الفروع المتاحة اليوم: {query.data.effectiveBindings.branchIds.length}</Badge>
            <Badge>الفصول المتاحة اليوم: {query.data.effectiveBindings.classIds.length}</Badge>
          </div>
          {!query.data.configurationMatchesRole ? (
            <Alert tone="warning" className="mb-3">
              تغير دور الموظف. راجع أماكن العمل لتناسب الدور الحالي؛ التواريخ وحدها لا تمنحه وصولًا.
            </Alert>
          ) : null}
          <Button variant="outline" onClick={() => setDialog({ owner, open: true })}>
            إدارة أماكن العمل
          </Button>
        </>
      )}
      {open &&
      query.data &&
      !(query.error instanceof ApiError && [401, 403, 404].includes(query.error.status)) ? (
        <Dialog
          open
          wide
          title="الفروع والفصول المسموح للموظف بالعمل عليها"
          description="اختر أين يعمل الموظف ومتى. تحديد مكان العمل لا يضيف صلاحيات أو يغير الراتب."
          onOpenChange={(value) => !value && setDialog({ owner, open: false })}
        >
          <PlacesManager
            key={owner}
            detail={query.data}
            endpoint={endpoint}
            actor={actor}
            refresh={refresh}
            onSaved={async () => {
              await refresh()
              await onSaved()
            }}
          />
        </Dialog>
      ) : null}
    </Card>
  )
}

function PlacesManager({
  detail,
  endpoint,
  actor,
  refresh,
  onSaved,
}: {
  detail: Detail
  endpoint: string
  actor: string
  refresh: () => Promise<Detail>
  onSaved: () => Promise<void>
}) {
  const [action, setAction] = useState<Action | null>(null),
    [status, setStatus] = useState<Status>('current')
  const me = useMe(),
    allowed = me.role === 'super_admin' && actor === actorScope(me)
  const catalog = useQuery({
    queryKey: ['staff-assignment-catalog', actor],
    queryFn: async ({ signal }) => {
      const [branches, classes] = await Promise.all([
        readBranchOptions(signal),
        readClassOptions({}, signal),
      ])
      return { branches, classes }
    },
    enabled: allowed,
    staleTime: 0,
  })
  if (!allowed) return <Alert tone="danger">لم تعد لديك صلاحية إدارة أماكن العمل.</Alert>
  if (catalog.isPending) return <Spinner label="جارٍ تحميل الفروع والفصول…" />
  if (catalog.isError)
    return (
      <Alert tone="danger">
        تعذر تحميل الفروع والفصول. لم تتغير أماكن العمل.
        <Button className="mt-2" variant="outline" onClick={() => void catalog.refetch()}>
          إعادة تحميل الفروع والفصول
        </Button>
      </Alert>
    )
  const branches = catalog.data.branches,
    classes = catalog.data.classes,
    entries = detail.current?.entries ?? [],
    writable = canWrite(me, 'users') && !['super_admin', 'parent'].includes(detail.role),
    filtered = entries.filter((e) => workPlaceStatus(e, detail.today) === status)
  return (
    <div className="min-w-0 space-y-4">
      <Alert>
        مثال: محاسب مسموح له بالتحصيل في مدينة نصر فقط. مكان العمل يحدد بيانات أي فرع أو فصل؛ الدور
        يحدد ما يستطيع فعله.
      </Alert>
      <p className="text-sm text-muted">
        حسب تاريخ الحضانة: {formatDate(detail.today)}. يوم البداية والنهاية مشمولان في الفترة.
      </p>
      {detail.role === 'teacher' ? (
        <p className="text-sm">
          اختيار فرع فقط يحدد مكان عمل المعلم؛ لعرض بيانات الأطفال وتسجيل الحضور، حدد فصوله أيضًا.
        </p>
      ) : null}
      {!detail.configurationMatchesRole ? (
        <Alert tone="warning">
          الدور تغير؛ راجع القائمة كاملة من إعداد أماكن العمل قبل الاعتماد عليها.
        </Alert>
      ) : null}
      {detail.mode === 'legacy' ? (
        <>
          <h3 className="font-bold">أماكن العمل الحالية بدون فترات</h3>
          <div className="space-y-2">
            {detail.legacyEntries.length ? (
              detail.legacyEntries.map((e, i) => (
                <PlaceSummary key={i} entry={e} branches={branches} classes={classes} />
              ))
            ) : (
              <p className="text-sm text-muted">لا توجد أماكن عمل سابقة.</p>
            )}
          </div>
          <p className="text-sm text-muted">
            التعيينات السابقة مستمرة. لتنظيمها بفترات، راجع القائمة وحدد تاريخ البداية لكل مكان
            بنفسك.
          </p>
          {detail.legacyEntries.length > 100 ? (
            <Alert tone="warning">
              القائمة الحالية تتجاوز 100 مكان. راجع التعيينات السابقة قبل تحويلها إلى فترات؛ لن
              تُحذف أماكن أو تُختصر القائمة تلقائيًا.
            </Alert>
          ) : null}
          <Button
            disabled={!writable || !!action || detail.legacyEntries.length > 100}
            onClick={() => setAction({ type: 'setup' })}
          >
            تحديد فترات أماكن العمل
          </Button>
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="font-bold">أماكن العمل المحفوظة</h3>
            <Button
              disabled={
                !writable || !!action || entries.length >= 100 || !detail.configurationMatchesRole
              }
              onClick={() => setAction({ type: 'add' })}
            >
              إضافة مكان عمل
            </Button>
          </div>
          <p className="text-sm text-muted">
            التصنيف حسب التاريخ. الوصول الفعلي يعتمد أيضًا على الدور والحساب الحاليين.
          </p>
          <div role="group" aria-label="حالة أماكن العمل" className="flex flex-wrap gap-2">
            {(Object.keys(STATUS) as Status[]).map((s) => (
              <Button
                key={s}
                variant={s === status ? 'primary' : 'outline'}
                aria-pressed={s === status}
                onClick={() => setStatus(s)}
              >
                {STATUS[s]} ({entries.filter((e) => workPlaceStatus(e, detail.today) === s).length})
              </Button>
            ))}
          </div>
          <section aria-label={STATUS[status]} className="space-y-3">
            {filtered.length ? (
              filtered.map((entry, i) => (
                <PlaceSummary key={i} entry={entry} branches={branches} classes={classes}>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!writable || !!action || !detail.configurationMatchesRole}
                      onClick={() => setAction({ type: 'edit', original: entry })}
                    >
                      تعديل المكان
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={!writable || !!action || !detail.configurationMatchesRole}
                      onClick={() => setAction({ type: 'remove', original: entry })}
                    >
                      {status === 'upcoming'
                        ? 'إلغاء المكان القادم'
                        : status === 'ended'
                          ? 'أرشفة المكان'
                          : 'إيقاف المكان'}
                    </Button>
                  </div>
                </PlaceSummary>
              ))
            ) : (
              <p className="text-sm text-muted">
                لا توجد أماكن{' '}
                {status === 'current' ? 'حالية' : status === 'upcoming' ? 'تبدأ لاحقًا' : 'منتهية'}{' '}
                في القائمة الحالية.
              </p>
            )}
          </section>
          {!detail.configurationMatchesRole ? (
            <Button disabled={!writable || !!action} onClick={() => setAction({ type: 'setup' })}>
              مراجعة أماكن العمل للدور الحالي
            </Button>
          ) : null}
        </>
      )}
      <PlaceHistory detail={detail} branches={branches} classes={classes} />
      {action ? (
        <PlaceEditor
          key={`${detail.userId}:${actor}`}
          detail={detail}
          action={action}
          branches={branches}
          classes={classes}
          endpoint={endpoint}
          actor={actor}
          refresh={refresh}
          onSaved={onSaved}
          onClose={() => setAction(null)}
        />
      ) : null}
    </div>
  )
}

function PlaceSummary({
  entry,
  branches,
  classes,
  children,
}: {
  entry: Pick<Entry, 'branchId' | 'classId'> & Partial<Entry>
  branches: Branch[]
  classes: Class[]
  children?: ReactNode
}) {
  const branchName = branches.find((b) => b.id === entry.branchId)?.name ?? 'فرع محفوظ',
    className = entry.classId
      ? (classes.find((c) => c.id === entry.classId)?.name ?? 'فصل محفوظ')
      : null
  return (
    <article
      aria-label={`مكان العمل ${branchName}${className ? ` / ${className}` : ''}`}
      className="min-w-0 rounded-xl border border-border p-3 text-sm"
    >
      <p className="wrap-break-word font-semibold">
        {branchName}
        {className ? ` / ${className}` : ' / العمل في الفرع'}
      </p>
      {entry.validFrom ? (
        <p className="mt-2 text-muted">
          من {formatDate(entry.validFrom)}
          {entry.validUntil
            ? ` إلى ${formatDate(entry.validUntil)} (يشمل يوم النهاية)`
            : ' · بدون تاريخ نهاية'}
        </p>
      ) : (
        <p className="mt-2 text-muted">بدون فترة محددة في التعيينات السابقة</p>
      )}
      {children}
    </article>
  )
}

function PlaceHistory({
  detail,
  branches,
  classes,
}: {
  detail: Detail
  branches: Branch[]
  classes: Class[]
}) {
  return (
    <details className="rounded-xl border border-border p-3 text-sm">
      <summary className="cursor-pointer font-bold">التغييرات السابقة لأماكن العمل</summary>
      <p className="my-3 text-muted">إيقاف مكان أو أرشفته لا يمحو تاريخه. آخر 20 نسخة محفوظة.</p>
      {detail.history.length ? (
        detail.history.map((version) => (
          <details key={version.revision} className="mb-3 rounded-xl border border-border p-3">
            <summary className="cursor-pointer font-semibold">
              {formatDateTime(version.createdAt)} · {version.entries.length} مكان
            </summary>
            <p className="my-2 wrap-break-word">{version.reason}</p>
            <div className="space-y-2">
              {version.entries.length ? (
                version.entries.map((e, i) => (
                  <PlaceSummary key={i} entry={e} branches={branches} classes={classes} />
                ))
              ) : (
                <p>قائمة فارغة: لا يوجد نطاق عمل مؤرخ.</p>
              )}
            </div>
          </details>
        ))
      ) : (
        <p className="text-muted">لم تُحفظ أماكن عمل بفترات بعد.</p>
      )}
    </details>
  )
}

function PlaceEditor({
  detail,
  action,
  branches,
  classes,
  endpoint,
  actor,
  refresh,
  onSaved,
  onClose,
}: {
  detail: Detail
  action: Action
  branches: Branch[]
  classes: Class[]
  endpoint: string
  actor: string
  refresh: () => Promise<Detail>
  onSaved: () => Promise<void>
  onClose: () => void
}) {
  const me = useMe(),
    removing = action.type === 'remove',
    setup = action.type === 'setup',
    original = action.type === 'edit' || action.type === 'remove' ? action.original : null
  const [baseline, setBaseline] = useState(detail),
    [firstBaseline] = useState(detail)
  const empty: Entry = { branchId: '', classId: null, validFrom: '', validUntil: null }
  const [entry, setEntry] = useState<Entry>(
    original ? { ...original } : { ...empty, validFrom: detail.today },
  )
  const [setupEntries, setSetupEntries] = useState<(Entry & { key: string })[]>(() =>
    (detail.mode === 'legacy'
      ? detail.legacyEntries.map((e) => ({ ...e, validFrom: '', validUntil: null }))
      : (detail.current?.entries ?? [])
    ).map((e) => ({ ...e, key: crypto.randomUUID() })),
  )
  const reasonDefault = setup
    ? 'تحديد فترات أماكن العمل بعد مراجعتها'
    : removing
      ? 'إيقاف مكان عمل وحفظ تاريخه'
      : action.type === 'add'
        ? 'إضافة مكان عمل'
        : 'تعديل مكان عمل'
  const [reason, setReason] = useState(reasonDefault),
    [acknowledged, setAcknowledged] = useState(false),
    [busy, setBusy] = useState(false),
    [locked, setLocked] = useState(false),
    [denied, setDenied] = useState(false),
    [conflict, setConflict] = useState(false),
    [error, setError] = useState<string | null>(null),
    [notice, setNotice] = useState<string | null>(null),
    [discard, setDiscard] = useState(false)
  const sending = useRef(false),
    allowed = me.role === 'super_admin' && actor === actorScope(me) && !denied
  const writable =
      allowed && canWrite(me, 'users') && !['parent', 'super_admin'].includes(detail.role),
    sameRole = sameWorkPlaceRole(firstBaseline, detail)
  const branchOnly =
      ['accountant', 'branch_manager'].includes(baseline.role) ||
      (baseline.role === 'custom_staff' && baseline.scopeMode === 'branches'),
    classOnly = baseline.role === 'custom_staff' && baseline.scopeMode === 'classes'
  const initialEntries =
    firstBaseline.mode === 'legacy'
      ? firstBaseline.legacyEntries.map((e) => ({ ...e, validFrom: '', validUntil: null }))
      : (firstBaseline.current?.entries ?? [])
  const dirty =
    reason !== reasonDefault ||
    acknowledged ||
    (setup
      ? JSON.stringify(setupEntries.map(({ key: _k, ...e }) => e)) !==
        JSON.stringify(initialEntries)
      : JSON.stringify(entry) !==
        JSON.stringify(original ?? { ...empty, validFrom: firstBaseline.today }))
  const intent = (): WorkPlaceChange =>
    action.type === 'add'
      ? { type: 'add', entry }
      : action.type === 'edit'
        ? { type: 'edit', original: action.original, entry }
        : { type: 'remove', original: original! }
  const changeEntries = (current: Entry[]) =>
    setup ? setupEntries.map(({ key: _k, ...e }) => e) : applyWorkPlaceChange(current, intent())
  const validate = (entries: Entry[]) => {
    const parsed = updateStaffNurseryAssignmentsSchema.safeParse({
      expectedRevision: baseline.revision,
      entries,
      reason: reason.trim(),
    })
    if (!parsed.success)
      throw new WorkPlaceDraftError(
        'اختر الفرع والفصل المناسبين، وحدد تاريخ البداية وراجع تاريخ النهاية وسبب التغيير.',
      )
    for (const e of entries) {
      if (!branches.some((b) => b.id === e.branchId && b.status === 'active'))
        throw new WorkPlaceDraftError(
          'اختر فرعًا نشطًا لكل مكان عمل. راجع الأماكن المحفوظة إذا توقف أحد الفروع.',
        )
      if (
        (branchOnly && e.classId) ||
        (classOnly && !e.classId) ||
        (e.classId &&
          !classes.some(
            (c) => c.id === e.classId && c.branchId === e.branchId && c.status === 'active',
          ))
      )
        throw new WorkPlaceDraftError('اختر فصلًا نشطًا داخل الفرع وبما يناسب دور الموظف.')
    }
    return parsed.data
  }
  const reload = async () => {
    if (busy || !allowed) return
    setBusy(true)
    setNotice(null)
    try {
      const fresh = await refresh()
      if (
        !sameWorkPlaceRole(firstBaseline, fresh) ||
        fresh.mode !== firstBaseline.mode ||
        (setup && sourceKey(fresh.legacyEntries) !== sourceKey(firstBaseline.legacyEntries))
      ) {
        setLocked(true)
        setError(
          'تغير دور الموظف أو إعداد أماكنه. مسودتك محفوظة؛ أغلق النافذة وافتح الإعداد الحالي من جديد.',
        )
        return
      }
      if (setup) {
        setLocked(true)
        setError(
          'تغيرت القائمة الكاملة أثناء الإعداد. مسودتك محفوظة؛ أغلق النافذة وراجع القائمة الحالية قبل إعادة اعتمادها.',
        )
        return
      }
      try {
        changeEntries(fresh.current?.entries ?? [])
      } catch (e) {
        setLocked(true)
        setError(workPlaceErrorMessage(e))
        return
      }
      setBaseline(fresh)
      setConflict(false)
      setError(null)
      setNotice('تم تحديث البيانات. مسودتك وباقي أماكن العمل محفوظة؛ راجع الملخص ثم احفظ.')
    } catch (e) {
      if (e instanceof ApiError && [401, 403, 404].includes(e.status)) setDenied(true)
      setError(workPlaceErrorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  const save = async () => {
    if (sending.current || busy || locked || !writable || !sameRole || conflict)
      throw new WorkPlaceDraftError('راجع أماكن العمل الحالية قبل الحفظ.')
    if (setup && !acknowledged) {
      setError('راجع القائمة وحدد موافقتك على اعتمادها بدل التعيينات السابقة.')
      throw new WorkPlaceDraftError('راجع أماكن العمل أولًا')
    }
    let body
    try {
      body = validate(changeEntries(baseline.current?.entries ?? []))
    } catch (e) {
      setError(workPlaceErrorMessage(e))
      throw e
    }
    sending.current = true
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      // Read current role/source before the existing revision-guarded write.
      const fresh = await refresh()
      if (
        !sameWorkPlaceRole(firstBaseline, fresh) ||
        fresh.mode !== baseline.mode ||
        (setup && sourceKey(fresh.legacyEntries) !== sourceKey(firstBaseline.legacyEntries))
      ) {
        setLocked(true)
        throw new WorkPlaceDraftError(
          'تغير دور الموظف أو أماكنه السابقة. أغلق النافذة وراجع البيانات الحالية.',
        )
      }
      if (fresh.revision !== baseline.revision) {
        setConflict(true)
        throw new WorkPlaceDraftError(
          'عدّل مستخدم آخر أماكن العمل. حدّث البيانات مع الاحتفاظ بالمسودة قبل الحفظ.',
        )
      }
      await api<Detail>(endpoint, { method: 'PUT', body })
      await onSaved()
      toast.success(
        setup
          ? 'تم اعتماد أماكن العمل بفترات واضحة'
          : removing
            ? 'تم إيقاف المكان وحفظ تاريخه'
            : 'تم حفظ مكان العمل',
      )
      onClose()
    } catch (e) {
      if (e instanceof ApiError && [401, 403, 404].includes(e.status)) setDenied(true)
      else if (!(e instanceof ApiError) || e.status === 409 || e.status >= 500) setConflict(true)
      setError(workPlaceErrorMessage(e))
      throw e
    } finally {
      sending.current = false
      setBusy(false)
    }
  }
  const state = original ? workPlaceStatus(original, baseline.today) : null
  const title = setup
    ? 'تحديد فترات أماكن العمل'
    : action.type === 'add'
      ? 'إضافة مكان عمل'
      : !removing
        ? 'تعديل مكان العمل'
        : state === 'ended'
          ? 'أرشفة مكان العمل'
          : state === 'upcoming'
            ? 'إلغاء مكان العمل القادم'
            : 'إيقاف مكان العمل'
  const button = setup
    ? 'اعتماد أماكن العمل'
    : !removing
      ? 'حفظ مكان العمل'
      : state === 'ended'
        ? 'تأكيد الأرشفة'
        : state === 'upcoming'
          ? 'تأكيد الإلغاء'
          : 'تأكيد الإيقاف'
  const close = () => {
    if (!busy) {
      if (dirty) setDiscard(true)
      else onClose()
    }
  }
  if (!allowed)
    return (
      <Dialog open title={title} onOpenChange={(v) => !v && onClose()}>
        <Alert tone="danger">لم تعد لديك صلاحية إدارة أماكن العمل.</Alert>
      </Dialog>
    )
  return (
    <>
      <DraftGuard
        dirty={dirty && !busy}
        save={save}
        discard={onClose}
        canSave={!locked && !conflict && writable && sameRole}
      />
      <Dialog
        open
        wide={setup}
        title={title}
        description={
          setup
            ? 'راجع جميع الأماكن الحالية واختر تواريخها صراحةً قبل اعتماد القائمة.'
            : removing
              ? 'سيُزال هذا المكان وحده من القائمة الحالية، ويظل تاريخه وباقي الأماكن محفوظين.'
              : 'حدد مكان عمل واحدًا. باقي الأماكن تظل محفوظة.'
        }
        onOpenChange={(v) => !v && close()}
        footer={
          <>
            <Button variant="outline" disabled={busy} onClick={close}>
              إلغاء
            </Button>
            <Button
              variant={removing ? 'danger' : 'primary'}
              loading={busy}
              disabled={!writable || locked || conflict || !sameRole || (setup && !acknowledged)}
              onClick={() => void save().catch(() => undefined)}
            >
              {button}
            </Button>
          </>
        }
      >
        <div className="min-w-0 space-y-4">
          {!sameRole ? (
            <Alert tone="warning">تغير دور الموظف؛ أغلق النافذة وافتح أماكن العمل من جديد.</Alert>
          ) : null}
          {error ? <Alert tone={conflict || locked ? 'warning' : 'danger'}>{error}</Alert> : null}
          {notice ? <Alert>{notice}</Alert> : null}
          {conflict && !locked ? (
            <Button variant="outline" loading={busy} onClick={() => void reload()}>
              تحديث البيانات مع الاحتفاظ بالمسودة
            </Button>
          ) : null}
          {setup ? (
            <>
              <Alert tone="warning">
                الحفظ الأول يعتمد هذه القائمة بدل التعيينات السابقة. لا نختار تواريخ بدلًا منك. راجع
                كل مكان حتى لا يُسحب الوصول إلى فرع أو فصل بالخطأ.
              </Alert>
              <div className="space-y-4">
                {setupEntries.map((e, i) => (
                  <section
                    key={e.key}
                    aria-label={`المكان ${i + 1}`}
                    className="min-w-0 rounded-xl border border-border p-3"
                  >
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <h3 className="font-bold">المكان {i + 1}</h3>
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={busy || locked}
                        onClick={() => setSetupEntries((old) => old.filter((v) => v.key !== e.key))}
                      >
                        إزالة المكان {i + 1}
                      </Button>
                    </div>
                    <PlaceFields
                      entry={e}
                      branches={branches}
                      classes={classes}
                      branchOnly={branchOnly}
                      classOnly={classOnly}
                      teacher={baseline.role === 'teacher'}
                      disabled={busy || locked}
                      suffix={` ${i + 1}`}
                      onChange={(next) =>
                        setSetupEntries((old) =>
                          old.map((v) => (v.key === e.key ? { ...next, key: e.key } : v)),
                        )
                      }
                    />
                  </section>
                ))}
              </div>
              {!setupEntries.length ? (
                <Alert tone="warning">
                  القائمة فارغة. اعتمادها يسحب نطاق عمل الحضانة كله؛ يمكنك إضافة مكان قبل الحفظ.
                </Alert>
              ) : null}
              <Button
                variant="outline"
                disabled={busy || locked || setupEntries.length >= 100}
                onClick={() =>
                  setSetupEntries((old) => [...old, { ...empty, key: crypto.randomUUID() }])
                }
              >
                إضافة مكان
              </Button>
              <Field label="سبب التغيير" required>
                {(p) => (
                  <Input
                    {...p}
                    value={reason}
                    disabled={busy || locked}
                    maxLength={1000}
                    onChange={(e) => setReason(e.target.value)}
                  />
                )}
              </Field>
              <Checkbox
                label="راجعت أماكن العمل والتواريخ وأوافق على اعتماد هذه القائمة بدل التعيينات السابقة"
                checked={acknowledged}
                disabled={busy || locked}
                onChange={(e) => setAcknowledged(e.target.checked)}
              />
            </>
          ) : removing ? (
            <PlaceSummary entry={original!} branches={branches} classes={classes} />
          ) : (
            <PlaceFields
              entry={entry}
              branches={branches}
              classes={classes}
              branchOnly={branchOnly}
              classOnly={classOnly}
              teacher={baseline.role === 'teacher'}
              disabled={busy || locked}
              onChange={setEntry}
            />
          )}
          {!setup ? (
            <details className="rounded-xl border border-border p-3 text-sm">
              <summary className="cursor-pointer font-semibold">تفاصيل إضافية</summary>
              <div className="mt-3 space-y-4">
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
          ) : null}
          {!removing && !setup ? (
            <div className="rounded-xl bg-bg p-3 text-sm" aria-label="ملخص مكان العمل">
              <p className="mb-2 font-bold">راجع قبل الحفظ</p>
              <PlaceSummary entry={entry} branches={branches} classes={classes} />
              {entry.validFrom && workPlaceStatus(entry, baseline.today) === 'upcoming' ? (
                <p className="mt-2 font-medium">هذا المكان مستقبلي ولا يمنح وصولًا حاليًا.</p>
              ) : entry.validFrom && workPlaceStatus(entry, baseline.today) === 'ended' ? (
                <p className="mt-2 font-medium">انتهت فترة هذا المكان ولا يمنح وصولًا حاليًا.</p>
              ) : null}
              <p className="mt-2 text-muted">
                هذا المكان يحدد نطاق البيانات فقط. الصلاحيات من دور الموظف، ولا يتغير الراتب أو دوام
                الحضور.
              </p>
            </div>
          ) : null}
        </div>
      </Dialog>
      <Dialog
        open={discard}
        title="ترك مكان عمل غير محفوظ؟"
        description="ستُفقد تغييرات هذه النافذة فقط؛ الأماكن المحفوظة لا تتغير."
        onOpenChange={(v) => !v && setDiscard(false)}
        footer={
          <>
            <Button variant="outline" onClick={() => setDiscard(false)}>
              متابعة التعديل
            </Button>
            <Button variant="danger" onClick={onClose}>
              تجاهل التغييرات
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted">الأماكن المعتمدة وسجلها يظلان محفوظين.</p>
      </Dialog>
    </>
  )
}

function PlaceFields({
  entry,
  branches,
  classes,
  branchOnly,
  classOnly,
  teacher,
  disabled,
  suffix = '',
  onChange,
}: {
  entry: Entry
  branches: Branch[]
  classes: Class[]
  branchOnly: boolean
  classOnly: boolean
  teacher: boolean
  disabled: boolean
  suffix?: string
  onChange: (e: Entry) => void
}) {
  const patch = (value: Partial<Entry>) => onChange({ ...entry, ...value })
  return (
    <fieldset disabled={disabled} className="min-w-0 space-y-4">
      <Field label={`الفرع${suffix}`} required>
        {(p) => (
          <Select
            {...p}
            value={entry.branchId}
            onChange={(e) => patch({ branchId: e.target.value, classId: null })}
          >
            <option value="">اختر الفرع</option>
            {entry.branchId && !branches.some((b) => b.id === entry.branchId) ? (
              <option value={entry.branchId}>الفرع المحفوظ</option>
            ) : null}
            {branches.map((b) => (
              <option key={b.id} value={b.id} disabled={b.status !== 'active'}>
                {b.name}
                {b.status !== 'active' ? ' (غير نشط)' : ''}
              </option>
            ))}
          </Select>
        )}
      </Field>
      {!branchOnly ? (
        <Field
          label={`${teacher ? 'الفصل أو الفرع' : 'الفصل'}${suffix}`}
          required={classOnly}
          hint={
            teacher
              ? 'اختيار العمل في الفرع فقط لا يفتح كل فصوله. اختر فصلًا لإتاحة بياناته حسب الصلاحيات.'
              : undefined
          }
        >
          {(p) => (
            <Select
              {...p}
              disabled={disabled || !entry.branchId}
              value={entry.classId ?? ''}
              onChange={(e) => patch({ classId: e.target.value || null })}
            >
              <option value="">{classOnly ? 'اختر الفصل' : 'العمل في الفرع فقط'}</option>
              {entry.classId &&
              !classes.some((c) => c.id === entry.classId && c.branchId === entry.branchId) ? (
                <option value={entry.classId}>الفصل المحفوظ</option>
              ) : null}
              {classes
                .filter((c) => c.branchId === entry.branchId)
                .map((c) => (
                  <option key={c.id} value={c.id} disabled={c.status !== 'active'}>
                    {c.name}
                    {c.status !== 'active' ? ' (غير نشط)' : ''}
                  </option>
                ))}
            </Select>
          )}
        </Field>
      ) : null}
      {branchOnly && entry.classId ? (
        <Alert tone="warning">
          هذا الفصل لا يناسب دورًا يعمل على مستوى الفرع. راجع تحويله صراحةً قبل الحفظ.
          <Button className="mt-2" variant="outline" onClick={() => patch({ classId: null })}>
            اعتماد الفرع بدل الفصل
          </Button>
        </Alert>
      ) : null}
      <Field label={suffix ? `يبدأ المكان${suffix} من` : 'يبدأ من'} required>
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
      <details className="rounded-xl border border-border p-3 text-sm">
        <summary className="cursor-pointer font-semibold">تاريخ نهاية اختياري</summary>
        <div className="mt-3">
          <Field
            label={suffix ? `ينتهي المكان${suffix} في` : 'ينتهي في'}
            hint="يشمل يوم النهاية. اتركه فارغًا إذا لم تحدد موعد انتهاء."
          >
            {(p) => (
              <Input
                {...p}
                className={styles.date}
                type="date"
                min={entry.validFrom || undefined}
                value={entry.validUntil ?? ''}
                onChange={(e) => patch({ validUntil: e.target.value || null })}
              />
            )}
          </Field>
        </div>
      </details>
    </fieldset>
  )
}
