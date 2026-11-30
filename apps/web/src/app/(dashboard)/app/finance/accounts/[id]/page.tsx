'use client'

import { canFinanceOperation } from '@fk/shared'
import { Badge, Button, Card, cn, DataTable, EmptyState, PageHeader } from '@fk/ui'
import { useQuery } from '@tanstack/react-query'
import { ArrowRight, Banknote, Clock3, Receipt, Wallet, WalletCards } from 'lucide-react'
import Link from 'next/link'
import { useParams, useRouter, useSearchParams } from 'next/navigation'
import { useState } from 'react'
import { FinanceMetric } from '@/components/finance-metric'
import {
  InvoiceCollectionDialog,
  type FinanceInvoice,
} from '@/components/invoice-collection-dialog'
import { QueryState } from '@/components/query-state'
import { api } from '@/lib/api'
import {
  FEE_TYPE_LABELS,
  formatDate,
  formatDateTime,
  METHOD_LABELS,
  money,
  STATUS_LABELS,
} from '@/lib/format'
import { safeListReturn } from '@/lib/list-context'
import { useMe } from '@/lib/session'

type Statement = {
  student: { id: string; name: string; branchId?: string; branchName?: string; code?: string }
  totals: {
    billedMinor: number
    paidMinor: number
    outstandingMinor: number
    unallocatedMinor: number
  }
  invoices: FinanceInvoice[]
  payments: {
    id: string
    paidAt: string
    amountMinor: number
    method: string
    incomeType: string
    reversesPaymentId: string | null
  }[]
  invoiceNextCursor: string | null
  paymentNextCursor: string | null
}

function InvoiceStatus({ invoice }: { invoice: FinanceInvoice }) {
  const partial = invoice.status !== 'paid' && invoice.paidMinor > 0
  return (
    <span className="inline-flex flex-wrap gap-1">
      <Badge
        tone={
          invoice.status === 'paid'
            ? 'success'
            : invoice.status === 'overdue'
              ? 'danger'
              : partial
                ? 'info'
                : 'warning'
        }
      >
        {partial ? 'مدفوع جزئيًا' : STATUS_LABELS[invoice.status]}
      </Badge>
      {partial && invoice.status === 'overdue' ? <Badge tone="danger">متأخر</Badge> : null}
    </span>
  )
}

export default function FinancialAccountPage() {
  const { id } = useParams<{ id: string }>()
  const me = useMe()
  const router = useRouter()
  const params = useSearchParams()
  const requestedReturn = safeListReturn(params.get('returnTo'), '/app/finance')
  const returnTab = new URLSearchParams(requestedReturn.split('?')[1]).get('tab')
  const returnTo =
    returnTab === 'accounts' || returnTab === 'invoices'
      ? requestedReturn
      : '/app/finance?tab=accounts'
  const [collecting, setCollecting] = useState<string | null>(null)
  const [invoicePages, setInvoicePages] = useState<string[]>([])
  const [paymentPages, setPaymentPages] = useState<string[]>([])
  const invoiceCursor = invoicePages.at(-1) ?? null
  const paymentCursor = paymentPages.at(-1) ?? null
  const query = useQuery({
    queryKey: ['statement', id, invoiceCursor, paymentCursor],
    queryFn: ({ signal }) =>
      api<Statement>(`/finance/students/${id}/statement`, {
        query: { invoiceCursor, paymentCursor, limit: 50 },
        signal,
      }),
    refetchOnWindowFocus: true,
  })
  return (
    <>
      <PageHeader
        title="كشف الحساب المالي"
        description="متابعة الفواتير والتحصيل والأرصدة."
        actions={
          <Link
            href={returnTo}
            className="inline-flex min-h-11 items-center gap-2 text-sm font-medium text-link hover:underline"
          >
            <ArrowRight className="size-4" aria-hidden />
            {returnTab === 'invoices' ? 'العودة للفواتير' : 'العودة للحسابات المالية'}
          </Link>
        }
      />
      <QueryState query={query}>
        {(data) => (
          <div className="space-y-5">
            <Card className="rounded-2xl! shadow-none!">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex min-w-0 items-start gap-3">
                  <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-link">
                    <WalletCards className="size-5" aria-hidden />
                  </span>
                  <div className="min-w-0">
                    <p className="mb-1 text-xs text-muted">الحساب المالي</p>
                    <h2 className="break-words text-xl font-bold">{data.student.name}</h2>
                    {data.student.branchName ? (
                      <p className="mt-1 text-sm text-muted">{data.student.branchName}</p>
                    ) : null}
                  </div>
                </div>
                <div className="min-w-0 rounded-xl bg-fg/3 px-3 py-2">
                  <p className="mb-1 text-xs text-muted">الكود المالي</p>
                  <bdi dir="ltr" className="break-all text-sm font-medium">
                    {data.student.code ?? `ST-${id.replaceAll('-', '').slice(-12).toUpperCase()}`}
                  </bdi>
                </div>
              </div>
            </Card>
            <section
              aria-label="ملخص الحساب المالي"
              className="grid grid-cols-2 gap-3 lg:grid-cols-4"
            >
              <FinanceMetric
                label="إجمالي الفوترة"
                value={money(data.totals.billedMinor)}
                hint="إجمالي قيمة الفواتير"
                icon={Receipt}
              />
              <FinanceMetric
                label="المسدّد للفواتير"
                value={money(data.totals.paidMinor)}
                hint="الدفعات المخصصة للفواتير"
                icon={Banknote}
                tone="success"
              />
              <FinanceMetric
                label="المتبقي"
                value={money(data.totals.outstandingMinor)}
                hint="المبالغ المطلوب تحصيلها"
                icon={Clock3}
                tone={data.totals.outstandingMinor > 0 ? 'warning' : 'neutral'}
              />
              <FinanceMetric
                label="رصيد غير مخصص"
                value={money(data.totals.unallocatedMinor)}
                hint="دفعات لم تُخصص لفاتورة"
                icon={Wallet}
              />
            </section>
            <Card className="rounded-2xl! shadow-none!">
              <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 className="font-bold">الفواتير</h2>
                  <p className="mt-1 text-xs leading-relaxed text-muted">
                    راجع المتبقي، ثم حصّل الدفعة على الفاتورة المطلوبة.
                  </p>
                </div>
                <span className="text-xs text-muted">صفحة {invoicePages.length + 1}</span>
              </div>
              {data.invoices.length ? (
                <DataTable
                  caption="فواتير الحساب"
                  rows={data.invoices}
                  rowKey={(row) => row.id}
                  columns={[
                    {
                      key: 'type',
                      header: 'البند',
                      cell: (row) => (
                        <div className="min-w-0">
                          <p className="font-semibold">{FEE_TYPE_LABELS[row.feeType]}</p>
                          {row.description ? (
                            <p className="mt-1 max-w-xs break-words text-xs text-muted">
                              {row.description}
                            </p>
                          ) : null}
                        </div>
                      ),
                    },
                    { key: 'due', header: 'الاستحقاق', cell: (row) => formatDate(row.dueOn) },
                    {
                      key: 'amount',
                      header: 'المطلوب / المدفوع',
                      cell: (row) => (
                        <div className="tabular-nums">
                          <p>{money(row.billedMinor)}</p>
                          <p className="mt-1 text-xs text-success-fg">
                            مدفوع: {money(row.paidMinor)}
                          </p>
                        </div>
                      ),
                    },
                    {
                      key: 'remaining',
                      header: 'المتبقي',
                      cell: (row) => (
                        <span className="font-semibold tabular-nums">
                          {money(row.outstandingMinor)}
                        </span>
                      ),
                    },
                    {
                      key: 'status',
                      header: 'الحالة',
                      cell: (row) => <InvoiceStatus invoice={row} />,
                    },
                    {
                      key: 'collect',
                      header: 'الإجراء',
                      cell: (row) =>
                        row.outstandingMinor > 0 && canFinanceOperation(me, 'finance.collect') ? (
                          <Button
                            size="sm"
                            disabled={query.isFetching}
                            onClick={() => setCollecting(row.id)}
                          >
                            تحصيل
                          </Button>
                        ) : (
                          <span className="text-muted">—</span>
                        ),
                    },
                  ]}
                />
              ) : (
                <EmptyState title="لا توجد فواتير" icon={<Receipt className="size-9" />} />
              )}
              <div className="mt-4 flex flex-wrap items-center gap-2">
                <Button
                  variant="outline"
                  disabled={!invoicePages.length || query.isFetching}
                  onClick={() => setInvoicePages(invoicePages.slice(0, -1))}
                >
                  الفواتير السابقة
                </Button>
                <Button
                  variant="outline"
                  disabled={!data.invoiceNextCursor || query.isFetching}
                  onClick={() =>
                    data.invoiceNextCursor &&
                    setInvoicePages([...invoicePages, data.invoiceNextCursor])
                  }
                >
                  الفواتير التالية
                </Button>
              </div>
            </Card>
            <Card className="rounded-2xl! shadow-none!">
              <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 className="font-bold">الدفعات والإيصالات</h2>
                  <p className="mt-1 text-xs text-muted">سجل التحصيل والقيود العكسية على الحساب.</p>
                </div>
                <span className="text-xs text-muted">صفحة {paymentPages.length + 1}</span>
              </div>
              {data.payments.length ? (
                <DataTable
                  caption="دفعات الحساب"
                  rows={data.payments}
                  rowKey={(row) => row.id}
                  columns={[
                    { key: 'date', header: 'التاريخ', cell: (row) => formatDateTime(row.paidAt) },
                    {
                      key: 'amount',
                      header: 'المبلغ',
                      cell: (row) => (
                        <span
                          className={cn(
                            'font-semibold tabular-nums',
                            row.reversesPaymentId && 'text-danger-fg',
                          )}
                        >
                          {money(row.amountMinor)}
                        </span>
                      ),
                    },
                    {
                      key: 'method',
                      header: 'طريقة الدفع',
                      cell: (row) => METHOD_LABELS[row.method] ?? row.method,
                    },
                    {
                      key: 'type',
                      header: 'النوع',
                      cell: (row) =>
                        row.reversesPaymentId ? (
                          <Badge tone="danger">قيد عكسي</Badge>
                        ) : (
                          FEE_TYPE_LABELS[row.incomeType]
                        ),
                    },
                    {
                      key: 'receipt',
                      header: 'الإيصال',
                      cell: (row) =>
                        canFinanceOperation(me, 'finance.receipts') ? (
                          <div className="flex flex-wrap gap-x-3">
                            <Link
                              href={`/app/finance/receipts/${row.id}`}
                              className="inline-flex min-h-11 items-center text-sm font-medium text-link hover:underline"
                            >
                              عرض الإيصال
                            </Link>
                            <Link
                              href={`/app/finance/receipts/${row.id}?print=1`}
                              className="inline-flex min-h-11 items-center text-sm font-medium text-link hover:underline"
                            >
                              طباعة الإيصال
                            </Link>
                          </div>
                        ) : (
                          <span className="text-muted">—</span>
                        ),
                    },
                  ]}
                />
              ) : (
                <EmptyState title="لا توجد دفعات" icon={<Banknote className="size-9" />} />
              )}
              <div className="mt-4 flex flex-wrap items-center gap-2">
                <Button
                  variant="outline"
                  disabled={!paymentPages.length || query.isFetching}
                  onClick={() => setPaymentPages(paymentPages.slice(0, -1))}
                >
                  الدفعات السابقة
                </Button>
                <Button
                  variant="outline"
                  disabled={!data.paymentNextCursor || query.isFetching}
                  onClick={() =>
                    data.paymentNextCursor &&
                    setPaymentPages([...paymentPages, data.paymentNextCursor])
                  }
                >
                  الدفعات التالية
                </Button>
              </div>
            </Card>
          </div>
        )}
      </QueryState>
      {collecting ? (
        <InvoiceCollectionDialog
          invoiceId={collecting}
          onClose={() => setCollecting(null)}
          onRecorded={(paymentId) => {
            setCollecting(null)
            if (canFinanceOperation(me, 'finance.receipts'))
              router.push(`/app/finance/receipts/${paymentId}`)
          }}
        />
      ) : null}
    </>
  )
}
