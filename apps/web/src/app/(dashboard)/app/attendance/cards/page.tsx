'use client'

import type { AttendanceCardDirectoryStudent, AttendanceCardMetadata } from '@fk/shared'
import {
  Alert,
  Badge,
  Button,
  buttonClasses,
  Card,
  ConfirmDialog,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Select,
} from '@fk/ui'
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowRight, ContactRound, CreditCard, Printer, RefreshCw, Trash2 } from 'lucide-react'
import Link from 'next/link'
import QRCode from 'qrcode'
import { useEffect, useRef, useState } from 'react'
import { FileUploadButton } from '@/components/file-upload'
import { canShowStaleQueryData, QueryState } from '@/components/query-state'
import { StudentIdCard, STUDENT_ID_PRINT_STYLES } from '@/components/student-id-card'
import { api, ApiError, request, type Page } from '@/lib/api'
import { attendanceNfcAvailable, writeAttendanceNfc } from '@/lib/attendance-nfc'
import { useBranch } from '@/lib/branch'
import { errorMessage } from '@/lib/errors'
import { formatDateTime, STATUS_LABELS } from '@/lib/format'
import { useClassLabel, useClasses, useDebounced } from '@/lib/hooks'
import { can, canWrite, useMe } from '@/lib/session'

type StudentOption = AttendanceCardDirectoryStudent
type CardMetadata = AttendanceCardMetadata
type IssuedCard = {
  studentId: string
  card: { id: string; issuedAt: string }
  token: string
  qr: string
}

export default function AttendanceCardsPage() {
  const me = useMe()
  const { branchId } = useBranch()
  const allowed =
    (me.role === 'super_admin' || me.role === 'branch_manager') && canWrite(me, 'attendance')
  const scope = JSON.stringify([
    me.id,
    me.role,
    me.customRoleId,
    me.scopeMode,
    me.permissions,
    me.branchIds,
    me.classIds,
    branchId,
  ])
  return (
    <>
      <PageHeader
        title="كروت الحضور"
        description="كارت ID بصورة الطفل وبياناته ورمز الحضور، قابل للطباعة بالحجم الفعلي."
        actions={
          <>
            <Link href="/app/attendance/staff-cards" className={buttonClasses('outline')}>
              <ContactRound className="size-4" aria-hidden />
              كروت الموظفين
            </Link>
            <Link href="/app/attendance" className={buttonClasses('outline')}>
              <ArrowRight className="size-4" aria-hidden />
              العودة للحضور
            </Link>
          </>
        }
      />
      {allowed ? (
        <CardDirectory key={scope} scope={scope} />
      ) : (
        <Alert tone="danger">
          إصدار كروت الحضور وإلغاؤها متاح لمدير النظام ومدير الفرع بصلاحية تسجيل الحضور.
        </Alert>
      )}
    </>
  )
}

function CardDirectory({ scope }: { scope: string }) {
  const { branchId } = useBranch()
  const classes = useClasses(branchId)
  const classLabel = useClassLabel()
  const [classId, setClassId] = useState('')
  const [search, setSearch] = useState('')
  const [studentId, setStudentId] = useState('')
  const q = useDebounced(search.trim())
  const classRows = classes.isSuccess || canShowStaleQueryData(classes) ? (classes.data ?? []) : []
  const directoryQuery = { branchId, classId: classId || null, q: q || null }
  const directory = useInfiniteQuery({
    queryKey: ['attendance-card-directory', scope, directoryQuery],
    queryFn: ({ pageParam, signal }) =>
      api<Page<StudentOption>>('/attendance/cards', {
        query: { ...directoryQuery, cursor: pageParam, limit: 30 },
        signal,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchOnReconnect: 'always',
  })
  // Directory identity remains minimal and includes children whose old cards need revocation.
  // Permission errors must never leave an actionable cached identity on screen.
  const students =
    directory.isSuccess && !directory.isError && !directory.isPaused
      ? (directory.data.pages.flatMap((page) => page.items) ?? [])
      : []
  const chosenStudent = students.find((student) => student.studentId === studentId)
  const ready =
    directory.isSuccess &&
    !directory.isFetching &&
    !directory.isPaused &&
    !directory.isError &&
    q === search.trim()
  return (
    <div className="flex flex-col gap-4">
      <Card className="grid gap-3 rounded-2xl shadow-none sm:grid-cols-3">
        <Field label="الفصل">
          {(props) => (
            <Select
              {...props}
              value={classId}
              disabled={!classes.isSuccess || classes.isPaused || classes.isError}
              onChange={(event) => {
                setClassId(event.target.value)
                setStudentId('')
              }}
            >
              <option value="">كل الفصول وبدون فصل</option>
              {classId && !classRows.some((row) => row.id === classId) ? (
                <option value={classId}>الفصل المحدد</option>
              ) : null}
              {classRows.map((row) => (
                <option key={row.id} value={row.id}>
                  {classLabel(row)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="بحث عن طالب">
          {(props) => (
            <Input
              {...props}
              value={search}
              maxLength={100}
              onChange={(event) => {
                setSearch(event.target.value)
                setStudentId('')
              }}
              placeholder="اسم الطالب"
            />
          )}
        </Field>
        <Field label="الطالب">
          {(props) => (
            <Select
              {...props}
              value={chosenStudent?.studentId ?? ''}
              disabled={!ready}
              onChange={(event) => setStudentId(event.target.value)}
            >
              <option value="">اختر الطالب</option>
              {students.map((student) => (
                <option key={student.studentId} value={student.studentId}>
                  {student.studentName}
                  {student.studentStatus !== 'active'
                    ? ` — ${STATUS_LABELS[student.studentStatus]}`
                    : ''}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </Card>
      <p className="text-sm leading-relaxed text-muted">
        تشمل القائمة الطلاب غير النشطين ومن ليس لهم فصل لإلغاء كروتهم القديمة. إصدار الكارت يحتاج
        طالبًا نشطًا داخل فصل نشط.
      </p>
      {classes.isError || classes.isPaused ? (
        <QueryState query={classes}>{() => null}</QueryState>
      ) : null}
      <QueryState
        query={directory}
        onRetry={() =>
          directory.isFetchNextPageError ? directory.fetchNextPage() : directory.refetch()
        }
      >
        {() => (
          <>
            {students.length ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm text-muted">تم تحميل {students.length} طالبًا</p>
                {directory.hasNextPage ? (
                  <Button
                    variant="outline"
                    loading={directory.isFetchingNextPage}
                    disabled={directory.isFetching || q !== search.trim()}
                    onClick={() => void directory.fetchNextPage()}
                  >
                    عرض المزيد
                  </Button>
                ) : null}
              </div>
            ) : null}
            {!students.length ? (
              <EmptyState title="لا يوجد طلاب مطابقون للبحث" />
            ) : chosenStudent ? (
              <StudentCardEditor
                key={`${scope}:${classId}:${q}:${chosenStudent.studentId}`}
                scope={`${scope}:${classId}:${q}`}
                student={chosenStudent}
                className={chosenStudent.className ?? 'بدون فصل'}
                directoryReady={ready}
                directoryScope={scope}
                refreshStudent={async () => {
                  const latest = await directory.refetch()
                  if (!latest.isSuccess || latest.isPaused || latest.isError) return null
                  return (
                    latest.data.pages
                      .flatMap((page) => page.items)
                      .find((row) => row.studentId === chosenStudent.studentId) ?? null
                  )
                }}
              />
            ) : (
              <EmptyState
                icon={<ContactRound className="size-10" />}
                title="اختر الطالب لإدارة كارت الحضور"
                description="تُعرض هنا بيانات التحضير الأساسية فقط."
              />
            )}
          </>
        )}
      </QueryState>
    </div>
  )
}

function StudentCardEditor({
  student,
  className,
  scope,
  directoryReady,
  directoryScope,
  refreshStudent,
}: {
  student: StudentOption
  className: string
  scope: string
  directoryReady: boolean
  directoryScope: string
  refreshStudent: () => Promise<StudentOption | null>
}) {
  const me = useMe()
  const client = useQueryClient()
  const key = ['attendance-card', scope, student.studentId]
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) =>
      api<CardMetadata>(`/attendance/cards/students/${student.studentId}`, { signal }),
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchOnReconnect: 'always',
  })
  const photo = useQuery({
    queryKey: ['attendance-card-photo', scope, student.studentId, query.dataUpdatedAt],
    queryFn: async ({ signal }) => {
      const response = await request(`/attendance/cards/students/${student.studentId}/photo`, {
        signal,
      })
      const blob = await response.blob()
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(blob.type))
        throw new TypeError('تعذر تحميل صورة الطفل')
      return blob
    },
    enabled: query.isSuccess && !query.isError && !query.isPaused && query.data.photoAvailable,
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: true,
    refetchOnReconnect: 'always',
  })
  const [issued, setIssued] = useState<IssuedCard | null>(null)
  const [busy, setBusy] = useState<'issue' | 'revoke' | 'print' | 'nfc' | null>(null)
  const [confirm, setConfirm] = useState<'replace' | 'revoke' | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [photoSaving, setPhotoSaving] = useState(false)
  const alive = useRef(false)
  const command = useRef(false)
  const nfc = useRef<AbortController | null>(null)
  useEffect(() => {
    alive.current = true
    const stopWriting = () => nfc.current?.abort()
    const visibility = () => {
      if (document.visibilityState === 'hidden') stopWriting()
    }
    window.addEventListener('pagehide', stopWriting)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      alive.current = false
      nfc.current?.abort()
      window.removeEventListener('pagehide', stopWriting)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [])
  const eligible =
    student.studentStatus === 'active' &&
    Boolean(student.classId) &&
    student.classStatus === 'active'
  useEffect(() => {
    if (query.isError || query.isPaused || !directoryReady || !eligible) nfc.current?.abort()
  }, [query.isError, query.isPaused, directoryReady, eligible])
  const ready =
    directoryReady &&
    query.isSuccess &&
    !query.isFetching &&
    !query.isError &&
    !query.isPaused &&
    !photoSaving
  const activeIssued =
    issued &&
    eligible &&
    query.isSuccess &&
    !query.isError &&
    !query.isPaused &&
    query.data.card?.id === issued.card.id
      ? issued
      : null
  const photoForbidden = photo.error instanceof ApiError && photo.error.status === 403

  const recover = async (error: unknown) => {
    if (!alive.current) return
    setProblem(
      error instanceof ApiError && error.status === 409
        ? 'الكارت اتغير من جلسة أخرى. تم تحديث حالته؛ راجعها قبل المحاولة مرة أخرى.'
        : errorMessage(error),
    )
    if (
      error instanceof ApiError &&
      (error.status === 403 || error.status === 404 || error.status === 409)
    ) {
      setIssued(null)
      await query.refetch()
    }
  }

  const issue = async () => {
    if (!ready || !eligible || command.current) return
    command.current = true
    setBusy('issue')
    setProblem(null)
    setMessage(null)
    setConfirm(null)
    try {
      // Keep the credential out of the query/mutation caches and all persistent storage.
      const result = await api<Omit<IssuedCard, 'qr'>>(
        `/attendance/cards/students/${student.studentId}`,
        {
          method: 'POST',
          body: { expectedCardId: query.data.card?.id ?? null },
        },
      )
      if (!alive.current) return
      if (
        result.studentId !== student.studentId ||
        !/^fk-attendance:v1:[A-Za-z0-9_-]{43}$/.test(result.token)
      )
        throw new TypeError('Invalid attendance card token')
      client.setQueryData<CardMetadata>(key, { ...query.data, card: result.card })
      void client.invalidateQueries({ queryKey: ['attendance-card-directory', directoryScope] })
      setIssued({ ...result, qr: '' })
      const qr = await QRCode.toDataURL(result.token, {
        errorCorrectionLevel: 'M',
        width: 560,
        margin: 4,
        color: { dark: '#000000ff', light: '#ffffffff' },
      })
      if (!alive.current) return
      setIssued({ ...result, qr })
      setMessage(
        'تم إصدار الكارت. اطبعه الآن أو اكتب الرمز على NFC؛ إعادة الإصدار تلغي الكارت السابق.',
      )
    } catch (error) {
      await recover(error)
    } finally {
      command.current = false
      if (alive.current) setBusy(null)
    }
  }

  const revoke = async () => {
    if (!ready || !query.data.card || command.current) return
    command.current = true
    setBusy('revoke')
    setProblem(null)
    setMessage(null)
    setConfirm(null)
    try {
      await api(`/attendance/cards/${query.data.card.id}/revoke`, { method: 'POST', body: {} })
      if (!alive.current) return
      setIssued(null)
      client.setQueryData<CardMetadata>(key, { ...query.data, card: null })
      void client.invalidateQueries({ queryKey: ['attendance-card-directory', directoryScope] })
      setMessage('تم إلغاء الكارت. لن يتمكن من تسجيل الحضور مرة أخرى.')
    } catch (error) {
      await recover(error)
    } finally {
      command.current = false
      if (alive.current) setBusy(null)
    }
  }

  const print = async () => {
    if (!ready || !activeIssued?.qr || !query.data.photoAvailable || command.current) return
    command.current = true
    setBusy('print')
    setProblem(null)
    try {
      const [latest, identity] = await Promise.all([query.refetch(), refreshStudent()])
      if (!alive.current) return
      if (
        !latest.isSuccess ||
        latest.isPaused ||
        latest.isError ||
        latest.data.card?.id !== activeIssued.card.id ||
        !latest.data.photoAvailable ||
        identity?.studentStatus !== 'active' ||
        identity.classStatus !== 'active' ||
        identity.classId !== student.classId
      ) {
        setIssued(null)
        setProblem('تعذر التأكد من صلاحية الكارت. حدّث الحالة قبل الطباعة.')
        return
      }
      // A fresh metadata response mounts a new protected-photo request. Wait for that
      // response and the browser's image decoding before entering the print dialog.
      await client.fetchQuery({
        queryKey: ['attendance-card-photo', scope, student.studentId, latest.dataUpdatedAt],
        queryFn: async ({ signal }) => {
          const response = await request(`/attendance/cards/students/${student.studentId}/photo`, {
            signal,
          })
          const blob = await response.blob()
          if (!['image/jpeg', 'image/png', 'image/webp'].includes(blob.type))
            throw new TypeError('تعذر تحميل صورة الطفل')
          return blob
        },
        staleTime: 0,
        gcTime: 0,
      })
      if (!alive.current) return
      await document.fonts.ready
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      )
      const card = document.querySelector('[data-fk-attendance-card]')
      const images = [...(card?.querySelectorAll<HTMLImageElement>('img') ?? [])]
      if (!card?.querySelector('[data-student-photo]'))
        throw new Error('انتظر اكتمال تحميل صورة الطفل ثم حاول الطباعة مرة أخرى.')
      await Promise.all(images.map((image) => image.decode()))
      if (
        alive.current &&
        document.querySelector('[data-fk-attendance-card]')?.getAttribute('data-card-id') ===
          activeIssued.card.id
      )
        window.print()
    } catch (error) {
      await recover(error)
    } finally {
      command.current = false
      if (alive.current) setBusy(null)
    }
  }

  const writeNfc = async () => {
    if (!ready || !activeIssued || command.current) return
    const abort = new AbortController()
    nfc.current = abort
    command.current = true
    setBusy('nfc')
    setProblem(null)
    setMessage('قرّب كارت NFC من الجهاز لكتابة رمز الحضور عليه.')
    try {
      await writeAttendanceNfc(activeIssued.token, abort.signal)
      if (alive.current) setMessage('تمت كتابة رمز الحضور على كارت NFC.')
    } catch (error) {
      if (!alive.current) return
      setMessage(null)
      if (!abort.signal.aborted)
        setProblem(
          error instanceof DOMException && error.name === 'NotAllowedError'
            ? 'لم يتم السماح باستخدام NFC. راجع إذن المتصفح وحاول مرة أخرى.'
            : 'تعذرت كتابة الكارت. تأكد من توافقه مع NDEF واقترابه من الجهاز، ثم حاول مرة أخرى.',
        )
    } finally {
      nfc.current = null
      command.current = false
      if (alive.current) setBusy(null)
    }
  }

  if (photoForbidden)
    return (
      <Alert tone="danger">
        ليست لديك صلاحية عرض الكارت وصورة الطفل. حدّث الصفحة لمراجعة الصلاحيات.
      </Alert>
    )

  return (
    <>
      <style>{STUDENT_ID_PRINT_STYLES}</style>
      {message ? <Alert tone="success">{message}</Alert> : null}
      {problem ? <Alert tone="danger">{problem}</Alert> : null}
      <QueryState query={query}>
        {(data) => (
          <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[1fr_27rem]">
            <Card className="space-y-4 rounded-2xl shadow-none">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 className="text-lg font-semibold">{student.studentName}</h2>
                  <p className="mt-1 text-sm text-muted">{className}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Badge tone={student.studentStatus === 'active' ? 'success' : 'neutral'}>
                    {STATUS_LABELS[student.studentStatus]}
                  </Badge>
                  <Badge tone={data.card ? 'success' : 'neutral'}>
                    {data.card ? 'كارت نشط' : 'بدون كارت نشط'}
                  </Badge>
                </div>
              </div>
              {!eligible ? (
                <Alert tone="warning">
                  إصدار كارت جديد غير متاح: يلزم طالب نشط داخل فصل نشط. يمكنك إلغاء الكارت الحالي.
                </Alert>
              ) : null}
              {data.card ? (
                <p className="text-sm text-muted">
                  تاريخ الإصدار: {formatDateTime(data.card.issuedAt)}
                </p>
              ) : null}
              <p className="text-sm leading-relaxed text-muted">
                رمز الكارت مستقل عن رقم الطالب. يُعرض عند الإصدار فقط؛ لو قفلت الصفحة أو الكارت ضاع،
                أصدر بديلًا لإلغاء السابق وطباعة رمز جديد.
              </p>
              <div className="space-y-2 rounded-xl bg-fg/5 p-3">
                <p className="text-sm leading-relaxed text-muted">
                  {data.photoAvailable
                    ? 'الكارت يستخدم صورة الطفل المسجلة. يمكنك تغييرها هنا قبل الطباعة.'
                    : 'أضف صورة الطفل قبل طباعة الكارت. ستظهر بعد اكتمال فحص الصورة.'}
                </p>
                {canWrite(me, 'students') && can(me, 'files.write') ? (
                  <FileUploadButton
                    purpose="student_photo"
                    branchId={data.branchId}
                    accept="image/jpeg,image/png,image/webp"
                    label={data.photoAvailable ? 'تغيير صورة الطفل' : 'إضافة صورة الطفل'}
                    onUploaded={async (file) => {
                      if (!alive.current) return
                      setPhotoSaving(true)
                      setProblem(null)
                      try {
                        await api(`/students/${student.studentId}`, {
                          method: 'PATCH',
                          body: { photoFileId: file.id },
                        })
                        if (!alive.current) return
                        await query.refetch()
                        if (alive.current)
                          setMessage(
                            'تم حفظ الصورة. اضغط تحديث الحالة بعد اكتمال الفحص لعرضها على الكارت.',
                          )
                      } finally {
                        if (alive.current) setPhotoSaving(false)
                      }
                    }}
                  />
                ) : !data.photoAvailable ? (
                  <p className="text-sm text-muted">اطلب من مسؤول بيانات الطلاب إضافة الصورة.</p>
                ) : null}
                {data.photoAvailable && photo.isError ? (
                  <Alert tone="danger">تعذر تحميل صورة الطفل. حدّث الحالة قبل طباعة الكارت.</Alert>
                ) : null}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  disabled={!ready || !eligible || busy !== null}
                  loading={busy === 'issue'}
                  onClick={() => (data.card ? setConfirm('replace') : void issue())}
                >
                  <CreditCard className="size-4" aria-hidden />
                  {data.card ? 'إصدار كارت بديل' : 'إصدار كارت حضور'}
                </Button>
                {data.card ? (
                  <Button
                    variant="outline"
                    disabled={!ready || busy !== null}
                    loading={busy === 'revoke'}
                    onClick={() => setConfirm('revoke')}
                  >
                    <Trash2 className="size-4" aria-hidden />
                    إلغاء الكارت
                  </Button>
                ) : null}
                <Button
                  variant="ghost"
                  disabled={busy !== null}
                  loading={query.isFetching}
                  onClick={() => void query.refetch()}
                >
                  <RefreshCw className="size-4" aria-hidden />
                  تحديث الحالة
                </Button>
              </div>
              {activeIssued ? (
                <div className="space-y-3 border-t border-border pt-4">
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="outline"
                      disabled={
                        !ready ||
                        !activeIssued.qr ||
                        busy !== null ||
                        !data.photoAvailable ||
                        !photo.isSuccess ||
                        photo.isFetching ||
                        photo.isError ||
                        photo.isPaused
                      }
                      loading={busy === 'print'}
                      onClick={() => void print()}
                    >
                      <Printer className="size-4" aria-hidden />
                      طباعة الكارت
                    </Button>
                    <Button
                      variant="outline"
                      disabled={!ready || busy !== null || !attendanceNfcAvailable()}
                      loading={busy === 'nfc'}
                      onClick={() => void writeNfc()}
                    >
                      <CreditCard className="size-4" aria-hidden />
                      كتابة كارت NFC
                    </Button>
                    {busy === 'nfc' ? (
                      <Button variant="ghost" onClick={() => nfc.current?.abort()}>
                        إيقاف الكتابة
                      </Button>
                    ) : null}
                  </div>
                  {!attendanceNfcAvailable() ? (
                    <p className="text-xs leading-relaxed text-muted">
                      كتابة NFC تحتاج متصفحًا يدعم Web NFC واتصال HTTPS أو localhost. يمكنك طباعة QR
                      واستخدامه على باقي الأجهزة.
                    </p>
                  ) : null}
                </div>
              ) : null}
            </Card>
            <Card className="min-w-0 space-y-4 rounded-2xl shadow-none">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-semibold">معاينة كارت ID</h3>
                <span dir="ltr" className="text-xs text-muted">
                  85.6 × 53.98 mm
                </span>
              </div>
              <StudentIdCard
                identity={data}
                cardId={activeIssued?.card.id}
                qr={activeIssued?.qr || undefined}
                photo={
                  photo.isSuccess && !photo.isError && !photo.isPaused ? photo.data : undefined
                }
                photoLoading={data.photoAvailable && photo.isPending}
              />
              <p className="text-xs leading-relaxed text-muted">
                للطباعة بحجم ID اختر المقياس 100% أو «الحجم الفعلي» وألغِ رؤوس وتذييلات المتصفح.
                المعاينة تتناسب مع الشاشة.
              </p>
            </Card>
          </div>
        )}
      </QueryState>
      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(open) => {
          if (!open && !busy) setConfirm(null)
        }}
        title={confirm === 'revoke' ? 'إلغاء كارت الحضور' : 'إصدار كارت بديل'}
        description={
          confirm === 'revoke'
            ? 'الكارت الحالي لن يتمكن من تسجيل الحضور. يمكن إصدار كارت جديد لاحقًا.'
            : 'سيتم إلغاء الكارت السابق فور إصدار البديل. اطبع الرمز الجديد أو اكتبه على NFC.'
        }
        confirmLabel={confirm === 'revoke' ? 'إلغاء الكارت' : 'إصدار البديل'}
        danger={confirm === 'revoke'}
        loading={busy !== null}
        onConfirm={() => void (confirm === 'revoke' ? revoke() : issue())}
      />
    </>
  )
}
