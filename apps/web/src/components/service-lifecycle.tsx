'use client'
import type {
  ServiceLifecycleAction,
  ServiceLifecycleDetail,
  ServiceLifecycleReview,
} from '@fk/shared'
import { Alert, Badge, Button, Card, Dialog, Field, Input, Select, Textarea } from '@fk/ui'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'
import { api, ApiError } from '@/lib/api'
import { errorMessage } from '@/lib/errors'
import { formatDate, formatDateTime, money } from '@/lib/format'
import { useMe } from '@/lib/session'
import { QueryState } from './query-state'
const actions = {
  cancel: 'إلغاء الاشتراك قبل البدء',
  terminate: 'إنهاء الاشتراك',
  transfer: 'نقل إلى مجموعة أخرى',
}
const states = {
  draft: 'مسودة',
  confirmed: 'اشتراك مؤكد',
  cancelled: 'اشتراك ملغى',
  ended: 'اشتراك منتهٍ',
}
const blockers: Record<string, string> = {
  past_date: 'اختر اليوم أو تاريخًا مستقبليًا.',
  period_ended: 'التاريخ خارج فترة الاشتراك.',
  already_closing: 'يوجد إغلاق مسجل؛ لا يسمح بنقل أو تمديد حق انتهائه.',
  use_termination: 'الاشتراك بدأ بالفعل؛ استخدم إنهاء الاشتراك.',
  confirmed_registration_required: 'الإنهاء يحتاج اشتراكًا مؤكدًا وفترة صحيحة.',
  assigned_registration_required: 'حدد مجموعة فعلية للاشتراك أولًا واختر تاريخًا داخل فترته.',
  different_group_required: 'اختر مجموعة مختلفة.',
  inactive_destination: 'المجموعة أو الفرع أو الخدمة غير متاحة.',
  capacity_unavailable: 'المجموعة تحتاج خطة سعة معتمدة.',
  level_mismatch: 'مستوى المجموعة مختلف عن الاتفاق.',
  delivery_mismatch: 'طريقة الحضور مختلفة عن الاتفاق.',
  age_ineligible: 'العمر لا يلائم خطة المجموعة.',
  period_ineligible: 'خطة المجموعة لا تغطي الفترة المتبقية.',
  group_full: 'لا توجد أماكن كافية خلال الفترة المطلوبة.',
  payment_required: 'أكمل شرط السداد الأصلي قبل النقل.',
}
export function ServiceLifecyclePanel({ base, confirmed }: { base: string; confirmed: boolean }) {
  const me = useMe(),
    client = useQueryClient(),
    [open, setOpen] = useState(false),
    [cursor, setCursor] = useState<string | null>(null),
    [search, setSearch] = useState('')
  const query = useQuery({
    queryKey: ['service-subscription', me.id, base, cursor, search],
    queryFn: ({ signal }) =>
      api<ServiceLifecycleDetail>(`${base}/lifecycle`, {
        query: { cursor, q: search || undefined },
        signal,
      }),
    retry: false,
    gcTime: 0,
    refetchInterval: 5000,
  })
  const [action, setAction] = useState<ServiceLifecycleAction['action']>(
      confirmed ? 'terminate' : 'cancel',
    ),
    [day, setDay] = useState(''),
    [group, setGroup] = useState(''),
    [reason, setReason] = useState(''),
    [review, setReview] = useState<ServiceLifecycleReview | null>(null),
    [key, setKey] = useState(''),
    [uncertain, setUncertain] = useState(false)
  const payload = (): ServiceLifecycleAction => ({
    action,
    effectiveOn: day,
    groupId: action === 'transfer' ? group : null,
    reason: reason.trim(),
  })
  const preview = useMutation({
    mutationFn: () =>
      api<ServiceLifecycleReview>(`${base}/lifecycle/preview`, { method: 'POST', body: payload() }),
    onSuccess: (r) => {
      setReview(r)
      setKey(crypto.randomUUID())
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const commit = useMutation({
    mutationFn: () => {
      if (!review) throw new Error('راجع الإجراء أولًا')
      return api(`${base}/lifecycle`, {
        method: 'POST',
        body: {
          action: review.action,
          effectiveOn: review.effectiveOn,
          groupId: review.groupId,
          reason: review.reason,
          expectedRevision: review.revision,
          expectedFingerprint: review.fingerprint,
          commandId: key,
        },
      })
    },
    onSuccess: async () => {
      setOpen(false)
      setReview(null)
      setUncertain(false)
      toast.success('تم حفظ إجراء الاشتراك')
      await client.invalidateQueries({ queryKey: ['service-request-detail'] })
      await client.invalidateQueries({ queryKey: ['service-subscription'] })
      await client.invalidateQueries({ queryKey: ['notification-inbox'] })
    },
    onError: async (e) => {
      toast.error(errorMessage(e))
      if (e instanceof TypeError || (e instanceof ApiError && e.status >= 500)) setUncertain(true)
      else {
        setReview(null)
        setUncertain(false)
        if (e instanceof ApiError && [401, 403, 404].includes(e.status)) setOpen(false)
      }
      await client.invalidateQueries({ queryKey: ['service-subscription'] })
    },
  })
  return (
    <Card className="space-y-3" data-service-lifecycle>
      <h2 className="font-bold">إدارة الاشتراك الحالية</h2>
      <QueryState query={query}>
        {(data) => (
          <>
            <Badge>{states[data.state.state]}</Badge>
            <p>{data.state.groupName ?? 'لا يوجد مقعد مجموعة فعّال حاليًا'}</p>
            {data.state.cutoff ? (
              <Alert>
                إيقاف الاستفادة من {formatDate(data.state.cutoff)}. الفواتير الصادرة والمدفوعات
                محفوظة وتحتاج مراجعة مالية منفصلة.
              </Alert>
            ) : null}
            <Button
              variant="outline"
              onClick={() => {
                setDay(data.today)
                setReason('')
                setGroup('')
                setReview(null)
                setUncertain(false)
                setAction(confirmed ? 'terminate' : 'cancel')
                setOpen(true)
              }}
            >
              إلغاء أو إنهاء أو نقل الاشتراك
            </Button>
            {data.history.length ? (
              <details>
                <summary className="cursor-pointer font-semibold">سجل إجراءات الاشتراك</summary>
                <ul className="mt-3 space-y-3">
                  {data.history.map((c) => (
                    <li key={c.id}>
                      <p>
                        {actions[c.action]} · من {formatDate(c.effectiveOn)}{' '}
                        {c.superseded ? '· استُبدل بتغيير لاحق' : ''}
                      </p>
                      {c.groupName ? (
                        <p>
                          {c.sourceGroupName} ← {c.groupName}
                        </p>
                      ) : null}
                      <p className="text-sm text-muted">
                        {c.reason} · {formatDateTime(c.createdAt)}
                      </p>
                    </li>
                  ))}
                </ul>
                {data.nextCursor ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setCursor(data.nextCursor ?? null)}
                  >
                    إجراءات أقدم
                  </Button>
                ) : null}
                {cursor ? (
                  <Button size="sm" variant="ghost" onClick={() => setCursor(null)}>
                    أحدث الإجراءات
                  </Button>
                ) : null}
              </details>
            ) : null}
          </>
        )}
      </QueryState>
      <Dialog
        open={open}
        onOpenChange={(v) => {
          if (!commit.isPending && !uncertain) setOpen(v)
        }}
        title="مراجعة إجراء الاشتراك"
        wide
      >
        {review ? (
          <div className="space-y-4">
            <h3 className="font-bold">{actions[review.action]}</h3>
            <p>يسري من {formatDate(review.effectiveOn)}.</p>
            {review.action === 'transfer' ? (
              <p>
                من {review.sourceGroupName} إلى {review.groupName}. السعر والأقساط والاتفاق المالي
                لا تتغير.
              </p>
            ) : (
              <Alert>
                هذا أول يوم لا يشغل فيه الاشتراك المقعد. لا يرد هذا الإجراء أموالًا ولا يمحو فاتورة.
              </Alert>
            )}
            <p>
              الفواتير الصادرة: {review.financial.invoiceCount} · المتبقي{' '}
              {review.financial.currency
                ? money(Number(review.financial.outstandingMinor), review.financial.currency)
                : '—'}{' '}
              · المسدد{' '}
              {review.financial.currency
                ? money(Number(review.financial.paidMinor), review.financial.currency)
                : '—'}
            </p>
            <p className="whitespace-pre-wrap">السبب: {review.reason}</p>
            {review.blockers.map((b) => (
              <Alert key={b} tone="warning">
                {blockers[b] ?? b}
              </Alert>
            ))}
            {uncertain ? (
              <Alert tone="warning">
                تعذر التأكد من نتيجة الحفظ. أعد نفس المحاولة بالمفتاح نفسه؛ لا تنشئ إجراءً آخر.
              </Alert>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <Button
                disabled={!review.eligible}
                loading={commit.isPending}
                onClick={() => commit.mutate()}
              >
                {uncertain ? 'إعادة نفس محاولة الحفظ' : 'تأكيد إجراء الاشتراك'}
              </Button>
              <Button
                variant="outline"
                disabled={commit.isPending || uncertain}
                onClick={() => setReview(null)}
              >
                تعديل الاختيار
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <Field label="الإجراء">
              {(p) => (
                <Select
                  {...p}
                  value={action}
                  onChange={(e) => setAction(e.target.value as ServiceLifecycleAction['action'])}
                >
                  {Object.entries(actions).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field
              label={
                action === 'transfer' ? 'أول يوم في المجموعة الجديدة' : 'أول يوم لإيقاف الاستفادة'
              }
              required
            >
              {(p) => (
                <Input
                  {...p}
                  type="date"
                  min={query.data?.today}
                  value={day}
                  onChange={(e) => setDay(e.target.value)}
                />
              )}
            </Field>
            {action === 'transfer' ? (
              <>
                <Field label="بحث في المجموعات">
                  {(p) => (
                    <Input {...p} value={search} onChange={(e) => setSearch(e.target.value)} />
                  )}
                </Field>
                <Field label="المجموعة الجديدة" required>
                  {(p) => (
                    <Select {...p} value={group} onChange={(e) => setGroup(e.target.value)}>
                      <option value="">اختر المجموعة</option>
                      {query.data?.groups.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.name} · {g.deliveryMode === 'online' ? 'أونلاين' : 'حضوري'}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>
                {query.data?.groupsTruncated ? (
                  <p className="text-sm text-muted">
                    تظهر أول100مجموعة؛ استخدم البحث للوصول للباقي.
                  </p>
                ) : null}
              </>
            ) : null}
            <Field label="سبب الإجراء" required>
              {(p) => (
                <Textarea
                  {...p}
                  value={reason}
                  maxLength={1000}
                  onChange={(e) => setReason(e.target.value)}
                />
              )}
            </Field>
            <Button
              disabled={!day || !reason.trim() || (action === 'transfer' && !group)}
              loading={preview.isPending}
              onClick={() => preview.mutate()}
            >
              معاينة أثر الإجراء
            </Button>
          </div>
        )}
      </Dialog>
    </Card>
  )
}
