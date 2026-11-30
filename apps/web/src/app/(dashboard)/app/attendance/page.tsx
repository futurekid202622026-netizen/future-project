'use client'

import { canOperation, normalizeArabic } from '@fk/shared'
import {
  Alert,
  Badge,
  Button,
  buttonClasses,
  Card,
  EmptyState,
  Field,
  Input,
  Select,
  TabPanel,
  Tabs,
} from '@fk/ui'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  CalendarCheck,
  CheckCheck,
  ChevronDown,
  Clock3,
  ContactRound,
  FileText,
  QrCode,
  Search,
  SlidersHorizontal,
} from 'lucide-react'
import Link from 'next/link'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { DraftGuard } from '@/components/draft-guard'
import { AttendanceAbsenceApproval } from '@/components/attendance-day-actions'
import { PickupHandoverDialog } from '@/components/pickup-handover'
import { canShowStaleQueryData, QueryState } from '@/components/query-state'
import { api, ApiError } from '@/lib/api'
import { useBranch } from '@/lib/branch'
import { errorMessage } from '@/lib/errors'
import { useEducationStages } from '@/lib/education-stages'
import { ATTENDANCE_LABELS, formatDate, ROLE_LABELS, today } from '@/lib/format'
import { readAllPages, useClasses } from '@/lib/hooks'
import { requestNavigation } from '@/lib/navigation'
import { can, canWrite, useMe, type Me } from '@/lib/session'

function attendanceScope(me: Me) {
  return JSON.stringify({
    actorId: me.id,
    role: me.role,
    customRoleId: me.customRoleId,
    scopeMode: me.scopeMode,
    permissions: me.permissions,
    branchIds: me.branchIds,
    classIds: me.classIds,
  })
}

type Status = 'present' | 'late' | 'absent'
type PersistedAttendance = {
  status: Status
  checkIn: string | null
  checkOut: string | null
  note: string
}
type RosterRow = {
  studentId: string
  studentName: string
  attendance: PersistedAttendance | null
}

function attendanceBaseline(row: RosterRow): PersistedAttendance | null {
  return row.attendance
    ? {
        status: row.attendance.status,
        checkIn: row.attendance.checkIn ?? null,
        checkOut: row.attendance.checkOut ?? null,
        note: row.attendance.note,
      }
    : null
}

const STATUS_STYLE: Record<Status, string> = {
  present: 'aria-pressed:bg-success-fg aria-pressed:border-success-fg aria-pressed:text-surface',
  late: 'aria-pressed:bg-warning-fg aria-pressed:border-warning-fg aria-pressed:text-surface',
  absent: 'aria-pressed:bg-danger-fg aria-pressed:border-danger-fg aria-pressed:text-surface',
}

function StatusPicker({
  value,
  onChange,
  label,
  disabled = false,
}: {
  value: Status | null
  onChange: (status: Status) => void
  label: string
  disabled?: boolean
}) {
  return (
    <div className="flex gap-1" role="group" aria-label={label}>
      {(['present', 'late', 'absent'] as const).map((status) => (
        <button
          key={status}
          type="button"
          aria-pressed={value === status}
          disabled={disabled}
          onClick={() => onChange(status)}
          className={`min-h-11 min-w-16 rounded-(--radius-control) border border-border px-2 text-sm font-medium ${STATUS_STYLE[status]}`}
        >
          {ATTENDANCE_LABELS[status]}
        </button>
      ))}
    </div>
  )
}

export default function AttendancePage() {
  const me = useMe()
  const manager = me.role === 'super_admin' || me.role === 'branch_manager'
  const scan = me.role === 'custom_staff' ? can(me, 'attendance.scan') : canWrite(me, 'attendance')
  const staffScan =
    (manager &&
      can(me, 'attendance') &&
      can(me, 'attendance.read') &&
      can(me, 'attendance.write')) ||
    (me.role === 'custom_staff' && me.scopeMode === 'branches' && can(me, 'attendance.staff.scan'))
  const staffRead = staffScan || (manager && can(me, 'attendance') && can(me, 'attendance.read'))
  const pickup = canOperation(me.role, me.permissions, 'attendance.pickup')
  const guardianCards =
    canOperation(me.role, me.permissions, 'attendance.pickup.cards') ||
    canOperation(me.role, me.permissions, 'attendance.pickup.approve')
  const scope = attendanceScope(me)
  const [tab, setTab] = useState('children')
  const activeTab =
    (tab === 'pickup' && !pickup) || (tab === 'staff' && !manager) ? 'children' : tab
  const items = [
    { value: 'children', label: 'تسجيل الحضور' },
    ...(pickup ? [{ value: 'pickup', label: 'التسليم اليدوي' }] : []),
    ...(manager ? [{ value: 'staff', label: 'الموظفون' }] : []),
  ]
  return (
    <>
      <header className="mb-2 flex flex-wrap items-start justify-between gap-2">
        <h1 className="py-1.5 text-2xl font-bold">الحضور</h1>
        {scan || staffRead || pickup || guardianCards || manager ? (
          <details className="group open:w-full sm:open:w-auto">
            <summary
              className={`${buttonClasses('outline')} cursor-pointer list-none [&::-webkit-details-marker]:hidden`}
            >
              أدوات الحضور
              <ChevronDown
                className="size-4 transition-transform group-open:rotate-180"
                aria-hidden
              />
            </summary>
            <div className="mt-2 flex flex-wrap gap-2 rounded-xl border border-border bg-surface p-2">
              {pickup ? (
                <Link href="/app/attendance/pickup" className={buttonClasses('outline')}>
                  تسليم الطفل بالمسح
                </Link>
              ) : null}
              {guardianCards ? (
                <Link href="/app/attendance/guardian-cards" className={buttonClasses('outline')}>
                  كروت أولياء الأمور والتفويضات
                </Link>
              ) : null}
              {manager ? (
                <Link href="/app/attendance/cards" className={buttonClasses('outline')}>
                  <ContactRound className="size-4" aria-hidden />
                  كروت الحضور
                </Link>
              ) : null}
              {manager && staffScan ? (
                <Link href="/app/attendance/staff-cards" className={buttonClasses('outline')}>
                  <ContactRound className="size-4" aria-hidden />
                  كروت الموظفين
                </Link>
              ) : null}
              {staffScan ? (
                <Link href="/app/attendance/staff-scan" className={buttonClasses('outline')}>
                  <QrCode className="size-4" aria-hidden />
                  مسح الموظفين
                </Link>
              ) : null}
              {staffRead ? (
                <Link href="/app/attendance/staff-movements" className={buttonClasses('outline')}>
                  <Clock3 className="size-4" aria-hidden />
                  حركات الموظفين
                </Link>
              ) : null}
              {scan ? (
                <Link href="/app/attendance/scan" className={buttonClasses('outline')}>
                  <QrCode className="size-4" aria-hidden />
                  التحضير بالمسح
                </Link>
              ) : null}
            </div>
          </details>
        ) : null}
      </header>
      {!can(me, 'attendance') ? (
        <Alert tone="danger">
          ليس لديك صلاحية عرض كشف الحضور. يمكنك استخدام المسح إذا كان متاحًا لدورك.
        </Alert>
      ) : items.length > 1 ? (
        <Tabs
          value={activeTab}
          onValueChange={(value) => requestNavigation(() => setTab(value))}
          items={items}
        >
          <TabPanel value={activeTab}>
            {activeTab === 'staff' ? (
              <StaffAttendance key={scope} />
            ) : (
              <ChildrenAttendance key={scope} pickup={activeTab === 'pickup'} />
            )}
          </TabPanel>
        </Tabs>
      ) : (
        <ChildrenAttendance key={scope} />
      )}
    </>
  )
}

type Mark = { status: Status; note: string }
type DraftMark = Mark & { expectedAttendance: PersistedAttendance | null }

const attendanceClock = (timezone: string) =>
  new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
  })

function ChildrenAttendance({ pickup = false }: { pickup?: boolean }) {
  const me = useMe()
  const scope = attendanceScope(me)
  const { branchId, branches } = useBranch()
  const classes = useClasses(branchId)
  const classesBlocked = classes.isError || classes.isPaused
  const hasStaleClasses =
    classesBlocked && canShowStaleQueryData(classes) && (classes.data?.length ?? 0) > 0
  const stages = useEducationStages()
  const stageOptions =
    stages.isSuccess || canShowStaleQueryData(stages) ? (stages.data?.items ?? []) : []
  const [stageId, setStageId] = useState('')
  const [classId, setClassId] = useState('')
  const [date, setDate] = useState(today())
  const availableClasses = (classes.data ?? []).filter(
    (cls) => !stageId || (stageId === 'none' ? !cls.stageId : cls.stageId === stageId),
  )

  // The first class is chosen for the person (a teacher usually has exactly one).
  const selected = availableClasses.some((cls) => cls.id === classId)
    ? classId
    : availableClasses[0]?.id || ''
  const roster = useQuery({
    queryKey: ['roster', selected, pickup ? 'current-day' : date, scope],
    queryFn: ({ signal }) =>
      api<{ roster: RosterRow[]; timezone?: string; date: string }>('/attendance/roster', {
        query: pickup ? { classId: selected } : { classId: selected, date },
        signal,
      }),
    enabled: Boolean(selected) && (classes.isSuccess || hasStaleClasses) && can(me, 'attendance'),
    refetchInterval: pickup ? 5000 : false,
  })
  const selectedClass = availableClasses.find((cls) => cls.id === selected)
  const viewMonthlySheet = me.role !== 'custom_staff' || can(me, 'reports')

  if ((classes.isPending || classesBlocked) && !hasStaleClasses)
    return <QueryState query={classes}>{() => null}</QueryState>
  if (!classes.data?.length) {
    return <EmptyState icon={<CalendarCheck className="size-10" />} title="لا توجد فصول متاحة لك" />
  }

  return (
    <div className="flex flex-col gap-3">
      {hasStaleClasses ? (
        <Alert tone="danger">
          {classes.isPaused
            ? 'تعذر الاتصال بالخادم. تحقق من الإنترنت'
            : errorMessage(classes.error)}{' '}
          · قائمة الفصول المعروضة من آخر قراءة ناجحة؛ مسودتك محفوظة والحفظ متوقف حتى تتعافى القراءة.{' '}
          <Button
            variant="outline"
            loading={classes.isFetching}
            onClick={() => void classes.refetch()}
          >
            إعادة المحاولة
          </Button>
        </Alert>
      ) : null}
      <Card className="space-y-2 rounded-2xl p-3 shadow-none sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">
            {pickup ? 'التسليم اليدوي للأطفال' : 'كشف حضور الأطفال'}
          </h2>
          {!pickup && selected && viewMonthlySheet ? (
            <Link
              href={`/app/attendance/sheet?classId=${selected}&month=${date.slice(0, 7)}`}
              className={buttonClasses('ghost')}
            >
              <FileText className="size-4" aria-hidden />
              كشف الشهر
            </Link>
          ) : null}
        </div>
        <p className="text-xs text-muted">
          الفرع:{' '}
          {branches.find((branch) => branch.id === (selectedClass?.branchId ?? branchId))?.name ??
            'كل الفروع'}
        </p>
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-2">
          <Field label="الفصل">
            {(props) => (
              <Select
                {...props}
                value={selected}
                disabled={classesBlocked}
                onChange={(e) => {
                  const id = e.target.value
                  requestNavigation(() => setClassId(id))
                }}
              >
                {!selected ? <option value="">لا توجد فصول في هذه المرحلة</option> : null}
                {Array.from(new Set(availableClasses.map((cls) => cls.branchId))).map((id) => (
                  <optgroup
                    key={id}
                    label={branches.find((branch) => branch.id === id)?.name ?? 'الفصول'}
                  >
                    {availableClasses
                      .filter((cls) => cls.branchId === id)
                      .map((cls) => (
                        <option key={cls.id} value={cls.id}>
                          {cls.name}
                        </option>
                      ))}
                  </optgroup>
                ))}
              </Select>
            )}
          </Field>
          {pickup ? (
            <div className="self-end pb-2 text-sm text-muted">
              {roster.data?.date ? formatDate(roster.data.date) : 'كشف اليوم'}
            </div>
          ) : (
            <Field label="اليوم">
              {(props) => (
                <Input
                  {...props}
                  type="date"
                  max={today()}
                  value={date}
                  className="min-w-0 px-1.5 text-xs sm:px-3 sm:text-sm"
                  onChange={(e) => {
                    const day = e.target.value || today()
                    requestNavigation(() => setDate(day))
                  }}
                />
              )}
            </Field>
          )}
        </div>
        <details>
          <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-2 text-sm text-muted [&::-webkit-details-marker]:hidden">
            <SlidersHorizontal className="size-4" aria-hidden />
            تصفية حسب المرحلة
            {stageId ? <span className="text-link">· فلتر نشط</span> : null}
          </summary>
          <Field
            label="المرحلة التعليمية"
            hint={
              stages.isError || stages.isPaused
                ? 'تعذر تحميل المراحل؛ تقدر تختار الفصل مباشرة.'
                : undefined
            }
          >
            {(props) => (
              <Select
                {...props}
                value={stageId}
                disabled={classesBlocked || stages.isError || stages.isPaused || stages.isPending}
                onChange={(e) => {
                  const id = e.target.value
                  requestNavigation(() => {
                    setStageId(id)
                    setClassId('')
                  })
                }}
              >
                <option value="">كل المراحل</option>
                <option value="none">بدون مرحلة</option>
                {stageId &&
                stageId !== 'none' &&
                !stageOptions.some((stage) => stage.id === stageId) ? (
                  <option value={stageId}>المرحلة المختارة</option>
                ) : null}
                {stageOptions.map((stage) => (
                  <option key={stage.id} value={stage.id}>
                    {stage.name}
                    {stage.status === 'inactive' ? ' (مؤرشفة)' : ''}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </details>
      </Card>

      {!selected ? (
        <EmptyState
          title="لا توجد فصول في هذه المرحلة"
          description="اختَر مرحلة أخرى أو اعرض كل المراحل."
          action={
            <Button variant="outline" onClick={() => requestNavigation(() => setStageId(''))}>
              كل المراحل
            </Button>
          }
        />
      ) : roster.isPending || (roster.isPaused && !roster.data) ? (
        <QueryState query={roster}>{() => null}</QueryState>
      ) : roster.isError && (!canShowStaleQueryData(roster) || !roster.data?.roster.length) ? (
        <QueryState query={roster}>{() => null}</QueryState>
      ) : roster.data.roster.length === 0 && !roster.isPaused ? (
        <EmptyState title="لا يوجد أطفال في هذا الفصل" />
      ) : pickup ? (
        <ManualPickupQueue
          key={`${selected}:${roster.data.date}`}
          rows={roster.data.roster}
          timezone={roster.data.timezone ?? 'Africa/Cairo'}
          blocked={classesBlocked || roster.isError || roster.isPaused}
        />
      ) : (
        <RosterEditor
          key={`${selected}:${date}`}
          classId={selected}
          date={date}
          rows={roster.data.roster}
          timezone={roster.data.timezone ?? 'Africa/Cairo'}
          reload={async () => {
            const latest = await roster.refetch()
            return latest.isSuccess && !latest.isError && !latest.isPaused
              ? latest.data.roster
              : null
          }}
          blocked={
            classesBlocked || roster.isError || roster.isPaused || !canWrite(me, 'attendance')
          }
          sourceBlocked={classesBlocked || roster.isError || roster.isPaused}
        />
      )}
      {selected &&
      (roster.isError || roster.isPaused) &&
      canShowStaleQueryData(roster) &&
      (roster.data?.roster.length ?? 0) > 0 ? (
        <Alert tone="danger">
          {roster.isPaused ? 'تعذر الاتصال بالخادم. تحقق من الإنترنت' : errorMessage(roster.error)}{' '}
          · المعروض هو آخر بيانات تم تحميلها، وقد يكون قديماً.{' '}
          <Button variant="outline" onClick={() => void roster.refetch()}>
            إعادة المحاولة
          </Button>
        </Alert>
      ) : null}
    </div>
  )
}

function ManualPickupQueue({
  rows,
  timezone,
  blocked,
}: {
  rows: RosterRow[]
  timezone: string
  blocked: boolean
}) {
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<'waiting' | 'departed'>('waiting')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const filterFocus = useRef<HTMLButtonElement>(null)
  const arrived = rows.filter(
    (row) => row.attendance?.checkIn && row.attendance.status !== 'absent',
  )
  const waiting = arrived.filter((row) => !row.attendance?.checkOut)
  const departed = arrived.filter((row) => row.attendance?.checkOut)
  const selected = arrived.find((row) => row.studentId === selectedId)
  const query = normalizeArabic(search.trim())
  const visible = (filter === 'waiting' ? waiting : departed).filter((row) =>
    normalizeArabic(row.studentName).includes(query),
  )
  const clock = attendanceClock(timezone)
  return (
    <Card className="overflow-hidden rounded-2xl p-0 shadow-none sm:p-0">
      <div className="grid gap-2 border-b border-border p-3 sm:grid-cols-[1fr_auto] sm:items-end sm:p-4">
        <Field label="بحث عن طفل للتسليم">
          {(props) => (
            <Input
              {...props}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="اسم الطفل"
            />
          )}
        </Field>
        <div role="group" aria-label="تصفية قائمة التسليم" className="flex flex-wrap gap-1.5">
          <Button
            ref={filter === 'waiting' ? filterFocus : undefined}
            variant={filter === 'waiting' ? 'secondary' : 'outline'}
            aria-pressed={filter === 'waiting'}
            onClick={() => setFilter('waiting')}
          >
            بانتظار التسليم ({waiting.length})
          </Button>
          <Button
            ref={filter === 'departed' ? filterFocus : undefined}
            variant={filter === 'departed' ? 'secondary' : 'outline'}
            aria-pressed={filter === 'departed'}
            onClick={() => setFilter('departed')}
          >
            انصرفوا ({departed.length})
          </Button>
        </div>
      </div>
      <p className="px-3 pt-2 text-xs text-muted sm:px-4">
        تظهر هنا أسماء الأطفال اللي اتسجّل وصولهم اليوم.
      </p>
      {visible.length ? (
        <ul className="divide-y divide-border" aria-label="قائمة التسليم اليدوي">
          {visible.map((row) => {
            const checkedOut = row.attendance?.checkOut
            return (
              <li
                key={row.studentId}
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 sm:px-4"
              >
                <div className="min-w-0">
                  <p className="break-words font-medium">{row.studentName}</p>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
                    <Badge tone={checkedOut ? 'success' : 'info'}>
                      {checkedOut ? 'انصرف' : 'بانتظار التسليم'}
                    </Badge>
                    {checkedOut ? `الانصراف: ${clock.format(new Date(checkedOut))}` : null}
                  </div>
                </div>
                <Button
                  variant={checkedOut ? 'outline' : 'primary'}
                  disabled={blocked}
                  onClick={() => setSelectedId(row.studentId)}
                  aria-label={
                    checkedOut ? `عرض سجل تسليم ${row.studentName}` : `تسليم ${row.studentName}`
                  }
                >
                  {checkedOut ? 'عرض سجل التسليم' : 'تسليم الطفل'}
                </Button>
              </li>
            )
          })}
        </ul>
      ) : (
        <div className="p-3">
          <EmptyState
            title={
              query
                ? 'لا توجد نتائج مطابقة'
                : filter === 'waiting'
                  ? 'لا يوجد أطفال بانتظار التسليم'
                  : 'لا يوجد انصراف مسجل اليوم'
            }
          />
        </div>
      )}
      {selected ? (
        <PickupHandoverDialog
          key={selected.studentId}
          open
          onClose={() => setSelectedId(null)}
          studentId={selected.studentId}
          studentName={selected.studentName}
          completed={Boolean(selected.attendance?.checkOut)}
          placement="side"
          returnFocusRef={filterFocus}
        />
      ) : null}
    </Card>
  )
}

function RosterEditor({
  classId,
  date,
  rows,
  timezone,
  reload,
  blocked,
  sourceBlocked,
}: {
  classId: string
  date: string
  rows: RosterRow[]
  timezone: string
  reload: () => Promise<RosterRow[] | null>
  blocked: boolean
  sourceBlocked: boolean
}) {
  const client = useQueryClient()
  const [draft, setDraft] = useState<Record<string, DraftMark>>({})
  const [conflict, setConflict] = useState(false)
  const [reviewing, setReviewing] = useState(false)
  const [review, setReview] = useState<RosterRow[] | null>(null)
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('')
  const clock = attendanceClock(timezone)
  const currentDay = date === today(timezone)
  const needsArrival = (row: RosterRow) =>
    currentDay &&
    row.attendance &&
    row.attendance.status !== 'absent' &&
    !row.attendance.checkIn &&
    !row.attendance.checkOut
  const stageStatus = (row: RosterRow, status: Status, note: string) =>
    setDraft((current) => ({
      ...current,
      [row.studentId]: {
        status,
        note,
        expectedAttendance: current[row.studentId]
          ? current[row.studentId]!.expectedAttendance
          : attendanceBaseline(row),
      },
    }))
  const marks: Record<string, Mark> = {
    ...Object.fromEntries(
      rows
        .filter((row) => row.attendance)
        .map((row) => [
          row.studentId,
          { status: row.attendance!.status, note: row.attendance!.note },
        ]),
    ),
    ...draft,
  }
  const changed = rows.filter((row) => {
    const mark = draft[row.studentId]
    if (!mark) return false
    return (
      !row.attendance ||
      row.attendance.status !== mark.status ||
      row.attendance.note !== mark.note ||
      (mark.status !== 'absent' && needsArrival(row))
    )
  })
  const values = Object.values(marks)
  const count = (status: Status) => values.filter((mark) => mark.status === status).length
  const unmarked = rows.length - values.length
  const visibleRows = rows.filter((row) => {
    const mark = marks[row.studentId]
    return (
      (!status || (status === 'unmarked' ? !mark : mark?.status === status)) &&
      (!search.trim() || normalizeArabic(row.studentName).includes(normalizeArabic(search.trim())))
    )
  })

  const save = useMutation({
    mutationFn: () =>
      api(`/attendance/classes/${classId}/days/${date}`, {
        method: 'PUT',
        body: {
          records: changed.map((row) => ({
            studentId: row.studentId,
            status: marks[row.studentId]!.status,
            note: marks[row.studentId]!.note,
            expectedAttendance: draft[row.studentId]!.expectedAttendance,
          })),
        },
      }),
    onSuccess: async () => {
      toast.success('تم حفظ الحضور')
      await client.invalidateQueries({ queryKey: ['roster', classId, date] })
      await client.invalidateQueries({ queryKey: ['dashboard'] })
      setDraft({})
      setConflict(false)
      setReview(null)
    },
    onError: (err) => {
      if (err instanceof ApiError && err.status === 409) {
        setConflict(true)
        setReview(null)
        toast.error(
          'الحضور اتغير أثناء العمل. مسودتك محفوظة؛ حدّث الكشف وراجع التغييرات قبل الحفظ.',
        )
      } else toast.error(errorMessage(err))
    },
  })

  return (
    <>
      <DraftGuard
        dirty={changed.length > 0}
        canSave={!blocked && !save.isPending}
        save={() => save.mutateAsync()}
        discard={() => setDraft({})}
      />
      {conflict ? (
        <Alert tone="warning">
          <div className="space-y-3">
            <p>
              الحضور اتغير من جلسة أخرى أو بالمسح. مسودتك محفوظة؛ حمّل آخر حالة للمراجعة قبل متابعة
              الحفظ.
            </p>
            {review ? (
              <ul className="space-y-1 text-sm" aria-label="مراجعة تعارض الحضور">
                {changed.map((row) => {
                  const latest = review.find((item) => item.studentId === row.studentId)
                  return (
                    <li key={row.studentId}>
                      {row.studentName}: آخر حالة محفوظة{' '}
                      {latest?.attendance
                        ? ATTENDANCE_LABELS[latest.attendance.status]
                        : 'لم يُسجّل'}{' '}
                      · المسودة {ATTENDANCE_LABELS[draft[row.studentId]!.status]}
                    </li>
                  )
                })}
              </ul>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                disabled={blocked || save.isPending}
                loading={reviewing}
                onClick={async () => {
                  setReviewing(true)
                  try {
                    setReview(await reload())
                  } finally {
                    setReviewing(false)
                  }
                }}
              >
                تحميل آخر حضور للمراجعة
              </Button>
              {review ? (
                <Button
                  variant="outline"
                  disabled={blocked || save.isPending || reviewing}
                  onClick={() => {
                    setDraft((current) =>
                      Object.fromEntries(
                        Object.entries(current).map(([id, mark]) => {
                          const latest = review.find((row) => row.studentId === id)
                          return [
                            id,
                            latest
                              ? { ...mark, expectedAttendance: attendanceBaseline(latest) }
                              : mark,
                          ]
                        }),
                      ),
                    )
                    setConflict(false)
                    setReview(null)
                  }}
                >
                  متابعة بالمسودة بعد المراجعة
                </Button>
              ) : null}
            </div>
          </div>
        </Alert>
      ) : null}
      <div className="flex flex-wrap gap-1.5" role="region" aria-label="ملخص حضور الفصل">
        {[
          {
            label: 'حاضر',
            value: count('present'),
            color: 'text-success-fg',
            tint: 'bg-success/10',
          },
          { label: 'متأخر', value: count('late'), color: 'text-warning-fg', tint: 'bg-warning/10' },
          { label: 'غائب', value: count('absent'), color: 'text-danger-fg', tint: 'bg-danger/10' },
          { label: 'لم يُسجّل', value: unmarked, color: 'text-muted', tint: 'bg-fg/5' },
        ].map((item) => (
          <div
            key={item.label}
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs ${item.tint} ${item.color}`}
          >
            <span>{item.label}</span>
            <span className="font-bold tabular-nums">{item.value}</span>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">{rows.length} طفل في الكشف</p>
        <Button
          variant="outline"
          size="sm"
          disabled={blocked || save.isPending || !unmarked}
          onClick={() =>
            setDraft((current) => {
              const next = { ...current }
              for (const row of rows)
                if (!marks[row.studentId])
                  next[row.studentId] = {
                    status: 'present',
                    note: '',
                    expectedAttendance: attendanceBaseline(row),
                  }
              return next
            })
          }
        >
          <CheckCheck className="size-4" aria-hidden />
          الباقون حاضرون
        </Button>
      </div>
      <Card className="overflow-hidden rounded-2xl p-0 shadow-none sm:p-0">
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,7rem)] gap-2 border-b border-border p-3 sm:grid-cols-[1fr_12rem] sm:p-4">
          <Field label="بحث في كشف الحضور">
            {(props) => (
              <div className="relative">
                <Search
                  className="pointer-events-none absolute start-3 top-3.5 size-4 text-muted"
                  aria-hidden
                />
                <Input
                  {...props}
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="اسم الطفل"
                  className="ps-10"
                />
              </div>
            )}
          </Field>
          <Field label="حالة الحضور">
            {(props) => (
              <Select
                {...props}
                value={status}
                className="px-2"
                onChange={(event) => setStatus(event.target.value)}
              >
                <option value="">كل الحالات</option>
                <option value="unmarked">لم يُسجّل</option>
                <option value="present">حاضر</option>
                <option value="late">متأخر</option>
                <option value="absent">غائب</option>
              </Select>
            )}
          </Field>
        </div>
        <p className="px-3 py-2 text-xs text-muted sm:px-4">
          المعروض {visibleRows.length} من {rows.length} طفل
          {changed.length ? ' · الملخص يشمل التغييرات غير المحفوظة.' : ''}
        </p>
        {visibleRows.length ? (
          <div
            aria-hidden
            className="hidden grid-cols-[minmax(0,1fr)_13rem_6rem_6rem] gap-3 border-y border-border bg-fg/5 px-4 py-2 text-sm font-semibold lg:grid"
          >
            <span>الطفل</span>
            <span>الحالة</span>
            <span>الوصول</span>
            <span>الانصراف</span>
          </div>
        ) : null}
        {visibleRows.length ? (
          <ul className="divide-y divide-border" aria-label="كشف حضور الأطفال">
            {visibleRows.map((row) => {
              const mark = marks[row.studentId]
              return (
                <li
                  key={row.studentId}
                  className="grid items-center gap-2 px-3 py-2.5 sm:px-4 lg:grid-cols-[minmax(0,1fr)_13rem_6rem_6rem] lg:gap-x-3"
                >
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <p className="break-words font-medium">{row.studentName}</p>
                    {!mark ? <Badge tone="neutral">لم يُسجّل</Badge> : null}
                    {mark && mark.status !== 'absent' && needsArrival(row) ? (
                      draft[row.studentId] ? (
                        <Badge tone="info">الوصول بعد الحفظ</Badge>
                      ) : (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={blocked || save.isPending}
                          onClick={() => stageStatus(row, mark.status, mark.note)}
                        >
                          تسجيل الوصول
                        </Button>
                      )
                    ) : null}
                  </div>
                  <StatusPicker
                    label={row.studentName}
                    disabled={blocked || save.isPending}
                    value={mark?.status ?? null}
                    onChange={(status) => stageStatus(row, status, mark?.note ?? '')}
                  />
                  <div className="flex flex-wrap gap-2 text-xs text-muted lg:contents">
                    {(
                      [
                        ['الوصول', row.attendance?.checkIn],
                        ['الانصراف', row.attendance?.checkOut],
                      ] as const
                    ).map(([label, time]) => (
                      <p
                        key={label}
                        className={`${time ? '' : 'hidden lg:block'} text-xs text-muted`}
                      >
                        <span className="lg:sr-only">{label}: </span>
                        {time ? clock.format(new Date(time)) : '—'}
                      </p>
                    ))}
                  </div>
                  {mark && mark.status !== 'present' ? (
                    <Input
                      aria-label={`ملاحظة ${row.studentName}`}
                      placeholder="ملاحظة (اختياري)"
                      disabled={blocked || save.isPending}
                      value={mark.note}
                      onChange={(e) =>
                        setDraft((current) => ({
                          ...current,
                          [row.studentId]: {
                            ...mark,
                            note: e.target.value,
                            expectedAttendance: current[row.studentId]
                              ? current[row.studentId]!.expectedAttendance
                              : attendanceBaseline(row),
                          },
                        }))
                      }
                      className="min-h-11 sm:max-w-xs lg:col-span-4"
                    />
                  ) : null}
                </li>
              )
            })}
          </ul>
        ) : (
          <div className="p-4">
            <EmptyState
              title="لا توجد نتائج مطابقة"
              description="جرّب اسمًا آخر أو اعرض كل حالات الحضور."
              action={
                <Button
                  variant="outline"
                  onClick={() => {
                    setSearch('')
                    setStatus('')
                  }}
                >
                  مسح البحث والفلاتر
                </Button>
              }
            />
          </div>
        )}
      </Card>
      <AttendanceAbsenceApproval
        timezone={timezone}
        classId={classId}
        date={date}
        dirty={changed.length > 0 || save.isPending}
        blocked={sourceBlocked}
      />
      <div
        className={`${changed.length || save.isPending ? 'sticky bottom-20 z-10 lg:bottom-4' : ''} flex items-center justify-between gap-2 rounded-(--radius-card) border border-border bg-surface/95 p-3 backdrop-blur`}
      >
        <span className="text-sm text-muted">
          {changed.length ? `${changed.length} تغيير غير محفوظ` : 'لا توجد تغييرات'}
        </span>
        <Button
          loading={save.isPending}
          disabled={!changed.length || blocked}
          onClick={() => save.mutate()}
        >
          حفظ الحضور
        </Button>
      </div>
    </>
  )
}

type StaffRow = { id: string; name: string; role: string }

function StaffAttendance() {
  const me = useMe()
  const scope = attendanceScope(me)
  const { branchId, branches } = useBranch()
  const [date, setDate] = useState(today())
  const [chosen, setChosen] = useState('')
  const branch = branchId ?? (chosen || branches[0]?.id || '')

  const staff = useQuery({
    queryKey: ['staff', branch, scope],
    queryFn: ({ signal }) =>
      readAllPages<StaffRow>('/users', { branchId: branch, status: 'active' }, signal),
    enabled: Boolean(branch),
    select: (data) => data.filter((user) => user.role === 'teacher' || user.role === 'accountant'),
  })
  const existing = useQuery({
    queryKey: ['staff-attendance', branch, date, scope],
    queryFn: ({ signal }) =>
      readAllPages<Mark & { userId: string }>(
        '/attendance/staff',
        { branchId: branch, from: date, to: date },
        signal,
      ),
    enabled: Boolean(branch),
  })

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-2 sm:grid-cols-2">
        {!branchId ? (
          <Field label="الفرع">
            {(props) => (
              <Select
                {...props}
                value={branch}
                onChange={(e) => {
                  const id = e.target.value
                  requestNavigation(() => setChosen(id))
                }}
              >
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        ) : null}
        <Field label="اليوم">
          {(props) => (
            <Input
              {...props}
              type="date"
              max={today()}
              value={date}
              onChange={(e) => {
                const day = e.target.value || today()
                requestNavigation(() => setDate(day))
              }}
            />
          )}
        </Field>
      </div>
      <p className="text-sm text-muted">
        الغياب هنا يُخصم من الراتب عند إعداد المرتبات (يوم = 1/30 من الراتب الأساسي).
      </p>
      {staff.isError && !canShowStaleQueryData(staff) ? (
        <QueryState query={staff}>{() => null}</QueryState>
      ) : existing.isError && !canShowStaleQueryData(existing) ? (
        <QueryState query={existing}>{() => null}</QueryState>
      ) : staff.isPending || (staff.isPaused && !staff.data) ? (
        <QueryState query={staff}>{() => null}</QueryState>
      ) : existing.isPending || (existing.isPaused && !existing.data) ? (
        <QueryState query={existing}>{() => null}</QueryState>
      ) : !staff.data?.length ? (
        staff.isError || staff.isPaused || existing.isError || existing.isPaused ? (
          staff.isError || staff.isPaused ? (
            <QueryState query={staff}>{() => null}</QueryState>
          ) : (
            <QueryState query={existing}>{() => null}</QueryState>
          )
        ) : (
          <EmptyState title="لا يوجد معلمون أو محاسبون في هذا الفرع" />
        )
      ) : (
        <StaffEditor
          key={`${branch}:${date}`}
          branch={branch}
          date={date}
          people={staff.data}
          saved={existing.data!}
          blocked={
            staff.isError ||
            existing.isError ||
            staff.isPaused ||
            existing.isPaused ||
            !canWrite(me, 'attendance')
          }
        />
      )}
      {(staff.isError || staff.isPaused) &&
      canShowStaleQueryData(staff) &&
      (staff.data?.length ?? 0) > 0 ? (
        <QueryState query={staff}>{() => null}</QueryState>
      ) : null}
      {(existing.isError || existing.isPaused) &&
      canShowStaleQueryData(existing) &&
      staff.data?.length ? (
        <QueryState query={existing}>{() => null}</QueryState>
      ) : null}
    </div>
  )
}

function StaffEditor({
  branch,
  date,
  people,
  saved,
  blocked,
}: {
  branch: string
  date: string
  people: StaffRow[]
  saved: (Mark & { userId: string })[]
  blocked: boolean
}) {
  const client = useQueryClient()
  const [draft, setDraft] = useState<Record<string, Mark>>({})
  const marks: Record<string, Mark> = {
    ...Object.fromEntries(saved.map((m) => [m.userId, { status: m.status, note: m.note }])),
    ...draft,
  }
  const changed = Object.entries(draft).filter(([id, mark]) => {
    const previous = saved.find((record) => record.userId === id)
    return !previous || previous.status !== mark.status || previous.note !== mark.note
  })
  const save = useMutation({
    mutationFn: () =>
      api(`/attendance/staff/days/${date}`, {
        method: 'PUT',
        body: {
          branchId: branch,
          records: changed.map(([userId, mark]) => ({ userId, ...mark })),
        },
      }),
    onSuccess: async () => {
      toast.success('تم حفظ حضور الموظفين')
      await client.invalidateQueries({ queryKey: ['staff-attendance', branch, date] })
      setDraft({})
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  return (
    <>
      <DraftGuard
        dirty={changed.length > 0}
        canSave={!blocked && !save.isPending}
        save={() => save.mutateAsync()}
        discard={() => setDraft({})}
      />
      <Card className="p-0 sm:p-0">
        <ul className="divide-y divide-border">
          {people.map((person) => (
            <li
              key={person.id}
              className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <span>
                <span className="font-medium">{person.name}</span>
                <span className="ms-2 text-xs text-muted">{ROLE_LABELS[person.role]}</span>
              </span>
              <StatusPicker
                label={person.name}
                disabled={blocked || save.isPending}
                value={marks[person.id]?.status ?? null}
                onChange={(status) =>
                  setDraft({
                    ...draft,
                    [person.id]: { status, note: marks[person.id]?.note ?? '' },
                  })
                }
              />
            </li>
          ))}
        </ul>
      </Card>
      <div className="flex justify-end">
        <Button
          loading={save.isPending}
          disabled={!changed.length || blocked}
          onClick={() => save.mutate()}
        >
          حفظ
        </Button>
      </div>
    </>
  )
}
