'use client'

import { canOperation, type StaffAttendanceMovement } from '@fk/shared'
import {
  Alert,
  Button,
  Dialog,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Select,
  buttonClasses,
} from '@fk/ui'
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import Link from 'next/link'
import { useState } from 'react'
import { QueryState } from '@/components/query-state'
import { api, type Page } from '@/lib/api'
import { useBranch, type Branch } from '@/lib/branch'
import { today } from '@/lib/format'
import { errorMessage } from '@/lib/errors'
import { useMe } from '@/lib/session'

type MovementsPage = Page<StaffAttendanceMovement> & { timezone: string }
const sources = { qr: 'QR', nfc: 'NFC', usb: 'قارئ خارجي', review: 'إغلاق بواسطة المدير' }
type OpenSession = {
  sessionId: string
  userId: string
  userName: string
  branchId: string
  workDate: string
  checkIn: string
}

export default function StaffMovementsPage() {
  const me = useMe()
  const manager = me.role === 'super_admin' || me.role === 'branch_manager'
  const allowed =
    (manager &&
      me.permissions.includes('attendance') &&
      me.permissions.includes('attendance.read')) ||
    (me.role === 'custom_staff' &&
      me.scopeMode === 'branches' &&
      canOperation(me.role, me.permissions, 'attendance.staff.scan'))
  const scope = JSON.stringify([
    me.id,
    me.role,
    me.customRoleId,
    me.scopeMode,
    me.permissions,
    me.branchIds,
  ])
  return (
    <div className="space-y-5">
      <PageHeader
        title="سجل حركات الموظفين"
        description="الحركات الأصلية المسجلة بالكارت. يوم الحضور هو تاريخ الدخول، وقد يقع الانصراف في اليوم التالي."
        actions={
          <Link href="/app/attendance/staff-scan" className={buttonClasses()}>
            مسح الموظفين
          </Link>
        }
      />
      <Link href="/app/attendance" className="text-sm text-link underline">
        كشف الحضور
      </Link>
      {allowed ? (
        <MovementDirectory key={scope} scope={scope} />
      ) : (
        <Alert tone="danger">ليس لديك صلاحية عرض حركات الموظفين في الفروع.</Alert>
      )}
    </div>
  )
}

function MovementDirectory({ scope }: { scope: string }) {
  const me = useMe()
  const manager =
    (me.role === 'super_admin' || me.role === 'branch_manager') &&
    me.permissions.includes('attendance.write')
  const { defaultBranchId } = useBranch()
  const [chosenBranch, setChosenBranch] = useState('')
  const [date, setDate] = useState(today())
  const branches = useQuery({
    queryKey: ['staff-scan-branches', scope],
    queryFn: ({ signal }) => api<Page<Branch>>('/branches', { signal }),
    staleTime: 0,
    refetchOnWindowFocus: 'always',
    refetchOnReconnect: 'always',
  })
  const options =
    branches.isSuccess && !branches.isError && !branches.isPaused ? branches.data.items : []
  const branchId = chosenBranch || defaultBranchId || ''
  const ready =
    branches.isSuccess &&
    !branches.isError &&
    !branches.isPaused &&
    options.some((branch) => branch.id === branchId) &&
    /^\d{4}-\d{2}-\d{2}$/.test(date)
  const movements = useInfiniteQuery({
    queryKey: ['staff-attendance-movements', scope, branchId, date],
    queryFn: ({ pageParam, signal }) =>
      api<MovementsPage>('/attendance/staff/movements', {
        query: { branchId, date, limit: 50, cursor: pageParam },
        signal,
      }),
    enabled: ready,
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    staleTime: 0,
    refetchOnWindowFocus: 'always',
    refetchOnReconnect: 'always',
    refetchInterval: 5000,
  })
  return (
    <div className="space-y-4">
      <div className="grid gap-4 rounded-2xl border border-line bg-surface p-5 sm:grid-cols-2">
        <Field label="فرع الحركات">
          {(props) => (
            <Select
              {...props}
              value={branchId}
              onChange={(event) => setChosenBranch(event.target.value)}
            >
              <option value="">اختر الفرع</option>
              {branchId && !options.some((branch) => branch.id === branchId) && (
                <option value={branchId}>الفرع المحدد غير متاح حاليًا</option>
              )}
              {options.map((branch) => (
                <option key={branch.id} value={branch.id}>
                  {branch.name}
                  {branch.status !== 'active' ? ' — غير نشط' : ''}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="يوم الحضور">
          {(props) => (
            <Input
              {...props}
              type="date"
              value={date}
              onChange={(event) => setDate(event.target.value)}
            />
          )}
        </Field>
      </div>
      <p className="text-sm leading-7 text-muted">
        يتحدث السجل تلقائيًا كل 5 ثوانٍ أثناء فتح الصفحة. اليوم الفارغ أو الانصراف غير المسجل يحتاج
        مراجعة؛ لا يعني غيابًا ولا يضيف خصمًا. تعديل الحضور اليدوي والرواتب إجراء منفصل.
      </p>
      {branches.isError && (
        <Alert tone="danger">
          تعذر تحديث الفروع.{' '}
          <button className="underline" onClick={() => void branches.refetch()}>
            إعادة المحاولة
          </button>
        </Alert>
      )}
      {!ready ? (
        <Alert>اختر فرعًا وتاريخًا لعرض الحركات.</Alert>
      ) : (
        <QueryState query={movements}>
          {(data) => {
            const items = data.pages.flatMap((page) => page.items)
            const timezone = data.pages[0]?.timezone ?? 'Africa/Cairo'
            const format = new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
              timeZone: timezone,
              year: 'numeric',
              month: '2-digit',
              day: '2-digit',
              hour: '2-digit',
              minute: '2-digit',
            })
            return items.length ? (
              <>
                <div className="overflow-x-auto rounded-2xl border border-line bg-surface">
                  <table
                    className="w-full text-right text-sm"
                    aria-label="حركات حضور وانصراف الموظفين"
                  >
                    <thead className="border-b border-line bg-primary/5">
                      <tr>
                        {['الموظف', 'الحركة', 'وقت التسجيل', 'المصدر'].map((title) => (
                          <th key={title} scope="col" className="whitespace-nowrap px-5 py-4">
                            {title}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {items.map((item) => (
                        <tr key={item.id} className="border-b border-line last:border-0">
                          <td className="min-w-36 px-5 py-4 font-medium">{item.userName}</td>
                          <td className="whitespace-nowrap px-5 py-4">
                            {item.direction === 'check_in' ? 'حضور' : 'انصراف'}
                          </td>
                          <td className="whitespace-nowrap px-5 py-4">
                            {format.format(new Date(item.recordedAt))}
                          </td>
                          <td className="px-5 py-4">
                            <span className="whitespace-nowrap">{sources[item.source]}</span>
                            {item.reviewReason && (
                              <p className="mt-1 max-w-64 min-w-36 text-xs leading-6 text-muted break-words">
                                {item.reviewReason}
                              </p>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="text-xs text-muted">توقيت المؤسسة: {timezone}</p>
                {movements.hasNextPage && (
                  <Button
                    variant="outline"
                    loading={movements.isFetchingNextPage}
                    onClick={() => void movements.fetchNextPage()}
                  >
                    تحميل حركات أقدم
                  </Button>
                )}
              </>
            ) : (
              <EmptyState title="لا توجد حركات مسجلة لهذا اليوم" />
            )
          }}
        </QueryState>
      )}
      {ready && manager && (
        <OpenSessionReview key={`${scope}:${branchId}`} branchId={branchId} scope={scope} />
      )}
    </div>
  )
}

function OpenSessionReview({ branchId, scope }: { branchId: string; scope: string }) {
  const client = useQueryClient()
  const [selected, setSelected] = useState<OpenSession | null>(null)
  const [reason, setReason] = useState('')
  const sessions = useInfiniteQuery({
    queryKey: ['staff-attendance-open-sessions', scope, branchId],
    queryFn: ({ pageParam, signal }) =>
      api<Page<OpenSession> & { timezone: string }>('/attendance/staff/open-sessions', {
        query: { branchId, cursor: pageParam, limit: 30 },
        signal,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    staleTime: 0,
    refetchOnWindowFocus: 'always',
    refetchOnReconnect: 'always',
    refetchInterval: 5000,
  })
  const close = useMutation({
    mutationFn: async () => {
      if (!selected) return
      await api(`/attendance/staff/movements/users/${selected.userId}/close`, {
        method: 'POST',
        body: { branchId, expectedSessionId: selected.sessionId, reason: reason.trim() },
      })
    },
    onSuccess: async () => {
      setSelected(null)
      setReason('')
      await Promise.all([
        client.invalidateQueries({ queryKey: ['staff-attendance-open-sessions'] }),
        client.invalidateQueries({ queryKey: ['staff-attendance-movements'] }),
      ])
    },
  })
  const ready = sessions.isSuccess && !sessions.isError && !sessions.isPaused
  return (
    <section
      aria-label="مراجعة الحضور المفتوح"
      className="space-y-4 rounded-2xl border border-line bg-surface p-5"
    >
      <h2 className="font-bold">حضور لم يسجل انصرافه</h2>
      <p className="text-sm leading-7 text-muted">
        هذه القائمة تشمل كل الأيام. الإغلاق بواسطة المدير يسجل انصرافًا بوقت الخادم الحالي وسبب
        مكتوب؛ وقت الحضور الأصلي يظل محفوظًا. ينفع للمراجعة بعد نقل الموظف أو تعطيل حسابه أو إلغاء
        الكارت.
      </p>
      <QueryState query={sessions}>
        {(data) => {
          const items = data.pages.flatMap((page) => page.items)
          const timezone = data.pages[0]?.timezone ?? 'Africa/Cairo'
          const format = new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
            timeZone: timezone,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
          })
          return items.length ? (
            <>
              <ul className="divide-y divide-line">
                {items.map((session) => (
                  <li
                    key={session.sessionId}
                    className="flex flex-wrap items-center justify-between gap-3 py-3"
                  >
                    <div className="min-w-0">
                      <p className="font-medium break-words">{session.userName}</p>
                      <p className="mt-1 text-sm text-muted">
                        الحضور: {format.format(new Date(session.checkIn))}
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!ready || close.isPending}
                      onClick={() => {
                        close.reset()
                        setReason('')
                        setSelected(session)
                      }}
                    >
                      إغلاق حضور مفتوح
                    </Button>
                  </li>
                ))}
              </ul>
              {sessions.hasNextPage && (
                <Button
                  variant="outline"
                  loading={sessions.isFetchingNextPage}
                  onClick={() => void sessions.fetchNextPage()}
                >
                  تحميل المزيد
                </Button>
              )}
            </>
          ) : (
            <p className="text-sm text-muted">لا يوجد حضور مفتوح في هذا الفرع.</p>
          )
        }}
      </QueryState>
      <Dialog
        open={Boolean(selected)}
        onOpenChange={(open) => {
          if (!open && !close.isPending) setSelected(null)
        }}
        title="إغلاق حضور مفتوح"
        footer={
          <>
            <Button variant="outline" disabled={close.isPending} onClick={() => setSelected(null)}>
              إلغاء
            </Button>
            <Button
              loading={close.isPending}
              disabled={!ready || reason.trim().length < 5}
              onClick={() => close.mutate()}
            >
              تسجيل الانصراف بوقت الآن
            </Button>
          </>
        }
      >
        <p className="mb-4 text-sm leading-7">
          الموظف: {selected?.userName}. سيتم تسجيل وقت الإغلاق الحالي مع السبب، دون تغيير وقت
          الحضور.
        </p>
        <Field label="سبب إغلاق الحضور" required>
          {(props) => (
            <Input
              {...props}
              value={reason}
              maxLength={1000}
              disabled={close.isPending}
              onChange={(event) => setReason(event.target.value)}
              placeholder="مثال: نسي الموظف مسح الكارت عند الانصراف"
            />
          )}
        </Field>
        {close.isError && (
          <Alert tone="danger" className="mt-3">
            {errorMessage(close.error)}
          </Alert>
        )}
      </Dialog>
    </section>
  )
}
