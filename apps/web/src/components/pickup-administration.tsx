'use client'
import { canOperation, type PickupDelegationRequest } from '@fk/shared'
import { Alert, Button, Card, Dialog, Field, Input, PageHeader, Select } from '@fk/ui'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { errorMessage } from '@/lib/errors'
import { formatDate } from '@/lib/format'
import { useMe } from '@/lib/session'
import { GuardianCardPanel } from './guardian-card'
import { QueryState } from './query-state'
export function PickupAdministration() {
  const me = useMe(),
    cards = canOperation(me.role, me.permissions, 'attendance.pickup.cards'),
    approve = canOperation(me.role, me.permissions, 'attendance.pickup.approve')
  return (
    <div className="space-y-5">
      <PageHeader
        title="كروت أولياء الأمور وتفويضات الاستلام"
        description="الصلاحيات تحدد الفروع والفصول المتاحة لك."
      />
      {approve ? <PickupApprovalQueue /> : null}
      {cards ? <PickupCardDirectory /> : null}
      {!cards && !approve ? (
        <Alert tone="danger">تحتاج صلاحية كروت أولياء الأمور أو اعتماد تفويض الاستلام.</Alert>
      ) : null}
    </div>
  )
}
function PickupCardDirectory() {
  const me = useMe(),
    [search, setSearch] = useState(''),
    [selected, setSelected] = useState('')
  const query = useQuery({
    queryKey: ['pickup-card-directory', me.id, search],
    queryFn: ({ signal }) =>
      api<{ items: { id: string; name: string; className: string; branchName: string }[] }>(
        '/pickup/children',
        { query: { q: search }, signal },
      ),
    retry: false,
    gcTime: 0,
    refetchInterval: 5000,
  })
  return (
    <Card className="space-y-3">
      <h2 className="font-bold">إصدار كارت ولي الأمر</h2>
      <Field label="البحث باسم الطفل">
        {(field) => (
          <Input
            {...field}
            value={search}
            maxLength={100}
            onChange={(e) => {
              setSearch(e.target.value)
              setSelected('')
            }}
          />
        )}
      </Field>
      <QueryState query={query}>
        {(data) => (
          <>
            <Field label="الطفل">
              {(field) => (
                <Select {...field} value={selected} onChange={(e) => setSelected(e.target.value)}>
                  <option value="">اختر الطفل</option>
                  {data.items.slice(0, 50).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} · {c.className} · {c.branchName}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            {data.items.length > 50 ? <p>ضيّق البحث لعرض المزيد من النتائج.</p> : null}
            {selected && data.items.some((c) => c.id === selected) ? (
              <GuardianSelector key={selected} studentId={selected} />
            ) : null}
          </>
        )}
      </QueryState>
    </Card>
  )
}
function GuardianSelector({ studentId }: { studentId: string }) {
  const me = useMe(),
    [selected, setSelected] = useState(''),
    base = `/pickup/children/${studentId}`
  const query = useQuery({
    queryKey: ['pickup-guardians', me.id, base],
    queryFn: ({ signal }) =>
      api<{ items: { id: string; name: string }[] }>(`${base}/guardians`, { signal }),
    retry: false,
    gcTime: 0,
    refetchInterval: 5000,
  })
  return (
    <QueryState query={query}>
      {(data) => (
        <>
          <Field label="ولي الأمر المخول بالاستلام">
            {(field) => (
              <Select {...field} value={selected} onChange={(e) => setSelected(e.target.value)}>
                <option value="">اختر ولي الأمر</option>
                {data.items.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          {selected && data.items.some((g) => g.id === selected) ? (
            <GuardianCardPanel key={selected} base={base} guardianId={selected} />
          ) : null}
        </>
      )}
    </QueryState>
  )
}
function PickupApprovalQueue() {
  const me = useMe(),
    client = useQueryClient(),
    [search, setSearch] = useState(''),
    [selected, setSelected] = useState<PickupDelegationRequest | null>(null),
    [reviewed, setReviewed] = useState(false),
    [reason, setReason] = useState('')
  const query = useQuery({
    queryKey: ['pickup-approval-queue', me.id, search],
    queryFn: ({ signal }) =>
      api<{ items: PickupDelegationRequest[] }>('/pickup/requests', {
        query: { q: search },
        signal,
      }),
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchInterval: 5000,
  })
  const decision = useMutation({
    mutationFn: (choice: 'approve' | 'reject') =>
      api(`/pickup/children/${selected!.studentId}/delegations/${selected!.id}/decision`, {
        method: 'POST',
        body: { decision: choice, expectedRevision: selected!.revision, reviewed, reason },
      }),
    onSuccess: async () => {
      setSelected(null)
      await client.invalidateQueries({ queryKey: ['pickup-approval-queue'] })
      toast.success('تم حفظ قرار التفويض')
    },
    onError: async (e) => {
      toast.error(errorMessage(e))
      await query.refetch()
    },
  })
  return (
    <Card className="space-y-3">
      <h2 className="font-bold">طلبات تفويض تنتظر الاعتماد</h2>
      <Field label="بحث الطلبات باسم الطفل">
        {(field) => (
          <Input
            {...field}
            value={search}
            maxLength={100}
            onChange={(e) => setSearch(e.target.value)}
          />
        )}
      </Field>
      <QueryState query={query}>
        {(data) => (
          <div className="grid gap-3">
            {!data.items.length ? <p>لا توجد طلبات معلّقة في نطاقك.</p> : null}
            {data.items.slice(0, 50).map((d) => (
              <div
                key={d.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-3"
              >
                <div>
                  <strong>{d.studentName}</strong>
                  <p>
                    {d.guardianName} يطلب تفويض {d.name}
                  </p>
                  <p className="text-sm">
                    {formatDate(d.validFrom)} — {formatDate(d.validUntil)}
                  </p>
                </div>
                <Button
                  variant="outline"
                  onClick={() => {
                    setSelected(d)
                    setReason('')
                    setReviewed(false)
                  }}
                >
                  مراجعة الطلب
                </Button>
              </div>
            ))}
            {data.items.length > 50 ? <p>تظهر أقدم 50 طلبًا. استخدم البحث.</p> : null}
          </div>
        )}
      </QueryState>
      <Dialog
        open={!!selected}
        onOpenChange={(v) => {
          if (!v && !decision.isPending) setSelected(null)
        }}
        title="مراجعة تفويض الاستلام"
      >
        {selected ? (
          <div className="grid gap-3">
            <p>الطفل: {selected.studentName}</p>
            <p>ولي الأمر: {selected.guardianName}</p>
            <p>
              المفوّض: <strong>{selected.name}</strong> · {selected.relation}
            </p>
            <p>
              {formatDate(selected.validFrom)} — {formatDate(selected.validUntil)}
            </p>
            <p>سبب الطلب: {selected.reason}</p>
            {!selected.authorityValid ? (
              <Alert tone="danger">
                تغير حق ولي الأمر أو قيد الطفل؛ هذا الطلب لا يمكن اعتماده. يلزم طلب جديد.
              </Alert>
            ) : null}
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={reviewed}
                onChange={(e) => setReviewed(e.target.checked)}
              />
              راجعت الطلب والاسم وفترة التفويض
            </label>
            <Field label="سبب القرار" required>
              {(field) => (
                <Input
                  {...field}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  maxLength={1000}
                />
              )}
            </Field>
            <div className="flex flex-wrap gap-2">
              <Button
                disabled={!reviewed || !reason.trim() || !selected.authorityValid || query.isError}
                loading={decision.isPending}
                onClick={() => decision.mutate('approve')}
              >
                اعتماد التفويض
              </Button>
              <Button
                variant="outline"
                disabled={!reason.trim() || decision.isPending}
                onClick={() => decision.mutate('reject')}
              >
                رفض الطلب
              </Button>
            </div>
          </div>
        ) : null}
      </Dialog>
    </Card>
  )
}
