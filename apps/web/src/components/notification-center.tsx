'use client'

import {
  notificationFeedSchema,
  type NotificationFeed,
  type NotificationItem,
  type NotificationPreferences,
  type NotificationSchedule,
} from '@fk/shared'
import { Badge, Button, Card, Dialog, Field, Input, PageHeader, Select } from '@fk/ui'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Bell, CheckCheck } from 'lucide-react'
import { useRouter, useSearchParams } from 'next/navigation'
import { useState } from 'react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { errorMessage } from '@/lib/errors'
import { formatDate, formatDateTime, money } from '@/lib/format'
import { useMe } from '@/lib/session'
import { QueryState } from './query-state'

const labels: Record<NotificationItem['kind'], string> = {
  pickup_delegation_requested: 'طلب تفويض استلام',
  pickup_delegation_approved: 'اعتماد تفويض الاستلام',
  pickup_delegation_rejected: 'رفض تفويض الاستلام',
  pickup_delegation_revoked: 'إلغاء تفويض الاستلام',
  evaluation_published: 'تقرير تقييم جديد',
  evaluation_changed: 'تحديث تقرير التقييم',
  attendance_arrived: 'تسجيل وصول',
  attendance_departed: 'تسجيل انصراف',
  attendance_absent: 'غياب معتمد',
  attendance_corrected: 'تصحيح الحضور',
  site_request: 'طلب موقع',
  homework_published: 'واجب جديد',
  homework_changed: 'تعديل واجب',
  homework_reminder: 'تذكير بواجب',
  homework_submitted: 'تسليم واجب',
  homework_returned: 'مطلوب تعديل الواجب',
  homework_reviewed: 'تمت مراجعة الواجب',
  invoice_issued: 'فاتورة جديدة',
  invoice_reminder: 'تذكير بالسداد',
  payment_received: 'تأكيد سداد',
  payment_reversed: 'تصحيح سداد',
  meeting_created: 'اجتماع جديد',
  meeting_changed: 'تعديل اجتماع',
  meeting_cancelled: 'إلغاء اجتماع',
  meeting_reminder: 'تذكير باجتماع',
  registration_transferred: 'نقل مجموعة الاشتراك',
  registration_cancelled: 'إلغاء الاشتراك',
  registration_ended: 'إنهاء الاشتراك',
  registration_confirmed: 'تأكيد تسجيل',
  registration_waiting: 'بانتظار المجموعة',
  registration_assigned: 'تحديد مجموعة',
  announcement_published: 'إعلان جديد',
  session_scheduled: 'موعد حصة معتمد',
  session_changed: 'تعديل حصة',
  session_cancelled: 'إلغاء حصة',
  session_reminder: 'تذكير بحصة',
  session_plan_published: 'جدول أسبوعي معتمد',
  session_plan_changed: 'تعديل الجدول الأسبوعي',
  session_week_changed: 'مواعيد خاصة لأسبوع',
}
function useInbox(
  query: {
    kind?: string
    unread?: string
    cursor?: string | null
    limit?: number
    id?: string | null
  } = {},
) {
  const me = useMe()
  const actor = JSON.stringify([
    me.id,
    me.role,
    me.customRoleId,
    me.scopeMode,
    me.permissions,
    me.branchIds,
    me.classIds,
  ])
  return useQuery({
    queryKey: ['notification-inbox', actor, query],
    queryFn: async ({ signal }) =>
      notificationFeedSchema.parse(
        await api<NotificationFeed>('/notifications', { query, signal }),
      ),
    staleTime: 0,
    retry: false,
    gcTime: 0,
    refetchInterval: 5000,
    refetchOnWindowFocus: 'always',
    refetchOnReconnect: 'always',
  })
}
function useReads() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (id: string | null) =>
      api(id ? `/notifications/${id}/read` : '/notifications/read-all', { method: 'POST' }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['notification-inbox'] }),
    onError: (err) => toast.error(errorMessage(err)),
  })
}
function NotificationRows({
  items,
  onNavigate,
}: {
  items: NotificationItem[]
  onNavigate?: () => void
}) {
  const me = useMe(),
    router = useRouter(),
    reads = useReads()
  const root = me.role === 'parent' ? '/portal' : '/app'
  const open = async (item: NotificationItem) => {
    await reads.mutateAsync(item.id)
    onNavigate?.()
    if (item.kind === 'homework_submitted' && item.studentId) {
      router.push(`/app/lms/homework/${item.entityId}/${item.studentId}`)
      return
    }
    const href = item.kind.startsWith('pickup_delegation_')
      ? `${root}/notifications/pickup/${item.id}`
      : ['registration_transferred', 'registration_cancelled', 'registration_ended'].includes(
            item.kind,
          )
        ? `${root}/notifications/subscription-changes/${item.id}`
        : item.kind.startsWith('evaluation_')
          ? `${root}/notifications/evaluations/${item.id}`
          : ['session_plan_published', 'session_plan_changed', 'session_week_changed'].includes(
                item.kind,
              )
            ? `${root}/notifications/weekly-plans/${item.id}`
            : item.kind.startsWith('attendance_')
              ? `${root}/notifications/attendance/${item.id}`
              : item.kind.startsWith('session_')
                ? `${root}/notifications/sessions/${item.id}`
                : item.kind === 'site_request'
                  ? `/app/enquiries?requestId=${item.entityId}`
                  : item.kind === 'announcement_published'
                    ? `${root}/notifications/announcements/${item.id}`
                    : item.kind.startsWith('registration_')
                      ? `${root}/notifications/registrations/${item.id}`
                      : item.kind.startsWith('meeting_')
                        ? `${root}/notifications/meetings/${item.id}`
                        : item.kind.startsWith('homework_')
                          ? `/portal/children/${item.studentId}?tab=lessons&lesson=${item.entityId}`
                          : item.kind.startsWith('payment_')
                            ? `/portal/notifications/receipts/${item.id}`
                            : `${root}/notifications?focus=${item.id}`
    router.push(href)
  }
  if (!items.length)
    return <p className="py-8 text-center text-sm text-muted">لا توجد إشعارات متاحة.</p>
  return (
    <ul className="divide-y divide-border [&_button]:min-h-11">
      {items.map((item) => (
        <li key={item.id} className="py-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={item.readAt ? 'neutral' : 'info'}>
              {item.assignmentStatus === 'assigned'
                ? 'تكليف بحصة'
                : item.assignmentStatus === 'removed'
                  ? 'إنهاء تكليف بحصة'
                  : labels[item.kind]}
            </Badge>
            {!item.readAt ? <span className="text-xs font-medium text-link">غير مقروء</span> : null}
          </div>
          <p className="mt-2 font-semibold break-words">{item.title}</p>
          {item.studentName ? <p className="mt-1 text-sm">{item.studentName}</p> : null}
          {item.branchName ? <p className="mt-1 text-sm">{item.branchName}</p> : null}
          {item.kind === 'meeting_cancelled' ? (
            <p className="mt-1 text-sm font-semibold">
              تم إلغاء هذا الاجتماع؛ لا يوجد رابط انضمام.
            </p>
          ) : null}
          {item.dueAt ? (
            <p className="mt-1 text-sm text-muted">
              {item.kind === 'meeting_cancelled' ? 'الموعد الملغى:' : 'الموعد:'}{' '}
              {item.kind.startsWith('homework_') ||
              item.kind.startsWith('meeting_') ||
              item.kind.startsWith('session_')
                ? formatDateTime(item.dueAt)
                : formatDate(item.dueAt)}
            </p>
          ) : null}
          {item.outstandingMinor !== null ? (
            <p className="mt-1 font-semibold">
              المتبقي للسداد: {money(Number(item.outstandingMinor), item.currency ?? 'EGP')}
            </p>
          ) : null}
          {item.paidMinor != null ? (
            <p className="mt-1 font-semibold">
              الدفعة المسجلة: {money(Number(item.paidMinor), item.currency ?? 'EGP')}
            </p>
          ) : null}
          {Number(item.reversedMinor ?? 0) > 0 ? (
            <p className="mt-1 text-sm">
              تم عكس {money(Number(item.reversedMinor), item.currency ?? 'EGP')} من هذه الدفعة. راجع
              حالة الإيصال الحالية.
            </p>
          ) : null}
          <p className="mt-2 text-xs text-muted">{formatDateTime(item.createdAt)}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={reads.isPending}
              onClick={() => {
                void open(item).catch(() => undefined)
              }}
            >
              {['session_plan_published', 'session_plan_changed', 'session_week_changed'].includes(
                item.kind,
              )
                ? 'عرض الجدول الأسبوعي'
                : item.kind.startsWith('session_')
                  ? 'تفاصيل الحصة'
                  : item.kind === 'site_request'
                    ? 'فتح الطلب'
                    : item.kind === 'announcement_published'
                      ? 'قراءة الإعلان'
                      : item.kind.startsWith('registration_')
                        ? 'تفاصيل التسجيل'
                        : item.kind.startsWith('pickup_delegation_')
                          ? 'تفاصيل تفويض الاستلام'
                          : item.kind.startsWith('meeting_')
                            ? 'تفاصيل الاجتماع'
                            : item.kind.startsWith('attendance_')
                              ? 'تفاصيل الحضور'
                              : item.kind.startsWith('evaluation_')
                                ? 'عرض تقرير التقييم'
                                : item.kind === 'homework_submitted'
                                  ? 'عرض الإجابة'
                                  : item.kind.startsWith('homework_')
                                    ? 'عرض الواجب'
                                    : item.kind.startsWith('payment_')
                                      ? 'عرض إيصال السداد'
                                      : 'تفاصيل الاستحقاق'}
            </Button>
            {!item.readAt ? (
              <Button
                size="sm"
                variant="ghost"
                disabled={reads.isPending}
                onClick={() => reads.mutate(item.id)}
              >
                تعليم كمقروء
              </Button>
            ) : null}
          </div>
        </li>
      ))}
    </ul>
  )
}
export function NotificationBell() {
  const [open, setOpen] = useState(false),
    query = useInbox({ limit: 5 }),
    me = useMe(),
    router = useRouter()
  const count = query.isSuccess ? query.data.unreadCount : 0
  return (
    <>
      <Button
        variant="ghost"
        size="icon"
        aria-label={count ? `الإشعارات، ${count} غير مقروءة` : 'الإشعارات'}
        onClick={() => setOpen(true)}
        className="relative shrink-0"
      >
        <Bell className="size-5" aria-hidden />
        {count ? (
          <span
            aria-hidden
            className="absolute end-0 top-0 rounded-full bg-primary px-1 text-[10px] font-bold text-primary-fg"
          >
            {count > 99 ? '99+' : count}
          </span>
        ) : null}
      </Button>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title="الإشعارات"
        description="قراءة الإشعار لا تعني معالجة الطلب أو سداد الفاتورة."
      >
        <QueryState query={query}>
          {(data) => <NotificationRows items={data.items} onNavigate={() => setOpen(false)} />}
        </QueryState>
        <Button
          variant="outline"
          onClick={() => {
            setOpen(false)
            router.push(me.role === 'parent' ? '/portal/notifications' : '/app/notifications')
          }}
        >
          كل الإشعارات والإعدادات
        </Button>
      </Dialog>
    </>
  )
}
export function NotificationCenter() {
  const params = useSearchParams(),
    focus = params.get('focus'),
    me = useMe(),
    router = useRouter()
  const [kind, setKind] = useState(''),
    [unread, setUnread] = useState(false),
    [cursors, setCursors] = useState<(string | null)[]>([null])
  const query = useInbox({
      kind: focus ? undefined : kind || undefined,
      unread: focus ? 'false' : String(unread),
      cursor: focus ? null : cursors.at(-1),
      id: focus,
      limit: 20,
    }),
    reads = useReads()
  return (
    <div className="mx-auto max-w-3xl [&_button]:min-h-11">
      <PageHeader
        title="مركز الإشعارات"
        description="طلبات الموقع والواجبات والاجتماعات والسداد والإعلانات المتاحة لك. تتحدث القائمة تلقائيًا."
        actions={
          me.role === 'super_admin' ? (
            <Button variant="outline" onClick={() => router.push('/app/announcements')}>
              إدارة الإعلانات
            </Button>
          ) : undefined
        }
      />
      <Card className="mb-4">
        {focus ? (
          <Button
            variant="outline"
            onClick={() =>
              router.push(me.role === 'parent' ? '/portal/notifications' : '/app/notifications')
            }
          >
            عرض كل الإشعارات
          </Button>
        ) : (
          <div className="flex flex-wrap items-end gap-3">
            <Field label="النوع">
              {(props) => (
                <Select
                  {...props}
                  value={kind}
                  onChange={(e) => {
                    setKind(e.target.value)
                    setCursors([null])
                  }}
                >
                  <option value="">كل الأنواع</option>
                  {me.role === 'super_admin' ? <option value="site">طلبات الموقع</option> : null}
                  <option value="homework">الواجبات</option>
                  <option value="billing">السداد</option>
                  <option value="meetings">الاجتماعات</option>
                  <option value="registrations">تسجيل الخدمات</option>
                  <option value="announcements">الإعلانات</option>
                  <option value="timetable">الحصص</option>
                  <option value="pickup">تفويضات الاستلام</option>
                  <option value="evaluations">التقييمات والتقارير</option>
                  <option value="attendance">الحضور والانصراف</option>
                </Select>
              )}
            </Field>
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={unread}
                onChange={(e) => {
                  setUnread(e.target.checked)
                  setCursors([null])
                }}
              />
              غير المقروء فقط
            </label>
          </div>
        )}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm text-muted">
            {query.isSuccess ? `${query.data.unreadCount} غير مقروء` : ''}
          </span>
          <Button
            variant="outline"
            size="sm"
            loading={reads.isPending}
            disabled={!query.isSuccess || query.data.unreadCount === 0}
            onClick={() => reads.mutate(null)}
          >
            <CheckCheck className="size-4" />
            تعليم الكل كمقروء
          </Button>
        </div>
        <QueryState query={query}>
          {(data) => (
            <>
              <NotificationRows items={data.items} />
              {focus && !data.items.length ? (
                <p className="text-sm text-muted">
                  قد يكون الإشعار لم يعد متاحًا بعد تغيير الصلاحية أو تسوية الاستحقاق.
                </p>
              ) : null}
              {!focus ? (
                <div className="flex justify-between gap-3 pt-3">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={cursors.length === 1}
                    onClick={() => setCursors((s) => s.slice(0, -1))}
                  >
                    السابق
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!data.nextCursor}
                    onClick={() => setCursors((s) => [...s, data.nextCursor])}
                  >
                    التالي
                  </Button>
                </div>
              ) : null}
            </>
          )}
        </QueryState>
      </Card>
      <NotificationPreferenceSettings />
      {me.role === 'super_admin' ? <NotificationScheduleSettings /> : null}
      {me.role === 'super_admin' ? <NotificationDispatchStatus /> : null}
    </div>
  )
}

function NotificationDispatchStatus() {
  const query = useQuery({
    queryKey: ['notification-dispatch-status'],
    queryFn: ({ signal }) =>
      api<{
        pendingEvents: number
        oldestPendingAt: string | null
        lastDispatchedAt: string | null
      }>('/notifications/status', { signal }),
    refetchInterval: 10000,
  })
  return (
    <Card className="mt-4">
      <details>
        <summary className="min-h-11 cursor-pointer font-bold">حالة توزيع الإشعارات</summary>
        <QueryState query={query}>
          {(data) => (
            <div className="grid gap-2 text-sm text-muted">
              <p>أحداث بانتظار التوزيع: {data.pendingEvents}</p>
              <p>آخر معالجة: {formatDateTime(data.lastDispatchedAt)}</p>
              {data.oldestPendingAt ? (
                <p>أقدم حدث منتظر: {formatDateTime(data.oldestPendingAt)}</p>
              ) : null}
              <p>
                لا ينشأ إشعار دون مستلم مخوّل. معالجة الحدث لا تعني قراءة الإشعار؛ يعاد تنفيذ
                الأحداث المنتظرة عند عودة العامل.
              </p>
            </div>
          )}
        </QueryState>
      </details>
    </Card>
  )
}
function NotificationPreferenceSettings() {
  const me = useMe(),
    client = useQueryClient(),
    key = ['notification-preferences', me.id]
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => api<NotificationPreferences>('/notifications/preferences', { signal }),
  })
  const save = useMutation({
    mutationFn: (body: NotificationPreferences) =>
      api<NotificationPreferences>('/notifications/preferences', { method: 'PUT', body }),
    onSuccess: (data) => {
      client.setQueryData(key, data)
      void client.invalidateQueries({ queryKey: ['notification-inbox'] })
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  return (
    <Card className="mb-4">
      <details>
        <summary className="min-h-11 cursor-pointer font-bold">تفضيلات الإشعارات الخاصة بي</summary>
        <p className="mb-3 text-sm text-muted">
          القناة الحالية داخل المنصة فقط. لا يتم إرسال بريد أو رسائل هاتف.
        </p>
        <QueryState query={query}>
          {(data) => (
            <div className="grid gap-2">
              {(
                [
                  ...(me.role === 'super_admin' ? [['siteRequests', 'طلبات الموقع']] : []),
                  ['homework', 'الواجبات'],
                  ['billing', 'السداد'],
                  ['meetings', 'الاجتماعات'],
                  ['registrations', 'تسجيل الخدمات'],
                  ['announcements', 'الإعلانات'],
                  ['timetable', 'الحصص'],
                  ['attendance', 'الحضور والانصراف والغياب المعتمد'],
                  ['evaluations', 'التقييمات والتقارير المنشورة'],
                  ['pickup', 'طلبات تفويض الاستلام وقراراتها'],
                ] as [keyof NotificationPreferences, string][]
              ).map(([key, label]) => (
                <label key={key} className="flex min-h-11 items-center gap-3">
                  <input
                    type="checkbox"
                    checked={data[key]}
                    disabled={save.isPending}
                    onChange={(e) => save.mutate({ ...data, [key]: e.target.checked })}
                  />
                  {label}
                </label>
              ))}
            </div>
          )}
        </QueryState>
      </details>
    </Card>
  )
}
function NotificationScheduleSettings() {
  const [draft, setDraft] = useState<NotificationSchedule | null>(null),
    client = useQueryClient()
  const query = useQuery({
    queryKey: ['notification-schedule'],
    queryFn: ({ signal }) => api<NotificationSchedule>('/notifications/schedule', { signal }),
    refetchOnWindowFocus: false,
  })
  const save = useMutation({
    mutationFn: (body: NotificationSchedule) =>
      api<NotificationSchedule>('/notifications/schedule', { method: 'PUT', body }),
    onSuccess: (data) => {
      client.setQueryData(['notification-schedule'], data)
      setDraft(null)
      toast.success('تم حفظ إعدادات التذكير')
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  return (
    <Card>
      <details>
        <summary className="min-h-11 cursor-pointer font-bold">
          مواعيد التذكير — مدير النظام
        </summary>
        <p className="mb-4 text-sm text-muted">
          التذكيرات مغلقة حتى تفعّلها. تعتمد المواعيد توقيت المؤسسة. تنبيه السداد يتوقف بعد التسوية
          أو سحب حق المستلم.
        </p>
        <QueryState query={query}>
          {(data) => {
            const value = draft ?? data
            return (
              <form
                className="grid gap-3"
                onSubmit={(e) => {
                  e.preventDefault()
                  save.mutate(value)
                }}
              >
                <label className="flex min-h-11 items-center gap-3">
                  <input
                    type="checkbox"
                    checked={value.billingReminders}
                    disabled={save.isPending}
                    onChange={(e) => setDraft({ ...value, billingReminders: e.target.checked })}
                  />
                  تفعيل تذكيرات السداد
                </label>
                <div className="grid gap-3 sm:grid-cols-2">
                  {(
                    [
                      ['daysBefore', 'قبل الاستحقاق بعدد أيام', 1, 30],
                      ['overdueDays', 'بعد التأخير بعدد أيام', 1, 30],
                    ] as const
                  ).map(([key, label, min, max]) => (
                    <Field key={key} label={label}>
                      {(props) => (
                        <Input
                          {...props}
                          type="number"
                          min={min}
                          max={max}
                          required
                          value={value[key]}
                          disabled={!value.billingReminders || save.isPending}
                          onChange={(e) => setDraft({ ...value, [key]: Number(e.target.value) })}
                        />
                      )}
                    </Field>
                  ))}
                </div>
                <p className="text-xs text-muted">
                  تذكير واحد قبل الموعد، وواحد في يوم الاستحقاق، وواحد بعد مدة التأخير المحددة. لا
                  رسوم إضافية.
                </p>
                <label className="flex min-h-11 items-center gap-3">
                  <input
                    type="checkbox"
                    checked={value.homeworkReminders}
                    disabled={save.isPending}
                    onChange={(e) => setDraft({ ...value, homeworkReminders: e.target.checked })}
                  />
                  تفعيل تذكير قرب موعد الواجب
                </label>
                <Field label="قبل موعد الواجب بعدد ساعات">
                  {(props) => (
                    <Input
                      {...props}
                      type="number"
                      min={1}
                      max={168}
                      required
                      disabled={!value.homeworkReminders || save.isPending}
                      value={value.homeworkHours}
                      onChange={(e) =>
                        setDraft({ ...value, homeworkHours: Number(e.target.value) })
                      }
                    />
                  )}
                </Field>
                <Field label="ساعة بدء تذكيرات السداد والواجب (0–23)">
                  {(props) => (
                    <Input
                      {...props}
                      type="number"
                      min={0}
                      max={23}
                      required
                      value={value.sendHour}
                      disabled={save.isPending}
                      onChange={(e) => setDraft({ ...value, sendHour: Number(e.target.value) })}
                    />
                  )}
                </Field>
                <fieldset className="grid gap-2 rounded-lg border border-border p-3">
                  <legend className="px-1 font-semibold">تذكيرات الحصص والاجتماعات</legend>
                  <p className="text-sm text-muted">
                    يصل تذكير واحد قبل كل موعد حسب الساعات المحددة. لو اتغيّر الموعد أو اتلغى، يتوقف
                    التذكير القديم.
                  </p>
                  {(
                    [
                      ['sessionReminders', 'sessionHours', 'الحصة'],
                      ['meetingReminders', 'meetingHours', 'الاجتماع'],
                    ] as const
                  ).map(([enabled, hours, label]) => (
                    <div key={enabled} className="grid items-center gap-2 sm:grid-cols-2">
                      <label className="flex min-h-11 items-center gap-3">
                        <input
                          type="checkbox"
                          checked={value[enabled]}
                          disabled={save.isPending}
                          onChange={(e) => setDraft({ ...value, [enabled]: e.target.checked })}
                        />
                        تفعيل تذكير {label}
                      </label>
                      <Field label={`عدد الساعات قبل ${label}`}>
                        {(props) => (
                          <Input
                            {...props}
                            type="number"
                            min={1}
                            max={168}
                            required
                            value={value[hours]}
                            disabled={!value[enabled] || save.isPending}
                            onChange={(e) =>
                              setDraft({ ...value, [hours]: Number(e.target.value) })
                            }
                          />
                        )}
                      </Field>
                    </div>
                  ))}
                </fieldset>
                <div className="flex flex-wrap gap-2">
                  <Button type="submit" loading={save.isPending}>
                    حفظ المواعيد
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={save.isPending}
                    onClick={() => {
                      setDraft(null)
                      void query.refetch()
                    }}
                  >
                    إعادة تحميل الإعدادات
                  </Button>
                </div>
              </form>
            )
          }}
        </QueryState>
      </details>
    </Card>
  )
}
