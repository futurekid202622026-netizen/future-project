'use client'

import { notificationReceiptSchema, uuidSchema } from '@fk/shared'
import { Button, Card, PageHeader, buttonClasses } from '@fk/ui'
import { useQuery } from '@tanstack/react-query'
import Link from 'next/link'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { errorMessage } from '@/lib/errors'
import { formatDateTime, money } from '@/lib/format'
import { useMe } from '@/lib/session'
import { QueryState } from './query-state'

const printStyles = `
@page { size: A4; margin: 14mm; }
@media print {
  html, body { height: auto !important; overflow: visible !important; background: white !important; }
  body:has([data-parent-receipt]) *:not(:has([data-parent-receipt])):not([data-parent-receipt]):not([data-parent-receipt] *) { display: none !important; }
  body:has([data-parent-receipt]) *:has([data-parent-receipt]) { display: block !important; position: static !important; height: auto !important; min-height: 0 !important; width: auto !important; max-width: none !important; overflow: visible !important; margin: 0 !important; padding: 0 !important; border: 0 !important; }
  [data-parent-receipt] { box-shadow: none !important; border: 0 !important; border-radius: 0 !important; padding: 0 !important; }
  [data-parent-receipt], [data-parent-receipt] * { background: white !important; color: #16233f !important; overflow-wrap: anywhere; }
  [data-parent-receipt] dl > div { break-inside: avoid; }
}
`
const methods = { cash: 'نقدي', card: 'بطاقة', transfer: 'تحويل', other: 'أخرى' }

export function NotificationReceiptView({ notificationId }: { notificationId: string }) {
  const me = useMe()
  const query = useQuery({
    queryKey: ['notification-receipt', me.id, me.role, notificationId],
    queryFn: async ({ signal }) =>
      notificationReceiptSchema.parse(
        await api(`/notifications/${uuidSchema.parse(notificationId)}/receipt`, { signal }),
      ),
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchInterval: 5000,
    refetchOnWindowFocus: 'always',
    refetchOnReconnect: 'always',
  })
  const print = async () => {
    // Recheck rights and current reversals before every print; never print cached private data.
    try {
      const fresh = await query.refetch({ throwOnError: true })
      if (!fresh.isSuccess) return
      await document.fonts.ready
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      )
      window.print()
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }
  return (
    <div className="mx-auto max-w-2xl">
      <style>{printStyles}</style>
      <PageHeader
        title="إيصال السداد"
        description="يمكنك الطباعة أو اختيار «حفظ كملف PDF» من نافذة الطباعة."
      />
      <div className="mb-4 flex flex-wrap gap-2">
        <Link className={buttonClasses('outline')} href="/portal/notifications">
          العودة للإشعارات
        </Link>
        <Button disabled={!query.isSuccess || query.isFetching} onClick={() => void print()}>
          طباعة أو حفظ PDF
        </Button>
      </div>
      <QueryState query={query}>
        {(data) => (
          <Card data-parent-receipt className="break-words" dir="rtl">
            <h2 className="text-xl font-bold">{data.organizationName}</h2>
            <p className="mt-1">{data.branchName}</p>
            <h3 className="mt-5 text-lg font-bold">إيصال تحصيل</h3>
            {Number(data.reversedMinor) > 0 ? (
              <p role="status" className="mt-3 rounded-lg border border-border p-3">
                {data.netMinor === '0'
                  ? 'تم عكس الدفعة بالكامل؛ هذا الإيصال لا يثبت سدادًا قائمًا.'
                  : 'تم عكس جزء من الدفعة؛ صافي المبلغ الحالي موضح أدناه.'}
              </p>
            ) : null}
            <dl className="mt-5 grid gap-4 sm:grid-cols-2">
              <div>
                <dt className="text-sm text-muted">اسم المتعلم</dt>
                <dd className="font-semibold">{data.studentName}</dd>
              </div>
              <div>
                <dt className="text-sm text-muted">رقم الإيصال</dt>
                <dd dir="ltr" className="break-all text-sm">
                  {data.receiptId}
                </dd>
              </div>
              <div>
                <dt className="text-sm text-muted">تاريخ السداد</dt>
                <dd>{formatDateTime(data.paidAt)}</dd>
              </div>
              <div>
                <dt className="text-sm text-muted">طريقة السداد</dt>
                <dd>{methods[data.method]}</dd>
              </div>
              <div>
                <dt className="text-sm text-muted">المبلغ المسجل</dt>
                <dd>{money(Number(data.amountMinor), data.currency)}</dd>
              </div>
              <div>
                <dt className="text-sm text-muted">المبلغ المعكوس</dt>
                <dd>{money(Number(data.reversedMinor), data.currency)}</dd>
              </div>
              <div>
                <dt className="text-sm text-muted">صافي الدفعة الحالي</dt>
                <dd className="text-xl font-bold">{money(Number(data.netMinor), data.currency)}</dd>
              </div>
            </dl>
            <p className="mt-5 text-xs text-muted">
              الحالة حتى {formatDateTime(data.checkedAt)}. هذا الإيصال يخص الدفعة الموضحة؛ لا يعني
              تسوية كل المستحقات.
            </p>
          </Card>
        )}
      </QueryState>
    </div>
  )
}
