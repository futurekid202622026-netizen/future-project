'use client'

import { Alert, Badge, Button, Dialog, Field, Select, Textarea } from '@fk/ui'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Copy, FileDown, Link2, UserPlus, UserRoundCog } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { api, download } from '@/lib/api'
import { errorMessage } from '@/lib/errors'
import { formatDate, formatDateTime, phone } from '@/lib/format'
import type { StudentProfile } from './types'

type ShareLink = {
  id: string
  expiresAt: string
  revokedAt: string | null
  revokedReason: string | null
  accessCount: number
  lastAccessedAt: string | null
  createdAt: string
}

export function StudentActions({ student }: { student: StudentProfile }) {
  const [open, setOpen] = useState<null | 'share' | 'parent' | 'status'>(null)
  const [downloading, setDownloading] = useState(false)
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        loading={downloading}
        onClick={async () => {
          setDownloading(true)
          try {
            await download(`/students/${student.id}/application.pdf`, 'enrollment-contract.pdf')
          } catch (err) {
            toast.error(errorMessage(err))
          } finally {
            setDownloading(false)
          }
        }}
      >
        <FileDown className="size-4" aria-hidden />
        عقد الالتحاق
      </Button>
      {student.status !== 'withdrawn' ? (
        <Button variant="outline" size="sm" onClick={() => setOpen('share')}>
          <Link2 className="size-4" aria-hidden />
          رابط مشاركة
        </Button>
      ) : null}
      <Button variant="outline" size="sm" onClick={() => setOpen('parent')}>
        <UserPlus className="size-4" aria-hidden />
        حساب ولي الأمر
      </Button>
      <Button variant="outline" size="sm" onClick={() => setOpen('status')}>
        <UserRoundCog className="size-4" aria-hidden />
        تغيير الحالة
      </Button>
      {open === 'share' ? (
        <ShareDialog studentId={student.id} onClose={() => setOpen(null)} />
      ) : null}
      {open === 'parent' ? (
        <ParentAccountDialog studentId={student.id} onClose={() => setOpen(null)} />
      ) : null}
      {open === 'status' ? <StatusDialog student={student} onClose={() => setOpen(null)} /> : null}
    </>
  )
}

function ShareDialog({ studentId, onClose }: { studentId: string; onClose: () => void }) {
  const client = useQueryClient()
  const [ttlDays, setTtlDays] = useState('7')
  const [created, setCreated] = useState<{ url: string; expiresAt: string } | null>(null)
  const links = useQuery({
    queryKey: ['share-links', studentId],
    queryFn: ({ signal }) =>
      api<{ items: ShareLink[] }>(`/students/${studentId}/share-links`, { signal }),
  })
  const create = useMutation({
    mutationFn: () =>
      api<{ url: string; expiresAt: string }>(`/students/${studentId}/share-links`, {
        method: 'POST',
        body: { ttlDays: Number(ttlDays) },
      }),
    onSuccess: async (link) => {
      setCreated(link)
      await client.invalidateQueries({ queryKey: ['share-links', studentId] })
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  const revoke = useMutation({
    mutationFn: (id: string) => api(`/share-links/${id}`, { method: 'DELETE' }),
    onSuccess: async () => {
      toast.success('تم إلغاء الرابط')
      await client.invalidateQueries({ queryKey: ['share-links', studentId] })
    },
    onError: (err) => toast.error(errorMessage(err)),
  })

  return (
    <Dialog
      open
      onOpenChange={(value) => !value && onClose()}
      title="رابط مشاركة العقد"
      description="يفتح عقد الالتحاق فقط، دون حساب. يمكنك إلغاؤه في أي وقت، ويُلغى تلقائياً إذا انسحب الطفل."
    >
      <div className="flex flex-col gap-4">
        {created ? (
          <Alert tone="success">
            <p className="mb-2 font-medium">أُنشئ الرابط. انسخه الآن، لن يظهر مرة أخرى:</p>
            <div className="flex gap-2">
              <code
                dir="ltr"
                className="min-w-0 flex-1 truncate rounded bg-surface px-2 py-2 text-xs"
              >
                {created.url}
              </code>
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  void navigator.clipboard
                    .writeText(created.url)
                    .then(() => toast.success('تم النسخ'))
                }
              >
                <Copy className="size-4" aria-hidden />
                نسخ
              </Button>
            </div>
            <p className="mt-2 text-xs text-muted">صالح حتى {formatDateTime(created.expiresAt)}</p>
          </Alert>
        ) : (
          <div className="flex items-end gap-2">
            <Field label="مدة الصلاحية" className="flex-1">
              {(props) => (
                <Select
                  {...props}
                  value={ttlDays}
                  onChange={(event) => setTtlDays(event.target.value)}
                >
                  <option value="1">يوم واحد</option>
                  <option value="3">3 أيام</option>
                  <option value="7">أسبوع</option>
                  <option value="14">أسبوعان</option>
                </Select>
              )}
            </Field>
            <Button loading={create.isPending} onClick={() => create.mutate()}>
              إنشاء رابط
            </Button>
          </div>
        )}
        <div>
          <h3 className="mb-2 text-sm font-medium">الروابط السابقة</h3>
          {links.data?.items.length ? (
            <ul className="flex flex-col divide-y divide-border text-sm">
              {links.data.items.map((link) => {
                const live = !link.revokedAt && new Date(link.expiresAt) > new Date()
                return (
                  <li
                    key={link.id}
                    className="flex flex-wrap items-center justify-between gap-2 py-2"
                  >
                    <div>
                      <Badge tone={live ? 'success' : 'neutral'}>
                        {live ? 'فعّال' : link.revokedAt ? 'ملغى' : 'منتهي'}
                      </Badge>
                      <span className="ms-2 text-muted">
                        أُنشئ {formatDate(link.createdAt)} · فُتح {link.accessCount} مرة
                      </span>
                    </div>
                    {live ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-danger-fg"
                        loading={revoke.isPending}
                        onClick={() => revoke.mutate(link.id)}
                      >
                        إلغاء
                      </Button>
                    ) : null}
                  </li>
                )
              })}
            </ul>
          ) : (
            <p className="text-sm text-muted">لا توجد روابط.</p>
          )}
        </div>
      </div>
    </Dialog>
  )
}

function ParentAccountDialog({ studentId, onClose }: { studentId: string; onClose: () => void }) {
  const client = useQueryClient()
  const account = useQuery({
    queryKey: ['parent-account', studentId],
    queryFn: ({ signal }) =>
      api<{
        linked: boolean
        guardianName: string
        phone: string
        status: string | null
        activated: boolean
        linkedChildrenCount: number
      }>(`/students/${studentId}/parent-account`, { signal }),
  })
  const create = useMutation({
    mutationFn: () =>
      api<{ created: boolean; delivery?: 'queued' | 'manual' }>(
        `/students/${studentId}/parent-account`,
        {
          method: 'POST',
          body: {},
        },
      ),
    onSuccess: async (result) => {
      toast.success(
        !result.created
          ? 'تم ربط حساب ولي الأمر الموجود'
          : result.delivery === 'queued'
            ? 'أُنشئ الحساب وأُدرج رابط التفعيل في قائمة الإرسال'
            : 'أُنشئ الحساب. تواصل مع مسؤول النظام لتسليم رابط التفعيل لولي الأمر',
      )
      await client.invalidateQueries({ queryKey: ['parent-account', studentId] })
      await client.invalidateQueries({ queryKey: ['student', studentId] })
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  const data = account.data
  return (
    <Dialog open onOpenChange={(value) => !value && onClose()} title="حساب ولي الأمر في البوابة">
      {account.isError ? <Alert tone="danger">{errorMessage(account.error)}</Alert> : null}
      {data ? (
        <div className="flex flex-col gap-4 text-sm">
          <dl className="grid grid-cols-2 gap-2">
            <dt className="text-muted">ولي الأمر الأساسي</dt>
            <dd>{data.guardianName}</dd>
            <dt className="text-muted">الهاتف (للدخول)</dt>
            <dd dir="ltr" className="text-end">
              {phone(data.phone)}
            </dd>
            <dt className="text-muted">الحالة</dt>
            <dd>
              {!data.linked ? (
                <Badge>لا يوجد حساب</Badge>
              ) : data.activated ? (
                <Badge tone="success">مفعّل</Badge>
              ) : (
                <Badge tone="warning">بانتظار التفعيل</Badge>
              )}
            </dd>
            {data.linked ? (
              <>
                <dt className="text-muted">عدد الأبناء المرتبطين</dt>
                <dd>{data.linkedChildrenCount}</dd>
              </>
            ) : null}
          </dl>
          {!data.linked ? (
            <>
              <p className="text-muted">
                يُنشأ لولي الأمر رابط لمرة واحدة ليختار كلمة المرور بنفسه. يتولى مسؤول النظام تسليمه
                إذا لم يُفعّل إرسال البريد. لا يرى أحد من الموظفين كلمة مروره.
              </p>
              <Button loading={create.isPending} onClick={() => create.mutate()}>
                إنشاء الحساب ورابط التفعيل
              </Button>
            </>
          ) : null}
        </div>
      ) : null}
    </Dialog>
  )
}

function StatusDialog({ student, onClose }: { student: StudentProfile; onClose: () => void }) {
  const client = useQueryClient()
  const [status, setStatus] = useState<string>(student.status)
  const [reason, setReason] = useState('')
  const save = useMutation({
    mutationFn: () =>
      api(`/students/${student.id}/status`, {
        method: 'POST',
        body: { status, reason: reason || undefined },
      }),
    onSuccess: async () => {
      toast.success('تم تحديث الحالة')
      await client.invalidateQueries({ queryKey: ['student', student.id] })
      await client.invalidateQueries({ queryKey: ['students'] })
      for (const key of [
        'dashboard',
        'finance-summary',
        'report-finance',
        'report-students',
        'classes',
        'classes-full',
      ])
        await client.invalidateQueries({ queryKey: [key] })
      onClose()
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  return (
    <Dialog
      open
      onOpenChange={(value) => !value && onClose()}
      title="تغيير حالة الطفل"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            إلغاء
          </Button>
          <Button
            loading={save.isPending}
            onClick={() => save.mutate()}
            disabled={status === student.status}
          >
            حفظ
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="الحالة">
          {(props) => (
            <Select {...props} value={status} onChange={(event) => setStatus(event.target.value)}>
              <option value="active">نشط</option>
              <option value="inactive">غير نشط (موقوف مؤقتاً)</option>
              <option value="withdrawn">منسحب</option>
            </Select>
          )}
        </Field>
        {status === 'withdrawn' ? (
          <Alert tone="warning">عند الانسحاب تُلغى كل روابط مشاركة العقد تلقائياً.</Alert>
        ) : null}
        <Field label="السبب (اختياري)">
          {(props) => (
            <Textarea
              {...props}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          )}
        </Field>
      </div>
    </Dialog>
  )
}
