import { useEffect, useState } from 'react'
import { useAuth } from '@/auth/AuthContext'
import { useBranchScope } from '@/auth/BranchContext'
import {
  downloadReport,
  fetchAttendanceReport,
  fetchFinancialReport,
  fetchStudentReportList,
  listClasses,
  type AttendanceReportRow,
  type FinanceSummary,
  type StudentReportRow,
} from '@/lib/api'
import type { ClassRoom } from '@/types/nursery'
import { ATTENDANCE_STATUS_LABELS_AR } from '@/types/nursery'
import { StudentReportShare } from '@/components/reports/StudentReportShare'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { StatusBadge } from '@/components/ui/badge'
import {
  Table,
  TableBody,
  TableCell,
  TableEmpty,
  TableHead,
  TableHeader,
  TableMeta,
  TableRow,
} from '@/components/ui/table'

type Tab = 'students' | 'attendance' | 'financial'
const date = (value: Date) => value.toISOString().slice(0, 10)

const STUDENT_STATUS_LABELS: Record<string, string> = {
  active: 'نشط',
  inactive: 'غير نشط',
  withdrawn: 'منسحب',
}

export function ReportsPage() {
  const { hasPermission } = useAuth()
  const { selectedBranchId } = useBranchScope()
  const [tab, setTab] = useState<Tab>(
    hasPermission('finance') && !hasPermission('students')
      ? 'financial'
      : 'students',
  )
  const [filters, setFilters] = useState({
    classId: '',
    dateFrom: date(new Date(new Date().getFullYear(), new Date().getMonth(), 1)),
    dateTo: date(new Date()),
  })
  const [classes, setClasses] = useState<ClassRoom[]>([])
  const [students, setStudents] = useState<StudentReportRow[]>([])
  const [attendance, setAttendance] = useState<AttendanceReportRow[]>([])
  const [attendanceSummary, setAttendanceSummary] = useState({
    present: 0,
    absent: 0,
    late: 0,
    total: 0,
    rate: 0,
  })
  const [financial, setFinancial] = useState<FinanceSummary | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const apiFilters = {
    branchId: selectedBranchId,
    classId: filters.classId || null,
    dateFrom: filters.dateFrom,
    dateTo: filters.dateTo,
  }

  useEffect(() => {
    void listClasses(selectedBranchId)
      .then(setClasses)
      .catch(() => setClasses([]))
  }, [selectedBranchId])

  useEffect(() => {
    void load()
  }, [tab, selectedBranchId])

  async function load() {
    setLoading(true)
    setError('')
    try {
      if (tab === 'students') {
        const report = await fetchStudentReportList(apiFilters)
        setStudents(report.rows)
      } else if (tab === 'attendance') {
        const report = await fetchAttendanceReport(apiFilters)
        setAttendance(report.rows)
        setAttendanceSummary(report.summary)
      } else {
        setFinancial((await fetchFinancialReport(apiFilters)).summary)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل التقرير')
    } finally {
      setLoading(false)
    }
  }

  async function exportFile(format: 'xlsx' | 'pdf') {
    try {
      await downloadReport(tab, format, apiFilters)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر التصدير')
    }
  }

  const tabs = [
    ['students', 'تقرير الطلاب'] as const,
    ['attendance', 'تقرير الحضور'] as const,
    ...(hasPermission('finance')
      ? ([['financial', 'التقرير المالي']] as const)
      : []),
  ]

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[1.75rem] font-semibold tracking-tight sm:text-[2rem]">التقارير</h1>
          <p className="mt-2 text-muted">
            اعرض بيانات الفرع المحدد وصدّرها إلى Excel أو PDF.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => void exportFile('xlsx')}>
            Excel
          </Button>
          <Button variant="outline" onClick={() => void exportFile('pdf')}>
            PDF
          </Button>
          <Button onClick={() => window.print()}>طباعة</Button>
        </div>
      </div>

      <div className="inline-flex flex-wrap gap-1 rounded-2xl bg-white/80 p-1 shadow-sm">
        {tabs.map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`rounded-xl px-4 py-2 text-sm font-medium transition ${
              tab === key
                ? 'bg-navy text-white shadow-sm'
                : 'text-muted hover:text-navy'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <Card>
        <CardContent className="grid gap-3 pt-6 sm:grid-cols-2 lg:grid-cols-4">
          <Input
            type="date"
            dir="ltr"
            value={filters.dateFrom}
            onChange={(e) =>
              setFilters((f) => ({ ...f, dateFrom: e.target.value }))
            }
          />
          <Input
            type="date"
            dir="ltr"
            value={filters.dateTo}
            onChange={(e) =>
              setFilters((f) => ({ ...f, dateTo: e.target.value }))
            }
          />
          {tab !== 'financial' && (
            <select
              className="fk-select"
              value={filters.classId}
              onChange={(e) =>
                setFilters((f) => ({ ...f, classId: e.target.value }))
              }
            >
              <option value="">كل الفصول</option>
              {classes.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          )}
          <Button variant="secondary" onClick={() => void load()}>
            تحديث التقرير
          </Button>
        </CardContent>
      </Card>

      {error && (
        <p className="rounded-xl bg-pastel-pink/70 px-4 py-3 text-sm">{error}</p>
      )}
      {loading && <p className="text-sm text-muted">جارٍ تحميل التقرير…</p>}

      {tab === 'financial' && financial && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {(
            [
              ['إجمالي الواردات', financial.revenue, 'bg-pastel-green/60'],
              ['واردات الكانتين', financial.canteenRevenue ?? 0, 'bg-pastel-yellow/70'],
              ['المصروفات', financial.expenses, 'bg-pastel-pink/60'],
              ['المرتبات', financial.payroll, 'bg-pastel-yellow/50'],
              ['الصافي', financial.net, 'bg-pastel-blue/60'],
            ] as const
          ).map(([label, value, color]) => (
            <div key={label} className={`rounded-xl p-4 ${color}`}>
              <p className="text-sm text-muted">{label}</p>
              <p className="text-2xl font-semibold" dir="ltr">
                {Number(value).toLocaleString()}
              </p>
            </div>
          ))}
        </div>
      )}

      {tab === 'students' && (
        <Card>
          <CardHeader>
            <CardTitle>نتائج الطلاب ({students.length})</CardTitle>
          </CardHeader>
          <CardContent>
            <Table minWidth="920px">
              <TableHeader>
                <TableRow>
                  <TableHead>الطالب</TableHead>
                  <TableHead>الفصل</TableHead>
                  <TableHead>ولي الأمر</TableHead>
                  <TableHead>الهاتف</TableHead>
                  <TableHead>الحالة</TableHead>
                  <TableHead>مشاركة</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {students.length === 0 ? (
                  <TableEmpty colSpan={6} />
                ) : (
                  students.map((item) => (
                    <TableRow key={item.id}>
                      <TableCell>
                        <TableMeta primary={item.name} />
                      </TableCell>
                      <TableCell>{item.className || '—'}</TableCell>
                      <TableCell>{item.guardian}</TableCell>
                      <TableCell dir="ltr" className="text-muted">
                        {item.phone}
                      </TableCell>
                      <TableCell>
                        <StatusBadge
                          status={item.status}
                          label={
                            STUDENT_STATUS_LABELS[item.status] ?? item.status
                          }
                        />
                      </TableCell>
                      <TableCell>
                        <StudentReportShare studentId={item.id} compact />
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {tab === 'attendance' && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            {(
              [
                ['حاضر', attendanceSummary.present],
                ['متأخر', attendanceSummary.late],
                ['غائب', attendanceSummary.absent],
                ['السجلات', attendanceSummary.total],
                ['النسبة', `${attendanceSummary.rate}%`],
              ] as const
            ).map(([label, value]) => (
              <div key={label} className="rounded-xl bg-pastel-yellow/50 p-3">
                <p className="text-xs text-muted">{label}</p>
                <p className="text-xl font-semibold">{value}</p>
              </div>
            ))}
          </div>
          <Card>
            <CardHeader>
              <CardTitle>سجل الحضور ({attendance.length})</CardTitle>
            </CardHeader>
            <CardContent>
              <Table minWidth="720px">
                <TableHeader>
                  <TableRow>
                    <TableHead>التاريخ</TableHead>
                    <TableHead>الشخص</TableHead>
                    <TableHead>الفصل</TableHead>
                    <TableHead>الحالة</TableHead>
                    <TableHead>ملاحظة</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {attendance.length === 0 ? (
                    <TableEmpty colSpan={5} />
                  ) : (
                    attendance.map((item, index) => (
                      <TableRow key={`${item.date}-${item.person}-${index}`}>
                        <TableCell dir="ltr">{item.date}</TableCell>
                        <TableCell>
                          <TableMeta primary={item.person} />
                        </TableCell>
                        <TableCell>{item.className || '—'}</TableCell>
                        <TableCell>
                          <StatusBadge
                            status={item.status}
                            label={
                              ATTENDANCE_STATUS_LABELS_AR[
                                item.status as keyof typeof ATTENDANCE_STATUS_LABELS_AR
                              ] ?? item.status
                            }
                          />
                        </TableCell>
                        <TableCell className="text-muted">
                          {item.note || '—'}
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  )
}
