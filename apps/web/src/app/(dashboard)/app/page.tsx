'use client'

import { canFinanceOperation } from '@fk/shared'
import { Badge, Card, cn, PageHeader, Skeleton } from '@fk/ui'
import { useQuery } from '@tanstack/react-query'
import {
  ArrowLeft,
  BookOpen,
  CalendarCheck,
  Check,
  CircleAlert,
  Clock3,
  GraduationCap,
  Receipt,
  School,
  UserPlus,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react'
import Link from 'next/link'
import type { ReactNode } from 'react'
import { AttendanceBars } from '@/components/charts'
import { QueryState } from '@/components/query-state'
import { api } from '@/lib/api'
import { useBranch } from '@/lib/branch'
import { formatDate, formatDateTime, money } from '@/lib/format'
import { can, canWrite, useMe, type Me } from '@/lib/session'

type Overview = {
  date: string
  generatedAt: string
  canViewFinance: boolean
  scope: { branchId: string | null; branchName: string | null }
  kpis: {
    activeStudents: number
    activeTeachers: number
    activeClasses: number
    todayPresent: number
    todayAbsent: number
    todayLate: number
    todayUnmarked: number
    todayRate: number
    monthRevenueMinor: number
    monthNetMinor: number
    outstandingMinor: number
    pendingPayroll: number
    overdueInvoices: number
  }
  attendanceTrend: { date: string; present: number; absent: number; late: number }[]
  recentStudents: { id: string; name: string; className: string | null; createdAt: string }[]
  alerts: { type: 'danger' | 'warning' | 'info'; code: string; count: number; href: string }[]
}

type Task = { code: string; label: string; href: string; tone: 'danger' | 'warning' | 'info' }

function tasksFor(me: Me, data: Overview): Task[] {
  const allowed: Record<string, { show: boolean; label: (n: number) => string; href: string }> = {
    overdue_invoices: {
      show: data.canViewFinance && can(me, 'finance') && me.role !== 'teacher',
      label: (n) => `${n} فاتورة متأخرة السداد`,
      href: '/app/finance?tab=invoices&status=overdue',
    },
    pending_payroll: {
      show: can(me, 'payroll'),
      label: (n) => `${n} سجل مرتبات لم يُصرف بالكامل`,
      href: '/app/payroll?pending=true&month=all',
    },
    attendance_unmarked: {
      show: can(me, 'attendance'),
      label: (n) => `${n} طفل لم يُسجَّل حضوره اليوم`,
      href: '/app/attendance',
    },
    absent_today: {
      show: can(me, 'attendance'),
      label: (n) => `${n} طفل غائب اليوم`,
      href: can(me, 'reports') ? '/app/reports?tab=attendance' : '/app/attendance',
    },
  }
  return data.alerts.flatMap((alert) => {
    const action = allowed[alert.code]
    return action?.show && alert.count > 0
      ? [
          {
            code: alert.code,
            label: action.label(alert.count),
            href: action.href,
            tone: alert.type,
          },
        ]
      : []
  })
}

function Metric({
  label,
  value,
  hint,
  icon: Icon,
  tone = 'neutral',
}: {
  label: string
  value: ReactNode
  hint: string
  icon: LucideIcon
  tone?: 'neutral' | 'brand' | 'success' | 'warning'
}) {
  return (
    <div className="relative min-w-0 overflow-hidden rounded-2xl border border-border bg-surface p-4 sm:p-5">
      <div className="flex items-start justify-between gap-2">
        <p className="pt-1 text-sm font-medium text-muted">{label}</p>
        <span
          className={cn(
            'flex size-9 shrink-0 items-center justify-center rounded-xl',
            tone === 'neutral' && 'bg-fg/5 text-muted',
            tone === 'brand' && 'bg-primary/12 text-link',
            tone === 'success' && 'bg-success/10 text-success-fg',
            tone === 'warning' && 'bg-warning/12 text-warning-fg',
          )}
        >
          <Icon className="size-4.5" aria-hidden />
        </span>
      </div>
      <p className="mt-3 break-words text-2xl leading-snug font-bold tracking-tight tabular-nums sm:text-3xl">
        {value}
      </p>
      <p className="mt-2 text-xs leading-relaxed text-muted">{hint}</p>
    </div>
  )
}

function TodayTasks({ tasks }: { tasks: Task[] }) {
  return (
    <Card className="h-full rounded-2xl! shadow-none!">
      <div className="mb-1 flex items-center justify-between gap-2">
        <h2 className="font-bold">مهام اليوم</h2>
        {tasks.length > 0 ? <Badge tone="warning">{tasks.length} تنبيهات</Badge> : null}
      </div>
      <p className="mb-5 text-xs leading-relaxed text-muted">
        عناصر تحتاج متابعة في النطاق المحدد.
      </p>
      {tasks.length ? (
        <ul className="flex flex-col gap-2">
          {tasks.map((task) => (
            <li key={task.code}>
              <Link
                href={task.href}
                className="group flex min-h-16 items-center gap-3 rounded-xl border border-border px-3 py-3 transition-colors hover:border-control-border hover:bg-fg/3"
              >
                <span
                  className={cn(
                    'flex size-8 shrink-0 items-center justify-center rounded-lg',
                    task.tone === 'danger'
                      ? 'bg-danger/10 text-danger-fg'
                      : 'bg-warning/10 text-warning-fg',
                  )}
                >
                  <CircleAlert className="size-4" aria-hidden />
                </span>
                <span className="flex-1 text-sm leading-relaxed font-medium">{task.label}</span>
                <ArrowLeft className="size-4 shrink-0 text-muted group-hover:text-fg" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <div className="flex min-h-36 flex-col items-center justify-center gap-3 rounded-xl bg-fg/3 p-5 text-center">
          <span className="flex size-10 items-center justify-center rounded-full bg-success/10 text-success-fg">
            <Check className="size-5" aria-hidden />
          </span>
          <p className="text-sm text-muted">لا توجد تنبيهات تحتاج متابعة.</p>
        </div>
      )}
    </Card>
  )
}

function QuickActions({ me }: { me: Me }) {
  const canRegister =
    canWrite(me, 'students') &&
    (me.role !== 'custom_staff' ||
      (can(me, 'students.enrollment.write') && can(me, 'students.guardians.write')))
  const actions = [
    {
      show: can(me, 'attendance'),
      href: '/app/attendance',
      label: canWrite(me, 'attendance') ? 'تسجيل الحضور' : 'متابعة الحضور',
      detail: 'حضور وغياب اليوم',
      icon: CalendarCheck,
    },
    {
      show: canRegister,
      href: '/app/students/new',
      label: 'إضافة طالب',
      detail: 'تسجيل طفل جديد',
      icon: UserPlus,
    },
    {
      show: can(me, 'finance') && me.role !== 'teacher',
      href: '/app/finance?tab=invoices',
      label: canFinanceOperation(me, 'finance.collect') ? 'تحصيل الفواتير' : 'متابعة الفواتير',
      detail: 'الفواتير والمبالغ المستحقة',
      icon: Receipt,
    },
    {
      show: can(me, 'lms'),
      href: '/app/lms',
      label: 'المنهج والدروس',
      detail: 'المتابعة التعليمية',
      icon: BookOpen,
    },
    {
      show: can(me, 'students') && !canRegister,
      href: '/app/students',
      label: 'الطلاب',
      detail: 'الأطفال في نطاقك',
      icon: Users,
    },
    {
      show: can(me, 'payroll'),
      href: '/app/payroll?pending=true&month=all',
      label: 'متابعة المرتبات',
      detail: 'المرتبات التي لم تُصرف بالكامل',
      icon: Wallet,
    },
    {
      show: can(me, 'classes'),
      href: '/app/classes',
      label: 'الفصول',
      detail: 'الفصول في نطاقك',
      icon: School,
    },
  ]
    .filter((action) => action.show)
    .slice(0, 5)

  return (
    <Card className="h-full rounded-2xl! shadow-none!">
      <h2 className="mb-1 font-bold">الوصول السريع</h2>
      <p className="mb-4 text-xs text-muted">ابدأ الإجراء من هنا.</p>
      {actions.length ? (
        <ul className="flex flex-col divide-y divide-border">
          {actions.map(({ href, label, detail, icon: Icon }) => (
            <li key={href}>
              <Link href={href} className="group flex min-h-18 items-center gap-3 py-3">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-link">
                  <Icon className="size-4.5" aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold group-hover:text-link">{label}</span>
                  <span className="mt-0.5 block text-xs leading-relaxed text-muted">{detail}</span>
                </span>
                <ArrowLeft className="size-4 shrink-0 text-muted" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <Link
          href="/app/account"
          className="inline-flex min-h-11 items-center gap-2 text-sm font-medium text-link"
        >
          حسابي <ArrowLeft className="size-4" aria-hidden />
        </Link>
      )}
    </Card>
  )
}

export default function DashboardPage() {
  const me = useMe()
  const { branchId } = useBranch()
  const attendanceAllowed = can(me, 'attendance')
  const studentsAllowed = can(me, 'students')
  const query = useQuery({
    queryKey: ['dashboard', branchId],
    queryFn: ({ signal }) => api<Overview>('/dashboard/overview', { query: { branchId }, signal }),
    refetchInterval: 5_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: 'always',
    refetchOnReconnect: 'always',
  })

  return (
    <>
      <div className="mb-2 flex items-center gap-2 text-xs font-medium text-muted">
        <span className="size-1.5 rounded-full bg-primary" aria-hidden />
        نظرة عامة على يومك
      </div>
      <PageHeader
        title={`أهلاً، ${me.name.split(' ')[0]}`}
        description={
          query.data
            ? `${formatDate(query.data.date)} · ${query.data.scope.branchName ?? 'كل الفروع'}`
            : 'مؤشرات العمل والمتابعة في مكان واحد.'
        }
      />
      <QueryState
        query={query}
        loading={
          <div className="space-y-5">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {Array.from({ length: 4 }, (_, i) => (
                <Skeleton key={i} className="h-36" />
              ))}
            </div>
            <Skeleton className="h-72" />
          </div>
        }
      >
        {(data) => {
          const financeAllowed = data.canViewFinance && can(me, 'finance') && me.role !== 'teacher'
          const tasks = tasksFor(me, data)
          return (
            <div className="space-y-5">
              <section aria-label="المؤشرات" className="grid grid-cols-2 gap-3 xl:grid-cols-4">
                {studentsAllowed || attendanceAllowed ? (
                  <Metric
                    label="الأطفال المسجلون"
                    value={data.kpis.activeStudents}
                    hint="الأطفال النشطون في النطاق المحدد"
                    icon={Users}
                    tone="brand"
                  />
                ) : null}
                {attendanceAllowed ? (
                  <Metric
                    label="نسبة الحضور اليوم"
                    value={`${data.kpis.todayRate}%`}
                    hint={`${data.kpis.todayPresent} حاضر · ${data.kpis.todayLate} متأخر · ${data.kpis.todayAbsent} غائب`}
                    icon={CalendarCheck}
                    tone="success"
                  />
                ) : null}
                {can(me, 'classes') ? (
                  <Metric
                    label="الفصول"
                    value={data.kpis.activeClasses}
                    hint="الفصول النشطة في نطاقك"
                    icon={School}
                  />
                ) : null}
                {can(me, 'teachers') ? (
                  <Metric
                    label="المعلمون"
                    value={data.kpis.activeTeachers}
                    hint="المعلمون النشطون في النطاق المحدد"
                    icon={GraduationCap}
                  />
                ) : attendanceAllowed ? (
                  <Metric
                    label="لم يُسجَّل حضورهم"
                    value={data.kpis.todayUnmarked}
                    hint="من أطفال النطاق اليوم"
                    icon={Clock3}
                    tone={data.kpis.todayUnmarked > 0 ? 'warning' : 'neutral'}
                  />
                ) : null}
                {financeAllowed ? (
                  <>
                    <Metric
                      label="إيرادات هذا الشهر"
                      value={money(data.kpis.monthRevenueMinor)}
                      hint="من بداية الشهر حتى اليوم"
                      icon={Wallet}
                      tone="success"
                    />
                    <Metric
                      label="صافي هذا الشهر"
                      value={money(data.kpis.monthNetMinor)}
                      hint="الإيرادات بعد المصروفات والمرتبات"
                      icon={Receipt}
                      tone={data.kpis.monthNetMinor >= 0 ? 'success' : 'warning'}
                    />
                    <Metric
                      label="مستحقات غير مدفوعة"
                      value={money(data.kpis.outstandingMinor)}
                      hint="الأرصدة المتبقية على الفواتير"
                      icon={Clock3}
                      tone={data.kpis.outstandingMinor > 0 ? 'warning' : 'neutral'}
                    />
                    <Metric
                      label="فواتير متأخرة"
                      value={data.kpis.overdueInvoices}
                      hint="فواتير تجاوزت تاريخ الاستحقاق"
                      icon={CircleAlert}
                      tone={data.kpis.overdueInvoices > 0 ? 'warning' : 'neutral'}
                    />
                  </>
                ) : null}
              </section>

              <div className="grid items-stretch gap-5 lg:grid-cols-3">
                <div className="lg:col-span-2">
                  {attendanceAllowed ? (
                    <Card className="h-full rounded-2xl! shadow-none!">
                      <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h2 className="font-bold">الحضور في آخر 7 أيام</h2>
                          <p className="mt-1 text-xs text-muted">متابعة الحضور والغياب في نطاقك.</p>
                        </div>
                        <Link
                          href="/app/attendance"
                          className="inline-flex min-h-11 items-center gap-2 text-xs font-medium text-link"
                        >
                          متابعة الحضور <ArrowLeft className="size-3.5" aria-hidden />
                        </Link>
                      </div>
                      <AttendanceBars days={data.attendanceTrend} />
                    </Card>
                  ) : (
                    <TodayTasks tasks={tasks} />
                  )}
                </div>
                {attendanceAllowed ? <TodayTasks tasks={tasks} /> : <QuickActions me={me} />}
              </div>

              {attendanceAllowed || studentsAllowed ? (
                <div className="grid items-start gap-5 lg:grid-cols-3">
                  {studentsAllowed ? (
                    <Card className="rounded-2xl! shadow-none! lg:col-span-2">
                      <div className="mb-4 flex items-center justify-between gap-3">
                        <h2 className="font-bold">أحدث المسجلين</h2>
                        <Link
                          href="/app/students"
                          className="inline-flex min-h-11 items-center gap-2 text-xs font-medium text-link"
                        >
                          كل الطلاب <ArrowLeft className="size-3.5" aria-hidden />
                        </Link>
                      </div>
                      {data.recentStudents.length ? (
                        <ul className="divide-y divide-border">
                          {data.recentStudents.map((student) => (
                            <li key={student.id}>
                              <Link
                                href={`/app/students/${student.id}`}
                                className="group flex min-h-16 items-center gap-3 py-3"
                              >
                                <span
                                  className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-fg/5 text-sm font-bold text-muted"
                                  aria-hidden
                                >
                                  {student.name.trim().charAt(0)}
                                </span>
                                <span className="min-w-0 flex-1 truncate text-sm font-semibold group-hover:text-link">
                                  {student.name}
                                </span>
                                <Badge className="max-w-32 truncate">
                                  {student.className ?? 'بدون فصل'}
                                </Badge>
                                <ArrowLeft className="size-4 shrink-0 text-muted" aria-hidden />
                              </Link>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="rounded-xl bg-fg/3 px-4 py-8 text-center text-sm text-muted">
                          لا يوجد أطفال مسجلون بعد.
                        </p>
                      )}
                    </Card>
                  ) : null}
                  {attendanceAllowed ? <QuickActions me={me} /> : null}
                </div>
              ) : null}

              <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs leading-relaxed text-muted">
                <Clock3 className="size-3.5" aria-hidden />
                <span>
                  آخر تحديث:{' '}
                  {formatDateTime(data.generatedAt ?? new Date(query.dataUpdatedAt).toISOString())}
                </span>
                <span aria-hidden>·</span>
                <span>تتحدث المؤشرات تلقائيًا كل 5 ثوانٍ أثناء فتح الشاشة</span>
              </p>
            </div>
          )
        }}
      </QueryState>
    </>
  )
}
