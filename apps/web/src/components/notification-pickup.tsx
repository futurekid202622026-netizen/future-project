'use client'
import { notificationPickupDelegationSchema } from '@fk/shared'
import { Alert, Card, PageHeader, buttonClasses } from '@fk/ui'
import { useQuery } from '@tanstack/react-query'
import Link from 'next/link'
import { api } from '@/lib/api'
import { formatDate } from '@/lib/format'
import { useMe } from '@/lib/session'
import { QueryState } from './query-state'
export function NotificationPickup({ id }: { id: string }) {
  const me = useMe(),
    query = useQuery({
      queryKey: ['notification-pickup', me.id, id],
      queryFn: async ({ signal }) =>
        notificationPickupDelegationSchema.parse(
          await api(`/notifications/${id}/pickup-delegation`, { signal }),
        ),
      retry: false,
      gcTime: 0,
      staleTime: 0,
      refetchInterval: 5000,
    })
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <PageHeader title="تفويض استلام طفل" />
      <QueryState query={query}>
        {(d) => (
          <Card className="space-y-3 break-words">
            <h2 className="font-bold">{d.studentName}</h2>
            <p>ولي الأمر: {d.guardianName}</p>
            <p>
              المفوّض: {d.delegateName} · {d.relation}
            </p>
            <p>
              {formatDate(d.validFrom)} — {formatDate(d.validUntil)}
            </p>
            <Alert>
              {d.revoked
                ? 'التفويض ملغى'
                : d.status === 'pending'
                  ? 'الطلب بانتظار اعتماد الإدارة'
                  : d.status === 'rejected'
                    ? 'تم رفض الطلب'
                    : 'تم اعتماد التفويض؛ يلزم سريان مدته ومطابقة الهوية عند الاستلام'}
            </Alert>
            {!d.authorityValid ? (
              <Alert tone="danger">
                تغير حق الاستلام أو قيد الطفل؛ هذا التفويض غير صالح للاستخدام.
              </Alert>
            ) : null}
            {d.decisionReason ? <p>قرار الإدارة: {d.decisionReason}</p> : null}
            <Link
              className={buttonClasses('outline')}
              href={
                me.role === 'parent'
                  ? `/portal/children/${d.studentId}/pickup`
                  : '/app/attendance/guardian-cards'
              }
            >
              {me.role === 'parent' ? 'متابعة طلباتي' : 'مراجعة طلبات التفويض'}
            </Link>
          </Card>
        )}
      </QueryState>
    </div>
  )
}
