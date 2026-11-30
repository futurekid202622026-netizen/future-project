'use client'

import { canFinanceOperation } from '@fk/shared'
import { Alert, Button, Card, DataTable } from '@fk/ui'
import { useQuery } from '@tanstack/react-query'
import { Printer, ReceiptText } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { QueryState } from '@/components/query-state'
import { api } from '@/lib/api'
import { FEE_TYPE_LABELS, formatDate, formatDateTime, METHOD_LABELS, money } from '@/lib/format'
import { useMe } from '@/lib/session'
import { serviceActorKey } from '@/lib/service-scopes'

type Receipt = {
  receiptId: string
  paymentId: string
  organization: { name: string }
  branch: { id: string; name: string }
  student: { id: string; name: string | null; code: string } | null
  learner?: { id: string; name: string | null; code: string } | null
  service?: { name: string; accountId: string } | null
  paidAt: string
  currency: string
  amountMinor: number
  method: string
  incomeType: string
  reference: string
  note: string
  recordedByName: string | null
  reversedMinor: number
  reversesPaymentId: string | null
  reversals: { id: string; amountMinor: number; paidAt: string; reason: string }[]
  allocations: {
    invoiceId: string
    feeType: string
    description: string
    dueOn: string
    amountMinor: number
  }[]
}

const RECEIPT_PRINT_STYLES = `
@page { size: A4; margin: 14mm; }
@media print {
  html:has([data-fk-receipt]), body:has([data-fk-receipt]) {
    background: #ffffff !important;
    color: #16233f !important;
    min-height: 0 !important;
    height: auto !important;
  }
  body:has([data-fk-receipt]) *:not(:has([data-fk-receipt])):not([data-fk-receipt]):not([data-fk-receipt] *) {
    display: none !important;
  }
  body:has([data-fk-receipt]) *:has([data-fk-receipt]) {
    display: block !important;
    position: static !important;
    width: auto !important;
    max-width: none !important;
    min-height: 0 !important;
    height: auto !important;
    margin: 0 !important;
    padding: 0 !important;
    border: 0 !important;
    background: #ffffff !important;
    overflow: visible !important;
  }
  [data-fk-receipt] {
    width: 100% !important;
    margin: 0 !important;
    padding: 0 !important;
    border: 0 !important;
    border-radius: 0 !important;
    box-shadow: none !important;
    background: #ffffff !important;
    color: #16233f !important;
    font-size: 11pt;
    print-color-adjust: exact;
    -webkit-print-color-adjust: exact;
  }
  [data-fk-receipt] * {
    color: #16233f !important;
    background: transparent !important;
    border-color: #cbd5e1 !important;
    box-shadow: none !important;
  }
  [data-fk-receipt] [data-receipt-muted] { color: #475569 !important; }
  [data-fk-receipt] [data-receipt-amount] { background: #f8fafc !important; }
  [data-fk-receipt] dl { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  [data-fk-receipt] dl > div, [data-fk-receipt] [data-receipt-warning],
  [data-fk-receipt] [data-receipt-amount], [data-fk-receipt] tr { break-inside: avoid; }
  [data-fk-receipt] h2, [data-fk-receipt] h3 { break-after: avoid; }
  [data-fk-receipt] table { width: 100%; border-collapse: collapse; table-layout: fixed; }
  [data-fk-receipt] th, [data-fk-receipt] td { padding: 8px; text-align: start; border: 1px solid #cbd5e1; vertical-align: top; overflow-wrap: anywhere; }
  [data-fk-receipt] thead { display: table-header-group; }
}
`

export function FinanceReceipt({
  paymentId,
  autoPrint = false,
}: {
  paymentId: string
  autoPrint?: boolean
}) {
  const me = useMe()
  const allowed = canFinanceOperation(me, 'finance.receipts')
  const printedPayment = useRef<string | null>(null)
  const printingRef = useRef(false)
  const [printing, setPrinting] = useState(false)
  const query = useQuery({
    queryKey: ['finance-receipt', paymentId, serviceActorKey(me)],
    queryFn: ({ signal }) => api<Receipt>(`/finance/payments/${paymentId}/receipt`, { signal }),
    enabled: allowed,
    staleTime: 0,
    refetchOnWindowFocus: true,
    gcTime: 0,
  })

  useEffect(() => {
    if (
      !allowed ||
      !autoPrint ||
      printedPayment.current === paymentId ||
      printingRef.current ||
      !query.isSuccess ||
      query.isFetching ||
      query.isError ||
      query.isPaused
    )
      return
    let secondFrame: number | undefined
    const firstFrame = requestAnimationFrame(() => {
      secondFrame = requestAnimationFrame(() => {
        if (printedPayment.current === paymentId || printingRef.current) return
        printedPayment.current = paymentId
        window.print()
      })
    })
    return () => {
      cancelAnimationFrame(firstFrame)
      if (secondFrame !== undefined) cancelAnimationFrame(secondFrame)
    }
  }, [
    allowed,
    autoPrint,
    paymentId,
    query.isSuccess,
    query.isFetching,
    query.isError,
    query.isPaused,
    query.dataUpdatedAt,
  ])

  const printLatest = async () => {
    if (printingRef.current) return
    printingRef.current = true
    setPrinting(true)
    try {
      const latest = await query.refetch()
      if (latest.isSuccess) {
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        )
        const paper = document.querySelector('[data-fk-receipt]')
        if (paper?.getAttribute('data-payment-id') === paymentId) {
          printedPayment.current = paymentId
          window.print()
        }
      }
    } finally {
      printingRef.current = false
      setPrinting(false)
    }
  }

  if (!allowed) return <Alert tone="danger">ليست لديك صلاحية عرض الإيصال.</Alert>
  return (
    <QueryState query={query}>
      {(data) => {
        const currency = data.currency === 'EGP' ? 'ج.م' : data.currency
        return (
          <>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3 print:hidden">
              <p className="max-w-lg text-xs leading-relaxed text-muted">
                اطبع الإيصال أو اختر «حفظ كملف PDF» من نافذة الطباعة.
              </p>
              <Button
                variant="outline"
                disabled={query.isFetching}
                loading={printing}
                onClick={() => void printLatest()}
              >
                <Printer className="size-4" aria-hidden />
                طباعة الإيصال
              </Button>
            </div>
            <style>{RECEIPT_PRINT_STYLES}</style>
            <Card
              data-fk-receipt
              data-payment-id={paymentId}
              className="mx-auto max-w-4xl rounded-2xl! shadow-none!"
            >
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-5">
                <div className="min-w-0">
                  <h2 className="break-words text-xl font-bold">{data.organization.name}</h2>
                  <p className="mt-1 text-sm text-muted" data-receipt-muted>
                    {data.branch.name}
                  </p>
                </div>
                <div className="flex items-center gap-2 text-sm font-semibold">
                  <ReceiptText className="size-5" aria-hidden />
                  {data.reversesPaymentId ? 'بيان تصحيح دفعة' : 'إيصال تحصيل'}
                </div>
              </div>
              <div className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
                <div>
                  <p className="mb-1 text-xs text-muted" data-receipt-muted>
                    رقم الإيصال
                  </p>
                  <bdi dir="ltr" className="break-all font-medium">
                    {data.receiptId}
                  </bdi>
                </div>
                <div>
                  <p className="mb-1 text-xs text-muted" data-receipt-muted>
                    تاريخ التحصيل
                  </p>
                  <p className="font-medium">{formatDateTime(data.paidAt)}</p>
                </div>
              </div>
              {data.reversesPaymentId ? (
                <div data-receipt-warning>
                  <Alert tone="warning" className="mt-4">
                    هذا قيد عكسي لتصحيح دفعة، وليس إثبات تسليم استرداد نقدي.
                    <span className="mt-1 block text-xs">
                      مرجع الدفعة الأصلية:{' '}
                      <bdi dir="ltr" className="break-all">
                        {data.reversesPaymentId}
                      </bdi>
                    </span>
                  </Alert>
                </div>
              ) : null}
              {data.reversedMinor > 0 ? (
                <div data-receipt-warning>
                  <Alert tone="warning" className="mt-4">
                    صُحح من هذه الدفعة {money(data.reversedMinor, currency)} بقيد عكسي.
                  </Alert>
                </div>
              ) : null}
              <div
                data-receipt-amount
                className="mt-5 rounded-xl border border-border bg-fg/3 px-4 py-4"
              >
                <p className="text-xs text-muted" data-receipt-muted>
                  {data.reversesPaymentId ? 'مبلغ القيد العكسي' : 'المبلغ المستلم'}
                </p>
                <p className="mt-1 break-words text-3xl font-bold tabular-nums">
                  {money(data.amountMinor, currency)}
                </p>
              </div>
              <dl className="my-5 grid gap-x-6 gap-y-4 sm:grid-cols-2">
                {(
                  [
                    [
                      'الحساب',
                      data.learner?.name ||
                        data.student?.name ||
                        (data.learner ? 'حساب متعلم' : data.student ? 'حساب طفل' : 'إيراد عام'),
                    ],
                    [
                      'الكود المالي',
                      data.service
                        ? `FA-${data.service.accountId.replaceAll('-', '').slice(-12).toUpperCase()}`
                        : data.student?.code || '—',
                    ],
                    ...(data.service ? [['الخدمة', data.service.name]] : []),
                    ['طريقة الدفع', METHOD_LABELS[data.method] ?? data.method],
                    ['البند', FEE_TYPE_LABELS[data.incomeType] ?? data.incomeType],
                    ['مرجع الدفع', data.reference || '—'],
                    ['سجّلها', data.recordedByName || '—'],
                    ['العملة', data.currency],
                  ] as const
                ).map(([label, value]) => (
                  <div key={label} className="min-w-0">
                    <dt className="mb-1 text-xs text-muted" data-receipt-muted>
                      {label}
                    </dt>
                    <dd className="break-words text-sm font-medium">{value}</dd>
                  </div>
                ))}
              </dl>
              <section>
                <h3 className="mb-3 text-sm font-bold">تخصيص الدفعة</h3>
                {data.allocations.length ? (
                  <>
                    <div className="print:hidden">
                      <DataTable
                        caption="تخصيص الدفعة"
                        rows={data.allocations}
                        rowKey={(row) => row.invoiceId}
                        columns={[
                          {
                            key: 'invoice',
                            header: 'الفاتورة',
                            cell: (row) => (
                              <bdi dir="ltr" className="break-all text-xs">
                                {row.invoiceId}
                              </bdi>
                            ),
                          },
                          {
                            key: 'type',
                            header: 'البند',
                            cell: (row) =>
                              `${FEE_TYPE_LABELS[row.feeType] ?? row.feeType}${row.description ? ` · ${row.description}` : ''}`,
                          },
                          { key: 'due', header: 'الاستحقاق', cell: (row) => formatDate(row.dueOn) },
                          {
                            key: 'amount',
                            header: 'المبلغ المخصص',
                            cell: (row) => money(row.amountMinor, currency),
                          },
                        ]}
                      />
                    </div>
                    <table className="hidden text-sm print:table">
                      <caption className="sr-only">تخصيص الدفعة للطباعة</caption>
                      <thead>
                        <tr>
                          <th scope="col" className="w-1/2">
                            البند والفاتورة
                          </th>
                          <th scope="col">الاستحقاق</th>
                          <th scope="col">المبلغ المخصص</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.allocations.map((allocation) => (
                          <tr key={allocation.invoiceId}>
                            <td>
                              <p>
                                {FEE_TYPE_LABELS[allocation.feeType] ?? allocation.feeType}
                                {allocation.description ? ` · ${allocation.description}` : ''}
                              </p>
                              <bdi dir="ltr" className="mt-1 block break-all text-xs">
                                {allocation.invoiceId}
                              </bdi>
                            </td>
                            <td>{formatDate(allocation.dueOn)}</td>
                            <td>{money(allocation.amountMinor, currency)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </>
                ) : (
                  <p className="rounded-xl bg-fg/3 p-3 text-sm">هذه الدفعة غير مخصصة لفاتورة.</p>
                )}
              </section>
              {data.reversals?.length ? (
                <section className="mt-5">
                  <h3 className="mb-3 text-sm font-bold">قيود تصحيح هذه الدفعة</h3>
                  <div className="print:hidden">
                    <DataTable
                      caption="قيود تصحيح هذه الدفعة"
                      rows={data.reversals}
                      rowKey={(row) => row.id}
                      columns={[
                        {
                          key: 'id',
                          header: 'مرجع القيد',
                          cell: (row) => (
                            <bdi dir="ltr" className="break-all text-xs">
                              {row.id}
                            </bdi>
                          ),
                        },
                        {
                          key: 'date',
                          header: 'التاريخ',
                          cell: (row) => formatDateTime(row.paidAt),
                        },
                        {
                          key: 'amount',
                          header: 'المبلغ',
                          cell: (row) => money(row.amountMinor, currency),
                        },
                        { key: 'reason', header: 'السبب', cell: (row) => row.reason },
                      ]}
                    />
                  </div>
                  <table className="hidden text-sm print:table">
                    <caption className="sr-only">قيود تصحيح الدفعة للطباعة</caption>
                    <thead>
                      <tr>
                        <th scope="col">التاريخ</th>
                        <th scope="col">المبلغ</th>
                        <th scope="col" className="w-1/2">
                          السبب ومرجع القيد
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.reversals.map((reversal) => (
                        <tr key={reversal.id}>
                          <td>{formatDateTime(reversal.paidAt)}</td>
                          <td>{money(reversal.amountMinor, currency)}</td>
                          <td>
                            <p>{reversal.reason}</p>
                            <bdi dir="ltr" className="mt-1 block break-all text-xs">
                              {reversal.id}
                            </bdi>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </section>
              ) : null}
              {data.note ? (
                <div className="mt-5 border-t border-border pt-4">
                  <p className="mb-1 text-xs text-muted" data-receipt-muted>
                    ملاحظة
                  </p>
                  <p className="break-words whitespace-pre-wrap text-sm">{data.note}</p>
                </div>
              ) : null}
            </Card>
          </>
        )
      }}
    </QueryState>
  )
}
