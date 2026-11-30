'use client'

import { canFinanceOperation } from '@fk/shared'
import {
  Alert,
  Badge,
  Button,
  Card,
  DataTable,
  Dialog,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Select,
  TabPanel,
  Tabs,
} from '@fk/ui'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Banknote,
  CircleAlert,
  Clock3,
  FileSpreadsheet,
  Plus,
  Printer,
  Receipt,
  TrendingUp,
  Undo2,
  Wallet,
} from 'lucide-react'
import Link from 'next/link'
import { useState } from 'react'
import { toast } from 'sonner'
import { PaymentDialog, ReverseDialog } from '@/components/finance-dialogs'
import { FinanceAccountsTab } from '@/components/finance-accounts-tab'
import { FinanceLedgerAccountsTab } from '@/components/finance-ledger-accounts'
import { FinanceInvoicesTab } from '@/components/finance-invoices-tab'
import { FinanceMetric } from '@/components/finance-metric'
import { QueryState } from '@/components/query-state'
import { api, download } from '@/lib/api'
import { useBranch } from '@/lib/branch'
import { errorMessage } from '@/lib/errors'
import {
  EXPENSE_LABELS,
  FEE_TYPE_LABELS,
  formatDate,
  formatDateTime,
  METHOD_LABELS,
  money,
  thisMonth,
  today,
  toMinor,
  validDate,
} from '@/lib/format'
import { useCommandKey, usePagedList } from '@/lib/hooks'
import { useListFilters } from '@/lib/list-context'
import { useMe } from '@/lib/session'

type Summary = {
  revenue: number
  expenses: number
  payroll: number
  outstanding: number
  overdue: number
  net: number
  revenueByType: { incomeType: string; amountMinor: number }[]
  expensesByCategory: { category: string; amountMinor: number }[]
}

export default function FinancePage() {
  const [{ tab }, setFilter] = useListFilters({ tab: 'summary' })
  const selectedTab = [
    'summary',
    'invoices',
    'payments',
    'expenses',
    'accounts',
    'ledger-accounts',
  ].includes(tab)
    ? tab
    : 'summary'
  return (
    <>
      <PageHeader
        title="الحسابات"
        description="الفواتير والمدفوعات والحسابات المالية في مكان واحد."
      />
      <div className="[&_[role=tablist]]:mx-0 [&_[role=tablist]]:rounded-2xl [&_[role=tablist]]:border-0 [&_[role=tablist]]:bg-fg/4 [&_[role=tablist]]:p-1 [&_[role=tab]]:rounded-xl [&_[role=tab]]:border-0 [&_[role=tab][data-state=active]]:bg-surface [&_[role=tab][data-state=active]]:text-link">
        <Tabs
          value={selectedTab}
          onValueChange={(value) => setFilter('tab', value)}
          items={[
            { value: 'summary', label: 'الملخص' },
            { value: 'invoices', label: 'الفواتير' },
            { value: 'accounts', label: 'حسابات الطلاب المالية' },
            { value: 'ledger-accounts', label: 'الحسابات حسب الخدمة' },
            { value: 'payments', label: 'المدفوعات' },
            { value: 'expenses', label: 'المصروفات' },
          ]}
        >
          <TabPanel value="summary">
            <SummaryTab />
          </TabPanel>
          <TabPanel value="invoices">
            <FinanceInvoicesTab />
          </TabPanel>
          <TabPanel value="payments">
            <PaymentsTab />
          </TabPanel>
          <TabPanel value="accounts">
            <FinanceAccountsTab />
          </TabPanel>
          <TabPanel value="ledger-accounts">
            <FinanceLedgerAccountsTab />
          </TabPanel>
          <TabPanel value="expenses">
            <ExpensesTab />
          </TabPanel>
        </Tabs>
      </div>
    </>
  )
}

function SummaryTab() {
  const me = useMe()
  const { branchId } = useBranch()
  const [from, setFrom] = useState(thisMonth())
  const [to, setTo] = useState(today())
  const invalid =
    !validDate(from) || !validDate(to)
      ? 'اختر تاريخ بداية ونهاية صالحين'
      : from > to
        ? 'تاريخ البداية يجب أن يسبق تاريخ النهاية أو يساويه'
        : undefined
  const query = useQuery({
    queryKey: ['finance-summary', branchId, from, to],
    queryFn: ({ signal }) =>
      api<Summary>('/finance/summary', { query: { branchId, from, to }, signal }),
    enabled: !invalid,
  })
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-2">
        <Field label="من" error={invalid}>
          {(props) => (
            <Input
              {...props}
              type="date"
              value={from}
              max={to}
              onChange={(e) => setFrom(e.target.value)}
            />
          )}
        </Field>
        <Field label="إلى">
          {(props) => (
            <Input
              {...props}
              type="date"
              value={to}
              min={from}
              onChange={(e) => setTo(e.target.value)}
            />
          )}
        </Field>
        <Button
          variant="outline"
          disabled={Boolean(invalid) || !canFinanceOperation(me, 'finance.export')}
          onClick={() =>
            void download('/reports/finance.xlsx', 'finance.xlsx', { branchId, from, to }).catch(
              (err: unknown) => toast.error(errorMessage(err)),
            )
          }
        >
          <FileSpreadsheet className="size-4" aria-hidden />
          تصدير Excel
        </Button>
      </div>
      {invalid ? (
        <Alert tone="warning">صحّح نطاق التاريخ لعرض الملخص.</Alert>
      ) : (
        <QueryState query={query}>
          {(data) => (
            <>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
                <FinanceMetric
                  label="الإيرادات"
                  value={money(data.revenue)}
                  tone="success"
                  icon={Wallet}
                  hint="صافي التحصيل خلال الفترة المختارة"
                />
                <FinanceMetric
                  label="المصروفات"
                  value={money(data.expenses)}
                  icon={Receipt}
                  hint="المصروفات خلال الفترة المختارة"
                />
                <FinanceMetric
                  label="المرتبات المصروفة"
                  value={money(data.payroll)}
                  icon={Banknote}
                  hint="الدفعات المصروفة خلال الفترة المختارة"
                />
                <FinanceMetric
                  icon={TrendingUp}
                  hint="الإيرادات بعد المصروفات والمرتبات"
                  label="الصافي"
                  value={money(data.net)}
                  tone={data.net >= 0 ? 'success' : 'danger'}
                />
                <FinanceMetric
                  icon={Clock3}
                  hint="الرصيد الحالي لجميع الفواتير في النطاق"
                  label="مستحق غير مدفوع (الآن)"
                  value={money(data.outstanding)}
                  tone="warning"
                />
                <FinanceMetric
                  icon={CircleAlert}
                  hint="الرصيد الحالي بعد تاريخ الاستحقاق"
                  label="منه متأخر"
                  value={money(data.overdue)}
                  tone={data.overdue ? 'danger' : 'neutral'}
                />
              </div>
              <div className="grid gap-4 md:grid-cols-2">
                <Breakdown
                  title="الإيرادات حسب النوع"
                  rows={data.revenueByType.map((r) => [
                    FEE_TYPE_LABELS[r.incomeType] ?? r.incomeType,
                    r.amountMinor,
                  ])}
                />
                <Breakdown
                  title="المصروفات حسب الفئة"
                  rows={data.expensesByCategory.map((r) => [
                    EXPENSE_LABELS[r.category] ?? r.category,
                    r.amountMinor,
                  ])}
                />
              </div>
            </>
          )}
        </QueryState>
      )}
    </div>
  )
}

function Breakdown({ title, rows }: { title: string; rows: [string, number][] }) {
  const max = Math.max(1, ...rows.map(([, v]) => Math.abs(v)))
  return (
    <Card className="rounded-2xl! shadow-none!">
      <h2 className="mb-3 font-bold">{title}</h2>
      {rows.length ? (
        <ul className="flex flex-col gap-3">
          {rows.map(([label, value]) => (
            <li key={label}>
              <div className="flex justify-between text-sm">
                <span>{label}</span>
                <span className="tabular-nums">{money(value)}</span>
              </div>
              <div className="mt-1 h-2 rounded-full bg-fg/8" aria-hidden>
                <div
                  className="h-full rounded-full bg-primary"
                  style={{ width: `${(Math.abs(value) / max) * 100}%` }}
                />
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">لا شيء في هذه الفترة.</p>
      )}
    </Card>
  )
}

type Payment = {
  id: string
  studentId: string | null
  studentName: string | null
  serviceAccountId?: string | null
  serviceName?: string | null
  currency?: string
  incomeType: string
  method: string
  amountMinor: number
  paidAt: string
  reference: string
  reversesPaymentId: string | null
  reversedMinor: number
  allocatedMinor: number
  recordedByName: string | null
}

function PaymentsTab() {
  const me = useMe()
  const { branchId } = useBranch()
  const [dialog, setDialog] = useState<null | { kind: 'new' } | { kind: 'reverse'; row: Payment }>(
    null,
  )
  const list = usePagedList<Payment>(['payments'], '/finance/payments', { branchId })
  return (
    <div className="flex flex-col gap-4">
      <div className="flex justify-between gap-2">
        <p className="text-sm text-muted">
          لتحصيل فاتورة اختر «تحصيل» من الفواتير، أو افتح كشف الحساب المالي.
        </p>
        {canFinanceOperation(me, 'finance.collect') ? (
          <Button variant="outline" onClick={() => setDialog({ kind: 'new' })}>
            <Wallet className="size-4" aria-hidden />
            إيراد كانتين / أخرى
          </Button>
        ) : null}
      </div>
      <QueryState query={list}>
        {() =>
          list.items.length === 0 ? (
            <EmptyState title="لا توجد مدفوعات" />
          ) : (
            <>
              <DataTable
                caption="المدفوعات"
                rows={list.items}
                rowKey={(row) => row.id}
                columns={[
                  { key: 'when', header: 'التاريخ', cell: (row) => formatDateTime(row.paidAt) },
                  {
                    key: 'who',
                    header: 'الحساب',
                    cell: (row) =>
                      row.serviceAccountId || row.studentId ? (
                        <Link
                          href={
                            row.serviceAccountId
                              ? `/app/finance/ledger-accounts/${row.serviceAccountId}`
                              : `/app/finance/accounts/${row.studentId}`
                          }
                          className="hover:underline"
                        >
                          {row.studentName}
                          {row.serviceName ? ` · ${row.serviceName}` : ''}
                        </Link>
                      ) : (
                        '—'
                      ),
                  },
                  {
                    key: 'type',
                    header: 'النوع',
                    cell: (row) =>
                      `${row.serviceName || FEE_TYPE_LABELS[row.incomeType]} · ${METHOD_LABELS[row.method]}`,
                  },
                  {
                    key: 'amount',
                    header: 'المبلغ',
                    cell: (row) => (
                      <span
                        className={
                          row.amountMinor < 0 ? 'text-danger-fg tabular-nums' : 'tabular-nums'
                        }
                      >
                        {money(row.amountMinor)}
                        {row.reversedMinor ? (
                          <span className="ms-1 text-xs text-muted">
                            (أُلغي {money(row.reversedMinor)})
                          </span>
                        ) : null}
                      </span>
                    ),
                  },
                  {
                    key: 'by',
                    header: 'سجّلها',
                    cell: (row) => row.recordedByName ?? '—',
                    secondary: true,
                  },
                  {
                    key: 'receipt',
                    header: 'الإيصال',
                    cell: (row) =>
                      canFinanceOperation(me, 'finance.receipts') ? (
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                          <Link
                            href={`/app/finance/receipts/${row.id}`}
                            className="inline-flex min-h-11 items-center text-link hover:underline"
                          >
                            عرض الإيصال
                          </Link>
                          <Link
                            href={`/app/finance/receipts/${row.id}?print=1`}
                            className="inline-flex min-h-11 items-center gap-2 text-link hover:underline"
                          >
                            <Printer className="size-4" aria-hidden />
                            طباعة الإيصال
                          </Link>
                        </div>
                      ) : (
                        '—'
                      ),
                  },
                  {
                    key: 'actions',
                    header: '',
                    cell: (row) =>
                      !row.reversesPaymentId &&
                      row.amountMinor - row.reversedMinor > 0 &&
                      canFinanceOperation(me, 'finance.reverse') ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-danger-fg"
                          onClick={() => setDialog({ kind: 'reverse', row })}
                        >
                          <Undo2 className="size-4" aria-hidden />
                          إلغاء
                        </Button>
                      ) : row.reversesPaymentId ? (
                        <Badge tone="danger">قيد إلغاء</Badge>
                      ) : null,
                  },
                ]}
              />
              {list.hasNextPage ? (
                <div className="flex justify-center">
                  <Button
                    variant="outline"
                    loading={list.isFetchingNextPage}
                    onClick={() => void list.fetchNextPage()}
                  >
                    عرض المزيد
                  </Button>
                </div>
              ) : null}
            </>
          )
        }
      </QueryState>
      {dialog?.kind === 'new' ? (
        <PaymentDialog branchId={branchId} onClose={() => setDialog(null)} />
      ) : null}
      {dialog?.kind === 'reverse' ? (
        <ReverseDialog
          title="إلغاء دفعة"
          path={`/finance/payments/${dialog.row.id}/reverse`}
          remainingMinor={dialog.row.amountMinor - dialog.row.reversedMinor}
          onClose={() => setDialog(null)}
        />
      ) : null}
    </div>
  )
}

type Expense = {
  id: string
  branchId: string
  category: string
  amountMinor: number
  spentOn: string
  description: string
  reversesExpenseId: string | null
  reversedMinor: number
}

function ExpensesTab() {
  const me = useMe()
  const { branchId } = useBranch()
  const [dialog, setDialog] = useState<null | { kind: 'new' } | { kind: 'reverse'; row: Expense }>(
    null,
  )
  const list = usePagedList<Expense>(['expenses'], '/finance/expenses', { branchId })
  return (
    <div className="flex flex-col gap-4">
      <div className="flex justify-end">
        {canFinanceOperation(me, 'finance.expenses') ? (
          <Button onClick={() => setDialog({ kind: 'new' })}>
            <Plus className="size-4" aria-hidden />
            مصروف جديد
          </Button>
        ) : null}
      </div>
      <QueryState query={list}>
        {() =>
          list.items.length === 0 ? (
            <EmptyState title="لا توجد مصروفات" />
          ) : (
            <DataTable
              caption="المصروفات"
              rows={list.items}
              rowKey={(row) => row.id}
              columns={[
                { key: 'date', header: 'التاريخ', cell: (row) => formatDate(row.spentOn) },
                { key: 'cat', header: 'الفئة', cell: (row) => EXPENSE_LABELS[row.category] },
                {
                  key: 'desc',
                  header: 'الوصف',
                  cell: (row) => row.description || '—',
                  secondary: true,
                },
                {
                  key: 'amount',
                  header: 'المبلغ',
                  cell: (row) => (
                    <span
                      className={
                        row.amountMinor < 0 ? 'text-danger-fg tabular-nums' : 'tabular-nums'
                      }
                    >
                      {money(row.amountMinor)}
                    </span>
                  ),
                },
                {
                  key: 'actions',
                  header: '',
                  cell: (row) =>
                    !row.reversesExpenseId &&
                    row.amountMinor - row.reversedMinor > 0 &&
                    canFinanceOperation(me, 'finance.expenses.reverse') ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-danger-fg"
                        onClick={() => setDialog({ kind: 'reverse', row })}
                      >
                        <Undo2 className="size-4" aria-hidden />
                        إلغاء
                      </Button>
                    ) : null,
                },
              ]}
            />
          )
        }
      </QueryState>
      {dialog?.kind === 'new' ? <ExpenseDialog onClose={() => setDialog(null)} /> : null}
      {dialog?.kind === 'reverse' ? (
        <ReverseDialog
          title="إلغاء مصروف"
          path={`/finance/expenses/${dialog.row.id}/reverse`}
          remainingMinor={dialog.row.amountMinor - dialog.row.reversedMinor}
          allowPartial={false}
          onClose={() => setDialog(null)}
        />
      ) : null}
    </div>
  )
}

function ExpenseDialog({ onClose }: { onClose: () => void }) {
  const client = useQueryClient()
  const commandKey = useCommandKey()
  const { branchId, branches } = useBranch()
  const [v, setV] = useState({
    branchId: branchId ?? branches[0]?.id ?? '',
    category: 'supplies',
    amount: '',
    spentOn: today(),
    description: '',
  })
  const save = useMutation({
    mutationFn: () =>
      api('/finance/expenses', {
        method: 'POST',
        idempotencyKey: commandKey(v),
        body: {
          branchId: v.branchId,
          category: v.category,
          amountMinor: toMinor(v.amount),
          spentOn: v.spentOn,
          description: v.description,
        },
      }),
    onSuccess: async () => {
      toast.success('تم تسجيل المصروف')
      for (const key of ['expenses', 'finance-summary', 'dashboard'])
        await client.invalidateQueries({ queryKey: [key] })
      onClose()
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  const valid = /^\d+(\.\d{1,2})?$/.test(v.amount) && Number(v.amount) > 0 && v.branchId
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="مصروف جديد"
      footer={
        <Button loading={save.isPending} disabled={!valid} onClick={() => save.mutate()}>
          تسجيل
        </Button>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="الفرع">
          {(props) => (
            <Select
              {...props}
              value={v.branchId}
              onChange={(e) => setV({ ...v, branchId: e.target.value })}
            >
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="الفئة">
          {(props) => (
            <Select
              {...props}
              value={v.category}
              onChange={(e) => setV({ ...v, category: e.target.value })}
            >
              {Object.entries(EXPENSE_LABELS).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="المبلغ (ج.م)" required>
          {(props) => (
            <Input
              {...props}
              inputMode="decimal"
              dir="ltr"
              className="text-start"
              value={v.amount}
              onChange={(e) => setV({ ...v, amount: e.target.value })}
            />
          )}
        </Field>
        <Field label="التاريخ">
          {(props) => (
            <Input
              {...props}
              type="date"
              max={today()}
              value={v.spentOn}
              onChange={(e) => setV({ ...v, spentOn: e.target.value })}
            />
          )}
        </Field>
        <Field label="الوصف" className="sm:col-span-2">
          {(props) => (
            <Input
              {...props}
              value={v.description}
              onChange={(e) => setV({ ...v, description: e.target.value })}
            />
          )}
        </Field>
      </div>
      {!branches.length ? <Alert tone="warning">لا توجد فروع متاحة.</Alert> : null}
    </Dialog>
  )
}
