'use client'
import {
  canFinanceOperation,
  uuidSchema,
  type FinanceLedgerAccount,
  type FinanceLedgerAccountDetail,
} from '@fk/shared'
import { Alert, Badge, Button, Card, Field, Input, PageHeader, Select, Spinner } from '@fk/ui'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import Link from 'next/link'
import { useState } from 'react'
import { api, type Page } from '@/lib/api'
import { useBranch } from '@/lib/branch'
import { useDebounced } from '@/lib/hooks'
import { useListFilters } from '@/lib/list-context'
import { errorMessage } from '@/lib/errors'
import { formatDate, formatDateTime, money } from '@/lib/format'
import { useMe, type Me } from '@/lib/session'
import { serviceActorKey } from '@/lib/service-scopes'
import { InvoiceCollectionDialog } from '@/components/invoice-collection-dialog'
const kinds: Record<string, string> = { nursery: 'الحضانة', service: 'خدمة', general: 'إيراد عام' }
const canRead = (me: Me) =>
  ['super_admin', 'branch_manager', 'accountant', 'custom_staff'].includes(me.role) &&
  me.permissions.includes('finance') &&
  me.permissions.includes('finance.read')
export function FinanceLedgerAccountsTab() {
  const me = useMe(),
    actor = serviceActorKey(me),
    { branchId } = useBranch(),
    enabled = canRead(me)
  const [{ q, kind }, setFilter] = useListFilters({ q: '', kind: '' }),
    search = useDebounced(q)
  const query = useInfiniteQuery({
    queryKey: ['finance-ledger-accounts', actor, branchId, search, kind],
    queryFn: ({ pageParam, signal }) =>
      api<Page<FinanceLedgerAccount>>('/finance/ledger-accounts', {
        query: { limit: 20, cursor: pageParam, branchId, q: search || null, kind: kind || null },
        signal,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: 'always',
    refetchInterval: 30000,
  })
  if (!enabled)
    return <Alert tone="danger">ليست لديك صلاحية عرض الحسابات المالية حسب الخدمة.</Alert>
  return (
    <div className="min-w-0 space-y-4">
      <Card>
        <h2 className="font-bold">الحسابات حسب الخدمة</h2>
        <p className="my-2 text-sm text-muted">
          لكل متعلم وخدمة وفرع وعملة حساب مستقل. فتح الحساب لا يصدر فاتورة أو يؤكد تسجيلًا. الأسماء
          هنا محفوظة وقت فتح الحساب.
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="بحث حساب الخدمة">
            {(p) => (
              <Input
                {...p}
                type="search"
                value={q}
                onChange={(e) => setFilter('q', e.target.value)}
                placeholder="اسم المتعلم أو الخدمة أو كود الحساب"
              />
            )}
          </Field>
          <Field label="نوع الحساب">
            {(p) => (
              <Select {...p} value={kind} onChange={(e) => setFilter('kind', e.target.value)}>
                <option value="">كل الأنواع</option>
                {Object.entries(kinds).map(([key, name]) => (
                  <option key={key} value={key}>
                    {name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>
      </Card>
      {query.isError ? (
        <Alert tone="danger">
          {errorMessage(query.error)}
          <Button onClick={() => void query.refetch()}>إعادة المحاولة</Button>
        </Alert>
      ) : query.isPending ? (
        <Spinner />
      ) : query.data?.pages.some((p) => p.items.length) ? (
        query.data.pages
          .flatMap((p) => p.items)
          .map((a) => (
            <Card key={a.id} className="min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="wrap-break-word font-bold">{a.learnerName ?? 'إيراد عام'}</h3>
                <Badge>{kinds[a.kind]}</Badge>
              </div>
              <p className="my-2 text-sm">
                {a.serviceName} · {a.branchName} · {a.currency}
              </p>
              <p className="mb-2 break-all text-xs text-muted" dir="ltr">
                FA-{a.id.replaceAll('-', '').slice(-12).toUpperCase()}
              </p>
              <Link
                href={`/app/finance/ledger-accounts/${a.id}`}
                className="inline-flex min-h-11 items-center text-link underline"
              >
                عرض كشف حساب الخدمة
              </Link>
            </Card>
          ))
      ) : (
        <Card>
          لا توجد حسابات مطابقة. يفتح مدير النظام حساب الخدمة من طلب المتعلم المرتبط بخطة سارية.
        </Card>
      )}
      {query.hasNextPage && !query.isError ? (
        <Button loading={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
          حسابات أقدم
        </Button>
      ) : null}
    </div>
  )
}
export function FinanceLedgerAccountPage({ id }: { id: string }) {
  const me = useMe(),
    actor = serviceActorKey(me)
  return <AccountDetail key={`${id}:${actor}`} id={id} me={me} actor={actor} />
}
function AccountDetail({ id, me, actor }: { id: string; me: Me; actor: string }) {
  const [invoicePages, setInvoicePages] = useState<(string | null)[]>([null]),
    [paymentPages, setPaymentPages] = useState<(string | null)[]>([null]),
    [collecting, setCollecting] = useState<string | null>(null)
  const enabled = canRead(me) && uuidSchema.safeParse(id).success
  const query = useQuery({
    queryKey: ['finance-ledger-account', id, actor, invoicePages.at(-1), paymentPages.at(-1)],
    queryFn: ({ signal }) =>
      api<FinanceLedgerAccountDetail>(`/finance/ledger-accounts/${id}`, {
        query: {
          limit: 20,
          invoiceCursor: invoicePages.at(-1),
          paymentCursor: paymentPages.at(-1),
        },
        signal,
      }),
    enabled,
    staleTime: 0,
    gcTime: 0,
    refetchInterval: 30000,
    refetchOnWindowFocus: 'always',
  })
  if (!canRead(me)) return <Alert tone="danger">ليست لديك صلاحية عرض هذا الحساب المالي.</Alert>
  if (!enabled) return <Alert tone="danger">رابط الحساب غير صالح.</Alert>
  if (query.isError)
    return (
      <Alert tone="danger">
        {errorMessage(query.error)}
        <Button onClick={() => void query.refetch()}>إعادة المحاولة</Button>
      </Alert>
    )
  if (!query.data) return <Spinner />
  const d = query.data,
    a = d.account
  return (
    <div className="min-w-0 space-y-4">
      <Link href="/app/finance?tab=ledger-accounts" className="text-link underline">
        العودة للحسابات حسب الخدمة
      </Link>
      <PageHeader
        title={`حساب ${a.learnerName ?? 'الإيراد العام'}`}
        description={`${a.serviceName} · ${a.branchName} · ${a.currency}`}
      />
      <Alert>
        كشف مالي لهذا الحساب فقط. فتحه لا يؤكد تسجيلًا أو يحجز مقعدًا، ولا يجمع التزامات خدمات أخرى.
        الاسم محفوظ وقت فتح الحساب.
      </Alert>
      <div className="grid gap-3 sm:grid-cols-2">
        <Card>
          صافي الاستحقاقات: <strong>{money(d.totals.billedMinor, a.currency)}</strong>
        </Card>
        <Card>
          المسدد على الفواتير: <strong>{money(d.totals.paidMinor, a.currency)}</strong>
        </Card>
        <Card>
          المتبقي: <strong>{money(d.totals.outstandingMinor, a.currency)}</strong>
        </Card>
        <Card>
          رصيد غير مخصص: <strong>{money(d.totals.unallocatedMinor, a.currency)}</strong>
        </Card>
      </div>
      <Card>
        <h2 className="mb-3 font-bold">الفواتير المرتبطة بالحساب</h2>
        {d.invoices.length ? (
          d.invoices.map((i) => (
            <div key={i.id} className="space-y-2 border-b border-border py-3 last:border-0">
              <p className="wrap-break-word">
                {i.description || 'فاتورة'} · الاستحقاق {formatDate(i.dueOn)}
              </p>
              <p className="text-sm">
                المستحق {money(i.billedMinor, a.currency)} · المسدد {money(i.paidMinor, a.currency)}{' '}
                · المتبقي {money(i.outstandingMinor, a.currency)}
              </p>
              <Badge tone={i.status === 'paid' ? 'success' : 'warning'}>
                {i.billedMinor === 0
                  ? 'مسوّاة'
                  : i.status === 'paid'
                    ? 'مدفوع'
                    : i.status === 'overdue'
                      ? 'متأخر'
                      : 'مستحق'}
              </Badge>
              {i.outstandingMinor > 0 && canFinanceOperation(me, 'finance.collect') ? (
                <Button className="ms-2" onClick={() => setCollecting(i.id)}>
                  تحصيل الفاتورة
                </Button>
              ) : null}
            </div>
          ))
        ) : (
          <p>لم تصدر فواتير لهذا الحساب.</p>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          {invoicePages.length > 1 ? (
            <Button variant="outline" onClick={() => setInvoicePages((p) => p.slice(0, -1))}>
              فواتير أحدث
            </Button>
          ) : null}
          {d.nextInvoiceCursor ? (
            <Button
              variant="outline"
              onClick={() => setInvoicePages((p) => [...p, d.nextInvoiceCursor])}
            >
              فواتير أقدم
            </Button>
          ) : null}
        </div>
      </Card>
      <Card>
        <h2 className="mb-3 font-bold">الدفعات المرتبطة بالحساب</h2>
        {d.payments.length ? (
          d.payments.map((p) => (
            <div key={p.id} className="space-y-2 border-b border-border py-3 last:border-0">
              <p>
                {money(p.amountMinor, a.currency)} · {formatDateTime(p.paidAt)}
                {p.reversesPaymentId ? ' · عكس دفعة' : ''}
              </p>
              {canFinanceOperation(me, 'finance.receipts') ? (
                <Link
                  className="inline-flex min-h-11 items-center text-link underline"
                  href={`/app/finance/receipts/${p.id}`}
                >
                  عرض إيصال السداد
                </Link>
              ) : null}
            </div>
          ))
        ) : (
          <p>لا توجد دفعات لهذا الحساب.</p>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          {paymentPages.length > 1 ? (
            <Button variant="outline" onClick={() => setPaymentPages((p) => p.slice(0, -1))}>
              دفعات أحدث
            </Button>
          ) : null}
          {d.nextPaymentCursor ? (
            <Button
              variant="outline"
              onClick={() => setPaymentPages((p) => [...p, d.nextPaymentCursor])}
            >
              دفعات أقدم
            </Button>
          ) : null}
        </div>
      </Card>
      {collecting ? (
        <InvoiceCollectionDialog
          invoiceId={collecting}
          onClose={() => setCollecting(null)}
          onRecorded={() => {
            setCollecting(null)
            void query.refetch()
          }}
        />
      ) : null}
    </div>
  )
}
