'use client'
import type { BillingNotificationContact } from '@fk/shared'
import { Alert, Button, Card, Field, Select } from '@fk/ui'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { errorMessage } from '@/lib/errors'
import { QueryState } from './query-state'

export function BillingNotificationContactCard({ learnerId }: { learnerId: string }) {
  const [draft, setDraft] = useState<{ id: string; revision: string } | null>(null),
    client = useQueryClient(),
    key = ['billing-notification-contact', learnerId]
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) =>
      api<BillingNotificationContact>(`/notifications/billing-contacts/${learnerId}`, { signal }),
    refetchOnWindowFocus: false,
  })
  const save = useMutation({
    mutationFn: (body: { guardianId: string | null; expectedRevision: string }) =>
      api<BillingNotificationContact>(`/notifications/billing-contacts/${learnerId}`, {
        method: 'PUT',
        body,
      }),
    onSuccess: (data) => {
      client.setQueryData(key, data)
      setDraft(null)
      toast.success('تم حفظ مسؤول تنبيهات السداد')
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  return (
    <Card className="my-4">
      <h2 className="font-bold">مسؤول تنبيهات السداد</h2>
      <p className="mt-2 text-sm text-muted">
        اختيار صريح لولي أمر مرتبط وله حساب نشط. يستقبل ملخص الاستحقاقات الخاصة بهذا المتعلم داخل
        المنصة، دون فتح دفتر الحسابات أو منح هذا الحق لبقية الأسرة.
      </p>
      <QueryState query={query}>
        {(data) => (
          <form
            className="mt-4 grid gap-3"
            onSubmit={(e) => {
              e.preventDefault()
              save.mutate({
                guardianId: (draft?.id ?? data.guardianId) || null,
                expectedRevision: draft?.revision ?? data.revision,
              })
            }}
          >
            <Field label="ولي الأمر المسؤول">
              {(props) => (
                <Select
                  {...props}
                  disabled={save.isPending}
                  value={draft?.id ?? data.guardianId ?? ''}
                  onChange={(e) =>
                    setDraft({ id: e.target.value, revision: draft?.revision ?? data.revision })
                  }
                >
                  <option value="">لا يوجد مستلم — التنبيهات المالية مغلقة لهذا المتعلم</option>
                  {data.guardianId && !data.choices.some((g) => g.id === data.guardianId) ? (
                    <option value={data.guardianId} disabled>
                      المستلم السابق لم يعد مؤهلًا
                    </option>
                  ) : null}
                  {data.choices.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            {!data.choices.length ? (
              <Alert>لا يوجد ولي أمر مرتبط بحساب نشط؛ أضف العلاقة والحساب أولًا.</Alert>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <Button type="submit" loading={save.isPending}>
                حفظ المسؤول
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={save.isPending}
                onClick={() => {
                  setDraft(null)
                  void query.refetch()
                }}
              >
                إعادة تحميل الاختيار
              </Button>
            </div>
          </form>
        )}
      </QueryState>
    </Card>
  )
}
