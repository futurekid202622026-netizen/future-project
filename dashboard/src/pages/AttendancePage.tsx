import { useEffect, useMemo, useRef, useState } from 'react'
import { useAuth } from '@/auth/AuthContext'
import { useBranchScope } from '@/auth/BranchContext'
import {
  exportAttendanceExcel,
  fetchAttendanceRoster,
  fetchAttendanceSummary,
  importAttendanceExcel,
  listAttendance,
  listClasses,
  markAttendanceBatch,
} from '@/lib/api'
import type {
  AttendanceRecord,
  AttendanceRosterItem,
  AttendanceStatus,
  AttendanceSummary,
  ClassRoom,
} from '@/types/nursery'
import { ATTENDANCE_STATUS_LABELS_AR } from '@/types/nursery'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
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
  TableMeta,
  TableRow,
} from '@/components/ui/table'
import { cn } from '@/lib/utils'

type Tab = 'mark' | 'history' | 'summary'

type DraftRow = {
  studentId: string
  studentName: string
  status: AttendanceStatus
  note: string
}

function todayInput() {
  return new Date().toISOString().slice(0, 10)
}

function currentMonth() {
  return new Date().toISOString().slice(0, 7)
}

function SummaryCards({ summary }: { summary: AttendanceSummary }) {
  return (
    <div className="grid gap-3 sm:grid-cols-4">
      <div className="rounded-xl bg-pastel-green/60 px-4 py-3">
        <p className="text-xs text-muted">حاضر</p>
        <p className="text-xl font-semibold">{summary.present}</p>
      </div>
      <div className="rounded-xl bg-pastel-pink/60 px-4 py-3">
        <p className="text-xs text-muted">غائب</p>
        <p className="text-xl font-semibold">{summary.absent}</p>
      </div>
      <div className="rounded-xl bg-pastel-yellow/70 px-4 py-3">
        <p className="text-xs text-muted">متأخر</p>
        <p className="text-xl font-semibold">{summary.late}</p>
      </div>
      <div className="rounded-xl bg-pastel-blue/60 px-4 py-3">
        <p className="text-xs text-muted">نسبة الحضور</p>
        <p className="text-xl font-semibold" dir="ltr">
          {summary.rate}%
        </p>
      </div>
    </div>
  )
}

export function AttendancePage() {
  const { hasRole } = useAuth()
  const { selectedBranchId } = useBranchScope()
  const [tab, setTab] = useState<Tab>('mark')
  const [classes, setClasses] = useState<ClassRoom[]>([])
  const [classId, setClassId] = useState('')
  const [date, setDate] = useState(todayInput())
  const [drafts, setDrafts] = useState<DraftRow[]>([])
  const [history, setHistory] = useState<AttendanceRecord[]>([])
  const [month, setMonth] = useState(currentMonth())
  const [summary, setSummary] = useState<{
    summary: AttendanceSummary
    byPerson?: Array<{ id: string; name: string; summary: AttendanceSummary }>
  } | null>(null)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [importing, setImporting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const selectedClass = useMemo(
    () => classes.find((c) => c.id === classId) ?? null,
    [classes, classId],
  )

  useEffect(() => {
    void listClasses(selectedBranchId)
      .then((list) => {
        const active = list.filter((c) => c.status === 'active')
        setClasses(active)
        setClassId((prev) =>
          prev && active.some((c) => c.id === prev)
            ? prev
            : (active[0]?.id ?? ''),
        )
      })
      .catch(() => setClasses([]))
  }, [selectedBranchId])

  async function loadRoster() {
    if (!classId) return
    setLoading(true)
    setError(null)
    setMessage(null)
    try {
      const data = await fetchAttendanceRoster(classId, date)
      setDrafts(
        data.roster.map((row: AttendanceRosterItem) => ({
          studentId: row.studentId,
          studentName: row.studentName,
          status: row.attendance?.status ?? 'present',
          note: row.attendance?.note ?? '',
        })),
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل كشف الحضور')
      setDrafts([])
    } finally {
      setLoading(false)
    }
  }

  async function loadHistory() {
    setLoading(true)
    setError(null)
    try {
      const rows = await listAttendance({
        branchId: selectedBranchId,
        classId: classId || null,
        dateFrom: date,
        dateTo: date,
        personType: 'student',
      })
      setHistory(rows)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل السجل')
      setHistory([])
    } finally {
      setLoading(false)
    }
  }

  async function loadSummary() {
    if (!classId && !selectedBranchId && !hasRole('super_admin')) {
      setError('اختر فصلاً أو فرعاً للملخص')
      return
    }
    setLoading(true)
    setError(null)
    try {
      const data = await fetchAttendanceSummary({
        month,
        classId: classId || null,
        branchId: !classId ? selectedBranchId : null,
      })
      setSummary({ summary: data.summary, byPerson: data.byPerson })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل الملخص')
      setSummary(null)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (tab === 'mark') void loadRoster()
    if (tab === 'history') void loadHistory()
    if (tab === 'summary') void loadSummary()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, classId, date, month, selectedBranchId])

  function setAll(status: AttendanceStatus) {
    setDrafts((rows) => rows.map((r) => ({ ...r, status })))
  }

  function updateRow(
    studentId: string,
    patch: Partial<Pick<DraftRow, 'status' | 'note'>>,
  ) {
    setDrafts((rows) =>
      rows.map((r) => (r.studentId === studentId ? { ...r, ...patch } : r)),
    )
  }

  async function onSave() {
    if (!classId || drafts.length === 0) return
    setSaving(true)
    setError(null)
    setMessage(null)
    try {
      await markAttendanceBatch({
        date,
        classId,
        records: drafts.map((r) => ({
          studentId: r.studentId,
          status: r.status,
          note: r.note,
        })),
      })
      setMessage('تم حفظ الحضور بنجاح')
      await loadRoster()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر الحفظ')
    } finally {
      setSaving(false)
    }
  }

  async function onExport(template = false) {
    if (template && !classId) {
      setError('اختر فصلاً أولاً لتحميل قالب الاستيراد')
      return
    }
    setExporting(true)
    setError(null)
    setMessage(null)
    try {
      await exportAttendanceExcel({
        branchId: selectedBranchId,
        classId: classId || null,
        ...(tab === 'summary' ? { month } : { date }),
        template,
      })
      setMessage(
        template
          ? 'تم تنزيل قالب الاستيراد. املأ عمود الحالة ثم ارفع الملف.'
          : 'تم تنزيل ملف Excel',
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر التصدير')
    } finally {
      setExporting(false)
    }
  }

  async function onImportFile(file: File) {
    setImporting(true)
    setError(null)
    setMessage(null)
    try {
      const result = await importAttendanceExcel(file, {
        classId: classId || null,
      })
      const extra =
        result.errors.length > 0
          ? ` — ${result.errors.slice(0, 5).join('؛ ')}`
          : ''
      setMessage(
        `تم استيراد ${result.imported} سجل` +
          (result.skipped ? ` وتخطي ${result.skipped}` : '') +
          extra,
      )
      if (tab === 'mark') await loadRoster()
      if (tab === 'history') await loadHistory()
      if (tab === 'summary') await loadSummary()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر الاستيراد')
    } finally {
      setImporting(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  const tabs: Array<{ id: Tab; label: string }> = [
    { id: 'mark', label: 'تسجيل اليوم' },
    { id: 'history', label: 'السجل' },
    { id: 'summary', label: 'ملخص شهري' },
  ]

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-[1.75rem] font-semibold tracking-tight sm:text-[2rem]">الحضور والغياب</h1>
        <p className="mt-2 text-muted">
          تسجيل يومي للفصل، مع تصدير واستيراد Excel والسجل الشهري.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={cn(
              'rounded-full px-4 py-2 text-sm font-medium transition-colors',
              tab === t.id
                ? 'bg-pastel-blue text-navy'
                : 'bg-surface text-muted hover:bg-pastel-yellow/50',
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      <Card>
        <CardHeader>
          <CardTitle>التصفية</CardTitle>
          <CardDescription>
            {selectedClass
              ? `الفصل الحالي: ${selectedClass.name}. حمّل القالب، املأ الحالة (حاضر / غائب / متأخر)، ثم استورد الملف.`
              : 'اختر فصلاً لتحميل قالب الاستيراد بأسماء الطلاب.'}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <label className="text-xs text-muted" htmlFor="att-class">
              الفصل
            </label>
            <select
              id="att-class"
              className="fk-select min-w-[180px]"
              value={classId}
              onChange={(e) => setClassId(e.target.value)}
            >
              <option value="">— اختر فصلاً —</option>
              {classes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {c.branchName ? ` (${c.branchName})` : ''}
                </option>
              ))}
            </select>
          </div>
          {tab !== 'summary' ? (
            <div className="space-y-1">
              <label className="text-xs text-muted" htmlFor="att-date">
                التاريخ
              </label>
              <Input
                id="att-date"
                type="date"
                dir="ltr"
                className="w-auto"
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </div>
          ) : (
            <div className="space-y-1">
              <label className="text-xs text-muted" htmlFor="att-month">
                الشهر
              </label>
              <Input
                id="att-month"
                type="month"
                dir="ltr"
                className="w-auto"
                value={month}
                onChange={(e) => setMonth(e.target.value)}
              />
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => void onExport(true)}
              disabled={exporting}
            >
              {exporting ? 'جارٍ التحميل…' : 'تحميل القالب'}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => void onExport(false)}
              disabled={exporting}
            >
              تصدير السجل
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={() => fileInputRef.current?.click()}
              disabled={importing}
            >
              {importing ? 'جارٍ الاستيراد…' : 'استيراد Excel'}
            </Button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0]
                if (file) void onImportFile(file)
              }}
            />
          </div>
        </CardContent>
      </Card>

      {error && (
        <p className="rounded-xl bg-pastel-pink/70 px-4 py-3 text-sm">{error}</p>
      )}
      {message && (
        <p className="rounded-xl bg-pastel-green/70 px-4 py-3 text-sm">
          {message}
        </p>
      )}

      {tab === 'mark' && (
        <Card>
          <CardHeader className="gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle>كشف الحضور</CardTitle>
              <CardDescription>
                علّم الحالة لكل طالب ثم احفظ. سبب الغياب في خانة الملاحظة.
              </CardDescription>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setAll('present')}
              >
                الكل حاضر
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setAll('absent')}
              >
                الكل غائب
              </Button>
              <Button
                type="button"
                onClick={() => void onSave()}
                disabled={saving || !classId || drafts.length === 0}
              >
                {saving ? 'جارٍ الحفظ…' : 'حفظ الحضور'}
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            {loading && <p className="text-sm text-muted">جارٍ التحميل…</p>}
            {!loading && !classId && (
              <p className="text-sm text-muted">اختر فصلاً أولاً.</p>
            )}
            {!loading && classId && drafts.length === 0 && (
              <p className="text-sm text-muted">
                لا يوجد طلاب نشطون في هذا الفصل.
              </p>
            )}
            {!loading && drafts.length > 0 && (
              <Table minWidth="680px">
                <TableHeader>
                  <TableRow>
                    <TableHead>الطالب</TableHead>
                    <TableHead>الحالة</TableHead>
                    <TableHead>ملاحظة / سبب الغياب</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {drafts.map((row) => (
                    <TableRow key={row.studentId}>
                      <TableCell>
                        <TableMeta primary={row.studentName} />
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap gap-1">
                          {(
                            Object.keys(
                              ATTENDANCE_STATUS_LABELS_AR,
                            ) as AttendanceStatus[]
                          ).map((status) => (
                            <button
                              key={status}
                              type="button"
                              onClick={() =>
                                updateRow(row.studentId, { status })
                              }
                              className={cn(
                                'rounded-full px-3 py-1 text-xs font-medium transition-colors',
                                row.status === status
                                  ? status === 'present'
                                    ? 'bg-pastel-green'
                                    : status === 'absent'
                                      ? 'bg-pastel-pink'
                                      : 'bg-pastel-yellow'
                                  : 'border border-navy/10 text-muted hover:bg-navy/5',
                              )}
                            >
                              {ATTENDANCE_STATUS_LABELS_AR[status]}
                            </button>
                          ))}
                        </div>
                      </TableCell>
                      <TableCell>
                        <Input
                          value={row.note}
                          placeholder={
                            row.status === 'absent' ? 'سبب الغياب' : 'ملاحظة'
                          }
                          onChange={(e) =>
                            updateRow(row.studentId, {
                              note: e.target.value,
                            })
                          }
                        />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      )}

      {tab === 'history' && (
        <Card>
          <CardHeader>
            <CardTitle>سجل الحضور</CardTitle>
            <CardDescription>سجلات اليوم المحدد للفصل/الفرع</CardDescription>
          </CardHeader>
          <CardContent>
            {loading && <p className="text-sm text-muted">جارٍ التحميل…</p>}
            {!loading && history.length === 0 && (
              <p className="text-sm text-muted">لا توجد سجلات.</p>
            )}
            {!loading && history.length > 0 && (
              <Table minWidth="680px">
                <TableHeader>
                  <TableRow>
                    <TableHead>الاسم</TableHead>
                    <TableHead>الفصل</TableHead>
                    <TableHead>الحالة</TableHead>
                    <TableHead>الحضور</TableHead>
                    <TableHead>ملاحظة</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {history.map((row) => (
                    <TableRow key={row.id}>
                      <TableCell>
                        <TableMeta primary={row.personName ?? '—'} />
                      </TableCell>
                      <TableCell>{row.className ?? '—'}</TableCell>
                      <TableCell>
                        <StatusBadge
                          status={row.status}
                          label={ATTENDANCE_STATUS_LABELS_AR[row.status]}
                        />
                      </TableCell>
                      <TableCell dir="ltr">
                        {row.checkIn
                          ? new Date(row.checkIn).toLocaleTimeString('ar-SA', {
                              hour: '2-digit',
                              minute: '2-digit',
                            })
                          : '—'}
                      </TableCell>
                      <TableCell className="text-muted">
                        {row.note || '—'}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      )}

      {tab === 'summary' && (
        <Card>
          <CardHeader>
            <CardTitle>ملخص شهري</CardTitle>
            <CardDescription>
              نسبة الحضور للفصل أو الفرع خلال الشهر
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {loading && <p className="text-sm text-muted">جارٍ التحميل…</p>}
            {!loading && summary && (
              <>
                <SummaryCards summary={summary.summary} />
                {summary.byPerson && summary.byPerson.length > 0 && (
                  <Table minWidth="560px">
                    <TableHeader>
                      <TableRow>
                        <TableHead>الطالب</TableHead>
                        <TableHead>حاضر</TableHead>
                        <TableHead>غائب</TableHead>
                        <TableHead>متأخر</TableHead>
                        <TableHead>النسبة</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {summary.byPerson.map((p) => (
                        <TableRow key={p.id}>
                          <TableCell>
                            <TableMeta primary={p.name} />
                          </TableCell>
                          <TableCell>{p.summary.present}</TableCell>
                          <TableCell>{p.summary.absent}</TableCell>
                          <TableCell>{p.summary.late}</TableCell>
                          <TableCell dir="ltr" className="font-semibold">
                            {p.summary.rate}%
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </>
            )}
            {!loading && !summary && (
              <p className="text-sm text-muted">لا توجد بيانات للملخص.</p>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  )
}
