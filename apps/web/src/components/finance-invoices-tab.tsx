'use client'

import { canFinanceOperation } from '@fk/shared'
import {
  Alert,
  Badge,
  Button,
  DataTable,
  Dialog,
  EmptyState,
  Field,
  Input,
  Select,
  Skeleton,
} from '@fk/ui'
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { CalendarPlus, CircleAlert, Clock3, Receipt, Search, Wallet, X } from 'lucide-react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { useRef, useState, type RefObject } from 'react'
import { toast } from 'sonner'
import { FinanceMetric } from '@/components/finance-metric'
import {
  InvoiceCollectionDialog,
  type FinanceInvoice,
} from '@/components/invoice-collection-dialog'
import { QueryState } from '@/components/query-state'
import { api, type Page } from '@/lib/api'
import { useBranch } from '@/lib/branch'
import { errorMessage } from '@/lib/errors'
import {
  addDays,
  FEE_TYPE_LABELS,
  formatDate,
  formatMonth,
  money,
  STATUS_LABELS,
  thisMonth,
  validDate,
  validMonth,
} from '@/lib/format'
import { useDebounced } from '@/lib/hooks'
import { detailUrl, useListFilters, useListScroll } from '@/lib/list-context'
import { useMe } from '@/lib/session'
import { serviceActorKey } from '@/lib/service-scopes'

type InvoiceSummary = {
  invoiceCount: number
  billedMinor: number
  paidMinor: number
  outstandingMinor: number
  overdueMinor: number
}
type InvoicePage = Page<FinanceInvoice> & { summary?: InvoiceSummary }

export function FinanceInvoicesTab() {
  const me = useMe()
  const router = useRouter()
  const params = useSearchParams()
  const listContext = `/app/finance?${params.toString()}`
  const accountPath = (row: FinanceInvoice) =>
    row.serviceAccountId
      ? `/app/finance/ledger-accounts/${row.serviceAccountId}`
      : row.studentId
        ? `/app/finance/accounts/${row.studentId}`
        : '/app/finance?tab=ledger-accounts'
  const accountHref = (row: FinanceInvoice) =>
    `${accountPath(row)}${accountPath(row).includes('?') ? '&' : '?'}returnTo=${encodeURIComponent(listContext)}`
  const { branchId } = useBranch()
  const [collecting, setCollecting] = useState<string | null>(null)
  const [generating, setGenerating] = useState(false)
  const generateTrigger = useRef<HTMLButtonElement>(null)
  const [{ q, status, from, to }, setFilter] = useListFilters({
    q: '',
    status: '',
    from: '',
    to: '',
  })
  const search = useDebounced(q.trim())
  const invalid = !['', 'open', 'overdue', 'paid'].includes(status)
    ? 'اختر حالة صالحة للفواتير'
    : (from && !validDate(from)) || (to && !validDate(to))
      ? 'اختر تاريخ استحقاق صالحًا'
      : from && to && from > to
        ? 'تاريخ البداية يجب أن يسبق تاريخ النهاية أو يساويه'
        : undefined
  const list = useInfiniteQuery({
    queryKey: ['invoices', { branchId, q: search, status, from, to }, serviceActorKey(me)],
    queryFn: ({ pageParam, signal }) =>
      api<InvoicePage>('/finance/invoices', {
        query: {
          branchId,
          q: search || null,
          status: status || null,
          from: from || null,
          to: to || null,
          limit: 30,
          cursor: pageParam,
          includeSummary: pageParam === null,
        },
        signal,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled: !invalid,
    refetchOnReconnect: 'always',
    refetchOnWindowFocus: true,
  })
  const items = list.data?.pages.flatMap((page) => page.items) ?? []
  useListScroll('/app/finance/accounts', items.length)
  const hasFilters = Boolean(q || status || from || to)
  const retryFailedPage = () => (list.isFetchNextPageError ? list.fetchNextPage() : list.refetch())

  function clearFilters() {
    for (const key of ['q', 'status', 'from', 'to'] as const) setFilter(key, '')
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-bold">الفواتير</h2>
          <p className="mt-1 text-sm leading-relaxed text-muted">
            تابع المستحقات وحصّل الفاتورة مباشرة من هنا.
          </p>
        </div>
        {canFinanceOperation(me, 'finance.issue') ? (
          <Button ref={generateTrigger} onClick={() => setGenerating(true)}>
            <CalendarPlus className="size-4" aria-hidden />
            فواتير الشهر
          </Button>
        ) : null}
      </div>

      <div className="rounded-2xl border border-border bg-surface p-4 sm:p-5">
        <div className="grid items-start gap-3 sm:grid-cols-2 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)]">
          <Field label="بحث الفواتير">
            {(props) => (
              <div className="relative">
                <Search
                  className="pointer-events-none absolute top-3.5 start-3 size-4 text-muted"
                  aria-hidden
                />
                <Input
                  {...props}
                  type="search"
                  maxLength={100}
                  value={q}
                  onChange={(event) => setFilter('q', event.target.value)}
                  placeholder="اسم الطالب، الكود المالي أو وصف الفاتورة"
                  className="ps-9"
                />
              </div>
            )}
          </Field>
          <Field label="الحالة">
            {(props) => (
              <Select
                {...props}
                value={['', 'open', 'overdue', 'paid'].includes(status) ? status : ''}
                onChange={(event) => setFilter('status', event.target.value)}
              >
                <option value="">كل الفواتير</option>
                <option value="overdue">المتأخرة</option>
                <option value="open">المستحقة</option>
                <option value="paid">المدفوعة</option>
              </Select>
            )}
          </Field>
          <Field label="الاستحقاق من">
            {(props) => (
              <Input
                {...props}
                type="date"
                className="[color-scheme:light] [html[data-theme=dark]_&]:[color-scheme:dark]"
                value={from}
                max={to || undefined}
                onChange={(event) => setFilter('from', event.target.value)}
              />
            )}
          </Field>
          <Field label="الاستحقاق إلى">
            {(props) => (
              <Input
                {...props}
                type="date"
                className="[color-scheme:light] [html[data-theme=dark]_&]:[color-scheme:dark]"
                value={to}
                min={from || undefined}
                onChange={(event) => setFilter('to', event.target.value)}
              />
            )}
          </Field>
        </div>
        {hasFilters ? (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
            <p className="text-xs text-muted">الفلاتر محفوظة في رابط الصفحة.</p>
            <Button variant="ghost" size="sm" className="min-h-11" onClick={clearFilters}>
              <X className="size-4" aria-hidden />
              مسح الفلاتر
            </Button>
          </div>
        ) : null}
      </div>

      {invalid ? (
        <Alert tone="warning">{invalid}</Alert>
      ) : (
        <QueryState
          query={list}
          keepDataOnError
          onRetry={retryFailedPage}
          loading={
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
                {Array.from({ length: 4 }, (_, i) => (
                  <Skeleton key={i} className="h-32" />
                ))}
              </div>
              <Skeleton className="h-64" />
            </div>
          }
        >
          {(data) => {
            const summary = data.pages[0]?.summary
            return (
              <div className="space-y-5">
                {summary ? (
                  <section aria-label="ملخص الفواتير">
                    <div className="mb-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
                      <Receipt className="size-3.5" aria-hidden />
                      <span>{summary.invoiceCount} فاتورة مطابقة للفلاتر</span>
                      <span>· الملخص يشمل جميع النتائج</span>
                    </div>
                    <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
                      <FinanceMetric
                        label="إجمالي الفوترة"
                        value={money(summary.billedMinor)}
                        icon={Receipt}
                        hint="قيمة الفواتير بعد التسويات"
                        tone="brand"
                      />
                      <FinanceMetric
                        label="المسدد للفواتير"
                        value={money(summary.paidMinor)}
                        icon={Wallet}
                        hint="دفعات مخصصة لهذه الفواتير"
                        tone="success"
                      />
                      <FinanceMetric
                        label="المتبقي"
                        value={money(summary.outstandingMinor)}
                        icon={Clock3}
                        hint="مبالغ لم تُسدد بعد"
                        tone={summary.outstandingMinor > 0 ? 'warning' : 'neutral'}
                      />
                      <FinanceMetric
                        label="منه متأخر"
                        value={money(summary.overdueMinor)}
                        icon={CircleAlert}
                        hint="متبقي تجاوز تاريخ الاستحقاق"
                        tone={summary.overdueMinor > 0 ? 'danger' : 'neutral'}
                      />
                    </div>
                  </section>
                ) : null}
                {items.length === 0 ? (
                  <EmptyState
                    icon={<Receipt className="size-10" />}
                    title="لا توجد فواتير"
                    description={
                      hasFilters
                        ? 'جرّب تغيير البحث أو فلاتر الحالة والاستحقاق.'
                        : 'ستظهر الفواتير هنا بعد إصدارها.'
                    }
                    action={
                      hasFilters ? (
                        <Button variant="outline" onClick={clearFilters}>
                          مسح الفلاتر
                        </Button>
                      ) : undefined
                    }
                  />
                ) : (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-medium">قائمة الفواتير</p>
                      <p className="text-xs text-muted">
                        {items.length} فاتورة معروضة{summary ? ` من ${summary.invoiceCount}` : ''}
                      </p>
                    </div>
                    <div className="[&_tbody_tr:hover]:bg-fg/3 [&_th]:text-xs">
                      <DataTable
                        caption="الفواتير"
                        rows={items}
                        rowKey={(row) => row.id}
                        columns={[
                          {
                            key: 'student',
                            header: 'الحساب والبند',
                            className: 'min-w-44 max-w-64',
                            cell: (row) => (
                              <div className="space-y-1">
                                <Link
                                  href={accountHref(row)}
                                  onClick={() => {
                                    if (row.serviceAccountId)
                                      detailUrl(
                                        '/app/finance/ledger-accounts',
                                        row.serviceAccountId,
                                      )
                                    else if (row.studentId)
                                      detailUrl('/app/finance/accounts', row.studentId)
                                  }}
                                  className="inline-flex min-h-11 items-center font-semibold text-fg hover:text-link hover:underline"
                                >
                                  {row.studentName}
                                </Link>
                                <p className="text-xs leading-relaxed text-muted">
                                  {row.serviceName || FEE_TYPE_LABELS[row.feeType] || row.feeType}
                                  {row.description ? ` · ${row.description}` : ''}
                                </p>
                              </div>
                            ),
                          },
                          {
                            key: 'due',
                            header: 'الاستحقاق',
                            cell: (row) => (
                              <span className="whitespace-nowrap text-xs sm:text-sm">
                                {formatDate(row.dueOn)}
                              </span>
                            ),
                          },
                          {
                            key: 'billed',
                            header: 'المطلوب',
                            cell: (row) => (
                              <span className="font-medium tabular-nums">
                                {money(
                                  row.billedMinor,
                                  row.currency === 'EGP' ? 'ج.م' : row.currency,
                                )}
                              </span>
                            ),
                          },
                          {
                            key: 'paid',
                            header: 'المدفوع',
                            cell: (row) => (
                              <span className="tabular-nums text-success-fg">
                                {money(
                                  row.paidMinor,
                                  row.currency === 'EGP' ? 'ج.م' : row.currency,
                                )}
                              </span>
                            ),
                          },
                          {
                            key: 'remaining',
                            header: 'المتبقي',
                            cell: (row) => (
                              <span className="font-semibold tabular-nums">
                                {money(
                                  row.outstandingMinor,
                                  row.currency === 'EGP' ? 'ج.م' : row.currency,
                                )}
                              </span>
                            ),
                          },
                          {
                            key: 'status',
                            header: 'الحالة',
                            cell: (row) => (
                              <div className="flex flex-wrap gap-1">
                                <Badge
                                  tone={
                                    row.status === 'paid'
                                      ? 'success'
                                      : row.status === 'overdue'
                                        ? 'danger'
                                        : 'warning'
                                  }
                                >
                                  {STATUS_LABELS[row.status]}
                                </Badge>
                                {row.status !== 'paid' && row.paidMinor > 0 ? (
                                  <Badge tone="info">مدفوع جزئيًا</Badge>
                                ) : null}
                              </div>
                            ),
                          },
                          {
                            key: 'collect',
                            header: 'الإجراء',
                            cell: (row) =>
                              row.outstandingMinor > 0 &&
                              canFinanceOperation(me, 'finance.collect') ? (
                                <Button
                                  size="sm"
                                  className="min-h-11"
                                  disabled={list.isError || list.isPaused || list.isFetching}
                                  onClick={() => setCollecting(row.id)}
                                >
                                  <Wallet className="size-4" aria-hidden />
                                  تحصيل
                                </Button>
                              ) : (
                                <Link
                                  href={accountHref(row)}
                                  onClick={() => {
                                    if (row.serviceAccountId)
                                      detailUrl(
                                        '/app/finance/ledger-accounts',
                                        row.serviceAccountId,
                                      )
                                    else if (row.studentId)
                                      detailUrl('/app/finance/accounts', row.studentId)
                                  }}
                                  className="inline-flex min-h-11 items-center text-xs font-medium text-link hover:underline"
                                >
                                  كشف الحساب
                                </Link>
                              ),
                          },
                        ]}
                      />
                    </div>
                    {list.hasNextPage ? (
                      <div className="flex justify-center">
                        <Button
                          variant="outline"
                          loading={list.isFetchingNextPage}
                          disabled={list.isError || list.isPaused}
                          onClick={() => void list.fetchNextPage()}
                        >
                          عرض المزيد
                        </Button>
                      </div>
                    ) : null}
                  </>
                )}
              </div>
            )
          }}
        </QueryState>
      )}
      {generating ? (
        <GenerateDialog returnFocusRef={generateTrigger} onClose={() => setGenerating(false)} />
      ) : null}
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
    </div>
  )
}

function GenerateDialog({
  onClose,
  returnFocusRef,
}: {
  onClose: () => void
  returnFocusRef: RefObject<HTMLButtonElement | null>
}) {
  const client = useQueryClient()
  const { branchId, branches } = useBranch()
  const [branch, setBranch] = useState(branchId ?? branches[0]?.id ?? '')
  const [month, setMonth] = useState(thisMonth().slice(0, 7))
  const [dueOn, setDueOn] = useState(addDays(`${thisMonth().slice(0, 7)}-01`, 2))
  const save = useMutation({
    mutationFn: () =>
      api<{ created: number }>('/finance/invoices/generate', {
        method: 'POST',
        body: { branchId: branch, month: `${month}-01`, dueOn },
      }),
    onSuccess: async (result) => {
      toast.success(
        result.created ? `أُنشئت ${result.created} فاتورة` : 'كل الفواتير موجودة بالفعل لهذا الشهر',
      )
      await client.invalidateQueries({ queryKey: ['invoices'] })
      for (const key of ['dashboard', 'finance-summary', 'report-finance', 'statement'])
        await client.invalidateQueries({ queryKey: [key] })
      onClose()
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="إصدار فواتير الرسوم الشهرية"
      returnFocusRef={returnFocusRef}
      description="فاتورة واحدة لكل طفل نشط له اشتراك شهري. تكرار الإصدار لا يضيف فواتير مكررة."
      footer={
        <Button
          loading={save.isPending}
          disabled={!branch || !validMonth(month) || !validDate(dueOn)}
          onClick={() => save.mutate()}
        >
          إصدار
        </Button>
      }
    >
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="الفرع">
          {(props) => (
            <Select {...props} value={branch} onChange={(e) => setBranch(e.target.value)}>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="الشهر" error={!validMonth(month) ? 'اختر شهراً صالحاً' : undefined}>
          {(props) => (
            <Input
              {...props}
              type="month"
              value={month}
              onChange={(e) => setMonth(e.target.value)}
            />
          )}
        </Field>
        <Field
          label="تاريخ الاستحقاق"
          error={!validDate(dueOn) ? 'اختر تاريخاً صالحاً' : undefined}
        >
          {(props) => (
            <Input
              {...props}
              type="date"
              value={dueOn}
              onChange={(e) => setDueOn(e.target.value)}
            />
          )}
        </Field>
      </div>
      <p className="mt-3 text-sm text-muted">{formatMonth(`${month}-01`)}</p>
    </Dialog>
  )
}
