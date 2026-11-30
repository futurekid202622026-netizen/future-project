import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { fetchStudentReport } from '@/lib/api'
import { StudentReportShare } from '@/components/reports/StudentReportShare'
import type { StudentReport } from '@/types/nursery'
import {
  ATTENDANCE_STATUS_LABELS_AR,
  BEHAVIOR_TYPE_LABELS_AR,
  STUDENT_STATUS_LABELS_AR,
} from '@/types/nursery'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { StatusBadge } from '@/components/ui/badge'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'

export function StudentReportPage() {
  const { id } = useParams<{ id: string }>()
  const [report, setReport] = useState<StudentReport | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!id) return
    setLoading(true)
    void fetchStudentReport(id)
      .then(setReport)
      .catch((err) =>
        setError(err instanceof Error ? err.message : 'تعذر تحميل التقرير'),
      )
      .finally(() => setLoading(false))
  }, [id])

  if (loading) return <p className="text-muted">جارٍ إعداد التقرير…</p>
  if (!report) {
    return (
      <div className="space-y-3">
        <p className="text-muted">{error ?? 'غير متاح'}</p>
        <Button asChild variant="outline">
          <Link to="/students">العودة</Link>
        </Button>
      </div>
    )
  }

  const { student, attendance, evaluations, behaviors } = report

  return (
    <div className="space-y-6 print:space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3 print:hidden">
        <div>
          <p className="text-sm text-muted">
            <Link to="/students" className="hover:underline">
              الطلاب
            </Link>{' '}
            /{' '}
            <Link to={`/students/${student.id}`} className="hover:underline">
              {student.name}
            </Link>{' '}
            / التقرير
          </p>
          <h1 className="mt-1 text-[1.75rem] font-semibold tracking-tight sm:text-[2rem]">تقرير الطالب الموحّد</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline">
            <Link to={`/students/${student.id}/development`}>التقييم والسلوك</Link>
          </Button>
          <Button type="button" onClick={() => window.print()}>
            طباعة / PDF
          </Button>
        </div>
      </div>

      <StudentReportShare report={report} />

      <div className="hidden print:block">
        <h1 className="text-2xl font-semibold">تقرير الطالب — {student.name}</h1>
        <p className="text-sm text-muted">
          Future Kid Academy · {new Date(report.generatedAt).toLocaleString('ar-SA')}
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{student.name}</CardTitle>
          <CardDescription>
            {student.branchName ?? '—'} · {student.className ?? 'بدون فصل'} ·{' '}
            {STUDENT_STATUS_LABELS_AR[student.status]}
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-2 text-sm sm:grid-cols-2">
          <p>
            <span className="text-muted">تاريخ الميلاد: </span>
            <span dir="ltr">{student.dob.slice(0, 10)}</span>
          </p>
          <p>
            <span className="text-muted">العنوان: </span>
            {student.address || '—'}
          </p>
          <p>
            <span className="text-muted">ولي الأمر: </span>
            {student.guardianName} ({student.guardianPhone})
          </p>
          <p>
            <span className="text-muted">التسجيل: </span>
            <span dir="ltr">{student.enrollmentDate.slice(0, 10)}</span>
          </p>
          <p className="sm:col-span-2">
            <span className="text-muted">طبياً: </span>
            {student.medicalNotes ||
              [student.health?.diseases, student.health?.allergies, student.health?.otherNotes]
                .filter(Boolean)
                .join(' · ') ||
              '—'}
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>الحضور ({attendance.currentMonth})</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-4">
            <div className="rounded-xl bg-pastel-green/60 px-4 py-3">
              <p className="text-xs text-muted">حاضر</p>
              <p className="text-xl font-semibold">{attendance.summary.present}</p>
            </div>
            <div className="rounded-xl bg-pastel-pink/60 px-4 py-3">
              <p className="text-xs text-muted">غائب</p>
              <p className="text-xl font-semibold">{attendance.summary.absent}</p>
            </div>
            <div className="rounded-xl bg-pastel-yellow/70 px-4 py-3">
              <p className="text-xs text-muted">متأخر</p>
              <p className="text-xl font-semibold">{attendance.summary.late}</p>
            </div>
            <div className="rounded-xl bg-pastel-blue/60 px-4 py-3">
              <p className="text-xs text-muted">النسبة</p>
              <p className="text-xl font-semibold" dir="ltr">
                {attendance.summary.rate}%
              </p>
            </div>
          </div>
          {attendance.recent.length > 0 && (
            <Table minWidth="420px">
              <TableHeader>
                <TableRow>
                  <TableHead>التاريخ</TableHead>
                  <TableHead>الحالة</TableHead>
                  <TableHead>ملاحظة</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {attendance.recent.slice(0, 15).map((a) => (
                  <TableRow key={a.id}>
                    <TableCell dir="ltr">{a.date.slice(0, 10)}</TableCell>
                    <TableCell>
                      <StatusBadge
                        status={a.status}
                        label={ATTENDANCE_STATUS_LABELS_AR[a.status]}
                      />
                    </TableCell>
                    <TableCell className="text-muted">{a.note || '—'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>سجل التقييمات</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {evaluations.length === 0 && (
            <p className="text-sm text-muted">لا توجد تقييمات.</p>
          )}
          {evaluations.map((ev) => (
            <div key={ev.id} className="rounded-xl border border-navy/10 p-4">
              <p className="font-medium">
                {ev.period} · متوسط {ev.averageScore}/5
              </p>
              <ul className="mt-2 space-y-1 text-sm">
                {ev.criteria.map((c) => (
                  <li key={c.name} className="flex justify-between gap-2">
                    <span>{c.name}</span>
                    <span dir="ltr">{c.score}</span>
                  </li>
                ))}
              </ul>
              {ev.overallNote && (
                <p className="mt-2 text-sm text-muted">{ev.overallNote}</p>
              )}
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>سجل السلوكيات</CardTitle>
          <CardDescription>
            إيجابي: {behaviors.positiveCount} · سلبي: {behaviors.negativeCount}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {behaviors.items.length === 0 && (
            <p className="text-sm text-muted">لا توجد سجلات.</p>
          )}
          {behaviors.items.map((b) => (
            <div key={b.id} className="rounded-xl border border-navy/10 p-3 text-sm">
              <p className="font-medium">
                {BEHAVIOR_TYPE_LABELS_AR[b.type]}{' '}
                <span className="text-muted font-normal" dir="ltr">
                  · {b.date.slice(0, 10)}
                </span>
              </p>
              <p className="mt-1">{b.description}</p>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  )
}
