'use client'
import type { PickupDelegation, PickupReceipt } from '@fk/shared'
import { pickupDelegationSchema } from '@fk/shared'
import { Alert, Button, Card, Dialog, Field, Input, PageHeader } from '@fk/ui'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'
import { api, ApiError } from '@/lib/api'
import { errorMessage } from '@/lib/errors'
import { formatDate, formatDateTime } from '@/lib/format'
import { useMe } from '@/lib/session'
import { GuardianCardPanel } from './guardian-card'
import { QueryState } from './query-state'

export function PickupReceiptPanel({ base }: { base: string }) {
  const me = useMe()
  const receipt = useQuery({
    queryKey: ['pickup-receipt', me.id, base],
    queryFn: ({ signal }) => api<{ receipt: PickupReceipt | null }>(`${base}/receipt`, { signal }),
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchInterval: 5000,
  })
  return (
    <QueryState query={receipt}>
      {(data) => (
        <Card className="space-y-2">
          <h2 className="font-bold">إيصال تسليم اليوم</h2>
          {data.receipt ? (
            <>
              <p>
                {data.receipt.studentName} · المستلم: {data.receipt.recipientName}{' '}
                {data.receipt.relation}
              </p>
              <p>{formatDateTime(data.receipt.handedOverAt)}</p>
              <p>تم التحقق من الهوية بواسطة: {data.receipt.recordedBy}</p>
              {data.receipt.corrected ? (
                <Alert>
                  تم تصحيح بيانات المستلم بواسطة {data.receipt.correctedBy} مع حفظ وقت التسليم
                  الأصلي.
                </Alert>
              ) : null}
            </>
          ) : (
            <p className="text-muted">لم يُسجّل تسليم موثق اليوم.</p>
          )}
        </Card>
      )}
    </QueryState>
  )
}
export function FamilyPickup({ studentId }: { studentId: string }) {
  const me = useMe(),
    base = `/portal/children/${studentId}/pickup`
  const guardians = useQuery({
    queryKey: ['pickup-guardians', me.id, base],
    queryFn: ({ signal }) =>
      api<{ items: { id: string; name: string }[] }>(`${base}/guardians`, { signal }),
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchInterval: 5000,
  })
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <PageHeader
        title="استلام الطفل والتفويضات"
        description="قدّم طلب التفويض وانتظر اعتماد الإدارة قبل حضور المفوّض للاستلام."
      />
      <QueryState query={guardians}>
        {(data) => (
          <>
            {data.items.map((g) => (
              <GuardianCardPanel key={g.id} base={base} guardianId={g.id} />
            ))}
            <PickupDelegations base={base} />
            <PickupReceiptPanel base={base} />
          </>
        )}
      </QueryState>
    </div>
  )
}
export function PickupDelegations({ base }: { base: string }) {
  const me = useMe(),
    client = useQueryClient(),
    [open, setOpen] = useState(false),
    [name, setName] = useState(''),
    [relation, setRelation] = useState(''),
    [from, setFrom] = useState(''),
    [until, setUntil] = useState(''),
    [reason, setReason] = useState(''),
    [frozen, setFrozen] = useState<ReturnType<typeof pickupDelegationSchema.parse> | null>(null)
  const query = useQuery({
    queryKey: ['pickup-delegations', me.id, base],
    queryFn: ({ signal }) =>
      api<{ items: PickupDelegation[]; today: string }>(`${base}/delegations`, { signal }),
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchInterval: 5000,
  })
  const refresh = () => client.invalidateQueries({ queryKey: ['pickup-delegations'] })
  const create = useMutation({
    mutationFn: (body: ReturnType<typeof pickupDelegationSchema.parse>) =>
      api(`${base}/delegations`, { method: 'POST', body }),
    onSuccess: async () => {
      setFrozen(null)
      setOpen(false)
      setName('')
      setRelation('')
      setReason('')
      await refresh()
      toast.success('تم إرسال طلب التفويض للإدارة')
    },
    onError: (e) => {
      if (e instanceof ApiError && e.status < 500) setFrozen(null)
      toast.error(errorMessage(e))
    },
  })
  const revoke = useMutation({
    mutationFn: (id: string) =>
      api(`${base}/delegations/${id}/revoke`, {
        method: 'POST',
        body: { reason: 'إلغاء التفويض بطلب ولي الأمر من بوابته' },
      }),
    onSuccess: async () => {
      await refresh()
      toast.success('تم إلغاء التفويض')
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  return (
    <Card className="space-y-4">
      <h2 className="font-bold">تفويض شخص آخر</h2>
      <Alert>
        اكتب اسم المفوّض كما في هويته، وحدّد مدة التفويض. الطلب لا يسمح بالاستلام قبل اعتماد الإدارة
        ومطابقة الهوية عند الحضور.
      </Alert>
      <Button
        onClick={() => {
          setFrom(query.data?.today ?? '')
          setUntil(query.data?.today ?? '')
          setOpen(true)
        }}
      >
        طلب تفويض استلام
      </Button>
      <QueryState query={query}>
        {(data) => (
          <div className="space-y-3">
            {!data.items.length ? <p>لا توجد طلبات تفويض.</p> : null}
            {data.items.map((d) => (
              <div key={d.id} className="space-y-2 rounded-xl border border-border p-3">
                <strong>{d.name}</strong>
                <p>
                  {d.relation} · {formatDate(d.validFrom)} — {formatDate(d.validUntil)}
                </p>
                <p>
                  {d.revoked
                    ? 'ملغى'
                    : d.status === 'pending'
                      ? 'بانتظار اعتماد الإدارة'
                      : d.status === 'rejected'
                        ? 'مرفوض'
                        : d.active
                          ? 'معتمد وسارٍ الآن'
                          : 'معتمد وغير سارٍ حاليًا'}
                </p>
                {d.decisionReason ? (
                  <p className="text-sm">قرار الإدارة: {d.decisionReason}</p>
                ) : null}
                {!d.revoked ? (
                  <Button
                    variant="outline"
                    loading={revoke.isPending}
                    onClick={() => revoke.mutate(d.id)}
                    aria-label={`إلغاء تفويض ${d.name}`}
                  >
                    إلغاء التفويض
                  </Button>
                ) : null}
              </div>
            ))}
            {data.items.length === 50 ? <p>تظهر آخر 50 طلبًا.</p> : null}
          </div>
        )}
      </QueryState>
      <Dialog
        open={open}
        onOpenChange={(v) => {
          if (!create.isPending && !frozen) setOpen(v)
        }}
        title="طلب تفويض استلام"
      >
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            try {
              const body =
                frozen ??
                pickupDelegationSchema.parse({
                  commandId: crypto.randomUUID(),
                  name,
                  relation,
                  validFrom: from,
                  validUntil: until,
                  reason,
                })
              setFrozen(body)
              create.mutate(body)
            } catch {
              toast.error('أكمل الاسم والسبب وحدد مدة صحيحة للتفويض')
            }
          }}
        >
          <Field label="الاسم كما في الهوية" required>
            {(field) => (
              <Input
                {...field}
                value={name}
                onChange={(e) => setName(e.target.value)}
                disabled={!!frozen}
                required
                minLength={3}
                maxLength={150}
              />
            )}
          </Field>
          <Field label="صلة القرابة">
            {(field) => (
              <Input
                {...field}
                value={relation}
                onChange={(e) => setRelation(e.target.value)}
                disabled={!!frozen}
                maxLength={100}
              />
            )}
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="من تاريخ" required>
              {(field) => (
                <Input
                  {...field}
                  type="date"
                  value={from}
                  min={query.data?.today}
                  onChange={(e) => setFrom(e.target.value)}
                  disabled={!!frozen}
                  required
                />
              )}
            </Field>
            <Field label="إلى تاريخ" required>
              {(field) => (
                <Input
                  {...field}
                  type="date"
                  value={until}
                  min={from}
                  onChange={(e) => setUntil(e.target.value)}
                  disabled={!!frozen}
                  required
                />
              )}
            </Field>
          </div>
          <Field label="سبب التفويض" required>
            {(field) => (
              <Input
                {...field}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                disabled={!!frozen}
                required
                maxLength={1000}
              />
            )}
          </Field>
          {frozen && create.isError ? (
            <Alert>تعذر تأكيد نتيجة الإرسال. أعد المحاولة بنفس الطلب.</Alert>
          ) : null}
          <Button type="submit" loading={create.isPending}>
            {frozen ? 'إعادة إرسال نفس الطلب' : 'إرسال للإدارة'}
          </Button>
        </form>
      </Dialog>
    </Card>
  )
}
