'use client'

import { canFinanceOperation } from '@fk/shared'
import {
  Alert,
  Badge,
  Button,
  Card,
  DataTable,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Select,
  Spinner,
  Stat,
  TabPanel,
  Tabs,
} from '@fk/ui'
import { useQuery } from '@tanstack/react-query'
import Link from 'next/link'
import {
  Banknote,
  Building2,
  ClipboardList,
  Clock3,
  FileSpreadsheet,
  Receipt,
  TrendingUp,
  Wallet,
} from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { QueryState } from '@/components/query-state'
import { FinanceMetric } from '@/components/finance-metric'
import { api, download } from '@/lib/api'
import { useBranch, type Branch } from '@/lib/branch'
import { errorMessage } from '@/lib/errors'
import {
  addDays,
  ATTENDANCE_LABELS,
  formatDate,
  money,
  phone,
  STATUS_LABELS,
  thisMonth,
  today,
  validDate,
} from '@/lib/format'
import { useClasses, useClassLabel } from '@/lib/hooks'
import { can, useMe } from '@/lib/session'
import { useListFilters } from '@/lib/list-context'

function ExportButton({
  path,
  name,
  query,
  disabled = false,
}: {
  path: string
  name: string
  query: Record<string, string | null>
  disabled?: boolean
}) {
  const me = useMe()
  const operation = path.includes('students.xlsx')
    ? 'students.export'
    : path.includes('attendance.xlsx')
      ? 'attendance.export'
      : 'finance.export'
  const permitted =
    operation === 'finance.export'
      ? canFinanceOperation(me, 'finance.export')
      : me.role !== 'custom_staff' || can(me, operation)
  const [busy, setBusy] = useState(false)
  return (
    <Button
      variant="outline"
      loading={busy}
      disabled={disabled || !permitted}
      onClick={async () => {
        setBusy(true)
        try {
          await download(path, name, query)
        } catch (err) {
          toast.error(errorMessage(err))
        } finally {
          setBusy(false)
        }
      }}
    >
      <FileSpreadsheet className="size-4" aria-hidden />
      تصدير Excel
    </Button>
  )
}

function ReportPagination({
  offset,
  count,
  total,
  next,
  busy,
  onChange,
}: {
  offset: number
  count: number
  total: number
  next: number | null
  busy: boolean
  onChange: (offset: number) => void
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3" aria-label="صفحات التقرير">
      <p className="text-sm text-muted" role="status">
        عرض {count ? offset + 1 : 0}–{count ? offset + count : 0} من {total} · الإجماليات تشمل كل
        النتائج المطابقة
      </p>
      <div className="flex gap-2">
        <Button
          variant="outline"
          disabled={busy || offset === 0}
          onClick={() => onChange(Math.max(0, offset - 50))}
        >
          السابق
        </Button>
        <Button
          variant="outline"
          disabled={busy || next === null}
          onClick={() => next !== null && onChange(next)}
        >
          التالي
        </Button>
      </div>
    </div>
  )
}

function dateRangeError(from: string, to: string, maxDays?: number) {
  if (!validDate(from) || !validDate(to)) return 'اختر تاريخ بداية ونهاية صالحين'
  if (from > to) return 'تاريخ البداية يجب أن يسبق تاريخ النهاية أو يساويه'
  if (maxDays && Date.parse(to) - Date.parse(from) > maxDays * 86_400_000)
    return `اختر نطاقاً لا يزيد عن ${maxDays} يوماً`
  return undefined
}

function useReportActor() {
  const me = useMe()
  return [
    me.id,
    me.role,
    me.customRoleId,
    me.scopeMode,
    me.permissions,
    me.branchIds,
    me.classIds ?? [],
  ]
}

function reportOffset(value: string) {
  const number = Number(value)
  return /^\d+$/.test(value) && Number.isSafeInteger(number) && number >= 0 && number % 50 === 0
    ? number
    : null
}

function ReportFilters({
  title,
  description,
  children,
  onReset,
}: {
  title: string
  description: string
  children: ReactNode
  onReset: () => void
}) {
  const { branchId, branches } = useBranch()
  const selectedBranch = branches.find((branch) => branch.id === branchId)
  return (
    <Card className="rounded-2xl! shadow-none!">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-link">
            <ClipboardList className="size-5" aria-hidden />
          </span>
          <div className="min-w-0">
            <h2 className="font-bold">{title}</h2>
            <p className="mt-1 text-xs leading-relaxed text-muted">{description}</p>
          </div>
        </div>
        <Badge aria-label="نطاق التقرير" className="max-w-full whitespace-normal" tone="info">
          <Building2 className="size-3.5 shrink-0" aria-hidden />
          {selectedBranch?.name ?? 'كل الفروع المسموح بها'}
        </Badge>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
        <h3 className="text-sm font-medium">فلاتر التقرير</h3>
        <Button size="sm" variant="ghost" onClick={onReset}>
          إعادة ضبط الفلاتر
        </Button>
      </div>
      <div className="mt-3 flex flex-wrap items-end gap-3 [&>div]:min-w-0 [&>div]:flex-1 [&>div]:basis-40">
        {children}
      </div>
    </Card>
  )
}

function ExportHint({ total }: { total: number }) {
  return (
    <p className="text-xs leading-relaxed text-muted">
      تصدير Excel يشمل جميع النتائج المطابقة حتى 20,000 صف.{' '}
      {total > 20_000 ? 'ضيّق الفلاتر لتتمكن من التصدير.' : ''}
    </p>
  )
}

export default function ReportsPage() {
  const me = useMe()
  const { branchId } = useBranch()
  // Observe the branch provider's existing read so a remembered branch can settle
  // before the initial URL page/class is interpreted. This observer never starts a read.
  const branches = useQuery({
    queryKey: ['branches'],
    queryFn: ({ signal }) => api<{ items: Branch[] }>('/branches', { signal }),
    enabled: false,
  })
  const actor = useReportActor()
  const [{ tab }, setFilter] = useListFilters({ tab: 'students' })
  const [, setReportFilter] = useListFilters({
    studentsClass: '',
    studentsOffset: '0',
    attendanceOffset: '0',
  })
  const scope = JSON.stringify([actor, branchId])
  const [previousScope, setPreviousScope] = useState<string | null>(null)
  const scopeChanging = !branches.isSuccess || previousScope !== scope
  useEffect(() => {
    if (!branches.isSuccess || previousScope === scope) return
    if (previousScope !== null) {
      setReportFilter('studentsClass', '')
      setReportFilter('studentsOffset', '0')
      setReportFilter('attendanceOffset', '0')
    }
    // Wait for the external URL updates to settle before enabling report reads.
    let cancelled = false
    queueMicrotask(() => {
      if (!cancelled) setPreviousScope(scope)
    })
    return () => {
      cancelled = true
    }
  }, [branches.isSuccess, previousScope, scope, setReportFilter])
  const studentsAllowed = can(me, 'reports') && can(me, 'students')
  const attendanceAllowed = can(me, 'reports') && can(me, 'attendance')
  const financeAllowed =
    can(me, 'finance') &&
    ['super_admin', 'branch_manager', 'accountant', 'custom_staff'].includes(me.role) &&
    (me.role !== 'custom_staff' || can(me, 'reports'))
  const items = [
    ...(studentsAllowed ? [{ value: 'students', label: 'الطلاب' }] : []),
    ...(attendanceAllowed ? [{ value: 'attendance', label: 'الحضور' }] : []),
    ...(financeAllowed ? [{ value: 'finance', label: 'المالية' }] : []),
  ]
  return (
    <>
      <PageHeader
        title="التقارير"
        description="راجع الطلاب والحضور والحركة المالية ضمن نطاق صلاحياتك. اختر التقرير والفترة، ثم صدّر النتائج عند الحاجة."
      />
      {!branches.isSuccess ? (
        <QueryState query={branches} loading={<Spinner label="جارٍ تحميل نطاق التقرير…" />}>
          {() => null}
        </QueryState>
      ) : (
        <div className="[&_[role=tablist]]:mx-0 [&_[role=tablist]]:rounded-2xl [&_[role=tablist]]:border-0 [&_[role=tablist]]:bg-fg/4 [&_[role=tablist]]:p-1 [&_[role=tab]]:rounded-xl [&_[role=tab]]:border-0 [&_[role=tab][data-state=active]]:bg-surface [&_[role=tab][data-state=active]]:text-link">
          <Tabs
            value={items.some((item) => item.value === tab) ? tab : (items[0]?.value ?? '')}
            onValueChange={(value) => setFilter('tab', value)}
            items={items}
          >
            {studentsAllowed ? (
              <TabPanel value="students">
                <StudentsReport scopeChanging={scopeChanging} />
              </TabPanel>
            ) : null}
            {attendanceAllowed ? (
              <TabPanel value="attendance">
                <AttendanceReport scopeChanging={scopeChanging} />
              </TabPanel>
            ) : null}
            {financeAllowed ? (
              <TabPanel value="finance">
                <FinanceReport />
              </TabPanel>
            ) : null}
          </Tabs>
        </div>
      )}
      {!items.length ? <EmptyState title="لا توجد تقارير مسموحة لهذا الحساب" /> : null}
    </>
  )
}

type StudentRow = {
  id: string
  name: string
  dob: string
  branch: string
  className: string
  guardian: string
  phone: string
  status: string
}

function StudentsReport({ scopeChanging }: { scopeChanging: boolean }) {
  const { branchId } = useBranch()
  const me = useMe()
  const actor = useReportActor()
  const canFilterClasses = can(me, 'classes')
  const classes = useClasses(branchId, canFilterClasses)
  const classLabel = useClassLabel()
  const [{ studentsClass: classId, studentsStatus: status, studentsOffset }, setFilter] =
    useListFilters({
      studentsClass: '',
      studentsStatus: 'active',
      studentsOffset: '0',
    })
  const classOptions = classes.isSuccess && !classes.isPaused ? classes.data : []
  const selected = classOptions.some((cls) => cls.id === classId) ? classId : ''
  const offset = scopeChanging ? 0 : reportOffset(studentsOffset)
  const invalid = !['', 'active', 'inactive', 'withdrawn'].includes(status)
    ? 'اختر حالة صالحة أو أعد ضبط الفلاتر.'
    : offset === null
      ? 'رقم صفحة التقرير غير صالح. أعد ضبط الفلاتر.'
      : classId && !canFilterClasses
        ? 'هذا الحساب لا يتيح اختيار فصل. أعد ضبط الفلاتر.'
        : classId && classes.isSuccess && !selected
          ? 'الفصل المحدد غير متاح في نطاقك. اختر فصلًا آخر أو أعد ضبط الفلاتر.'
          : undefined
  const query = { branchId, classId: selected || null, status: status || null }
  function changeFilter(key: 'studentsClass' | 'studentsStatus', value: string) {
    setFilter(key, value)
    setFilter('studentsOffset', '0')
  }
  function resetFilters() {
    setFilter('studentsClass', '')
    setFilter('studentsStatus', 'active')
    setFilter('studentsOffset', '0')
  }
  const report = useQuery({
    queryKey: ['report-students', actor, query, offset],
    queryFn: ({ signal }) =>
      api<{
        totals: { active: number; inactive: number; withdrawn: number; total: number }
        rows: StudentRow[]
        truncated: boolean
        totalRows: number
        nextOffset: number | null
      }>('/reports/students', { query: { ...query, limit: 50, offset: offset ?? 0 }, signal }),
    enabled:
      can(me, 'reports') &&
      can(me, 'students') &&
      !scopeChanging &&
      !invalid &&
      (!canFilterClasses || classes.isSuccess),
    refetchOnReconnect: 'always',
  })
  return (
    <div className="flex flex-col gap-4">
      <ReportFilters
        title="تقرير الطلاب"
        description="إجماليات الطلاب وتوزيع حالاتهم، مع بيانات التواصل المسموح لك بها."
        onReset={resetFilters}
      >
        {canFilterClasses && (
          <Field label="الفصل">
            {(props) => (
              <Select
                {...props}
                disabled={!classes.isSuccess || classes.isPaused}
                value={selected}
                onChange={(e) => changeFilter('studentsClass', e.target.value)}
              >
                <option value="">كل الفصول</option>
                {classOptions.map((cls) => (
                  <option key={cls.id} value={cls.id}>
                    {classLabel(cls)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        )}
        <Field label="الحالة" error={invalid}>
          {(props) => (
            <Select
              {...props}
              value={status}
              onChange={(e) => changeFilter('studentsStatus', e.target.value)}
            >
              <option value="active">النشطون</option>
              <option value="inactive">غير النشطين</option>
              <option value="withdrawn">المنسحبون</option>
              <option value="">الكل</option>
            </Select>
          )}
        </Field>
        <ExportButton
          path="/reports/students.xlsx"
          name="students.xlsx"
          query={query}
          disabled={
            Boolean(invalid) ||
            !report.isSuccess ||
            report.isFetching ||
            report.isPaused ||
            (canFilterClasses && (!classes.isSuccess || classes.isPaused)) ||
            (report.data?.totalRows ?? 0) > 20_000
          }
        />
      </ReportFilters>
      {canFilterClasses && (classes.isError || classes.isPending || classes.isPaused) ? (
        <QueryState query={classes} loading={<Spinner label="جارٍ تحميل الفصول المتاحة…" />}>
          {() => null}
        </QueryState>
      ) : invalid ? (
        <Alert tone="warning">صحّح الفلاتر لعرض التقرير.</Alert>
      ) : (
        <QueryState query={report} loading={<Spinner label="جارٍ إعداد تقرير الطلاب…" />}>
          {(data) => (
            <>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Stat
                  label="الإجمالي"
                  value={data.totals.total}
                  hint="كل النتائج المطابقة للفلاتر"
                />
                <Stat label="نشط" value={data.totals.active} tone="success" />
                <Stat label="غير نشط" value={data.totals.inactive} tone="warning" />
                <Stat label="منسحب" value={data.totals.withdrawn} />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-bold">نتائج الطلاب</h3>
                <p className="text-xs text-muted">
                  الإجماليات تشمل كل النتائج المطابقة، وليس الصفحة الحالية فقط.
                </p>
              </div>
              {data.rows.length ? (
                <DataTable
                  caption="تقرير الطلاب"
                  rows={data.rows}
                  rowKey={(row) => row.id}
                  columns={[
                    { key: 'name', header: 'الاسم', cell: (row) => row.name },
                    {
                      key: 'class',
                      header: 'الفصل',
                      cell: (row) => (
                        <div className="min-w-0">
                          <p className="wrap-break-word">{row.className || 'بدون فصل'}</p>
                          <p className="mt-1 wrap-break-word text-xs text-muted">{row.branch}</p>
                        </div>
                      ),
                    },
                    {
                      key: 'guardian',
                      header: 'ولي الأمر',
                      cell: (row) => row.guardian || '—',
                      secondary: true,
                    },
                    {
                      key: 'phone',
                      header: 'الهاتف',
                      cell: (row) => <span dir="ltr">{phone(row.phone)}</span>,
                    },
                    {
                      key: 'status',
                      header: 'الحالة',
                      cell: (row) => (
                        <Badge
                          tone={
                            row.status === 'active'
                              ? 'success'
                              : row.status === 'withdrawn'
                                ? 'warning'
                                : 'neutral'
                          }
                        >
                          {STATUS_LABELS[row.status] ?? row.status}
                        </Badge>
                      ),
                      secondary: true,
                    },
                  ]}
                />
              ) : (
                <EmptyState
                  title={
                    data.totalRows ? 'لا توجد نتائج في هذه الصفحة' : 'لا يوجد طلاب مطابقون للفلاتر'
                  }
                  description="غيّر الفلاتر أو ارجع إلى الصفحة الأولى."
                  action={
                    <Button variant="outline" onClick={resetFilters}>
                      إعادة ضبط الفلاتر
                    </Button>
                  }
                />
              )}
              <ReportPagination
                offset={offset ?? 0}
                count={data.rows.length}
                total={data.totalRows}
                next={data.nextOffset}
                busy={report.isFetching}
                onChange={(value) => setFilter('studentsOffset', String(value))}
              />
              <ExportHint total={data.totalRows} />
            </>
          )}
        </QueryState>
      )}
    </div>
  )
}

function AttendanceReport({ scopeChanging }: { scopeChanging: boolean }) {
  const { branchId } = useBranch()
  const me = useMe()
  const actor = useReportActor()
  const [{ attendanceFrom: from, attendanceTo: to, attendanceOffset }, setFilter] = useListFilters({
    attendanceFrom: addDays(today(), -30),
    attendanceTo: today(),
    attendanceOffset: '0',
  })
  const offset = scopeChanging ? 0 : reportOffset(attendanceOffset)
  const query = { branchId, from, to }
  const invalid =
    dateRangeError(from, to, 92) ??
    (offset === null ? 'رقم صفحة التقرير غير صالح. أعد ضبط الفلاتر.' : undefined)
  function changeDate(key: 'attendanceFrom' | 'attendanceTo', value: string) {
    setFilter(key, value)
    setFilter('attendanceOffset', '0')
  }
  function resetFilters() {
    setFilter('attendanceFrom', addDays(today(), -30))
    setFilter('attendanceTo', today())
    setFilter('attendanceOffset', '0')
  }
  const report = useQuery({
    queryKey: ['report-attendance', actor, query, offset],
    queryFn: ({ signal }) =>
      api<{
        summary: { present: number; absent: number; late: number; total: number; rate: number }
        byClass: {
          classId: string
          className: string
          present: number
          absent: number
          late: number
          total: number
        }[]
        rows: {
          attendanceId: string
          studentId: string
          date: string
          student: string
          className: string
          status: string
          note: string
        }[]
        totalRows: number
        nextOffset: number | null
      }>('/reports/attendance', { query: { ...query, limit: 50, offset: offset ?? 0 }, signal }),
    enabled: can(me, 'reports') && can(me, 'attendance') && !scopeChanging && !invalid,
    refetchOnReconnect: 'always',
  })
  return (
    <div className="flex flex-col gap-4">
      <ReportFilters
        title="تقرير الحضور"
        description="الحضور والغياب والتأخير خلال الفترة المحددة، بإجماليات تشمل كل سجلات التقرير."
        onReset={resetFilters}
      >
        <Field label="من" error={invalid}>
          {(props) => (
            <Input
              {...props}
              type="date"
              value={from}
              onChange={(e) => changeDate('attendanceFrom', e.target.value)}
            />
          )}
        </Field>
        <Field label="إلى">
          {(props) => (
            <Input
              {...props}
              type="date"
              value={to}
              onChange={(e) => changeDate('attendanceTo', e.target.value)}
            />
          )}
        </Field>
        <ExportButton
          path="/reports/attendance.xlsx"
          name="attendance.xlsx"
          query={query}
          disabled={
            Boolean(invalid) ||
            !report.isSuccess ||
            report.isFetching ||
            report.isPaused ||
            (report.data?.totalRows ?? 0) > 20_000
          }
        />
      </ReportFilters>
      {!invalid ? (
        <p className="text-xs text-muted">
          الفترة: {formatDate(from)} – {formatDate(to)} · الحد الأقصى للنطاق 92 يومًا.
        </p>
      ) : null}
      {invalid ? (
        <Alert tone="warning">صحّح نطاق التاريخ لعرض التقرير.</Alert>
      ) : (
        <QueryState query={report} loading={<Spinner label="جارٍ إعداد تقرير الحضور…" />}>
          {(data) => (
            <>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Stat
                  label="نسبة الحضور"
                  value={`${data.summary.rate}%`}
                  tone={data.summary.rate >= 85 ? 'success' : 'warning'}
                  hint="الحاضر والمتأخر من إجمالي السجلات"
                />
                <Stat label="حاضر" value={data.summary.present} tone="success" />
                <Stat label="متأخر" value={data.summary.late} tone="warning" />
                <Stat label="غائب" value={data.summary.absent} />
              </div>
              <Card className="rounded-2xl! shadow-none!">
                <h2 className="mb-3 font-bold">حسب الفصل</h2>
                <ul className="divide-y divide-border text-sm">
                  {data.byClass.map((row) => (
                    <li key={row.classId} className="flex flex-wrap justify-between gap-2 py-3">
                      <span className="min-w-0 wrap-break-word">{row.className || 'بدون فصل'}</span>
                      <span className="tabular-nums text-muted">
                        {row.total ? Math.round(((row.present + row.late) / row.total) * 100) : 0}%
                        · غياب {row.absent} · {row.total} سجل
                      </span>
                    </li>
                  ))}
                </ul>
                {!data.byClass.length ? (
                  <p className="text-sm text-muted">لا توجد سجلات حضور خلال هذه الفترة.</p>
                ) : null}
              </Card>
              <h3 className="font-bold">تفاصيل سجلات الحضور</h3>
              {data.rows.length ? (
                <DataTable
                  caption="سجل الحضور"
                  rows={data.rows}
                  rowKey={(row) => row.attendanceId}
                  columns={[
                    { key: 'date', header: 'التاريخ', cell: (row) => formatDate(row.date) },
                    { key: 'student', header: 'الطفل', cell: (row) => row.student },
                    {
                      key: 'class',
                      header: 'الفصل',
                      cell: (row) => row.className,
                      secondary: true,
                    },
                    {
                      key: 'status',
                      header: 'الحالة',
                      cell: (row) => (
                        <Badge
                          tone={
                            row.status === 'present'
                              ? 'success'
                              : row.status === 'late'
                                ? 'warning'
                                : 'danger'
                          }
                        >
                          {ATTENDANCE_LABELS[row.status] ?? row.status}
                        </Badge>
                      ),
                    },
                    {
                      key: 'note',
                      header: 'الملاحظة',
                      cell: (row) => row.note || '—',
                      secondary: true,
                    },
                  ]}
                />
              ) : (
                <EmptyState
                  title={
                    data.totalRows ? 'لا توجد نتائج في هذه الصفحة' : 'لا توجد سجلات حضور مطابقة'
                  }
                  description="غيّر الفترة أو ارجع إلى الصفحة الأولى."
                  action={
                    <Button variant="outline" onClick={resetFilters}>
                      إعادة ضبط الفلاتر
                    </Button>
                  }
                />
              )}
              <ReportPagination
                offset={offset ?? 0}
                count={data.rows.length}
                total={data.totalRows}
                next={data.nextOffset}
                busy={report.isFetching}
                onChange={(value) => setFilter('attendanceOffset', String(value))}
              />
              <ExportHint total={data.totalRows} />
            </>
          )}
        </QueryState>
      )}
    </div>
  )
}

function FinanceReport() {
  const me = useMe()
  const { branchId } = useBranch()
  const actor = useReportActor()
  const [{ financeFrom: from, financeTo: to }, setFilter] = useListFilters({
    financeFrom: thisMonth(),
    financeTo: today(),
  })
  const query = { branchId, from, to }
  const invalid = dateRangeError(from, to)
  const allowed =
    can(me, 'finance') &&
    ['super_admin', 'branch_manager', 'accountant', 'custom_staff'].includes(me.role) &&
    (me.role !== 'custom_staff' || can(me, 'reports'))
  const report = useQuery({
    queryKey: ['report-finance', actor, query],
    queryFn: ({ signal }) =>
      api<{
        summary: {
          revenue: number
          expenses: number
          payroll: number
          net: number
          outstanding: number
          overdue?: number
        }
        aging: Record<string, number>
        topDebtors: {
          accountId?: string
          studentId: string | null
          studentName: string
          serviceName?: string
          currency?: string
          outstandingMinor: number
        }[]
      }>('/reports/finance', { query, signal }),
    enabled: allowed && !invalid,
    refetchOnReconnect: 'always',
  })
  const AGING: [string, string][] = [
    ['notDueMinor', 'لم يستحق بعد'],
    ['days1to30Minor', 'متأخر حتى 30 يوماً'],
    ['days31to60Minor', '31–60 يوماً'],
    ['days61to90Minor', '61–90 يوماً'],
    ['over90Minor', 'أكثر من 90 يوماً'],
  ]
  return (
    <div className="flex flex-col gap-4">
      <ReportFilters
        title="التقرير المالي"
        description="الإيرادات والمصروفات والرواتب المصروفة خلال الفترة، مع متابعة المستحقات الحالية للفرع."
        onReset={() => {
          setFilter('financeFrom', thisMonth())
          setFilter('financeTo', today())
        }}
      >
        <Field label="من" error={invalid}>
          {(props) => (
            <Input
              {...props}
              type="date"
              value={from}
              onChange={(e) => setFilter('financeFrom', e.target.value)}
            />
          )}
        </Field>
        <Field label="إلى">
          {(props) => (
            <Input
              {...props}
              type="date"
              value={to}
              onChange={(e) => setFilter('financeTo', e.target.value)}
            />
          )}
        </Field>
        <ExportButton
          path="/reports/finance.xlsx"
          name="finance.xlsx"
          query={query}
          disabled={
            Boolean(invalid) ||
            !report.isSuccess ||
            report.isFetching ||
            report.isPaused ||
            !canFinanceOperation(me, 'finance.export')
          }
        />
      </ReportFilters>
      {invalid ? (
        <Alert tone="warning">صحّح نطاق التاريخ لعرض التقرير.</Alert>
      ) : (
        <QueryState query={report} loading={<Spinner label="جارٍ إعداد التقرير المالي…" />}>
          {(data) => (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-bold">حركة الفترة</h3>
                <p className="text-xs text-muted">
                  {formatDate(from)} – {formatDate(to)}
                </p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <FinanceMetric
                  label="الإيرادات"
                  value={money(data.summary.revenue)}
                  tone="success"
                  icon={TrendingUp}
                  hint="المدفوعات المحصلة خلال الفترة"
                />
                <FinanceMetric
                  label="المصروفات"
                  value={money(data.summary.expenses)}
                  icon={Receipt}
                  hint="المصروفات المسجلة خلال الفترة"
                />
                <FinanceMetric
                  label="المرتبات"
                  value={money(data.summary.payroll)}
                  icon={Banknote}
                  hint="دفعات الرواتب المصروفة خلال الفترة"
                />
                <FinanceMetric
                  label="الصافي"
                  value={money(data.summary.net)}
                  tone={data.summary.net >= 0 ? 'success' : 'danger'}
                  icon={Wallet}
                  hint="الإيرادات − المصروفات − الرواتب المصروفة"
                />
              </div>
              <div>
                <h3 className="font-bold">المستحقات الحالية</h3>
                <p className="mt-1 text-xs leading-relaxed text-muted">
                  أرصدة الفواتير الحالية ضمن نطاق التقرير، مستقلة عن فترة الحركة المالية المختارة.
                </p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <FinanceMetric
                  label="مستحق غير مدفوع"
                  value={money(data.summary.outstanding)}
                  icon={Wallet}
                  tone="brand"
                  hint="كل أرصدة الفواتير المتبقية"
                />
                {data.summary.overdue !== undefined ? (
                  <FinanceMetric
                    label="متأخر عن السداد"
                    value={money(data.summary.overdue)}
                    icon={Clock3}
                    tone="warning"
                    hint="المستحقات التي تجاوزت موعد السداد"
                  />
                ) : null}
              </div>
              <div className="grid gap-4 md:grid-cols-2">
                <Card className="min-w-0 rounded-2xl! shadow-none!">
                  <h2 className="mb-3 font-bold">أعمار المستحقات</h2>
                  <ul className="divide-y divide-border text-sm">
                    {AGING.map(([key, label]) => (
                      <li key={key} className="flex flex-wrap justify-between gap-2 py-3">
                        <span>{label}</span>
                        <span className="tabular-nums">
                          {data.aging[key] === undefined ? '—' : money(data.aging[key])}
                        </span>
                      </li>
                    ))}
                  </ul>
                </Card>
                <Card className="min-w-0 rounded-2xl! shadow-none!">
                  <h2 className="mb-3 font-bold">أعلى المستحقات</h2>
                  {data.topDebtors.length ? (
                    <ul className="divide-y divide-border text-sm">
                      {data.topDebtors.map((row) => (
                        <li
                          key={row.accountId ?? row.studentId}
                          className="flex flex-wrap justify-between gap-2 py-3"
                        >
                          <span className="min-w-0 wrap-break-word">
                            {row.accountId ? (
                              <Link
                                className="text-link underline"
                                href={`/app/finance/ledger-accounts/${row.accountId}`}
                              >
                                {row.studentName}
                              </Link>
                            ) : (
                              row.studentName
                            )}
                            {row.serviceName ? (
                              <span className="block text-xs text-muted">{row.serviceName}</span>
                            ) : null}
                          </span>
                          <span className="tabular-nums">
                            {money(
                              row.outstandingMinor,
                              row.currency && row.currency !== 'EGP' ? row.currency : 'ج.م',
                            )}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-sm text-muted">لا توجد مستحقات.</p>
                  )}
                </Card>
              </div>
              <p className="text-xs leading-relaxed text-muted">
                تصدير Excel يشمل ملخص الفترة والمستحقات ضمن صلاحياتك. يُسجَّل التصدير في سجل
                العمليات.
              </p>
            </>
          )}
        </QueryState>
      )}
    </div>
  )
}
