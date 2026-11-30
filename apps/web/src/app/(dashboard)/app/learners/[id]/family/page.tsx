'use client'

import {
  updateLearnerFamilySchema,
  uuidSchema,
  type FamilyGuardian,
  type FamilyServiceScope,
  type LearnerFamilyDetail,
  type LearnerFamilyVersion,
} from '@fk/shared'
import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  Dialog,
  Field,
  Input,
  PageHeader,
  Select,
  Spinner,
} from '@fk/ui'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useParams } from 'next/navigation'
import Link from 'next/link'
import { useState } from 'react'
import { toast } from 'sonner'
import { DraftGuard } from '@/components/draft-guard'
import { api, ApiError } from '@/lib/api'
import { errorMessage } from '@/lib/errors'
import { formatDate, formatDateTime } from '@/lib/format'
import { readAllPages } from '@/lib/hooks'
import { useServiceList } from '@/lib/service-scopes'
import styles from '@/components/staff-service-assignments.module.css'
import { useLearnerContext } from '../../learner-context'

type LinkRow = {
  id: string
  name: string
  revision: string
  active: boolean
  relation: string
  validFrom: string
  validUntil: string | null
}
type Service = { id: string; name: string; status: string }
const relationNames: Record<string, string> = {
  father: 'الأب',
  mother: 'الأم',
  guardian: 'وصي',
  other: 'صلة أخرى',
}
export default function FamilyPage() {
  const { id } = useParams<{ id: string }>(),
    context = useLearnerContext(),
    client = useQueryClient()
  const enabled = context.adminRegistry && uuidSchema.safeParse(id).success
  const [query, setQuery] = useState(''),
    [search, setSearch] = useState(''),
    [selected, setSelected] = useState<string | null>(null),
    [creating, setCreating] = useState(false)
  const learner = useQuery({
    queryKey: ['family-learner', id, context.actor],
    queryFn: ({ signal }) => api<{ name: string }>(`/learners/${id}`, { signal }),
    enabled,
  })
  const links = useServiceList<LinkRow>(
    ['learner-family', id, context.actor],
    `/learners/${id}/family`,
    {},
    enabled,
  )
  const directory = useServiceList<FamilyGuardian>(
    ['family-directory', context.actor],
    '/family/guardians',
    { q: search || null },
    enabled,
  )
  const services = useQuery({
    queryKey: ['family-services', context.actor],
    queryFn: ({ signal }) => readAllPages<Service>('/services', {}, signal),
    enabled,
  })
  const detail = useQuery({
    queryKey: ['learner-family-detail', id, selected, context.actor],
    queryFn: ({ signal }) =>
      api<LearnerFamilyDetail>(`/learners/${id}/family/${selected}`, { signal }),
    enabled: enabled && !!selected,
    refetchInterval: 30000,
    refetchOnWindowFocus: 'always',
    refetchOnReconnect: 'always',
    gcTime: 0,
  })
  const refresh = async () => {
    await client.invalidateQueries({ queryKey: ['learner-family', id] })
    await client.invalidateQueries({ queryKey: ['learner-family-detail', id] })
  }
  if (!enabled)
    return (
      <Alert tone="danger">إدارة روابط الأسرة متاحة لمدير النظام فقط، ومن رابط متعلم صحيح.</Alert>
    )
  if (learner.isError || links.isError || directory.isError || services.isError || detail.isError)
    return (
      <Alert tone="danger">
        <p>
          {errorMessage(
            learner.error ?? links.error ?? directory.error ?? services.error ?? detail.error,
          )}
        </p>
        <Button onClick={() => void client.invalidateQueries({ queryKey: [] })}>
          إعادة المحاولة
        </Button>
      </Alert>
    )
  return (
    <div className="min-w-0 space-y-5">
      <Link
        className="inline-flex min-h-11 items-center text-link underline"
        href={`/app/learners/${id}`}
      >
        العودة لملف المتعلم
      </Link>
      <PageHeader
        title={`روابط أسرة ${learner.data?.name ?? 'المتعلم'}`}
        description="إعداد مستقل لكل متعلم وولي أمر وخدمة وفرع، بفترة سريان وتاريخ محفوظ."
      />
      <Alert>
        هذه حقوق للخدمات خارج الحضانة. لا تغيّر صلاحيات الحضانة ولا تنشئ حسابًا أو تسجيل كورس.
        استخدامها في بوابة الأسرة يتطلب تسجيل الخدمة الفعلي وربط مساراتها في المرحلة التالية. المال
        والصحة والتسليم والاستلام لم تُفعّل هنا.
      </Alert>
      <Card>
        <h2 className="mb-3 font-bold">الروابط المسجلة</h2>
        {links.isPending ? (
          <Spinner />
        ) : links.items.length === 0 ? (
          <p className="text-sm text-muted">
            لم تضبط روابط أسرة مستقلة لهذا المتعلم. روابط الحضانة لا تُنسخ تلقائيًا.
          </p>
        ) : (
          <ul className="space-y-3">
            {links.items.map((link) => (
              <li
                key={link.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-3"
              >
                <div className="min-w-0">
                  <p className="wrap-break-word font-bold">{link.name}</p>
                  <p className="text-sm text-muted">
                    {relationNames[link.relation]} · {formatDate(link.validFrom)} —{' '}
                    {link.validUntil ? formatDate(link.validUntil) : 'دون نهاية محددة'}
                  </p>
                  <Badge tone={link.active ? 'neutral' : 'danger'}>
                    {link.active ? 'رابطة مضبوطة؛ السريان حسب التاريخ' : 'رابطة مسحوبة'}
                  </Badge>
                </div>
                <Button
                  variant="outline"
                  disabled={!!selected}
                  onClick={() => setSelected(link.id)}
                >
                  إدارة حقوق {link.name}
                </Button>
              </li>
            ))}
          </ul>
        )}
        {links.hasNextPage ? (
          <Button
            variant="outline"
            loading={links.isFetchingNextPage}
            onClick={() => void links.fetchNextPage()}
          >
            المزيد من الروابط
          </Button>
        ) : null}
      </Card>
      {selected && detail.data ? (
        <FamilyEditor
          key={`${id}:${selected}:${context.actor}`}
          base={`/learners/${id}/family/${selected}`}
          detail={detail.data}
          services={services.data ?? []}
          branches={context.branches}
          onClose={() => setSelected(null)}
          reload={async () => {
            const r = await detail.refetch()
            if (r.error || !r.data) throw r.error ?? new Error('Unavailable')
            return r.data
          }}
          refresh={refresh}
        />
      ) : selected ? (
        <Spinner />
      ) : null}
      <Card>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-bold">اختيار ولي أمر وربطه</h2>
          <Button variant="outline" disabled={!!selected} onClick={() => setCreating(true)}>
            إضافة بيانات ولي أمر
          </Button>
        </div>
        <p className="mb-4 text-sm text-muted">
          اختر الهوية القائمة بعد التحقق من العلاقة. تطابق الهاتف أو الاسم لا يربط متعلمًا تلقائيًا.
        </p>
        <form
          className="mb-4 flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            if (query.trim().length === 1) {
              toast.error('اكتب حرفين على الأقل للبحث')
              return
            }
            setSearch(query.trim())
          }}
        >
          <div className="min-w-0 flex-1">
            <Field label="بحث بالاسم أو الهاتف">
              {(p) => (
                <Input
                  {...p}
                  value={query}
                  maxLength={200}
                  onChange={(e) => setQuery(e.target.value)}
                />
              )}
            </Field>
          </div>
          <Button type="submit" variant="outline">
            بحث
          </Button>
        </form>
        {directory.isPending ? (
          <Spinner />
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2">
            {directory.items.map((g) => (
              <li key={g.id} className="min-w-0 rounded-xl border border-border p-3">
                <p className="wrap-break-word font-bold">{g.name}</p>
                <p className="mt-1 text-sm text-muted" dir="ltr">
                  {g.phone}
                </p>
                <p className="my-2 text-xs text-muted">
                  {g.hasAccount ? 'له حساب مرتبط' : 'بيانات اتصال فقط؛ لا يوجد حساب مرتبط'}
                </p>
                <Button variant="outline" disabled={!!selected} onClick={() => setSelected(g.id)}>
                  اختيار {g.name}
                </Button>
              </li>
            ))}
          </ul>
        )}
        {directory.hasNextPage ? (
          <Button
            variant="outline"
            loading={directory.isFetchingNextPage}
            onClick={() => void directory.fetchNextPage()}
          >
            المزيد من أولياء الأمور
          </Button>
        ) : null}
      </Card>
      {creating ? (
        <CreateGuardian
          onClose={() => setCreating(false)}
          onCreated={async (g) => {
            await client.invalidateQueries({ queryKey: ['family-directory'] })
            setCreating(false)
            setSelected(g.id)
          }}
        />
      ) : null}
    </div>
  )
}
type FormValue = {
  relation: string
  active: boolean
  validFrom: string
  validUntil: string
  reason: string
  scopes: FamilyServiceScope[]
}
function FamilyEditor({
  base,
  detail,
  services,
  branches,
  onClose,
  reload,
  refresh,
}: {
  base: string
  detail: LearnerFamilyDetail
  services: Service[]
  branches: { id: string; name: string }[]
  onClose: () => void
  reload: () => Promise<LearnerFamilyDetail>
  refresh: () => Promise<void>
}) {
  const initial: FormValue = {
    relation: detail.current?.relation ?? '',
    active: detail.current?.active ?? true,
    validFrom: detail.current?.validFrom ?? '',
    validUntil: detail.current?.validUntil ?? '',
    reason: '',
    scopes: detail.current?.scopes ?? [],
  }
  const [value, setValue] = useState(initial),
    [baseline] = useState(initial),
    [revision, setRevision] = useState(detail.revision),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<string | null>(null),
    [conflict, setConflict] = useState(false),
    [discard, setDiscard] = useState(false),
    [pagination, setPagination] = useState({
      revision: detail.revision,
      items: [] as LearnerFamilyVersion[],
      cursor: detail.nextCursor,
    })
  const extra = pagination.revision === detail.revision ? pagination.items : []
  const cursor = pagination.revision === detail.revision ? pagination.cursor : detail.nextCursor
  const dirty = JSON.stringify(value) !== JSON.stringify(baseline)
  const save = async () => {
    const parsed = updateLearnerFamilySchema.safeParse({
      ...value,
      validUntil: value.validUntil || null,
      expectedRevision: revision,
    })
    if (!parsed.success) {
      setError(
        'اختر صلة القرابة والتواريخ والخدمة والفرع، واكتب سبب التغيير. لا تكرر الخدمة والفرع، وتاريخ النهاية لا يسبق البداية.',
      )
      throw new Error('Invalid form')
    }
    setBusy(true)
    setError(null)
    try {
      await api(base, { method: 'PUT', body: parsed.data })
      await refresh()
      toast.success('حُفظت رابطة الأسرة وحقوق الخدمات')
      onClose()
    } catch (err) {
      setError(errorMessage(err))
      setConflict(err instanceof ApiError && err.status === 409)
      throw err
    } finally {
      setBusy(false)
    }
  }
  const patchScope = (i: number, patch: Partial<FamilyServiceScope>) =>
    setValue({
      ...value,
      scopes: value.scopes.map((s, index) => (index === i ? { ...s, ...patch } : s)),
    })
  const history = [...new Map([...detail.history, ...extra].map((v) => [v.revision, v])).values()]
  return (
    <Card>
      <DraftGuard dirty={dirty && !busy} save={save} discard={onClose} />
      <div className="mb-4 flex flex-wrap justify-between gap-3">
        <h2 className="font-bold">حقوق {detail.guardian.name}</h2>
        <Button
          variant="ghost"
          disabled={busy}
          onClick={() => (dirty ? setDiscard(true) : onClose())}
        >
          إغلاق المحرر
        </Button>
      </div>
      <p className="mb-4 text-sm text-muted">
        الإصدار الأخير يستبدل الحقوق كلها. المستقبل والمنتهي والمسحوب لا يرجع إلى إصدار أقدم. إزالة
        نطاق من القائمة تسحب إعداده.
      </p>
      {error ? <Alert tone="danger">{error}</Alert> : null}
      {conflict ? (
        <Button
          className="my-3"
          variant="outline"
          loading={busy}
          onClick={async () => {
            setBusy(true)
            try {
              const fresh = await reload()
              setRevision(fresh.revision)
              setConflict(false)
              setError('حُمّلت أحدث مراجعة مع حفظ اختياراتك. راجعها قبل الحفظ.')
            } catch (err) {
              setError(errorMessage(err))
            } finally {
              setBusy(false)
            }
          }}
        >
          تحميل أحدث مراجعة مع حفظ المسودة
        </Button>
      ) : null}
      <div className="my-4 grid gap-4 sm:grid-cols-2">
        <Field label="صلة القرابة" required>
          {(p) => (
            <Select
              {...p}
              disabled={busy}
              value={value.relation}
              onChange={(e) => setValue({ ...value, relation: e.target.value })}
            >
              <option value="">اختر صلة القرابة</option>
              {Object.entries(relationNames).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Checkbox
          label="تفعيل الرابطة"
          checked={value.active}
          disabled={busy}
          onChange={(e) => {
            if (!e.target.checked && value.scopes.length) {
              toast.error('أزل نطاقات الخدمات أولًا قبل سحب الرابطة')
              return
            }
            setValue({ ...value, active: e.target.checked })
          }}
        />
        <Field label="بداية السريان" required>
          {(p) => (
            <Input
              {...p}
              className={styles.date}
              type="date"
              value={value.validFrom}
              disabled={busy}
              onChange={(e) => setValue({ ...value, validFrom: e.target.value })}
            />
          )}
        </Field>
        <Field label="نهاية السريان" hint="اختياري؛ يشمل يوم النهاية.">
          {(p) => (
            <Input
              {...p}
              className={styles.date}
              type="date"
              value={value.validUntil}
              disabled={busy}
              onChange={(e) => setValue({ ...value, validUntil: e.target.value })}
            />
          )}
        </Field>
      </div>
      <div className="space-y-4">
        {value.scopes.map((scope, i) => (
          <fieldset key={i} className="min-w-0 rounded-xl border border-border p-3" disabled={busy}>
            <legend className="px-2 font-bold">نطاق الخدمة {i + 1}</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={`الخدمة ${i + 1}`} required>
                {(p) => (
                  <Select
                    {...p}
                    value={scope.serviceId}
                    onChange={(e) => patchScope(i, { serviceId: e.target.value })}
                  >
                    <option value="">اختر الخدمة</option>
                    {!services.some((s) => s.id === scope.serviceId) && scope.serviceId ? (
                      <option value={scope.serviceId}>خدمة مسجلة سابقًا</option>
                    ) : null}
                    {services.map((s) => (
                      <option key={s.id} value={s.id} disabled={s.status !== 'active'}>
                        {s.name}
                        {s.status !== 'active' ? ' (متوقفة)' : ''}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field label={`الفرع ${i + 1}`} required>
                {(p) => (
                  <Select
                    {...p}
                    value={scope.branchId}
                    onChange={(e) => patchScope(i, { branchId: e.target.value })}
                  >
                    <option value="">اختر الفرع</option>
                    {!branches.some((b) => b.id === scope.branchId) && scope.branchId ? (
                      <option value={scope.branchId}>فرع مسجل سابقًا</option>
                    ) : null}
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            </div>
            <div className="mt-3 grid gap-1 sm:grid-cols-3">
              {(
                [
                  ['education', 'التعليم والتقارير المنشورة'],
                  ['attendance', 'الحضور'],
                  ['meetings', 'الاجتماعات'],
                ] as const
              ).map(([key, label]) => (
                <Checkbox
                  key={key}
                  label={label}
                  checked={scope[key]}
                  onChange={(e) => patchScope(i, { [key]: e.target.checked })}
                />
              ))}
            </div>
            <Button
              variant="danger"
              size="sm"
              onClick={() =>
                setValue({ ...value, scopes: value.scopes.filter((_, index) => index !== i) })
              }
            >
              إزالة النطاق {i + 1}
            </Button>
          </fieldset>
        ))}
      </div>
      <Button
        className="my-4"
        variant="outline"
        disabled={busy || !value.active || value.scopes.length >= 30}
        onClick={() =>
          setValue({
            ...value,
            scopes: [
              ...value.scopes,
              {
                serviceId: '',
                branchId: '',
                education: false,
                attendance: false,
                meetings: false,
                finance: false,
                health: false,
                submitWork: false,
                pickup: false,
              },
            ],
          })
        }
      >
        إضافة نطاق خدمة
      </Button>
      <Alert>
        المالية والصحة وتسليم الأعمال والاستلام لا تُمنح من هذه الشاشة. ربط حساب أو تسجيل خدمة لا
        يتم ضمن حفظ الرابطة.
      </Alert>
      <div className="my-4">
        <Field
          label="سبب التغيير والتحقق من العلاقة"
          required
          hint="سجل سبب الربط أو سحب الحق وما استندت إليه؛ لا تكتب أرقام هوية حساسة هنا."
        >
          {(p) => (
            <Input
              {...p}
              maxLength={1000}
              value={value.reason}
              disabled={busy}
              onChange={(e) => setValue({ ...value, reason: e.target.value })}
            />
          )}
        </Field>
      </div>
      <Button loading={busy} onClick={() => void save().catch(() => undefined)}>
        حفظ حقوق الخدمات
      </Button>
      <section className="mt-6 border-t border-border pt-4" aria-label="سجل حقوق الأسرة">
        <h3 className="font-bold">سجل الإصدارات</h3>
        <p className="my-2 text-sm text-muted">
          {detail.linkInEffect
            ? 'فترة الرابطة الحالية سارية؛ التشغيل مرتبط بالتسجيل الفعلي.'
            : 'الرابطة ليست في فترة سريان حاليًا.'}
        </p>
        {history.map((v) => (
          <div key={v.revision} className="mt-3 rounded-xl border border-border p-3 text-sm">
            <p className="font-bold">
              الإصدار {v.revision} · {v.active ? 'مضبوط' : 'مسحوب'}
            </p>
            <p>
              {formatDate(v.validFrom)} —{' '}
              {v.validUntil ? formatDate(v.validUntil) : 'دون نهاية محددة'} · {v.scopes.length} نطاق
            </p>
            <p className="wrap-break-word text-muted">
              {formatDateTime(v.createdAt)} · {v.reason}
            </p>
            <details className="mt-2">
              <summary className="cursor-pointer text-link">تفاصيل الحقوق المحفوظة</summary>
              <p>{relationNames[v.relation]}</p>
              {v.scopes.map((s) => (
                <p className="my-2" key={`${s.serviceId}:${s.branchId}`}>
                  {services.find((service) => service.id === s.serviceId)?.name ?? 'خدمة سابقة'} ·{' '}
                  {branches.find((b) => b.id === s.branchId)?.name ?? 'فرع سابق'}: التعليم{' '}
                  {s.education ? 'مسموح' : 'ممنوع'}، الحضور {s.attendance ? 'مسموح' : 'ممنوع'}،
                  الاجتماعات {s.meetings ? 'مسموح' : 'ممنوع'}
                </p>
              ))}
            </details>
          </div>
        ))}
        {cursor ? (
          <Button
            variant="outline"
            loading={busy}
            onClick={async () => {
              setBusy(true)
              try {
                const more = await api<LearnerFamilyDetail>(base, { query: { cursor, limit: 20 } })
                setPagination({
                  revision: detail.revision,
                  items: [...extra, ...more.history],
                  cursor: more.nextCursor,
                })
              } catch (err) {
                setError(errorMessage(err))
              } finally {
                setBusy(false)
              }
            }}
          >
            إصدارات أقدم
          </Button>
        ) : null}
      </section>
      <Dialog
        open={discard}
        onOpenChange={setDiscard}
        title="ترك التعديلات؟"
        footer={
          <Button variant="danger" onClick={onClose}>
            تجاهل التعديلات
          </Button>
        }
      >
        <p>لم تُحفظ تعديلات حقوق الأسرة.</p>
        <Button variant="outline" onClick={() => setDiscard(false)}>
          متابعة التحرير
        </Button>
      </Dialog>
    </Card>
  )
}
function CreateGuardian({
  onClose,
  onCreated,
}: {
  onClose: () => void
  onCreated: (guardian: FamilyGuardian) => Promise<void>
}) {
  const [value, setValue] = useState({ name: '', phone: '', email: '', reason: '' }),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<string | null>(null),
    [discard, setDiscard] = useState(false)
  const dirty = Object.values(value).some(Boolean)
  const save = async () => {
    setBusy(true)
    setError(null)
    try {
      const g = await api<FamilyGuardian>('/family/guardians', {
        method: 'POST',
        body: { ...value, email: value.email || null },
      })
      await onCreated(g)
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 409
          ? 'الهاتف مسجل بالفعل. ابحث عن ولي الأمر الموجود واختره بعد التحقق من العلاقة.'
          : errorMessage(err),
      )
      throw err
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <DraftGuard dirty={dirty && !busy} save={save} discard={onClose} />
      <Dialog
        open
        onOpenChange={(open) => !open && !busy && (dirty ? setDiscard(true) : onClose())}
        title="إضافة بيانات ولي أمر"
        description="يسجل بيانات الاتصال فقط؛ اختر العلاقة وحقوق الخدمات واحفظها بعد الإضافة."
        footer={
          <Button loading={busy} onClick={() => void save().catch(() => undefined)}>
            إضافة بيانات الاتصال
          </Button>
        }
      >
        <div className="space-y-4">
          {error ? <Alert tone="danger">{error}</Alert> : null}
          {(
            [
              ['name', 'الاسم'],
              ['phone', 'الهاتف'],
              ['email', 'البريد الإلكتروني'],
              ['reason', 'سبب إضافة البيانات'],
            ] as const
          ).map(([key, label]) => (
            <Field key={key} label={label} required={key !== 'email'}>
              {(p) => (
                <Input
                  {...p}
                  value={value[key]}
                  type={key === 'email' ? 'email' : key === 'phone' ? 'tel' : 'text'}
                  maxLength={key === 'reason' ? 1000 : key === 'phone' ? 32 : 254}
                  disabled={busy}
                  onChange={(e) => setValue({ ...value, [key]: e.target.value })}
                />
              )}
            </Field>
          ))}
        </div>
      </Dialog>
      <Dialog
        open={discard}
        onOpenChange={setDiscard}
        title="ترك بيانات ولي الأمر؟"
        footer={
          <Button variant="danger" onClick={onClose}>
            تجاهل البيانات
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
