'use client'

import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  Dialog,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Select,
  Textarea,
} from '@fk/ui'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { CalendarDays, ExternalLink, Plus } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { QueryState } from '@/components/query-state'
import { api } from '@/lib/api'
import { useBranch } from '@/lib/branch'
import { errorMessage } from '@/lib/errors'
import { formatDateTime } from '@/lib/format'
import { usePagedList } from '@/lib/hooks'
import { canWrite, useMe } from '@/lib/session'

type Meeting = {
  id: string
  branchId: string
  title: string
  audience: 'parents' | 'teachers' | 'both'
  meetingUrl: string | null
  startsAt: string
  notes: string
}

const AUDIENCE: Record<Meeting['audience'], string> = {
  parents: 'أولياء الأمور',
  teachers: 'المعلمون',
  both: 'الجميع',
}

export default function MeetingsPage() {
  const me = useMe()
  const { branchId, branches } = useBranch()
  const manage = canWrite(me, 'meetings')
  const [dialog, setDialog] = useState<
    null | { kind: 'edit'; meeting: Meeting | null } | { kind: 'delete'; meeting: Meeting }
  >(null)
  const list = usePagedList<Meeting>(['meetings'], '/meetings', { branchId })
  const client = useQueryClient()
  const remove = useMutation({
    mutationFn: (id: string) => api(`/meetings/${id}`, { method: 'DELETE' }),
    onSuccess: async () => {
      setDialog(null)
      await client.invalidateQueries({ queryKey: ['meetings'] })
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  // Captured once when the page opens: past meetings are shown dimmed.
  const [now] = useState(() => Date.now())
  return (
    <>
      <PageHeader
        title="الاجتماعات"
        actions={
          manage ? (
            <Button onClick={() => setDialog({ kind: 'edit', meeting: null })}>
              <Plus className="size-4" aria-hidden />
              اجتماع جديد
            </Button>
          ) : null
        }
      />
      <QueryState
        query={list}
        keepDataOnError={list.items.length > 0}
        onRetry={list.retryFailedPage}
      >
        {() =>
          list.items.length === 0 ? (
            <EmptyState icon={<CalendarDays className="size-10" />} title="لا توجد اجتماعات" />
          ) : (
            <ul className="grid gap-3 md:grid-cols-2">
              {list.items.map((meeting) => {
                const past = new Date(meeting.startsAt).getTime() < now
                return (
                  <li key={meeting.id}>
                    <Card className={past ? 'opacity-70' : undefined}>
                      <div className="flex items-start justify-between gap-2">
                        <h2 className="font-bold">{meeting.title}</h2>
                        <Badge tone={past ? 'neutral' : 'brand'}>
                          {AUDIENCE[meeting.audience]}
                        </Badge>
                      </div>
                      <p className="mt-1 text-sm text-muted">
                        {formatDateTime(meeting.startsAt)}
                        {!branchId
                          ? ` · ${branches.find((b) => b.id === meeting.branchId)?.name ?? ''}`
                          : ''}
                      </p>
                      {meeting.notes ? (
                        <p className="mt-2 text-sm whitespace-pre-line">{meeting.notes}</p>
                      ) : null}
                      <div className="mt-3 flex flex-wrap gap-2">
                        {meeting.meetingUrl ? (
                          <a
                            href={meeting.meetingUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex min-h-9 items-center gap-1 text-sm text-link hover:underline"
                          >
                            <ExternalLink className="size-4" aria-hidden />
                            رابط الاجتماع
                          </a>
                        ) : null}
                        {manage ? (
                          <>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => setDialog({ kind: 'edit', meeting })}
                            >
                              تعديل
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="text-danger-fg"
                              onClick={() => setDialog({ kind: 'delete', meeting })}
                            >
                              حذف
                            </Button>
                          </>
                        ) : null}
                      </div>
                    </Card>
                  </li>
                )
              })}
            </ul>
          )
        }
      </QueryState>
      {list.hasNextPage && !list.isError && !list.isPaused ? (
        <Button
          className="mt-4"
          variant="outline"
          loading={list.isFetchingNextPage}
          onClick={() => void list.fetchNextPage()}
        >
          عرض المزيد من الاجتماعات
        </Button>
      ) : null}
      {dialog?.kind === 'edit' ? (
        <MeetingDialog meeting={dialog.meeting} onClose={() => setDialog(null)} />
      ) : null}
      {dialog?.kind === 'delete' ? (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && setDialog(null)}
          title={`حذف «${dialog.meeting.title}»؟`}
          confirmLabel="حذف"
          danger
          loading={remove.isPending}
          onConfirm={() => remove.mutate(dialog.meeting.id)}
        />
      ) : null}
    </>
  )
}

function toLocalInput(iso: string) {
  const d = new Date(iso)
  const offset = d.getTimezoneOffset() * 60_000
  return new Date(d.getTime() - offset).toISOString().slice(0, 16)
}

function MeetingDialog({ meeting, onClose }: { meeting: Meeting | null; onClose: () => void }) {
  const client = useQueryClient()
  const { branches, defaultBranchId } = useBranch()
  const [v, setV] = useState({
    branchId: meeting?.branchId ?? defaultBranchId ?? branches[0]?.id ?? '',
    title: meeting?.title ?? '',
    audience: meeting?.audience ?? 'both',
    startsAt: meeting ? toLocalInput(meeting.startsAt) : '',
    meetingUrl: meeting?.meetingUrl ?? '',
    notes: meeting?.notes ?? '',
  })
  const save = useMutation({
    mutationFn: () => {
      const body = {
        title: v.title,
        audience: v.audience,
        startsAt: new Date(v.startsAt).toISOString(),
        meetingUrl: v.meetingUrl || null,
        notes: v.notes,
      }
      return meeting
        ? api(`/meetings/${meeting.id}`, { method: 'PATCH', body })
        : api('/meetings', { method: 'POST', body: { ...body, branchId: v.branchId } })
    },
    onSuccess: async () => {
      toast.success('تم الحفظ')
      await client.invalidateQueries({ queryKey: ['meetings'] })
      onClose()
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  const urlOk = v.meetingUrl === '' || /^https:\/\/\S+$/.test(v.meetingUrl)
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={meeting ? 'تعديل الاجتماع' : 'اجتماع جديد'}
      footer={
        <Button
          loading={save.isPending}
          disabled={!v.title.trim() || !v.startsAt || !urlOk}
          onClick={() => save.mutate()}
        >
          حفظ
        </Button>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="العنوان" required className="sm:col-span-2">
          {(props) => (
            <Input
              {...props}
              value={v.title}
              onChange={(e) => setV({ ...v, title: e.target.value })}
            />
          )}
        </Field>
        {!meeting ? (
          <Field label="الفرع">
            {(props) => (
              <Select
                {...props}
                value={v.branchId}
                onChange={(e) => setV({ ...v, branchId: e.target.value })}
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
        <Field label="الحضور">
          {(props) => (
            <Select
              {...props}
              value={v.audience}
              onChange={(e) => setV({ ...v, audience: e.target.value as Meeting['audience'] })}
            >
              <option value="both">الجميع</option>
              <option value="parents">أولياء الأمور</option>
              <option value="teachers">المعلمون</option>
            </Select>
          )}
        </Field>
        <Field label="الموعد" required>
          {(props) => (
            <Input
              {...props}
              type="datetime-local"
              value={v.startsAt}
              onChange={(e) => setV({ ...v, startsAt: e.target.value })}
            />
          )}
        </Field>
        <Field label="رابط الاجتماع" error={urlOk ? undefined : 'يجب أن يبدأ بـ https://'}>
          {(props) => (
            <Input
              {...props}
              dir="ltr"
              className="text-start"
              placeholder="https://"
              value={v.meetingUrl}
              onChange={(e) => setV({ ...v, meetingUrl: e.target.value })}
            />
          )}
        </Field>
        <Field label="ملاحظات" className="sm:col-span-2">
          {(props) => (
            <Textarea
              {...props}
              value={v.notes}
              onChange={(e) => setV({ ...v, notes: e.target.value })}
            />
          )}
        </Field>
      </div>
    </Dialog>
  )
}
