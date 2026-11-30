import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  AlertTriangle,
  Banknote,
  ClipboardCheck,
  GraduationCap,
  RefreshCw,
  School,
  UserRound,
  Wallet,
} from 'lucide-react'
import { useAuth } from '@/auth/AuthContext'
import { useBranchScope } from '@/auth/BranchContext'
import {
  fetchDashboardOverview,
  fetchHealth,
  type DashboardOverview,
} from '@/lib/api'
import { ROLE_LABELS_AR } from '@/types/auth'
import { Button } from '@/components/ui/button'
import { PageHeader } from '@/components/ui/page-header'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { cn } from '@/lib/utils'

function formatDay(isoDate: string) {
  const [, month, day] = isoDate.split('-')
  return `${day}/${month}`
}

function KpiCard({
  label,
  value,
  hint,
  icon: Icon,
  tone,
}: {
  label: string
  value: string | number
  hint?: string
  icon: typeof GraduationCap
  tone: string
}) {
  return (
    <Card className="overflow-hidden">
      <CardContent className="flex items-start gap-4 p-5 sm:p-6">
        <span
          className={cn(
            'flex size-11 shrink-0 items-center justify-center rounded-2xl',
            tone,
          )}
        >
          <Icon className="size-5" aria-hidden />
        </span>
        <div className="min-w-0">
          <p className="text-xs font-medium tracking-wide text-muted">{label}</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums tracking-tight" dir="ltr">
            {value}
          </p>
          {hint ? <p className="mt-1 text-xs leading-5 text-muted">{hint}</p> : null}
        </div>
      </CardContent>
    </Card>
  )
}

export function HomePage() {
  const { user, hasPermission } = useAuth()
  const { selectedBranchId } = useBranchScope()
  const [overview, setOverview] = useState<DashboardOverview | null>(null)
  const [dbStatus, setDbStatus] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  async function load() {
    setLoading(true)
    setError(null)
    try {
      const [{ overview: next }, health] = await Promise.all([
        fetchDashboardOverview(selectedBranchId),
        fetchHealth().catch(() => null),
      ])
      setOverview(next)
      setDbStatus(health?.db ?? null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل لوحة التحكم')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [selectedBranchId])

  const kpis = overview?.kpis
  const showFinance = Boolean(overview?.canViewFinance)
  const maxTrend = Math.max(
    1,
    ...(overview?.attendanceTrend.map(
      (row) => row.present + row.absent + row.late,
    ) ?? [1]),
  )

  return (
    <div className="space-y-6">
      <PageHeader
        title={`مرحباً${user ? `، ${user.name}` : ''}`}
        description={
          overview?.scope.branchName
            ? `ملخص تشغيل ${overview.scope.branchName}`
            : user
              ? `أنت مسجّل كـ ${ROLE_LABELS_AR[user.role]}.`
              : 'لوحة الإدارة'
        }
        actions={
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void load()}
            disabled={loading}
          >
            <RefreshCw
              className={loading ? 'size-4 animate-spin' : 'size-4'}
              aria-hidden
            />
            تحديث
          </Button>
        }
      />

      {error && (
        <p className="rounded-2xl bg-pastel-pink/80 px-4 py-3 text-sm">{error}</p>
      )}

      {loading && !overview && (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 4 }).map((_, index) => (
            <div
              key={index}
              className="h-28 animate-pulse rounded-3xl bg-white/70"
            />
          ))}
        </div>
      )}

      {overview && kpis && (
        <>
          {overview.alerts.length > 0 && (
            <div className="grid gap-2">
              {overview.alerts.map((alert) => (
                <Link
                  key={alert.message}
                  to={alert.href ?? '/'}
                  className={cn(
                    'flex items-center gap-3 rounded-2xl px-4 py-3 text-sm transition hover:-translate-y-px',
                    alert.type === 'danger' && 'bg-pastel-pink/80',
                    alert.type === 'warning' && 'bg-pastel-yellow/80',
                    alert.type === 'info' && 'bg-pastel-blue/70',
                  )}
                >
                  <AlertTriangle className="size-4 shrink-0" aria-hidden />
                  <span>{alert.message}</span>
                </Link>
              ))}
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <KpiCard
              label="الطلاب النشطون"
              value={kpis.activeStudents}
              icon={GraduationCap}
              tone="bg-pastel-blue/80"
            />
            <KpiCard
              label="الفصول النشطة"
              value={kpis.activeClasses}
              icon={School}
              tone="bg-pastel-yellow/80"
            />
            {hasPermission('teachers') && (
              <KpiCard
                label="المعلمون"
                value={kpis.activeTeachers}
                icon={UserRound}
                tone="bg-pastel-green/70"
              />
            )}
            <KpiCard
              label="حضور اليوم"
              value={`${kpis.todayRate}%`}
              hint={`${kpis.todayPresent + kpis.todayLate} حاضر · ${kpis.todayUnmarked} بدون تسجيل`}
              icon={ClipboardCheck}
              tone="bg-pastel-pink/70"
            />
          </div>

          {showFinance && (
            <div className="grid gap-4 sm:grid-cols-3">
              <KpiCard
                label="إيراد الشهر"
                value={kpis.monthRevenue.toLocaleString()}
                icon={Wallet}
                tone="bg-pastel-green/70"
              />
              <KpiCard
                label="صافي الشهر"
                value={kpis.monthNet.toLocaleString()}
                icon={Banknote}
                tone="bg-pastel-blue/80"
              />
              <KpiCard
                label="مستحقات"
                value={kpis.outstandingFees.toLocaleString()}
                hint={
                  kpis.overdueCount
                    ? `${kpis.overdueCount} فاتورة معلّقة`
                    : 'لا توجد متأخرات ظاهرة'
                }
                icon={AlertTriangle}
                tone="bg-pastel-yellow/80"
              />
            </div>
          )}

          <div className="grid gap-4 xl:grid-cols-[1.5fr_1fr]">
            {hasPermission('attendance') && (
              <Card>
                <CardHeader>
                  <CardTitle>الحضور خلال 7 أيام</CardTitle>
                  <CardDescription>
                    حاضر {kpis.todayPresent} · متأخر {kpis.todayLate} · غائب{' '}
                    {kpis.todayAbsent}
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="flex h-44 items-end gap-2">
                    {overview.attendanceTrend.map((row) => {
                      const total = row.present + row.absent + row.late
                      const height = Math.max(10, Math.round((total / maxTrend) * 100))
                      return (
                        <div
                          key={row.date}
                          className="flex min-w-0 flex-1 flex-col items-center gap-2"
                        >
                          <div
                            className="w-full rounded-t-2xl bg-linear-to-t from-primary/80 to-pastel-blue"
                            style={{ height: `${height}%` }}
                            title={`${row.present} حاضر`}
                          />
                          <span className="text-[11px] text-muted" dir="ltr">
                            {formatDay(row.date)}
                          </span>
                        </div>
                      )
                    })}
                  </div>
                </CardContent>
              </Card>
            )}

            <Card>
              <CardHeader>
                <CardTitle>آخر الطلاب</CardTitle>
                <CardDescription>أحدث التسجيلات ضمن نطاقك</CardDescription>
              </CardHeader>
              <CardContent className="space-y-2">
                {overview.recentStudents.length === 0 && (
                  <p className="text-sm text-muted">لا يوجد طلاب بعد.</p>
                )}
                {overview.recentStudents.map((student) =>
                  hasPermission('students') ? (
                    <Link
                      key={student.id}
                      to={`/students/${student.id}`}
                      className="flex items-center justify-between rounded-2xl bg-bg/80 px-3 py-2.5 text-sm transition hover:bg-pastel-yellow/50"
                    >
                      <span className="font-medium">{student.name}</span>
                      <span className="text-xs text-muted">
                        {student.className ?? 'بدون فصل'}
                      </span>
                    </Link>
                  ) : (
                    <div
                      key={student.id}
                      className="flex items-center justify-between rounded-2xl bg-bg/80 px-3 py-2.5 text-sm"
                    >
                      <span className="font-medium">{student.name}</span>
                      <span className="text-xs text-muted">
                        {student.className ?? 'بدون فصل'}
                      </span>
                    </div>
                  ),
                )}
                {hasPermission('students') && (
                  <Button asChild variant="outline" size="sm" className="mt-2">
                    <Link to="/students">كل الطلاب</Link>
                  </Button>
                )}
              </CardContent>
            </Card>
          </div>

          {dbStatus && dbStatus !== 'connected' && (
            <p className="text-xs text-muted">
              حالة قاعدة البيانات: {dbStatus}
            </p>
          )}
        </>
      )}
    </div>
  )
}
