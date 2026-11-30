'use client'

import {
  updateStaffServiceAssignmentsSchema,
  type EducationService,
  type ServiceGroup,
  type StaffServiceAssignmentEntry,
  type StaffServiceAssignmentsDetail,
} from '@fk/shared'
import { Alert, Badge, Button, Card, Dialog, Field, Input, Select, Spinner, Textarea } from '@fk/ui'
import { useQuery } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { api, ApiError } from '@/lib/api'
import { errorMessage } from '@/lib/errors'
import { formatDate, formatDateTime } from '@/lib/format'
import { readAllPages } from '@/lib/hooks'
import { readBranchOptions } from '@/lib/branch-options'
import { useMe } from '@/lib/session'
import { serviceActorKey } from '@/lib/service-scopes'
import { DraftGuard } from '@/components/draft-guard'
import styles from './staff-service-assignments.module.css'

type Draft = StaffServiceAssignmentEntry & { key: string }
export function StaffServiceAssignmentsCard({
  userId,
  onSaved,
}: {
  userId: string
  onSaved: () => Promise<void>
}) {
  const me = useMe()
  const actor = serviceActorKey(me)
  const allowed = me.role === 'super_admin'
  const [open, setOpen] = useState(false)
  const path = `/users/${userId}/service-assignments`
  const detail = useQuery({
    queryKey: ['staff-service-assignments', userId, actor],
    queryFn: ({ signal }) => api<StaffServiceAssignmentsDetail>(path, { signal }),
    enabled: allowed,
    staleTime: 0,
    refetchOnWindowFocus: 'always',
  })
  if (!allowed) return null
  return (
    <Card
      id="user-service-assignments"
      role="region"
      aria-labelledby="user-service-assignments-heading"
      className="min-w-0 scroll-mt-24 lg:col-span-2"
    >
      <h2 id="user-service-assignments-heading" className="mb-2 font-bold">
        تكليفات الخدمات
      </h2>
      <p className="mb-3 text-sm text-muted">
        الخدمات والمجموعات التي يعمل عليها الموظف مستقلة عن تكليفاته في الحضانة.
      </p>
      {detail.isPending ? (
        <Spinner label="جارٍ تحميل تكليفات الخدمات…" />
      ) : detail.isError ? (
        <Alert tone="danger">
          {errorMessage(detail.error)}
          <Button variant="outline" onClick={() => void detail.refetch()}>
            إعادة المحاولة
          </Button>
        </Alert>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap gap-2">
            <Badge>
              {detail.data.assignmentConfigured ? 'تكليفات محفوظة' : 'لم تحدد تكليفات خدمات'}
            </Badge>
            <Badge>التكليفات المتاحة اليوم: {detail.data.effectiveEntries.length}</Badge>
          </div>
          {!detail.data.configurationMatchesRole ? (
            <Alert tone="warning" className="mb-3">
              تغير دور الموظف أو نطاقه. احفظ تكليفًا مناسبًا للدور الحالي لاستعادة الوصول.
            </Alert>
          ) : null}
          {!detail.data.hasServicePermission ? (
            <Alert tone="info" className="mb-3">
              يحتاج الموظف صلاحية «الخدمات» و«عرض الخدمات والمجموعات» بجانب التكليف الساري.
            </Alert>
          ) : null}
          <Button variant="outline" onClick={() => setOpen(true)}>
            إدارة تكليفات الخدمات
          </Button>
        </>
      )}
      {open && detail.data && !detail.isError ? (
        <ServiceAssignmentEditor
          key={`${actor}:${userId}`}
          initial={detail.data}
          path={path}
          onClose={() => setOpen(false)}
          onSaved={async () => {
            await detail.refetch()
            await onSaved()
            setOpen(false)
          }}
        />
      ) : null}
    </Card>
  )
}
function ServiceAssignmentEditor({
  initial,
  path,
  onClose,
  onSaved,
}: {
  initial: StaffServiceAssignmentsDetail
  path: string
  onClose: () => void
  onSaved: () => Promise<void>
}) {
  const me = useMe()
  const actor = serviceActorKey(me)
  const allowed = me.role === 'super_admin'
  const [base, setBase] = useState(initial)
  const [entries, setEntries] = useState<Draft[]>(
    () => initial.current?.entries.map((e) => ({ ...e, key: crypto.randomUUID() })) ?? [],
  )
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [conflict, setConflict] = useState(false)
  const [discard, setDiscard] = useState(false)
  const [denied, setDenied] = useState(false)
  const catalog = useQuery({
    queryKey: ['staff-service-catalog', actor],
    enabled: allowed,
    staleTime: 0,
    queryFn: async ({ signal }) => {
      const [services, branches] = await Promise.all([
        readAllPages<EducationService>('/services', {}, signal),
        readBranchOptions(signal),
      ])
      const groupLists = await Promise.all(
        services.map((s) => readAllPages<ServiceGroup>(`/services/${s.id}/groups`, {}, signal)),
      )
      return { services, branches, groups: groupLists.flat() }
    },
  })
  const dirty =
    !!reason ||
    JSON.stringify(entries.map(({ key: _key, ...e }) => e)) !==
      JSON.stringify(initial.current?.entries ?? [])
  const close = () => {
    if (!busy) {
      if (dirty) setDiscard(true)
      else onClose()
    }
  }
  const needsGroup = base.scopeMode === 'classes'
  const services = catalog.data?.services ?? []
  const branches = catalog.data?.branches ?? []
  const groups = catalog.data?.groups ?? []
  const update = (key: string, patch: Partial<Draft>) =>
    setEntries((rows) => rows.map((e) => (e.key === key ? { ...e, ...patch } : e)))
  async function save(event?: FormEvent) {
    event?.preventDefault()
    if (busy || !allowed || conflict || !catalog.data || catalog.isError)
      throw new Error('راجع التكليفات قبل الحفظ')
    const body = {
      expectedRevision: base.revision,
      expectedRole: { role: base.role, customRoleId: base.customRoleId, scopeMode: base.scopeMode },
      reason,
      entries: entries.map(({ key: _key, ...e }) => e),
    }
    const valid = updateStaffServiceAssignmentsSchema.safeParse(body)
    if (!valid.success) {
      const message = valid.error.issues[0]?.message ?? 'راجع بيانات التكليف'
      setError(message)
      if (!event) throw new Error(message)
      return
    }
    setBusy(true)
    setError('')
    try {
      await api(path, { method: 'PUT', body: valid.data })
      toast.success('تم حفظ تكليفات الخدمات')
      await onSaved()
    } catch (e) {
      setError(errorMessage(e))
      if (e instanceof ApiError && [403, 404].includes(e.status)) setDenied(true)
      if (e instanceof ApiError && e.status === 409) setConflict(true)
      if (!event) throw e
    } finally {
      setBusy(false)
    }
  }
  if (denied || (catalog.error instanceof ApiError && [403, 404].includes(catalog.error.status)))
    return (
      <Dialog open title="تعذر الوصول إلى التكليفات" onOpenChange={(v) => !v && onClose()}>
        <Alert tone="danger">لم تعد لديك صلاحية إدارة هذه التكليفات.</Alert>
        <Button className="mt-3" onClick={onClose}>
          إغلاق
        </Button>
      </Dialog>
    )
  return (
    <>
      <Dialog
        open
        wide
        title="تكليفات الموظف في الخدمات"
        description="حفظ القائمة يستبدل جميع تكليفات الخدمات السابقة. القائمة الفارغة تسحب الوصول إلى الخدمات."
        onOpenChange={(v) => !v && close()}
      >
        <form
          className="grid min-w-0 gap-4 [&_button]:max-w-full [&_button]:whitespace-normal"
          onSubmit={save}
        >
          {error ? <Alert tone="danger">{error}</Alert> : null}
          {conflict ? (
            <Alert tone="warning">
              يوجد إصدار أحدث. مسودتك محفوظة للمراجعة.
              <Button
                variant="outline"
                disabled={busy}
                onClick={async () => {
                  setBusy(true)
                  try {
                    const latest = await api<StaffServiceAssignmentsDetail>(path)
                    setBase(latest)
                    setConflict(false)
                    setError('')
                  } catch (e) {
                    setError(errorMessage(e))
                    if (e instanceof ApiError && [403, 404].includes(e.status)) setDenied(true)
                  } finally {
                    setBusy(false)
                  }
                }}
              >
                تحميل الإصدار الحالي مع الاحتفاظ بالمسودة
              </Button>
            </Alert>
          ) : null}
          {catalog.isPending ? (
            <Spinner label="جارٍ تحميل خيارات الخدمات…" />
          ) : catalog.isError ? (
            <Alert tone="danger">
              {errorMessage(catalog.error)}
              <Button variant="outline" onClick={() => void catalog.refetch()}>
                إعادة تحميل الخيارات
              </Button>
            </Alert>
          ) : (
            <>
              {!services.length ? (
                <Alert tone="info">عرّف خدمة ومجموعاتها من صفحة الخدمات أولًا.</Alert>
              ) : null}
              {!entries.length ? (
                <p className="text-sm text-muted">
                  القائمة فارغة؛ حفظها يسحب وصول الموظف إلى جميع الخدمات.
                </p>
              ) : null}
              {entries.map((e, index) => (
                <fieldset
                  key={e.key}
                  disabled={busy}
                  className="grid min-w-0 gap-3 rounded-xl border border-control-border p-3 sm:grid-cols-2"
                >
                  <legend className="px-2 text-sm font-bold">تكليف خدمة {index + 1}</legend>
                  <Field label={`الخدمة ${index + 1}`} required>
                    {(p) => (
                      <Select
                        {...p}
                        required
                        value={e.serviceId}
                        onChange={(v) =>
                          update(e.key, { serviceId: v.target.value, groupId: null })
                        }
                      >
                        <option value="">اختر الخدمة</option>
                        {e.serviceId && !services.some((s) => s.id === e.serviceId) ? (
                          <option value={e.serviceId}>خدمة محفوظة غير متاحة</option>
                        ) : null}
                        {services.map((s) => (
                          <option key={s.id} value={s.id} disabled={s.status !== 'active'}>
                            {s.name}
                            {s.status === 'inactive' ? ' — غير نشطة' : ''}
                          </option>
                        ))}
                      </Select>
                    )}
                  </Field>
                  <Field label={`الفرع ${index + 1}`} required>
                    {(p) => (
                      <Select
                        {...p}
                        required
                        value={e.branchId}
                        onChange={(v) => update(e.key, { branchId: v.target.value, groupId: null })}
                      >
                        <option value="">اختر الفرع</option>
                        {e.branchId && !branches.some((b) => b.id === e.branchId) ? (
                          <option value={e.branchId}>فرع محفوظ غير متاح</option>
                        ) : null}
                        {branches.map((b) => (
                          <option key={b.id} value={b.id} disabled={b.status !== 'active'}>
                            {b.name}
                            {b.status === 'inactive' ? ' — غير نشط' : ''}
                          </option>
                        ))}
                      </Select>
                    )}
                  </Field>
                  {needsGroup ? (
                    <Field label={`المجموعة ${index + 1}`} required>
                      {(p) => (
                        <Select
                          {...p}
                          required
                          value={e.groupId ?? ''}
                          onChange={(v) => update(e.key, { groupId: v.target.value || null })}
                        >
                          <option value="">اختر المجموعة</option>
                          {e.groupId &&
                          !groups.some(
                            (g) =>
                              g.id === e.groupId &&
                              g.serviceId === e.serviceId &&
                              g.branchId === e.branchId,
                          ) ? (
                            <option value={e.groupId}>مجموعة محفوظة غير متاحة</option>
                          ) : null}
                          {groups
                            .filter((g) => g.serviceId === e.serviceId && g.branchId === e.branchId)
                            .map((g) => (
                              <option key={g.id} value={g.id} disabled={g.status !== 'active'}>
                                {g.name} — {g.deliveryMode === 'online' ? 'أونلاين' : 'حضوري'}
                                {g.status === 'inactive' ? ' — غير نشطة' : ''}
                              </option>
                            ))}
                        </Select>
                      )}
                    </Field>
                  ) : (
                    <div className="self-center text-sm text-muted">
                      {e.groupId ? (
                        <Alert tone="warning">
                          هذا التكليف لمجموعة والدور الحالي يستخدم نطاق الفرع. راجع التوسيع قبل
                          الحفظ.
                          <Button
                            variant="outline"
                            onClick={() => update(e.key, { groupId: null })}
                          >
                            تحويل إلى نطاق الفرع
                          </Button>
                        </Alert>
                      ) : (
                        <p>نطاق جميع مجموعات الخدمة في هذا الفرع.</p>
                      )}
                    </div>
                  )}
                  <Field label={`بداية السريان ${index + 1}`} required>
                    {(p) => (
                      <Input
                        {...p}
                        type="date"
                        className={styles.date}
                        required
                        min="0001-01-01"
                        value={e.validFrom}
                        onChange={(v) => update(e.key, { validFrom: v.target.value })}
                      />
                    )}
                  </Field>
                  <Field
                    label={`نهاية السريان ${index + 1}`}
                    hint="اتركها فارغة إذا لم يحدد تاريخ نهاية."
                  >
                    {(p) => (
                      <Input
                        {...p}
                        type="date"
                        className={styles.date}
                        min={e.validFrom || '0001-01-01'}
                        value={e.validUntil ?? ''}
                        onChange={(v) => update(e.key, { validUntil: v.target.value || null })}
                      />
                    )}
                  </Field>
                  <Button
                    variant="ghost"
                    onClick={() => setEntries((rows) => rows.filter((row) => row.key !== e.key))}
                    aria-label={`حذف تكليف الخدمة ${index + 1}`}
                  >
                    حذف التكليف
                  </Button>
                </fieldset>
              ))}
              <Button
                variant="outline"
                disabled={busy || entries.length >= 100 || !services.length}
                onClick={() =>
                  setEntries((rows) => [
                    ...rows,
                    {
                      key: crypto.randomUUID(),
                      serviceId: '',
                      branchId: '',
                      groupId: null,
                      validFrom: '',
                      validUntil: null,
                    },
                  ])
                }
              >
                إضافة تكليف خدمة
              </Button>
            </>
          )}
          <Field label="سبب تغيير تكليفات الخدمات" required>
            {(p) => (
              <Textarea
                {...p}
                required
                maxLength={1000}
                value={reason}
                disabled={busy}
                onChange={(e) => setReason(e.target.value)}
              />
            )}
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button
              type="submit"
              loading={busy}
              disabled={!allowed || conflict || catalog.isPending || catalog.isError}
            >
              حفظ تكليفات الخدمات
            </Button>
            <Button variant="outline" onClick={close} disabled={busy}>
              إلغاء
            </Button>
          </div>
          <details>
            <summary className="cursor-pointer font-bold">سجل تكليفات الخدمات</summary>
            <div className="mt-3 grid gap-3">
              {base.history.length ? (
                base.history.map((v) => (
                  <div
                    key={v.revision}
                    className="min-w-0 rounded-xl border border-control-border p-3 text-sm"
                  >
                    <p className="font-bold">
                      الإصدار {v.revision} · {formatDateTime(v.createdAt)}
                    </p>
                    <p className="my-2 break-words">{v.reason}</p>
                    {v.entries.length ? (
                      v.entries.map((e, i) => (
                        <p key={i} className="mb-1 break-words">
                          {services.find((s) => s.id === e.serviceId)?.name ?? 'خدمة محفوظة'} ·{' '}
                          {branches.find((b) => b.id === e.branchId)?.name ?? 'فرع محفوظ'} ·{' '}
                          {e.groupId
                            ? (groups.find((g) => g.id === e.groupId)?.name ?? 'مجموعة محفوظة')
                            : 'نطاق الفرع'}{' '}
                          · {formatDate(e.validFrom)} —{' '}
                          {e.validUntil ? formatDate(e.validUntil) : 'بدون نهاية محددة'}
                        </p>
                      ))
                    ) : (
                      <p>سحب جميع تكليفات الخدمات</p>
                    )}
                  </div>
                ))
              ) : (
                <p className="text-sm text-muted">لا توجد إصدارات محفوظة.</p>
              )}
            </div>
          </details>
        </form>
      </Dialog>
      <Dialog open={discard} title="تجاهل مسودة التكليفات؟" onOpenChange={setDiscard}>
        <p className="mb-4">لم تحفظ تعديلات تكليفات الخدمات.</p>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => setDiscard(false)}>
            متابعة التعديل
          </Button>
          <Button onClick={onClose}>تجاهل وإغلاق</Button>
        </div>
      </Dialog>
      <DraftGuard
        dirty={dirty && !busy}
        save={() => save()}
        discard={onClose}
        canSave={allowed && !conflict && !catalog.isPending && !catalog.isError}
      />
    </>
  )
}
