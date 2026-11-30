'use client'

import type {
  StaffAttendanceCardDirectoryUser,
  StaffAttendanceCardIssue,
  StaffAttendanceCardMetadata,
} from '@fk/shared'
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
import { QueryState } from '@/components/query-state'
import { StaffIdCard, STAFF_ID_PRINT_STYLES } from '@/components/staff-id-card'
import { api, ApiError, request, type Page } from '@/lib/api'
import { attendanceNfcAvailable, writeStaffAttendanceNfc } from '@/lib/attendance-nfc'
import { useBranch } from '@/lib/branch'
import { errorMessage } from '@/lib/errors'
import { formatDateTime, ROLE_LABELS, STATUS_LABELS } from '@/lib/format'
import { useDebounced } from '@/lib/hooks'
import { can, canWrite, useMe } from '@/lib/session'

type IssuedCard = StaffAttendanceCardIssue & { qr: string }

class CardPrintError extends Error {}

async function fetchPhoto(userId: string, branchId: string, signal?: AbortSignal) {
  const response = await request(`/attendance/staff/cards/users/${userId}/photo`, {
    query: { branchId },
    signal,
  })
  const blob = await response.blob()
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(blob.type))
    throw new TypeError('تعذر تحميل صورة الموظف')
  return blob
}

export default function StaffAttendanceCardsPage() {
  const me = useMe()
  const { branchId } = useBranch()
  const allowed =
    (me.role === 'super_admin' || me.role === 'branch_manager') &&
    canWrite(me, 'attendance') &&
    can(me, 'attendance.read') &&
    can(me, 'attendance.write')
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
        title="كروت الموظفين"
        description="كارت ID بصورة الموظف واسمه ودوره وفرعه، لتسجيل الحضور والانصراف باستخدام QR أو NFC."
        actions={
          <div className="flex flex-wrap gap-2">
            <Link href="/app/attendance/staff-scan" className={buttonClasses('outline')}>
              مسح كروت الموظفين
            </Link>
            <Link href="/app/attendance/cards" className={buttonClasses('outline')}>
              كروت الطلاب
            </Link>
            <Link href="/app/attendance" className={buttonClasses('outline')}>
              <ArrowRight className="size-4" aria-hidden />
              العودة للحضور
            </Link>
          </div>
        }
      />
      {allowed ? (
        <CardDirectory key={scope} scope={scope} />
      ) : (
        <Alert tone="danger">
          إصدار كروت الموظفين وإلغاؤها متاح لمدير النظام ومدير الفرع بصلاحية تسجيل الحضور.
        </Alert>
      )}
    </>
  )
}

function CardDirectory({ scope }: { scope: string }) {
  const { branches, defaultBranchId } = useBranch()
  const [branchId, setBranchId] = useState(defaultBranchId ?? '')
  const [search, setSearch] = useState('')
  const [userId, setUserId] = useState('')
  const q = useDebounced(search.trim())
  const selectedBranch = branches.some((branch) => branch.id === branchId) ? branchId : ''
  const directoryQuery = { branchId: selectedBranch, q: q || null }
  const directory = useInfiniteQuery({
    queryKey: ['staff-attendance-card-directory', scope, directoryQuery],
    queryFn: ({ pageParam, signal }) =>
      api<Page<StaffAttendanceCardDirectoryUser>>('/attendance/staff/cards', {
        query: { ...directoryQuery, cursor: pageParam, limit: 30 },
        signal,
      }),
    enabled: Boolean(selectedBranch),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchOnReconnect: 'always',
  })
  const employees =
    selectedBranch && directory.isSuccess && !directory.isError && !directory.isPaused
      ? directory.data.pages.flatMap((page) => page.items)
      : []
  const chosenEmployee = employees.find((employee) => employee.userId === userId)
  const ready =
    Boolean(selectedBranch) &&
    directory.isSuccess &&
    !directory.isFetching &&
    !directory.isPaused &&
    !directory.isError &&
    q === search.trim()
  return (
    <div className="flex flex-col gap-4">
      <Card className="grid gap-3 rounded-2xl shadow-none sm:grid-cols-3">
        <Field label="الفرع">
          {(props) => (
            <Select
              {...props}
              value={selectedBranch}
              onChange={(event) => {
                setBranchId(event.target.value)
                setUserId('')
              }}
            >
              <option value="">اختر الفرع</option>
              {branches.map((branch) => (
                <option key={branch.id} value={branch.id}>
                  {branch.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="بحث عن موظف">
          {(props) => (
            <Input
              {...props}
              value={search}
              maxLength={100}
              onChange={(event) => {
                setSearch(event.target.value)
                setUserId('')
              }}
              placeholder="اسم الموظف"
            />
          )}
        </Field>
        <Field label="الموظف">
          {(props) => (
            <Select
              {...props}
              value={chosenEmployee?.userId ?? ''}
              disabled={!ready}
              onChange={(event) => setUserId(event.target.value)}
            >
              <option value="">اختر الموظف</option>
              {employees.map((employee) => (
                <option key={employee.userId} value={employee.userId}>
                  {employee.userName}
                  {employee.userStatus !== 'active'
                    ? ` — ${STATUS_LABELS[employee.userStatus]}`
                    : ''}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </Card>
      <p className="text-sm leading-relaxed text-muted">
        تشمل القائمة موظفي الفرع غير النشطين لإلغاء كروتهم القديمة. إصدار الكارت يحتاج موظفًا نشطًا
        مرتبطًا بالفرع المختار.
      </p>
      {!selectedBranch ? (
        <EmptyState title="اختر الفرع لعرض الموظفين وإدارة كروتهم" />
      ) : (
        <QueryState
          query={directory}
          onRetry={() =>
            directory.isFetchNextPageError ? directory.fetchNextPage() : directory.refetch()
          }
        >
          {() => (
            <>
              {employees.length ? (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm text-muted">تم تحميل {employees.length} موظفًا</p>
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
              {!employees.length ? (
                <EmptyState title="لا يوجد موظفون مطابقون للبحث" />
              ) : chosenEmployee ? (
                <StaffCardEditor
                  key={`${scope}:${selectedBranch}:${q}:${chosenEmployee.userId}`}
                  scope={`${scope}:${selectedBranch}:${q}`}
                  employee={chosenEmployee}
                  branchId={selectedBranch}
                  directoryReady={ready}
                  directoryScope={scope}
                  refreshEmployee={async () => {
                    const latest = await directory.refetch()
                    if (!latest.isSuccess || latest.isPaused || latest.isError) return null
                    return (
                      latest.data.pages
                        .flatMap((page) => page.items)
                        .find((row) => row.userId === chosenEmployee.userId) ?? null
                    )
                  }}
                />
              ) : (
                <EmptyState
                  icon={<ContactRound className="size-10" />}
                  title="اختر الموظف لإدارة كارت الحضور والانصراف"
                  description="تُعرض هنا بيانات كارت الموظف الأساسية."
                />
              )}
            </>
          )}
        </QueryState>
      )}
    </div>
  )
}

function StaffCardEditor({
  employee,
  branchId,
  scope,
  directoryReady,
  directoryScope,
  refreshEmployee,
}: {
  employee: StaffAttendanceCardDirectoryUser
  branchId: string
  scope: string
  directoryReady: boolean
  directoryScope: string
  refreshEmployee: () => Promise<StaffAttendanceCardDirectoryUser | null>
}) {
  const me = useMe()
  const client = useQueryClient()
  const key = ['staff-attendance-card', scope, employee.userId]
  const path = `/attendance/staff/cards/users/${employee.userId}`
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) =>
      api<StaffAttendanceCardMetadata>(path, { query: { branchId }, signal }),
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchOnReconnect: 'always',
  })
  const photo = useQuery({
    queryKey: ['staff-attendance-card-photo', scope, employee.userId, query.dataUpdatedAt],
    queryFn: ({ signal }) => fetchPhoto(employee.userId, branchId, signal),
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
  const loadedPhoto = useRef<{ blob: Blob; image: HTMLImageElement } | null>(null)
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
    employee.userStatus === 'active' &&
    query.isSuccess &&
    query.data.userStatus === 'active' &&
    query.data.branchId === branchId &&
    query.data.userId === employee.userId
  const photoForbidden = photo.error instanceof ApiError && photo.error.status === 403
  useEffect(() => {
    if (query.isError || query.isPaused || !directoryReady || !eligible || photoForbidden)
      nfc.current?.abort()
  }, [query.isError, query.isPaused, directoryReady, eligible, photoForbidden])
  const ready =
    directoryReady &&
    query.isSuccess &&
    !query.isFetching &&
    !query.isError &&
    !query.isPaused &&
    !photoSaving &&
    !photoForbidden
  const activeIssued =
    issued &&
    eligible &&
    query.isSuccess &&
    !query.isError &&
    !query.isPaused &&
    query.data.card?.id === issued.card.id
      ? issued
      : null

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
      const result = await api<StaffAttendanceCardIssue>(path, {
        method: 'POST',
        body: { branchId, expectedCardId: query.data.card?.id ?? null },
      })
      if (!alive.current) return
      if (
        result.userId !== employee.userId ||
        !/^fk-staff-attendance:v1:[A-Za-z0-9_-]{43}$/.test(result.token)
      )
        throw new TypeError('Invalid staff attendance card token')
      client.setQueryData<StaffAttendanceCardMetadata>(key, { ...query.data, card: result.card })
      void client.invalidateQueries({
        queryKey: ['staff-attendance-card-directory', directoryScope],
      })
      setIssued({ ...result, qr: '' })
      const qr = await QRCode.toDataURL(result.token, {
        errorCorrectionLevel: 'M',
        width: 560,
        margin: 4,
        color: { dark: '#000000ff', light: '#ffffffff' },
      })
      if (!alive.current) return
      setIssued({ ...result, qr })
      setMessage('تم إصدار الكارت. اطبعه الآن أو اكتب رمزه على NFC؛ إصدار البديل يلغي السابق.')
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
      await api(path, {
        method: 'DELETE',
        query: { branchId, expectedCardId: query.data.card.id },
      })
      if (!alive.current) return
      setIssued(null)
      client.setQueryData<StaffAttendanceCardMetadata>(key, { ...query.data, card: null })
      void client.invalidateQueries({
        queryKey: ['staff-attendance-card-directory', directoryScope],
      })
      setMessage('تم إلغاء الكارت. لن يتمكن من تسجيل حضور أو انصراف جديد.')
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
      const [latest, identity] = await Promise.all([query.refetch(), refreshEmployee()])
      if (!alive.current) return
      if (
        !latest.isSuccess ||
        latest.isPaused ||
        latest.isError ||
        latest.data.card?.id !== activeIssued.card.id ||
        !latest.data.photoAvailable ||
        latest.data.userStatus !== 'active' ||
        latest.data.branchId !== branchId ||
        identity?.userStatus !== 'active' ||
        identity.branchId !== branchId
      ) {
        setIssued(null)
        setProblem('تعذر التأكد من صلاحية الكارت. حدّث الحالة قبل الطباعة.')
        return
      }
      const printPhoto = await client.fetchQuery({
        queryKey: ['staff-attendance-card-photo', scope, employee.userId, latest.dataUpdatedAt],
        queryFn: ({ signal }) => fetchPhoto(employee.userId, branchId, signal),
        staleTime: 0,
        gcTime: 0,
      })
      if (!alive.current) return
      await document.fonts.ready
      // Query completion precedes React committing the refreshed photo and its load event.
      // Wait for this exact protected Blob, rather than decoding a URL being replaced.
      const deadline = performance.now() + 8000
      let image: HTMLImageElement | null = null
      while (alive.current) {
        const current = loadedPhoto.current
        if (
          current?.blob === printPhoto &&
          current.image.isConnected &&
          current.image.complete &&
          current.image.naturalWidth > 0
        ) {
          image = current.image
          break
        }
        if (performance.now() >= deadline)
          throw new CardPrintError('تعذر تجهيز صورة الموظف للطباعة. حدّث الحالة ثم حاول مرة أخرى.')
        await new Promise<void>((resolve) => setTimeout(resolve, 50))
      }
      if (!alive.current) return
      const card = document.querySelector('[data-fk-staff-attendance-card]')
      if (!image || !card?.contains(image))
        throw new CardPrintError(
          'تغيرت صورة الكارت أثناء تجهيز الطباعة. حدّث الحالة ثم حاول مرة أخرى.',
        )
      try {
        await Promise.all(
          [...card.querySelectorAll<HTMLImageElement>('img')].map((item) => item.decode()),
        )
      } catch {
        throw new CardPrintError('تعذر تجهيز صور الكارت للطباعة. حدّث الحالة ثم حاول مرة أخرى.')
      }
      if (
        alive.current &&
        image.isConnected &&
        loadedPhoto.current?.blob === printPhoto &&
        document.querySelector('[data-fk-staff-attendance-card]')?.getAttribute('data-card-id') ===
          activeIssued.card.id
      )
        window.print()
      else if (alive.current)
        throw new CardPrintError('تغير الكارت أثناء تجهيز الطباعة. حدّث الحالة ثم حاول مرة أخرى.')
    } catch (error) {
      if (error instanceof CardPrintError) {
        if (alive.current) setProblem(error.message)
      } else await recover(error)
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
    setMessage('قرّب كارت NFC من الجهاز لكتابة رمز الموظف عليه.')
    try {
      await writeStaffAttendanceNfc(activeIssued.token, abort.signal)
      if (alive.current) setMessage('تمت كتابة رمز الحضور والانصراف على كارت NFC.')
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
        ليست لديك صلاحية عرض الكارت وصورة الموظف. حدّث الصفحة لمراجعة الصلاحيات.
      </Alert>
    )

  return (
    <>
      <style>{STAFF_ID_PRINT_STYLES}</style>
      {message ? <Alert tone="success">{message}</Alert> : null}
      {problem ? <Alert tone="danger">{problem}</Alert> : null}
      <QueryState query={query}>
        {(data) => (
          <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[1fr_27rem]">
            <Card className="space-y-4 rounded-2xl shadow-none">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 className="text-lg font-semibold">{data.userName}</h2>
                  <p className="mt-1 text-sm text-muted">
                    {ROLE_LABELS[data.role] ?? data.role} — {data.branchName}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Badge tone={data.userStatus === 'active' ? 'success' : 'neutral'}>
                    {STATUS_LABELS[data.userStatus]}
                  </Badge>
                  <Badge tone={data.card ? 'success' : 'neutral'}>
                    {data.card ? 'كارت نشط' : 'بدون كارت نشط'}
                  </Badge>
                </div>
              </div>
              {!eligible ? (
                <Alert tone="warning">
                  يلزم موظف نشط مرتبط بالفرع لإصدار كارت جديد. يمكنك إلغاء الكارت الحالي.
                </Alert>
              ) : null}
              {data.card ? (
                <p className="text-sm text-muted">
                  تاريخ الإصدار: {formatDateTime(data.card.issuedAt)}
                </p>
              ) : null}
              <p className="text-sm leading-relaxed text-muted">
                يُعرض رمز الكارت عند الإصدار فقط. لو قفلت الصفحة أو الكارت ضاع، أصدر بديلًا لطباعة
                رمز جديد.
              </p>
              <div className="space-y-2 rounded-xl bg-fg/5 p-3">
                <p className="text-sm leading-relaxed text-muted">
                  {data.photoAvailable
                    ? 'الكارت يستخدم صورة الموظف المسجلة. يمكنك تغييرها هنا قبل الطباعة.'
                    : 'أضف صورة الموظف قبل طباعة الكارت. ستظهر بعد اكتمال فحص الصورة.'}
                </p>
                {can(me, 'files.write') ? (
                  <fieldset disabled={!ready || busy !== null}>
                    <FileUploadButton
                      purpose="staff_photo"
                      branchId={branchId}
                      accept="image/jpeg,image/png,image/webp"
                      label={data.photoAvailable ? 'تغيير صورة الموظف' : 'إضافة صورة الموظف'}
                      onUploaded={async (file) => {
                        if (!alive.current) return
                        setPhotoSaving(true)
                        setProblem(null)
                        try {
                          await api(`${path}/photo`, {
                            method: 'PUT',
                            body: { branchId, photoFileId: file.id },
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
                  </fieldset>
                ) : !data.photoAvailable ? (
                  <p className="text-sm text-muted">إضافة الصورة تحتاج صلاحية رفع الملفات.</p>
                ) : null}
                {data.photoAvailable && photo.isError ? (
                  <Alert tone="danger">تعذر تحميل صورة الموظف. حدّث الحالة قبل طباعة الكارت.</Alert>
                ) : null}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  disabled={!ready || !eligible || busy !== null}
                  loading={busy === 'issue'}
                  onClick={() => (data.card ? setConfirm('replace') : void issue())}
                >
                  <CreditCard className="size-4" aria-hidden />
                  {data.card ? 'إصدار كارت بديل' : 'إصدار كارت موظف'}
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
              <StaffIdCard
                identity={data}
                cardId={activeIssued?.card.id}
                qr={activeIssued?.qr || undefined}
                photo={
                  photo.isSuccess && !photo.isError && !photo.isPaused ? photo.data : undefined
                }
                photoLoading={data.photoAvailable && photo.isPending}
                onPhotoReady={(blob, image) => {
                  loadedPhoto.current = { blob, image }
                }}
              />
              <p className="text-xs leading-relaxed text-muted">
                للطباعة بحجم ID اختر المقياس 100% أو «الحجم الفعلي» وألغِ رؤوس وتذييلات المتصفح.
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
        title={confirm === 'revoke' ? 'إلغاء كارت الموظف' : 'إصدار كارت بديل'}
        description={
          confirm === 'revoke'
            ? 'الكارت الحالي لن يتمكن من تسجيل حضور أو انصراف جديد. يمكنك إصدار كارت جديد لاحقًا.'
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
