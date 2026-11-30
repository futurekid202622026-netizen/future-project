'use client'

import type { EducationService, ServiceGroup } from '@fk/shared'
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
import { useQuery } from '@tanstack/react-query'
import Link from 'next/link'
import { useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { api, ApiError } from '@/lib/api'
import { errorMessage } from '@/lib/errors'
import { useDebounced } from '@/lib/hooks'
import { readBranchOptions } from '@/lib/branch-options'
import { useMe } from '@/lib/session'
import { canReadServices, serviceActorKey, useServiceList } from '@/lib/service-scopes'
import { DraftGuard } from '@/components/draft-guard'

type Editor =
  | { kind: 'service'; value: EducationService | null }
  | { kind: 'group'; service: EducationService; value: ServiceGroup | null }
export default function ServicesPage() {
  const me = useMe()
  const actor = serviceActorKey(me)
  const allowed = canReadServices(me)
  const admin = me.role === 'super_admin'
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('')
  const [selected, setSelected] = useState<EducationService | null>(null)
  const [editor, setEditor] = useState<Editor | null>(null)
  const q = useDebounced(search.trim())
  const list = useServiceList<EducationService>(
    ['education-services', actor],
    '/services',
    { q: q || null, status: status || null },
    allowed,
  )
  const groups = useServiceList<ServiceGroup>(
    ['service-groups', actor, selected?.id],
    `/services/${selected?.id ?? ''}/groups`,
    {},
    allowed && !!selected,
  )
  if (!allowed) return <Alert tone="danger">ليست لديك صلاحية عرض الخدمات والمجموعات.</Alert>
  const blocked =
    list.isError || (groups.error instanceof ApiError && [403, 404].includes(groups.error.status))
  return (
    <div className="min-w-0">
      <PageHeader
        title="الخدمات والمجموعات"
        description="تعريف الخدمات التعليمية ومجموعاتها وتحديد نطاق عمل الموظفين."
        actions={
          admin ? (
            <Button onClick={() => setEditor({ kind: 'service', value: null })}>إضافة خدمة</Button>
          ) : null
        }
      />
      <Alert tone="info" className="mb-5">
        عرض المجموعات يحتاج صلاحية الخدمات وتكليفًا ساريًا. تكليفات الحضانة مستقلة عن هذه الخدمات.
      </Alert>
      <details className="mb-5 rounded-xl border border-border bg-surface p-4 text-sm">
        <summary className="cursor-pointer font-bold">
          ما الفرق بين الخدمة والمجموعة والسياسات؟
        </summary>
        <div className="mt-3 space-y-2 leading-relaxed">
          <p>
            <strong>الخدمة:</strong> النشاط التعليمي، مثل اللغة العربية أو البرمجة.
          </p>
          <p>
            <strong>المجموعة:</strong> مجموعة داخل الخدمة، لها اسم وفرع مسؤول وطريقة تقديم حضوري أو
            أونلاين. يمكن إنشاؤها قبل تجهيز السياسة والسعر.
          </p>
          <p>
            <strong>السياسات:</strong> قواعد الخدمة، مثل من يختار المجموعة وهل يتأكد المقعد قبل
            السداد أو بعده. بقية أنواع السياسات تحفظ كوثائق إلى أن يكتمل ربطها بالتشغيل.
          </p>
          <p>
            <strong>الإصدارات:</strong> نسخ محفوظة للتغييرات؛ اعتماد نسخة جديدة لا يغير اتفاقًا
            قديمًا تلقائيًا.
          </p>
          <p>
            <strong>إعدادات المجموعة:</strong> من «خطة السعر والسن والسعة» تحدد السعر وخيارات السداد
            والسن وعدد الأماكن المعتمد.
          </p>
        </div>
      </details>
      <Card className="mb-5 grid gap-3 sm:grid-cols-2">
        <Field label="بحث الخدمات">
          {(p) => (
            <Input
              {...p}
              type="search"
              maxLength={100}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          )}
        </Field>
        <Field label="حالة الخدمة">
          {(p) => (
            <Select {...p} value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">كل الحالات</option>
              <option value="active">نشطة</option>
              <option value="inactive">غير نشطة</option>
            </Select>
          )}
        </Field>
      </Card>
      {list.isPending ? (
        <Spinner label="جارٍ تحميل الخدمات…" />
      ) : list.isError ? (
        <Alert tone="danger">
          {errorMessage(list.error)}
          <Button variant="outline" onClick={() => void list.refetch()}>
            إعادة المحاولة
          </Button>
        </Alert>
      ) : (
        <>
          {!list.items.length ? (
            <Card>لا توجد خدمات متاحة ضمن صلاحياتك وتكليفاتك الحالية.</Card>
          ) : (
            <div className="grid min-w-0 gap-4 md:grid-cols-2 xl:grid-cols-3">
              {list.items.map((s) => (
                <Card key={s.id} className="min-w-0">
                  <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
                    <h2 className="min-w-0 break-words font-bold">{s.name}</h2>
                    <Badge tone={s.status === 'active' ? 'success' : 'neutral'}>
                      {s.status === 'active' ? 'نشطة' : 'غير نشطة'}
                    </Badge>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {admin ? (
                      <Link
                        className="inline-flex min-h-11 items-center rounded-lg px-3 text-link underline"
                        href={`/app/services/${s.id}/policies`}
                      >
                        قواعد الاشتراك
                      </Link>
                    ) : null}
                    <Button
                      variant="outline"
                      onClick={() => setSelected(s)}
                      aria-label={`عرض مجموعات ${s.name}`}
                    >
                      عرض المجموعات
                    </Button>
                    {admin ? (
                      <Button
                        variant="ghost"
                        onClick={() => setEditor({ kind: 'service', value: s })}
                        aria-label={`تعديل ${s.name}`}
                      >
                        تعديل
                      </Button>
                    ) : null}
                  </div>
                </Card>
              ))}
            </div>
          )}
          {list.hasNextPage ? (
            <Button
              className="mt-4"
              variant="outline"
              loading={list.isFetchingNextPage}
              onClick={() => void list.fetchNextPage()}
            >
              تحميل خدمات أخرى
            </Button>
          ) : null}
        </>
      )}
      {selected && !blocked ? (
        <section aria-labelledby="service-groups-heading" className="mt-7 min-w-0">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h2 id="service-groups-heading" className="min-w-0 break-words text-lg font-bold">
              مجموعات {selected.name}
            </h2>
            <div className="flex flex-wrap gap-2">
              {admin ? (
                <Button
                  disabled={selected.status !== 'active'}
                  onClick={() => setEditor({ kind: 'group', service: selected, value: null })}
                >
                  إضافة مجموعة
                </Button>
              ) : null}
              <Button variant="ghost" onClick={() => setSelected(null)}>
                إغلاق المجموعات
              </Button>
            </div>
          </div>
          {groups.isPending ? (
            <Spinner label="جارٍ تحميل المجموعات…" />
          ) : groups.isError ? (
            <Alert tone="danger">
              {errorMessage(groups.error)}
              <Button variant="outline" onClick={() => void groups.refetch()}>
                إعادة المحاولة
              </Button>
            </Alert>
          ) : (
            <>
              {!groups.items.length ? (
                <Card>لا توجد مجموعات متاحة لهذه الخدمة.</Card>
              ) : (
                <div className="grid gap-4 md:grid-cols-2">
                  {groups.items.map((g) => (
                    <Card key={g.id} className="min-w-0">
                      <h3 className="break-words font-bold">{g.name}</h3>
                      <p className="my-2 text-sm text-muted">
                        {g.branchName ?? 'فرع المجموعة'} ·{' '}
                        {g.deliveryMode === 'online' ? 'أونلاين' : 'حضوري'}
                      </p>
                      <div className="flex flex-wrap items-center gap-2">
                        {admin ? (
                          <Link
                            className="text-sm text-link underline"
                            href={`/app/services/${selected.id}/groups/${g.id}/offer`}
                          >
                            خطة السعر والسن والسعة
                          </Link>
                        ) : null}
                        <Badge tone={g.status === 'active' ? 'success' : 'neutral'}>
                          {g.status === 'active' ? 'نشطة' : 'غير نشطة'}
                        </Badge>
                        {admin ? (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() =>
                              setEditor({ kind: 'group', service: selected, value: g })
                            }
                            aria-label={`تعديل مجموعة ${g.name}`}
                          >
                            تعديل المجموعة
                          </Button>
                        ) : null}
                      </div>
                    </Card>
                  ))}
                </div>
              )}
              {groups.hasNextPage ? (
                <Button
                  className="mt-4"
                  variant="outline"
                  loading={groups.isFetchingNextPage}
                  onClick={() => void groups.fetchNextPage()}
                >
                  تحميل مجموعات أخرى
                </Button>
              ) : null}
            </>
          )}
        </section>
      ) : null}
      {selected && blocked ? (
        <Alert tone="danger" className="mt-4">
          تعذر التحقق من وصولك الحالي للمجموعات.
          <Button
            variant="outline"
            onClick={() => {
              void list.refetch()
              void groups.refetch()
            }}
          >
            إعادة التحقق
          </Button>
        </Alert>
      ) : null}
      {editor && admin && !blocked ? (
        <CatalogEditor
          key={`${actor}:${editor.kind}:${editor.value?.id ?? 'new'}`}
          editor={editor}
          onClose={() => setEditor(null)}
          onSaved={async () => {
            await list.refetch()
            if (selected) await groups.refetch()
            if (editor.kind === 'service') setSelected(null)
            setEditor(null)
          }}
        />
      ) : null}
    </div>
  )
}
function CatalogEditor({
  editor,
  onClose,
  onSaved,
}: {
  editor: Editor
  onClose: () => void
  onSaved: () => Promise<void>
}) {
  const [name, setName] = useState(editor.value?.name ?? '')
  const [status, setStatus] = useState(editor.value?.status ?? 'active')
  const [branchId, setBranchId] = useState('')
  const [mode, setMode] = useState('in_person')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [conflict, setConflict] = useState(false)
  const [discard, setDiscard] = useState(false)
  const [revision, setRevision] = useState(editor.value?.revision)
  const [latest, setLatest] = useState<EducationService | null>(null)
  const [denied, setDenied] = useState(false)
  const me = useMe()
  const actor = serviceActorKey(me)
  const admin = me.role === 'super_admin'
  const branches = useQuery({
    queryKey: ['service-editor-branches', actor],
    queryFn: ({ signal }) => readBranchOptions(signal),
    enabled: admin && editor.kind === 'group' && !editor.value,
  })
  const canSave =
    admin &&
    !conflict &&
    !!name.trim() &&
    (editor.kind !== 'group' ||
      !!editor.value ||
      (!branches.isPending && !branches.isError && !!branchId))
  const dirty =
    name !== (editor.value?.name ?? '') ||
    status !== (editor.value?.status ?? 'active') ||
    !!branchId ||
    mode !== 'in_person'
  const close = () => {
    if (!busy) {
      if (dirty) setDiscard(true)
      else onClose()
    }
  }
  async function save(event?: FormEvent) {
    event?.preventDefault()
    if (busy || !canSave) throw new Error('أكمل الاسم واختر الفرع قبل الحفظ')
    setBusy(true)
    setError('')
    try {
      const path =
        editor.kind === 'service'
          ? `/services${editor.value ? `/${editor.value.id}` : ''}`
          : `/services/${editor.service.id}/groups${editor.value ? `/${editor.value.id}` : ''}`
      await api(path, {
        method: editor.value ? 'PATCH' : 'POST',
        body: editor.value
          ? { name, status, expectedRevision: revision }
          : editor.kind === 'service'
            ? { name, status }
            : { name, status, branchId, deliveryMode: mode },
      })
      toast.success('تم حفظ الإعداد')
      await onSaved()
    } catch (e) {
      setError(errorMessage(e))
      if (e instanceof ApiError && [403, 404].includes(e.status)) setDenied(true)
      if (e instanceof ApiError && e.status === 409 && editor.value) setConflict(true)
      if (!event) throw e
    } finally {
      setBusy(false)
    }
  }
  if (denied)
    return (
      <Dialog open title="تعذر الوصول إلى الإعداد" onOpenChange={(v) => !v && onClose()}>
        <Alert tone="danger">لم تعد لديك صلاحية هذا الإعداد، أو لم يعد متاحًا.</Alert>
        <Button className="mt-3" onClick={onClose}>
          إغلاق
        </Button>
      </Dialog>
    )
  return (
    <>
      <Dialog
        open
        title={
          editor.kind === 'service'
            ? editor.value
              ? 'تعديل الخدمة'
              : 'إضافة خدمة'
            : editor.value
              ? 'تعديل المجموعة'
              : 'إضافة مجموعة'
        }
        description={
          editor.kind === 'group' && !editor.value
            ? 'حدد الاسم والفرع وطريقة التقديم. يمكنك تجهيز السياسة وخطة السعر بعد إنشاء المجموعة.'
            : undefined
        }
        onOpenChange={(v) => !v && close()}
      >
        <form
          onSubmit={save}
          className="grid min-w-0 gap-4 [&_button]:max-w-full [&_button]:whitespace-normal"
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
                    const row =
                      editor.kind === 'service'
                        ? await api<EducationService>(`/services/${editor.value!.id}`)
                        : await api<ServiceGroup>(
                            `/services/${editor.service.id}/groups/${editor.value!.id}`,
                          )
                    setRevision(row.revision)
                    setLatest(row)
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
          {latest ? (
            <Alert tone="info">
              الإصدار الحالي: {latest.revision} · الاسم: {latest.name} · الحالة:{' '}
              {latest.status === 'active' ? 'نشطة' : 'غير نشطة'}. راجع مسودتك قبل الحفظ.
            </Alert>
          ) : null}
          <Field label={editor.kind === 'service' ? 'اسم الخدمة' : 'اسم المجموعة'} required>
            {(p) => (
              <Input
                {...p}
                required
                maxLength={200}
                value={name}
                onChange={(e) => setName(e.target.value)}
                disabled={busy}
              />
            )}
          </Field>
          <Field label="الحالة">
            {(p) => (
              <Select
                {...p}
                value={status}
                onChange={(e) => setStatus(e.target.value as 'active' | 'inactive')}
                disabled={busy}
              >
                <option value="active">نشطة</option>
                <option value="inactive">غير نشطة</option>
              </Select>
            )}
          </Field>
          {editor.kind === 'group' && !editor.value ? (
            <>
              {branches.isError ? (
                <Alert tone="danger">
                  تعذر تحميل قائمة الفروع: {errorMessage(branches.error)}
                  <Button type="button" variant="outline" onClick={() => void branches.refetch()}>
                    إعادة تحميل الفروع
                  </Button>
                </Alert>
              ) : null}
              <Field
                label="فرع المجموعة"
                required
                hint="الفرع المسؤول عن المجموعة، حتى لو كانت أونلاين."
              >
                {(p) => (
                  <Select
                    {...p}
                    required
                    value={branchId}
                    disabled={busy || branches.isPending}
                    onChange={(e) => setBranchId(e.target.value)}
                  >
                    <option value="">اختر الفرع</option>
                    {branches.data
                      ?.filter((b) => b.status === 'active')
                      .map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name}
                        </option>
                      ))}
                  </Select>
                )}
              </Field>
              <Field label="طريقة تقديم المجموعة">
                {(p) => (
                  <Select
                    {...p}
                    value={mode}
                    disabled={busy}
                    onChange={(e) => setMode(e.target.value)}
                  >
                    <option value="in_person">حضوري</option>
                    <option value="online">أونلاين</option>
                  </Select>
                )}
              </Field>
            </>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" loading={busy} disabled={!canSave}>
              حفظ الإعداد
            </Button>
            <Button variant="outline" onClick={close} disabled={busy}>
              إلغاء
            </Button>
          </div>
        </form>
      </Dialog>
      <Dialog open={discard} title="تجاهل التغييرات؟" onOpenChange={setDiscard}>
        <p className="mb-4">لم تحفظ تعديلاتك بعد.</p>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => setDiscard(false)}>
            متابعة التعديل
          </Button>
          <Button onClick={onClose}>تجاهل وإغلاق</Button>
        </div>
      </Dialog>
      <DraftGuard dirty={dirty && !busy} save={() => save()} discard={onClose} canSave={canSave} />
    </>
  )
}
