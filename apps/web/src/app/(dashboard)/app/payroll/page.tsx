'use client'

import { canResource } from '@fk/shared'
import {
  Alert,
  Badge,
  Button,
  Card,
  ConfirmDialog,
  DataTable,
  Dialog,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Select,
  Stat,
} from '@fk/ui'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Banknote, Building2, Calculator, Check, Plus, Trash2, Undo2, X } from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { ReverseDialog } from '@/components/finance-dialogs'
import { canShowStaleQueryData, QueryState } from '@/components/query-state'
import { api, ApiError } from '@/lib/api'
import { useBranch } from '@/lib/branch'
import { errorMessage } from '@/lib/errors'
import { formatDate, formatMonth, METHOD_LABELS, money, toMinor, validMonth } from '@/lib/format'
import { usePagedList } from '@/lib/hooks'
import { useListFilters } from '@/lib/list-context'
import { canWrite, useMe } from '@/lib/session'

type Record_ = {
  id: string
  userId: string
  userName: string
  branchId: string
  month: string
  status: 'draft' | 'finalized'
  baseSalaryMinor: number
  absenceDays: number
  absenceDeductionMinor: number
  netMinor: number
  paidMinor: number
  notes: string
}

type Detail = Record_ & {
  adjustments: { id: string; type: 'bonus' | 'deduction'; amountMinor: number; note: string }[]
  payouts: {
    id: string
    amountMinor: number
    paidAt: string
    method: string
    note: string
    reversesPayoutId: string | null
    reversedMinor: number
  }[]
}

function previousMonth(): string {
  const now = new Date()
  const d = new Date(Date.UTC(now.getFullYear(), now.getMonth() - 1, 1))
  return d.toISOString().slice(0, 7)
}

export default function PayrollPage() {
  const me = useMe()
  const allowed = canResource(me.role, me.permissions, 'payroll', 'read')
  const write = canWrite(me, 'payroll')
  const client = useQueryClient()
  const { branchId, branches } = useBranch()
  const [{ month, pending, branch }, setFilter] = useListFilters({
    month: previousMonth(),
    pending: '',
    branch: '',
  })
  const effectiveBranch = branchId ?? branch
  const valid = month === 'all' || validMonth(month)
  const invalid = !valid
    ? 'اختر شهراً صالحاً أو «كل الأشهر».'
    : !['', 'true'].includes(pending)
      ? 'اختر نطاق مرتبات صالحاً أو امسح الفلاتر.'
      : !branchId && branch && !branches.some((item) => item.id === branch)
        ? 'الفرع المختار غير متاح ضمن نطاقك. اختر فرعاً آخر أو امسح الفلاتر.'
        : undefined
  const actor = [
    me.id,
    me.role,
    me.customRoleId,
    me.scopeMode,
    me.permissions,
    me.branchIds,
    me.classIds ?? [],
  ]
  const scope = JSON.stringify([actor, branchId, effectiveBranch, month, pending])
  const query = usePagedList<Record_>(
    ['payroll', ...actor, branchId],
    '/payroll',
    {
      month: month === 'all' ? null : `${month}-01`,
      pending: pending === 'true' ? true : null,
      branchId: effectiveBranch || null,
    },
    30,
    allowed && !invalid,
  )
  const writeReady = write && !invalid && !query.isError && !query.isPaused && !query.isPending
  const branchName = (id: string) => branches.find((item) => item.id === id)?.name ?? 'فرع غير متاح'
  const monthLabel =
    month === 'all' ? 'كل الأشهر' : valid ? formatMonth(`${month}-01`) : 'شهر غير صالح'
  const filtered = month !== previousMonth() || pending !== '' || branch !== ''
  function clearFilters() {
    setFilter('month', previousMonth())
    setFilter('pending', '')
    setFilter('branch', '')
  }
  const generate = useMutation({
    mutationFn: () => {
      if (!writeReady || !effectiveBranch || !validMonth(month))
        throw new ApiError(403, 'FORBIDDEN', 'لا يمكن إعداد المسودات في النطاق الحالي.')
      return api('/payroll/generate', {
        method: 'POST',
        body: { branchId: effectiveBranch, month: `${month}-01` },
      })
    },
    onSuccess: async () => {
      toast.success('تم إعداد المرتبات من الراتب الأساسي وأيام الغياب')
      await client.invalidateQueries({ queryKey: ['payroll'] })
    },
    onError: (err) => toast.error(errorMessage(err)),
  })

  if (!allowed) return <Alert tone="danger">ليست لديك صلاحية عرض المرتبات.</Alert>

  return (
    <>
      <PageHeader
        title="المرتبات"
        description="راجع مسودات الشهر، أضف المكافآت والخصومات، ثم اعتمد المرتب وسجّل الصرف على دفعة أو أكثر."
      />
      <Card className="mb-5 rounded-2xl! shadow-none!">
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-link">
              <Banknote className="size-5" aria-hidden />
            </span>
            <div className="min-w-0">
              <h2 className="font-bold">إدارة المرتبات</h2>
              <p className="mt-1 text-xs leading-relaxed text-muted">
                اختر الشهر والفرع، ثم افتح مرتب الموظف لمراجعته أو صرفه.
              </p>
            </div>
          </div>
          <p className="flex min-w-0 items-center gap-1.5 text-xs text-muted">
            <Building2 className="size-4 shrink-0" aria-hidden />
            <span className="wrap-break-word">
              {effectiveBranch ? branchName(effectiveBranch) : 'كل الفروع ضمن نطاقك'} · {monthLabel}
            </span>
          </p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <Field label="الشهر" error={!valid ? 'اختر شهراً صالحاً' : undefined}>
            {(props) => (
              <Input
                {...props}
                type="month"
                value={month === 'all' ? '' : month}
                onChange={(e) => setFilter('month', e.target.value || 'all')}
              />
            )}
          </Field>
          <Field label="نطاق المرتبات">
            {(props) => (
              <Select
                {...props}
                value={['', 'true'].includes(pending) ? pending : ''}
                onChange={(e) => setFilter('pending', e.target.value)}
              >
                <option value="">كل الحالات</option>
                <option value="true">المسودات وغير المصروف بالكامل</option>
              </Select>
            )}
          </Field>
          {!branchId ? (
            <Field label="فرع المرتبات">
              {(props) => (
                <Select
                  {...props}
                  value={branches.some((item) => item.id === branch) ? branch : ''}
                  onChange={(e) => setFilter('branch', e.target.value)}
                >
                  <option value="">كل الفروع</option>
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          ) : (
            <div className="rounded-xl border border-border bg-fg/3 p-3 text-sm">
              <p className="text-xs text-muted">فرع المرتبات</p>
              <p className="mt-1 wrap-break-word font-medium">{branchName(branchId)}</p>
              <p className="mt-1 text-xs text-muted">يتبع الفرع المحدد أعلى الصفحة.</p>
            </div>
          )}
        </div>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
          <div className="flex flex-wrap items-center gap-2">
            {month === 'all' ? (
              <p className="text-xs text-muted">اختر شهراً وفرعاً لإعداد المسودات.</p>
            ) : (
              <Button
                variant="ghost"
                size="sm"
                className="min-h-11"
                onClick={() => setFilter('month', 'all')}
              >
                كل الأشهر
              </Button>
            )}
            {filtered ? (
              <Button variant="ghost" size="sm" className="min-h-11" onClick={clearFilters}>
                <X className="size-4" aria-hidden />
                مسح الفلاتر
              </Button>
            ) : null}
          </div>
          {write ? (
            <Button
              loading={generate.isPending}
              disabled={!writeReady || !effectiveBranch || !validMonth(month)}
              onClick={() => generate.mutate()}
              title={!effectiveBranch ? 'اختر الفرع' : undefined}
            >
              <Calculator className="size-4" aria-hidden />
              إعداد / تحديث المسودات
            </Button>
          ) : (
            <p className="text-xs text-muted">لديك صلاحية عرض المرتبات فقط.</p>
          )}
        </div>
      </Card>
      <PayrollSteps />
      <p className="mb-5 text-xs leading-relaxed text-muted">
        يُخصم يوم (1/30 من الأساسي) عن كل غياب مسجل وفق الحساب الحالي. بعد الاعتماد لا يُعدَّل
        الشهر.
      </p>
      {!invalid ? (
        <PayrollRecords
          key={scope}
          query={query}
          scope={scope}
          month={month}
          effectiveBranch={effectiveBranch}
          branchName={branchName}
          write={write}
        />
      ) : (
        <Alert tone="warning">{invalid}</Alert>
      )}
    </>
  )
}

function PayrollSteps({ status }: { status?: Record_['status'] }) {
  return (
    <ol aria-label="خطوات المرتب" className="mb-3 grid gap-2 text-sm sm:grid-cols-3">
      {[
        { title: 'مراجعة المسودة', description: 'الأساسي والغياب والمكافآت والخصومات' },
        { title: 'اعتماد الشهر', description: 'تثبيت المبلغ قبل الصرف' },
        { title: 'تسجيل الصرف', description: 'دفعة واحدة أو دفعات حتى اكتمال المرتب' },
      ].map((step, index) => (
        <li
          key={step.title}
          className="flex min-w-0 gap-2 rounded-xl border border-border bg-surface p-3"
        >
          <span className="grid size-7 shrink-0 place-items-center rounded-full bg-fg/5 text-xs font-semibold text-muted">
            {status === 'finalized' && index < 2 ? (
              <Check className="size-4" aria-hidden />
            ) : (
              index + 1
            )}
          </span>
          <div className="min-w-0">
            <p className="font-semibold">{step.title}</p>
            <p className="mt-1 text-xs leading-relaxed text-muted">{step.description}</p>
          </div>
        </li>
      ))}
    </ol>
  )
}

function PayrollStatus({ record }: { record: Record_ }) {
  return record.status === 'draft' ? (
    <Badge tone="warning">مسودة</Badge>
  ) : record.paidMinor >= record.netMinor ? (
    <Badge tone="success">مصروف</Badge>
  ) : (
    <Badge tone="info">معتمد</Badge>
  )
}

function PayrollRecords({
  query,
  scope,
  month,
  effectiveBranch,
  branchName,
  write,
}: {
  query: ReturnType<typeof usePagedList<Record_>>
  scope: string
  month: string
  effectiveBranch: string
  branchName: (id: string) => string
  write: boolean
}) {
  const [open, setOpen] = useState<string | null>(null)
  const totals = query.items.reduce(
    (sum, row) => ({
      net: sum.net + row.netMinor,
      paid: sum.paid + row.paidMinor,
      remaining:
        sum.remaining +
        (row.status === 'finalized' ? Math.max(0, row.netMinor - row.paidMinor) : 0),
    }),
    { net: 0, paid: 0, remaining: 0 },
  )
  return (
    <QueryState
      query={query}
      keepDataOnError={query.items.length > 0}
      onRetry={query.retryFailedPage}
    >
      {() =>
        query.items.length === 0 ? (
          <EmptyState
            icon={<Banknote className="size-10" />}
            title={
              month === 'all'
                ? 'لا توجد مرتبات مطابقة'
                : `لا توجد مرتبات لشهر ${formatMonth(`${month}-01`)}`
            }
            description={
              !write
                ? 'ستظهر هنا المرتبات التي يمكنك الاطلاع عليها ضمن نطاقك.'
                : effectiveBranch
                  ? 'اضغط «إعداد المسودات» لحسابها.'
                  : 'اختر الفرع ثم اضغط «إعداد المسودات».'
            }
          />
        ) : (
          <>
            <section aria-label="ملخص السجلات المحمّلة" className="mb-5">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold">ملخص السجلات المحمّلة</h2>
                <p className="text-xs text-muted">
                  {query.hasNextPage
                    ? 'توجد نتائج إضافية؛ الملخص يخص السجلات المحمّلة فقط.'
                    : 'الملخص يخص النتائج المحمّلة للفلاتر الحالية.'}
                </p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <Stat label="السجلات المحمّلة" value={query.items.length} hint="مرتب موظف عن شهر" />
                <Stat
                  label="صافي السجلات المحمّلة"
                  value={money(totals.net)}
                  hint="يشمل المسودات والمرتبات المعتمدة المعروضة"
                />
                <Stat
                  label="المصروف من السجلات المحمّلة"
                  value={money(totals.paid)}
                  tone="success"
                />
                <Stat
                  label="المتبقي من السجلات المعتمدة"
                  value={money(totals.remaining)}
                  hint="المسودات تحتاج الاعتماد أولاً"
                  tone="warning"
                />
              </div>
            </section>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">سجل المرتبات</h2>
              <p className="text-xs text-muted">افتح مرتب الموظف لعرض التفاصيل وسجل الصرف.</p>
            </div>
            <DataTable
              caption="المرتبات"
              rows={query.items}
              rowKey={(row) => row.id}
              onRowClick={(row) => setOpen(row.id)}
              columns={[
                {
                  key: 'name',
                  header: 'الموظف',
                  cell: (row) => (
                    <span className="wrap-break-word font-semibold">{row.userName}</span>
                  ),
                },
                {
                  key: 'branch',
                  header: 'الفرع',
                  cell: (row) => (
                    <span className="wrap-break-word">{branchName(row.branchId)}</span>
                  ),
                  secondary: true,
                },
                {
                  key: 'base',
                  header: 'الأساسي',
                  cell: (row) => money(row.baseSalaryMinor),
                  secondary: true,
                },
                { key: 'month', header: 'الشهر', cell: (row) => formatMonth(row.month) },
                { key: 'absence', header: 'الغياب', cell: (row) => `${row.absenceDays} يوم` },
                { key: 'net', header: 'الصافي', cell: (row) => money(row.netMinor) },
                { key: 'paid', header: 'المصروف', cell: (row) => money(row.paidMinor) },
                {
                  key: 'remaining',
                  header: 'المتبقي',
                  cell: (row) => money(Math.max(0, row.netMinor - row.paidMinor)),
                },
                {
                  key: 'status',
                  header: 'الحالة',
                  cell: (row) => <PayrollStatus record={row} />,
                },
              ]}
            />
            {query.hasNextPage && !query.isError && !query.isPaused ? (
              <Button
                className="mt-3"
                variant="outline"
                loading={query.isFetchingNextPage}
                onClick={() => void query.fetchNextPage()}
              >
                عرض المزيد من المرتبات
              </Button>
            ) : null}
            {open && !query.isError && !query.isPaused ? (
              <RecordDialog
                key={`${scope}:${open}`}
                id={open}
                scope={scope}
                branchName={branchName}
                onClose={() => setOpen(null)}
              />
            ) : null}
          </>
        )
      }
    </QueryState>
  )
}

function RecordDialog({
  id,
  scope,
  branchName,
  onClose,
}: {
  id: string
  scope: string
  branchName: (id: string) => string
  onClose: () => void
}) {
  const me = useMe()
  const allowed = canResource(me.role, me.permissions, 'payroll', 'read')
  const write = canWrite(me, 'payroll')
  const client = useQueryClient()
  const query = useQuery({
    queryKey: ['payroll-record', id, scope],
    queryFn: ({ signal }) => api<Detail>(`/payroll/${id}`, { signal }),
    enabled: allowed,
  })
  const writeReady = allowed && write && query.isSuccess && !query.isFetching && !query.isPaused
  const [adjust, setAdjust] = useState({ type: 'bonus', amount: '', note: '' })
  const [payout, setPayout] = useState({ amount: '', method: 'cash' })
  const [confirmFinalize, setConfirmFinalize] = useState(false)
  const [reverse, setReverse] = useState<Detail['payouts'][number] | null>(null)
  const command = useRef<{ payload: string; key: string } | null>(null)
  const locked = useRef(false)
  const refresh = async () => {
    await client.invalidateQueries({ queryKey: ['payroll-record', id] })
    await client.invalidateQueries({ queryKey: ['payroll'] })
    await client.invalidateQueries({ queryKey: ['dashboard'] })
    await client.invalidateQueries({ queryKey: ['finance-summary'] })
    await client.invalidateQueries({ queryKey: ['report-finance'] })
  }
  const run = useMutation({
    mutationFn: (step: { path: string; method?: 'POST' | 'DELETE' | 'PATCH'; body?: unknown }) => {
      if (!writeReady) throw new ApiError(403, 'FORBIDDEN', 'لا يمكن تعديل المرتب الآن.')
      const payload = JSON.stringify(step)
      if (!command.current || command.current.payload !== payload)
        command.current = { payload, key: crypto.randomUUID() }
      return api(step.path, {
        method: step.method ?? 'POST',
        body: step.body,
        idempotencyKey: command.current.key,
      })
    },
    onSuccess: async () => {
      command.current = null
      await refresh()
    },
    onError: (err) => toast.error(errorMessage(err)),
    onSettled: () => {
      locked.current = false
    },
  })
  const execute: typeof run.mutate = (step, options) => {
    if (locked.current || !writeReady) return
    locked.current = true
    run.mutate(step, options)
  }

  const r = query.data
  const visibleRecord =
    (!query.isError && !query.isPaused) || canShowStaleQueryData(query) ? r : undefined
  const payoutError =
    payout.amount === ''
      ? undefined
      : !/^\d+(\.\d{1,2})?$/.test(payout.amount) || !(Number(payout.amount) > 0)
        ? 'أدخل مبلغاً أكبر من صفر وبحد أقصى منزلتين عشريتين'
        : r && toMinor(payout.amount) > r.netMinor - r.paidMinor
          ? 'المبلغ أكبر من المتبقي من المرتب'
          : undefined
  return (
    <Dialog
      open
      onOpenChange={(value) => !value && onClose()}
      title={
        visibleRecord ? `${visibleRecord.userName} — ${formatMonth(visibleRecord.month)}` : 'المرتب'
      }
      wide
    >
      <QueryState query={query} keepDataOnError>
        {() =>
          r ? (
            <div
              role="region"
              aria-label="تفاصيل سجل المرتب"
              tabIndex={0}
              className="flex flex-col gap-5 rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
              <section
                aria-label="سياق المرتب"
                className="rounded-xl border border-border bg-fg/3 p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="wrap-break-word font-semibold">{r.userName}</p>
                    <p className="mt-1 wrap-break-word text-xs text-muted">
                      {branchName(r.branchId)} · {formatMonth(r.month)}
                    </p>
                  </div>
                  <PayrollStatus record={r} />
                </div>
                <p className="mt-3 text-xs leading-relaxed text-muted">
                  {r.status === 'draft'
                    ? 'راجع البيانات والمكافآت والخصومات قبل الاعتماد. الصرف متاح بعد الاعتماد.'
                    : 'هذا المرتب معتمد. يمكنك مراجعة دفعات الصرف والمبلغ المتبقي.'}
                </p>
              </section>
              <PayrollSteps status={r.status} />
              <Card className="rounded-xl! shadow-none!">
                <h3 className="mb-4 font-bold">تفاصيل المرتب</h3>
                <dl className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-3">
                  <div>
                    <dt className="text-muted">الأساسي</dt>
                    <dd className="font-medium">{money(r.baseSalaryMinor)}</dd>
                  </div>
                  <div>
                    <dt className="text-muted">خصم الغياب ({r.absenceDays} يوم)</dt>
                    <dd className="font-medium text-danger-fg">
                      {money(-r.absenceDeductionMinor)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted">الصافي</dt>
                    <dd className="text-lg font-bold">{money(r.netMinor)}</dd>
                  </div>
                  <div>
                    <dt className="text-muted">المصروف</dt>
                    <dd className="font-medium">{money(r.paidMinor)}</dd>
                  </div>
                  <div>
                    <dt className="text-muted">المتبقي</dt>
                    <dd className="font-semibold text-warning-fg">
                      {money(Math.max(0, r.netMinor - r.paidMinor))}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted">الحالة</dt>
                    <dd className="mt-1">
                      <PayrollStatus record={r} />
                    </dd>
                  </div>
                </dl>
                {r.notes ? (
                  <p className="mt-4 wrap-break-word border-t border-border pt-3 text-sm">
                    {r.notes}
                  </p>
                ) : null}
              </Card>

              <section className="rounded-xl border border-border bg-surface p-4">
                <h3 className="mb-2 font-bold">مكافآت وخصومات</h3>
                {r.adjustments.length ? (
                  <ul className="mb-3 divide-y divide-border text-sm">
                    {r.adjustments.map((a) => (
                      <li
                        key={a.id}
                        className="flex flex-wrap items-center justify-between gap-2 py-2"
                      >
                        <span className="min-w-0 wrap-break-word">
                          {a.type === 'bonus' ? 'مكافأة' : 'خصم'} {a.note ? `· ${a.note}` : ''}
                        </span>
                        <span className="flex items-center gap-2">
                          <span
                            className={a.type === 'bonus' ? 'text-success-fg' : 'text-danger-fg'}
                          >
                            {money(a.type === 'bonus' ? a.amountMinor : -a.amountMinor)}
                          </span>
                          {writeReady && r.status === 'draft' ? (
                            <Button
                              size="icon"
                              variant="ghost"
                              aria-label="حذف"
                              disabled={!write || run.isPending}
                              className="text-danger-fg"
                              onClick={() =>
                                execute({
                                  path: `/payroll/${id}/adjustments/${a.id}`,
                                  method: 'DELETE',
                                })
                              }
                            >
                              <Trash2 className="size-4" aria-hidden />
                            </Button>
                          ) : null}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mb-3 text-sm text-muted">لا يوجد.</p>
                )}
                {writeReady && r.status === 'draft' ? (
                  <div className="grid gap-3 sm:grid-cols-2 sm:items-end">
                    <Field label="النوع">
                      {(props) => (
                        <Select
                          {...props}
                          value={adjust.type}
                          onChange={(e) => setAdjust({ ...adjust, type: e.target.value })}
                        >
                          <option value="bonus">مكافأة</option>
                          <option value="deduction">خصم</option>
                        </Select>
                      )}
                    </Field>
                    <Field label="المبلغ">
                      {(props) => (
                        <Input
                          {...props}
                          inputMode="decimal"
                          dir="ltr"
                          value={adjust.amount}
                          onChange={(e) => setAdjust({ ...adjust, amount: e.target.value })}
                        />
                      )}
                    </Field>
                    <Field label="السبب">
                      {(props) => (
                        <Input
                          {...props}
                          value={adjust.note}
                          onChange={(e) => setAdjust({ ...adjust, note: e.target.value })}
                        />
                      )}
                    </Field>
                    <Button
                      variant="outline"
                      loading={run.isPending}
                      disabled={
                        !/^\d+(\.\d{1,2})?$/.test(adjust.amount) || !(Number(adjust.amount) > 0)
                      }
                      onClick={() =>
                        execute(
                          {
                            path: `/payroll/${id}/adjustments`,
                            body: {
                              type: adjust.type,
                              amountMinor: toMinor(adjust.amount),
                              note: adjust.note,
                            },
                          },
                          { onSuccess: () => setAdjust({ type: 'bonus', amount: '', note: '' }) },
                        )
                      }
                    >
                      <Plus className="size-4" aria-hidden />
                      إضافة
                    </Button>
                  </div>
                ) : null}
              </section>

              {r.status === 'draft' ? (
                writeReady ? (
                  <Button
                    disabled={!write || run.isPending}
                    onClick={() => setConfirmFinalize(true)}
                    className="self-start"
                  >
                    اعتماد الشهر
                  </Button>
                ) : null
              ) : (
                <section className="rounded-xl border border-border bg-surface p-4">
                  <h3 className="mb-2 font-bold">الصرف</h3>
                  {r.payouts.length ? (
                    <ul className="mb-3 divide-y divide-border text-sm">
                      {r.payouts.map((p) => (
                        <li
                          key={p.id}
                          className="flex flex-wrap items-center justify-between gap-2 py-2"
                        >
                          <span className="min-w-0 wrap-break-word">
                            {formatDate(p.paidAt)} · {METHOD_LABELS[p.method]}{' '}
                            {p.reversesPayoutId ? <Badge tone="danger">إلغاء</Badge> : null}
                            {p.note ? (
                              <span className="mt-1 block text-xs text-muted">{p.note}</span>
                            ) : null}
                          </span>
                          <span className="flex items-center gap-2">
                            <span className={p.amountMinor < 0 ? 'text-danger-fg' : ''}>
                              {money(p.amountMinor)}
                            </span>
                            {writeReady &&
                            !p.reversesPayoutId &&
                            p.amountMinor - p.reversedMinor > 0 ? (
                              <Button
                                size="icon"
                                variant="ghost"
                                aria-label="إلغاء الصرف"
                                disabled={!write || run.isPending}
                                className="text-danger-fg"
                                onClick={() => setReverse(p)}
                              >
                                <Undo2 className="size-4" aria-hidden />
                              </Button>
                            ) : null}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {writeReady && r.paidMinor < r.netMinor ? (
                    <div className="grid gap-3 sm:grid-cols-2 sm:items-end">
                      <Field
                        label="المبلغ"
                        hint={`المتبقي ${money(r.netMinor - r.paidMinor)}`}
                        error={payoutError}
                      >
                        {(props) => (
                          <Input
                            {...props}
                            inputMode="decimal"
                            dir="ltr"
                            value={payout.amount}
                            placeholder={String((r.netMinor - r.paidMinor) / 100)}
                            onChange={(e) => setPayout({ ...payout, amount: e.target.value })}
                          />
                        )}
                      </Field>
                      <Field label="الطريقة">
                        {(props) => (
                          <Select
                            {...props}
                            value={payout.method}
                            onChange={(e) => setPayout({ ...payout, method: e.target.value })}
                          >
                            <option value="cash">نقدي</option>
                            <option value="transfer">تحويل</option>
                            <option value="other">أخرى</option>
                          </Select>
                        )}
                      </Field>
                      <Button
                        loading={run.isPending}
                        disabled={Boolean(payoutError)}
                        onClick={() => {
                          if (payoutError) return
                          execute(
                            {
                              path: `/payroll/${id}/payouts`,
                              body: {
                                amountMinor: payout.amount
                                  ? toMinor(payout.amount)
                                  : r.netMinor - r.paidMinor,
                                method: payout.method,
                              },
                            },
                            { onSuccess: () => setPayout({ amount: '', method: 'cash' }) },
                          )
                        }}
                      >
                        صرف
                      </Button>
                    </div>
                  ) : r.paidMinor >= r.netMinor ? (
                    <Alert tone="success">تم صرف المرتب بالكامل.</Alert>
                  ) : (
                    <p className="text-sm text-muted">
                      المتبقي {money(r.netMinor - r.paidMinor)}
                      {!write
                        ? ' · لديك صلاحية العرض فقط.'
                        : ' · انتظر اكتمال تحديث البيانات قبل الصرف.'}
                    </p>
                  )}
                </section>
              )}
            </div>
          ) : null
        }
      </QueryState>
      <ConfirmDialog
        open={confirmFinalize && writeReady && r?.status === 'draft'}
        onOpenChange={setConfirmFinalize}
        title="اعتماد مرتب هذا الشهر؟"
        description="بعد الاعتماد لا يمكن تعديل الخصومات أو المكافآت. يمكن بعدها الصرف."
        loading={run.isPending}
        onConfirm={() =>
          execute(
            { path: `/payroll/${id}/finalize` },
            { onSuccess: () => setConfirmFinalize(false) },
          )
        }
      />
      {reverse && writeReady && r?.status === 'finalized' ? (
        <ReverseDialog
          title="إلغاء صرف"
          path={`/payroll/${id}/payouts/${reverse.id}/reverse`}
          remainingMinor={reverse.amountMinor - reverse.reversedMinor}
          onClose={() => {
            setReverse(null)
            void refresh()
          }}
        />
      ) : null}
    </Dialog>
  )
}
