'use client'

import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  Dialog,
  Field,
  Input,
  Select,
  Textarea,
} from '@fk/ui'
import { useMutation } from '@tanstack/react-query'
import { Eye, Pencil, Plus, ShieldCheck, Star, UserMinus } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { errorMessage, fieldErrors } from '@/lib/errors'
import { phone, RELATION_LABELS } from '@/lib/format'
import { can, useMe } from '@/lib/session'
import { useRefreshStudent } from './details-tab'
import { NurseryRightsDialog } from './nursery-rights-dialog'
import type { Guardian, StudentProfile } from './types'

export function GuardiansTab({ student, manage }: { student: StudentProfile; manage: boolean }) {
  const me = useMe()
  const identityRead = me.role === 'custom_staff' ? can(me, 'students.identity.read') : manage
  const [dialog, setDialog] = useState<
    | null
    | { kind: 'add' }
    | { kind: 'edit'; guardian: Guardian }
    | { kind: 'end'; guardian: Guardian }
    | { kind: 'id'; guardian: Guardian }
    | { kind: 'rights'; guardian: Guardian }
  >(null)
  const refresh = useRefreshStudent(student.id)
  const makePrimary = useMutation({
    mutationFn: (guardianId: string) =>
      api(`/students/${student.id}/guardians/${guardianId}`, {
        method: 'PATCH',
        body: { isPrimary: true },
      }),
    onSuccess: refresh,
    onError: (err) => toast.error(errorMessage(err)),
  })

  return (
    <div className="flex flex-col gap-4">
      {manage ? (
        <div className="flex justify-end">
          <Button variant="outline" size="sm" onClick={() => setDialog({ kind: 'add' })}>
            <Plus className="size-4" aria-hidden />
            إضافة ولي أمر
          </Button>
        </div>
      ) : null}
      <div className="grid gap-4 md:grid-cols-2">
        {student.guardians.map((guardian) => (
          <Card key={guardian.id}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="font-bold">{guardian.name}</p>
                <p className="text-sm text-muted">{RELATION_LABELS[guardian.relation]}</p>
              </div>
              <div className="flex flex-wrap gap-1">
                {guardian.isPrimary ? <Badge tone="brand">الأساسي</Badge> : null}
                {guardian.hasPortalAccount ? <Badge tone="info">له حساب بالبوابة</Badge> : null}
                {guardian.effectiveCanPickup === null ? (
                  <Badge tone="info">حالة تصريح الاستلام غير متاحة لحسابك</Badge>
                ) : !(guardian.effectiveCanPickup === undefined
                    ? guardian.canPickup
                    : guardian.effectiveCanPickup) ? (
                  <Badge tone="warning">غير مسموح بالاستلام</Badge>
                ) : null}
              </div>
            </div>
            <dl className="mt-3 grid grid-cols-2 gap-2 text-sm">
              <dt className="text-muted">الهاتف</dt>
              <dd>
                <a
                  dir="ltr"
                  href={`tel:${guardian.phone}`}
                  className="text-link underline-offset-2 hover:underline"
                >
                  {phone(guardian.phone)}
                </a>
              </dd>
              {guardian.email ? (
                <>
                  <dt className="text-muted">البريد</dt>
                  <dd dir="ltr" className="truncate text-end">
                    {guardian.email}
                  </dd>
                </>
              ) : null}
              {guardian.job ? (
                <>
                  <dt className="text-muted">الوظيفة</dt>
                  <dd>{guardian.job}</dd>
                </>
              ) : null}
              {guardian.qualification ? (
                <>
                  <dt className="text-muted">المؤهل</dt>
                  <dd>{guardian.qualification}</dd>
                </>
              ) : null}
            </dl>
            {manage || identityRead ? (
              <div className="mt-4 flex flex-wrap gap-2 border-t border-border pt-3">
                {me.role === 'super_admin' ? (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setDialog({ kind: 'rights', guardian })}
                  >
                    <ShieldCheck className="size-4" aria-hidden />
                    حقوق الأسرة
                  </Button>
                ) : null}
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setDialog({ kind: 'edit', guardian })}
                  disabled={!manage}
                >
                  <Pencil className="size-4" aria-hidden />
                  تعديل
                </Button>
                {manage && !guardian.isPrimary ? (
                  <Button size="sm" variant="ghost" onClick={() => makePrimary.mutate(guardian.id)}>
                    <Star className="size-4" aria-hidden />
                    اجعله الأساسي
                  </Button>
                ) : null}
                {identityRead && guardian.hasNationalId ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setDialog({ kind: 'id', guardian })}
                  >
                    <Eye className="size-4" aria-hidden />
                    الرقم القومي
                  </Button>
                ) : null}
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-danger-fg"
                  onClick={() => setDialog({ kind: 'end', guardian })}
                  disabled={!manage}
                >
                  <UserMinus className="size-4" aria-hidden />
                  إنهاء الارتباط
                </Button>
              </div>
            ) : null}
          </Card>
        ))}
      </div>
      {dialog?.kind === 'add' ? (
        <AddGuardian studentId={student.id} onClose={() => setDialog(null)} />
      ) : null}
      {dialog?.kind === 'edit' ? (
        <EditGuardian
          studentId={student.id}
          guardian={dialog.guardian}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === 'end' ? (
        <EndLink
          studentId={student.id}
          guardian={dialog.guardian}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === 'id' ? (
        <NationalId
          studentId={student.id}
          guardian={dialog.guardian}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === 'rights' && me.role === 'super_admin' ? (
        <NurseryRightsDialog
          studentId={student.id}
          guardian={dialog.guardian}
          onClose={() => setDialog(null)}
        />
      ) : null}
    </div>
  )
}

function AddGuardian({ studentId, onClose }: { studentId: string; onClose: () => void }) {
  const refresh = useRefreshStudent(studentId)
  const [v, setV] = useState({
    name: '',
    phone: '',
    relation: 'mother',
    email: '',
    job: '',
    isPrimary: false,
    canPickup: true,
  })
  const [errors, setErrors] = useState<Record<string, string>>({})
  const save = useMutation({
    mutationFn: () =>
      api(`/students/${studentId}/guardians`, {
        method: 'POST',
        body: {
          guardian: {
            name: v.name,
            phone: v.phone,
            relation: v.relation,
            email: v.email || null,
            job: v.job,
            isPrimary: v.isPrimary,
            canPickup: v.canPickup,
          },
        },
      }),
    onSuccess: async () => {
      toast.success('تمت الإضافة')
      await refresh()
      onClose()
    },
    onError: (err) => {
      const fields = fieldErrors(err)
      setErrors(
        Object.fromEntries(Object.entries(fields).map(([k, m]) => [k.replace('guardian.', ''), m])),
      )
      if (!Object.keys(fields).length) toast.error(errorMessage(err))
    },
  })
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="إضافة ولي أمر"
      description="إن كان الرقم مسجلاً لأخ أو أخت في الحضانة فسيُربط نفس الشخص."
      footer={
        <Button loading={save.isPending} onClick={() => save.mutate()}>
          إضافة
        </Button>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="الصلة" required>
          {(props) => (
            <Select
              {...props}
              value={v.relation}
              onChange={(e) => setV({ ...v, relation: e.target.value })}
            >
              <option value="father">الأب</option>
              <option value="mother">الأم</option>
              <option value="guardian">ولي الأمر</option>
              <option value="other">آخر</option>
            </Select>
          )}
        </Field>
        <Field label="الاسم" required error={errors.name}>
          {(props) => (
            <Input
              {...props}
              value={v.name}
              onChange={(e) => setV({ ...v, name: e.target.value })}
            />
          )}
        </Field>
        <Field label="الهاتف" required error={errors.phone}>
          {(props) => (
            <Input
              {...props}
              type="tel"
              dir="ltr"
              className="text-start"
              value={v.phone}
              onChange={(e) => setV({ ...v, phone: e.target.value })}
            />
          )}
        </Field>
        <Field label="البريد الإلكتروني" error={errors.email}>
          {(props) => (
            <Input
              {...props}
              type="email"
              dir="ltr"
              className="text-start"
              value={v.email}
              onChange={(e) => setV({ ...v, email: e.target.value })}
            />
          )}
        </Field>
        <Field label="الوظيفة">
          {(props) => (
            <Input {...props} value={v.job} onChange={(e) => setV({ ...v, job: e.target.value })} />
          )}
        </Field>
        <div className="flex flex-col justify-end">
          <Checkbox
            label="ولي الأمر الأساسي"
            checked={v.isPrimary}
            onChange={(e) => setV({ ...v, isPrimary: e.target.checked })}
          />
          <Checkbox
            label="مسموح له بالاستلام"
            checked={v.canPickup}
            onChange={(e) => setV({ ...v, canPickup: e.target.checked })}
          />
        </div>
      </div>
    </Dialog>
  )
}

function EditGuardian({
  studentId,
  guardian,
  onClose,
}: {
  studentId: string
  guardian: Guardian
  onClose: () => void
}) {
  const me = useMe()
  const identityWrite = me.role !== 'custom_staff' || can(me, 'students.identity.write')
  const refresh = useRefreshStudent(studentId)
  const [v, setV] = useState({
    name: guardian.name,
    email: guardian.email ?? '',
    job: guardian.job,
    qualification: guardian.qualification,
    nationalId: '',
    relation: guardian.relation as string,
    canPickup: guardian.canPickup,
  })
  const save = useMutation({
    mutationFn: async () => {
      const details: Record<string, unknown> = {}
      if (v.name !== guardian.name) details.name = v.name
      if ((v.email || null) !== guardian.email) details.email = v.email || null
      if (v.job !== guardian.job) details.job = v.job
      if (v.qualification !== guardian.qualification) details.qualification = v.qualification
      if (identityWrite && v.nationalId.trim()) details.nationalId = v.nationalId.trim()
      const link: Record<string, unknown> = {}
      if (v.relation !== guardian.relation) link.relation = v.relation
      if (v.canPickup !== guardian.canPickup) link.canPickup = v.canPickup
      if (Object.keys(details).length || Object.keys(link).length) {
        await api(`/students/${studentId}/guardians/${guardian.id}/details`, {
          method: 'PATCH',
          body: { ...details, ...(Object.keys(link).length ? { link } : {}) },
        })
      }
    },
    onSuccess: async () => {
      toast.success('تم الحفظ')
      await refresh()
      onClose()
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`تعديل بيانات ${guardian.name}`}
      description="رقم الهاتف هو هوية الشخص ولا يُعدَّل. لرقم جديد أضف ولي الأمر من جديد وأنهِ ارتباط القديم."
      footer={
        <Button loading={save.isPending} onClick={() => save.mutate()}>
          حفظ
        </Button>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="الاسم">
          {(props) => (
            <Input
              {...props}
              value={v.name}
              onChange={(e) => setV({ ...v, name: e.target.value })}
            />
          )}
        </Field>
        <Field label="الصلة">
          {(props) => (
            <Select
              {...props}
              value={v.relation}
              onChange={(e) => setV({ ...v, relation: e.target.value })}
            >
              <option value="father">الأب</option>
              <option value="mother">الأم</option>
              <option value="guardian">ولي الأمر</option>
              <option value="other">آخر</option>
            </Select>
          )}
        </Field>
        <Field label="البريد الإلكتروني">
          {(props) => (
            <Input
              {...props}
              dir="ltr"
              className="text-start"
              value={v.email}
              onChange={(e) => setV({ ...v, email: e.target.value })}
            />
          )}
        </Field>
        <Field label="الوظيفة">
          {(props) => (
            <Input {...props} value={v.job} onChange={(e) => setV({ ...v, job: e.target.value })} />
          )}
        </Field>
        <Field label="المؤهل">
          {(props) => (
            <Input
              {...props}
              value={v.qualification}
              onChange={(e) => setV({ ...v, qualification: e.target.value })}
            />
          )}
        </Field>
        {identityWrite ? (
          <Field
            label="الرقم القومي"
            hint={
              guardian.hasNationalId ? 'مسجل بالفعل. اكتب رقماً جديداً لاستبداله.' : 'يُحفظ مشفراً.'
            }
          >
            {(props) => (
              <Input
                {...props}
                dir="ltr"
                inputMode="numeric"
                className="text-start"
                value={v.nationalId}
                onChange={(e) => setV({ ...v, nationalId: e.target.value })}
              />
            )}
          </Field>
        ) : null}
        <Checkbox
          label="مسموح له بالاستلام"
          checked={v.canPickup}
          onChange={(e) => setV({ ...v, canPickup: e.target.checked })}
        />
        <p className="text-xs text-muted">
          الاستلام يتطلب هذا التصريح وحق استلام ساريًا ضمن حقوق الأسرة إذا كانت محددة.
        </p>
      </div>
    </Dialog>
  )
}

function EndLink({
  studentId,
  guardian,
  onClose,
}: {
  studentId: string
  guardian: Guardian
  onClose: () => void
}) {
  const refresh = useRefreshStudent(studentId)
  const [reason, setReason] = useState('')
  const end = useMutation({
    mutationFn: () =>
      api(`/students/${studentId}/guardians/${guardian.id}`, {
        method: 'DELETE',
        body: { reason },
      }),
    onSuccess: async () => {
      toast.success('تم إنهاء الارتباط')
      await refresh()
      onClose()
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`إنهاء ارتباط ${guardian.name} بالطفل`}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            إلغاء
          </Button>
          <Button variant="danger" loading={end.isPending} onClick={() => end.mutate()}>
            إنهاء الارتباط
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Alert tone="warning">
          سيفقد صلاحية رؤية هذا الطفل في البوابة فوراً. يبقى السجل محفوظاً في تاريخ الطفل.
        </Alert>
        <Field label="السبب">
          {(props) => (
            <Textarea {...props} value={reason} onChange={(e) => setReason(e.target.value)} />
          )}
        </Field>
      </div>
    </Dialog>
  )
}

function NationalId({
  studentId,
  guardian,
  onClose,
}: {
  studentId: string
  guardian: Guardian
  onClose: () => void
}) {
  const [value, setValue] = useState<string | null>(null)
  const reveal = useMutation({
    mutationFn: () =>
      api<{ nationalId: string }>(`/students/${studentId}/guardians/${guardian.id}/national-id`),
    onSuccess: (data) => setValue(data.nationalId),
    onError: (err) => toast.error(errorMessage(err)),
  })
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`الرقم القومي — ${guardian.name}`}
    >
      {value ? (
        <p
          dir="ltr"
          className="rounded-(--radius-control) bg-fg/5 p-4 text-center font-mono text-xl tracking-wider"
        >
          {value}
        </p>
      ) : (
        <div className="flex flex-col gap-3">
          <Alert tone="info">عرض الرقم القومي يُسجَّل في سجل العمليات باسمك.</Alert>
          <Button loading={reveal.isPending} onClick={() => reveal.mutate()}>
            عرض الرقم
          </Button>
        </div>
      )}
    </Dialog>
  )
}
