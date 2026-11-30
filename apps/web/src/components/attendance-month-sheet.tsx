'use client'

import {
  attendanceSheetParamsSchema,
  type AttendanceMonthSheet,
  type AttendanceStatus,
} from '@fk/shared'
import { Alert, Button, Card, EmptyState, Field, Input } from '@fk/ui'
import { useQuery } from '@tanstack/react-query'
import { CalendarDays, Download, FileSpreadsheet, Printer, RefreshCw, FileText } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { QueryState } from '@/components/query-state'
import { api, request } from '@/lib/api'
import { errorMessage } from '@/lib/errors'
import { ATTENDANCE_LABELS, formatDateTime, formatMonth } from '@/lib/format'
import { can, useMe, type Me } from '@/lib/session'

type SheetAction = 'print' | 'open-pdf' | 'pdf' | 'xlsx'

export function attendanceMonthSheetActorScope(me: Me) {
  return JSON.stringify([
    me.id,
    me.role,
    me.customRoleId,
    me.scopeMode,
    me.permissions,
    me.branchIds,
    me.classIds,
  ])
}

const LETTERS: Record<AttendanceStatus, string> = { present: 'ح', absent: 'غ', late: 'م' }
const CELL_STYLES: Record<AttendanceStatus, string> = {
  present: 'bg-success/12 text-success-fg',
  absent: 'bg-danger/12 text-danger-fg',
  late: 'bg-warning/15 text-warning-fg',
}

const PRINT_STYLES = `
@page { size: A4 landscape; margin: 9mm; }
@media print {
  html:has([data-fk-month-sheet]), body:has([data-fk-month-sheet]) { background: white !important; min-height: 0 !important; height: auto !important; }
  body:has([data-fk-month-sheet]) *:not(:has([data-fk-month-sheet])):not([data-fk-month-sheet]):not([data-fk-month-sheet] *) { display: none !important; }
  body:has([data-fk-month-sheet]) *:has([data-fk-month-sheet]) { display: block !important; position: static !important; width: auto !important; max-width: none !important; min-height: 0 !important; height: auto !important; margin: 0 !important; padding: 0 !important; border: 0 !important; background: white !important; overflow: visible !important; }
  [data-fk-month-sheet] { width: 100% !important; padding: 0 !important; margin: 0 !important; border: 0 !important; border-radius: 0 !important; box-shadow: none !important; background: white !important; color: #16233f !important; font-size: 9pt; print-color-adjust: exact; -webkit-print-color-adjust: exact; }
  [data-fk-month-sheet] * { color: #16233f !important; background: transparent !important; border-color: #cbd5e1 !important; box-shadow: none !important; }
  [data-fk-month-sheet] table { width: 100% !important; min-width: 0 !important; table-layout: fixed; font-size: 7pt; }
  [data-fk-month-sheet] thead { display: table-header-group; }
  [data-fk-month-sheet] tfoot { display: table-row-group; }
  [data-fk-month-sheet] tr { break-inside: avoid; page-break-inside: avoid; }
  [data-fk-month-sheet] th, [data-fk-month-sheet] td { position: static !important; padding: 3pt 1pt !important; border: 0.5pt solid #cbd5e1 !important; }
  [data-fk-month-sheet] th:first-child { width: 41mm !important; white-space: normal !important; overflow-wrap: anywhere; }
  [data-fk-month-sheet] [data-status] { background: #f8fafc !important; font-weight: bold; }
  [data-fk-month-sheet] [data-sheet-scroll] { overflow: visible !important; }
  [data-fk-month-sheet] [data-sheet-hint] { display: none !important; }
}
`

export function AttendanceMonthSheetView({
  classId,
  month,
  onMonthChange,
}: {
  classId: string
  month: string
  onMonthChange: (month: string) => void
}) {
  const me = useMe()
  const allowed = can(me, 'attendance') && (me.role !== 'custom_staff' || can(me, 'reports'))
  const canExport = allowed && (me.role !== 'custom_staff' || can(me, 'attendance.export'))
  const valid =
    attendanceSheetParamsSchema.safeParse({ classId, month }).success && !month.startsWith('0000-')
  const actorScope = attendanceMonthSheetActorScope(me)
  const query = useQuery({
    queryKey: ['attendance-month-sheet', actorScope, classId, month],
    queryFn: ({ signal }) =>
      api<AttendanceMonthSheet>(`/reports/attendance-sheet/${classId}/${month}`, { signal }),
    enabled: allowed && valid,
    staleTime: 0,
    refetchOnWindowFocus: true,
  })
  const mounted = useRef(false)
  const activeAction = useRef<AbortController | null>(null)
  const pendingViewer = useRef<Window | null>(null)
  const [action, setAction] = useState<SheetAction | null>(null)
  const ready = query.isSuccess && !query.isError && !query.isPaused && !query.isFetching

  // A changed actor/scope/month remounts this view. Cancel protected work before
  // an old response can print, download or populate its pending PDF window.
  useLayoutEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      activeAction.current?.abort()
      activeAction.current = null
      pendingViewer.current?.close()
      pendingViewer.current = null
    }
  }, [])

  const startAction = (next: SheetAction) => {
    if (!mounted.current || !canExport || !ready || activeAction.current) return null
    const controller = new AbortController()
    activeAction.current = controller
    setAction(next)
    return controller
  }

  const isCurrent = (controller: AbortController) =>
    mounted.current && activeAction.current === controller && !controller.signal.aborted

  const finishAction = (controller: AbortController) => {
    if (!isCurrent(controller)) return
    activeAction.current = null
    setAction(null)
  }

  const exportSheet = async (format: 'pdf' | 'xlsx') => {
    const controller = startAction(format)
    if (!controller) return
    try {
      const response = await request(`/reports/attendance-sheet/${classId}/${month}.${format}`, {
        signal: controller.signal,
      })
      const blob = await response.blob()
      if (!isCurrent(controller)) return
      const disposition = response.headers.get('content-disposition') ?? ''
      const name = /filename="([^"]+)"/.exec(disposition)?.[1] ?? `attendance-${month}.${format}`
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = name
      document.body.append(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000)
    } catch (err) {
      if (!isCurrent(controller)) return
      toast.error(errorMessage(err))
      // An authorization failure must also hide any previously cached register.
      await query.refetch()
    } finally {
      finishAction(controller)
    }
  }

  const openPdf = async () => {
    const controller = startAction('open-pdf')
    if (!controller) return
    // Open synchronously inside the click, before the protected request, so
    // mobile browsers permit the viewer. The API token never enters its URL.
    const viewer = window.open('about:blank', '_blank')
    if (!viewer) {
      toast.error('اسمح بفتح نافذة جديدة لعرض PDF، أو استخدم تنزيل PDF.')
      finishAction(controller)
      return
    }
    pendingViewer.current = viewer
    viewer.opener = null
    viewer.document.title = 'كشف الحضور الشهري'
    viewer.document.body.textContent = 'جارٍ إعداد كشف PDF…'
    try {
      const response = await request(`/reports/attendance-sheet/${classId}/${month}.pdf`, {
        signal: controller.signal,
      })
      const blob = await response.blob()
      if (!isCurrent(controller)) {
        viewer.close()
        return
      }
      const url = URL.createObjectURL(blob)
      if (viewer.closed) {
        URL.revokeObjectURL(url)
      } else {
        viewer.location.replace(url)
        const timer = window.setInterval(() => {
          if (viewer.closed) {
            URL.revokeObjectURL(url)
            window.clearInterval(timer)
          }
        }, 1_000)
      }
    } catch (err) {
      viewer.close()
      if (!isCurrent(controller)) return
      toast.error(errorMessage(err))
      await query.refetch()
    } finally {
      if (pendingViewer.current === viewer) pendingViewer.current = null
      finishAction(controller)
    }
  }

  const printSheet = async () => {
    const controller = startAction('print')
    if (!controller) return
    try {
      const latest = await query.refetch()
      if (isCurrent(controller) && latest.isSuccess && !latest.isError && !latest.isPaused) {
        await document.fonts.ready
        if (!isCurrent(controller)) return
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        )
        const paper = document.querySelector('[data-fk-month-sheet]')
        if (
          isCurrent(controller) &&
          paper?.getAttribute('data-class-id') === classId &&
          paper.getAttribute('data-month') === month
        )
          window.print()
      }
    } finally {
      finishAction(controller)
    }
  }

  if (!allowed) return <Alert tone="danger">ليست لديك صلاحية عرض كشف الحضور الشهري.</Alert>
  if (!valid) return <Alert tone="danger">اختر الفصل والشهر من صفحة الحضور لعرض الكشف.</Alert>

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <style>{PRINT_STYLES}</style>
      <Card className="print:hidden flex flex-wrap items-end justify-between gap-4 rounded-3xl">
        <Field label="الشهر">
          {(props) => (
            <Input
              {...props}
              type="month"
              min="0001-01"
              value={month}
              disabled={action !== null}
              onChange={(event) => {
                if (event.target.value) onMonthChange(event.target.value)
              }}
            />
          )}
        </Field>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="ghost"
            loading={query.isFetching}
            disabled={action !== null}
            onClick={() => void query.refetch()}
          >
            <RefreshCw className="size-4" aria-hidden />
            تحديث الكشف
          </Button>
          <Button
            variant="outline"
            disabled={!ready || !canExport || action !== null}
            loading={action === 'print'}
            onClick={() => void printSheet()}
          >
            <Printer className="size-4" aria-hidden />
            طباعة الكشف
          </Button>
          <Button
            variant="outline"
            disabled={!ready || !canExport || action !== null}
            loading={action === 'open-pdf'}
            onClick={() => void openPdf()}
          >
            <FileText className="size-4" aria-hidden />
            فتح PDF
          </Button>
          <Button
            disabled={!ready || !canExport || action !== null}
            loading={action === 'pdf'}
            onClick={() => void exportSheet('pdf')}
          >
            <Download className="size-4" aria-hidden />
            تنزيل PDF
          </Button>
          <Button
            variant="outline"
            disabled={!ready || !canExport || action !== null}
            loading={action === 'xlsx'}
            onClick={() => void exportSheet('xlsx')}
          >
            <FileSpreadsheet className="size-4" aria-hidden />
            تنزيل Excel
          </Button>
        </div>
      </Card>
      {!canExport ? (
        <Alert>تستطيع عرض الكشف؛ الطباعة والتنزيل يتطلبان صلاحية تصدير الحضور.</Alert>
      ) : null}
      <QueryState query={query}>{(data) => <MonthlyRegister data={data} />}</QueryState>
    </div>
  )
}

function MonthlyRegister({ data }: { data: AttendanceMonthSheet }) {
  return (
    <Card
      data-fk-month-sheet
      data-class-id={data.class.id}
      data-month={data.month}
      className="min-w-0 overflow-hidden rounded-3xl p-0 sm:p-0"
    >
      <div className="space-y-3 border-b border-border p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <p className="text-sm text-muted">
              {data.organizationName} · {data.class.branchName}
            </p>
            <h2 className="text-xl font-bold">
              {data.class.name} · {formatMonth(`${data.month}-01`)}
            </h2>
          </div>
          <span className="inline-flex items-center gap-2 rounded-full bg-bg px-3 py-2 text-sm">
            <CalendarDays className="size-4" aria-hidden />
            {data.totals.students} طالب
          </span>
        </div>
        <p className="text-sm text-muted">
          حاضر {data.totals.present} · غائب {data.totals.absent} · متأخر {data.totals.late} · غير
          مسجّل {data.totals.unrecorded}
        </p>
        <p className="text-xs text-muted">
          الرموز: ح = حاضر · غ = غائب · م = متأخر · الخانة الفارغة = لم يُسجّل حضور لذلك اليوم.
        </p>
        <p className="text-xs text-muted">
          الإجماليات تجمع الحالات المسجّلة. الخانات الفارغة تشمل الأيام المقبلة والإجازات، ولا تُحسب
          غيابًا.
        </p>
      </div>
      {data.rows.length === 0 ? (
        <div className="p-6">
          <EmptyState title="لا يوجد طلاب أو سجلات حضور لهذا الفصل في الشهر المختار" />
        </div>
      ) : (
        <>
          <p data-sheet-hint className="px-5 py-3 text-xs text-muted sm:px-6">
            حرّك الجدول أفقيًا لمشاهدة كل أيام الشهر.
          </p>
          <div
            data-sheet-scroll
            className="overflow-x-auto"
            role="region"
            aria-label="كشف الحضور الشهري، قابل للتمرير أفقيًا"
            tabIndex={0}
          >
            <table className="w-full min-w-[1100px] border-collapse text-center text-sm">
              <caption className="sr-only">
                كشف حضور {data.class.name} لشهر {formatMonth(`${data.month}-01`)}. الخانات الفارغة
                غير مسجّلة.
              </caption>
              <thead>
                <tr className="bg-bg text-xs text-muted">
                  <th
                    scope="col"
                    className="sticky right-0 z-10 min-w-52 border border-border bg-bg px-4 py-3 text-start"
                  >
                    الطالب
                  </th>
                  {Array.from({ length: data.days }, (_, day) => (
                    <th key={day} scope="col" className="min-w-7 border border-border px-1 py-3">
                      {day + 1}
                    </th>
                  ))}
                  <th scope="col" className="border border-border px-2 py-3">
                    حاضر
                  </th>
                  <th scope="col" className="border border-border px-2 py-3">
                    غائب
                  </th>
                  <th scope="col" className="border border-border px-2 py-3">
                    متأخر
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((row) => (
                  <tr key={row.studentId}>
                    <th
                      scope="row"
                      className="sticky right-0 z-10 border border-border bg-surface px-4 py-3 text-start font-medium"
                    >
                      {row.studentName}
                    </th>
                    {row.days.map((status, day) => (
                      <td
                        key={day}
                        data-status={status ?? undefined}
                        className={`border border-border px-1 py-3 ${status ? CELL_STYLES[status] : ''}`}
                        aria-label={`${day + 1}: ${status ? ATTENDANCE_LABELS[status] : 'غير مسجّل'}`}
                      >
                        {status ? LETTERS[status] : ''}
                      </td>
                    ))}
                    <td className="border border-border px-2 py-3 font-semibold">{row.present}</td>
                    <td className="border border-border px-2 py-3 font-semibold">{row.absent}</td>
                    <td className="border border-border px-2 py-3 font-semibold">{row.late}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <div className="space-y-1 border-t border-border px-5 py-4 text-xs text-muted sm:px-6">
        <p>
          يشمل الكشف الطلاب النشطين حاليًا في الفصل، والطلاب الذين لهم سجلات حضور فيه خلال الشهر.
        </p>
        <p>وقت إعداد الكشف: {formatDateTime(data.generatedAt)}</p>
      </div>
    </Card>
  )
}
