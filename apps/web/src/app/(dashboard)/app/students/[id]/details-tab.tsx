'use client'

import { Button, Card, ConfirmDialog, Dialog, Field, Input, Select } from '@fk/ui'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Pencil, Plus, Trash2, User } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { FileUploadButton, ProtectedImage } from '@/components/file-upload'
import { api } from '@/lib/api'
import { useBranch } from '@/lib/branch'
import { errorMessage } from '@/lib/errors'
import { age, formatDate, phone, today } from '@/lib/format'
import { useClasses } from '@/lib/hooks'
import { can, useMe } from '@/lib/session'
import type { StudentProfile } from './types'

export function useRefreshStudent(id: string) {
  const client = useQueryClient()
  return async () => {
    await client.invalidateQueries({ queryKey: ['student', id] })
    await client.invalidateQueries({ queryKey: ['students'] })
    for (const key of [
      'dashboard',
      'report-students',
      'report-attendance',
      'classes-full',
      'classes',
    ])
      await client.invalidateQueries({ queryKey: [key] })
  }
}

export function DetailsTab({ student, manage }: { student: StudentProfile; manage: boolean }) {
  const me = useMe()
  const [editing, setEditing] = useState(false)
  const refresh = useRefreshStudent(student.id)
  const attachPhoto = useMutation({
    mutationFn: (fileId: string) =>
      api(`/students/${student.id}`, { method: 'PATCH', body: { photoFileId: fileId } }),
    onSuccess: async () => {
      toast.success('تم رفع الصورة، وستظهر بعد فحصها خلال ثوانٍ')
      await refresh()
    },
    onError: (err) => toast.error(errorMessage(err)),
  })

  const rows: [string, string][] = [
    ['تاريخ الميلاد', `${formatDate(student.dob)} (${age(student.dob)})`],
    ['النوع', student.gender === 'boy' ? 'ولد' : student.gender === 'girl' ? 'بنت' : '—'],
    ['الفرع', student.branchName ?? '—'],
    ['الفصل', student.className ?? 'بدون فصل'],
    ['العنوان', student.address || '—'],
    ['تاريخ الالتحاق', formatDate(student.enrollmentDate)],
  ]

  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <Card className="lg:col-span-2">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="font-bold">بيانات الطفل</h2>
          {manage ? (
            <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
              <Pencil className="size-4" aria-hidden />
              تعديل
            </Button>
          ) : null}
        </div>
        <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
          {rows.map(([label, value]) => (
            <div key={label}>
              <dt className="text-xs text-muted">{label}</dt>
              <dd className="font-medium">{value}</dd>
            </div>
          ))}
        </dl>
      </Card>
      <Card className="flex flex-col items-center gap-3">
        {student.photoFileId ? (
          <ProtectedImage
            fileId={student.photoFileId}
            alt={`صورة ${student.name}`}
            className="size-40 rounded-2xl bg-fg/5 object-cover"
          />
        ) : (
          <div className="grid size-40 place-items-center rounded-2xl bg-fg/5 text-muted">
            <User className="size-16" aria-hidden />
          </div>
        )}
        {manage ? (
          <FileUploadButton
            purpose="student_photo"
            branchId={student.branchId}
            accept="image/jpeg,image/png,image/webp"
            label={student.photoFileId ? 'تغيير الصورة' : 'رفع صورة'}
            onUploaded={(file) => attachPhoto.mutateAsync(file.id).then(() => undefined)}
          />
        ) : null}
      </Card>
      {me.role !== 'custom_staff' || can(me, 'students.pickup.read') ? (
        <PickupsCard
          student={student}
          manage={me.role === 'custom_staff' ? can(me, 'students.pickup.write') : manage}
        />
      ) : null}
      {editing ? <EditDialog student={student} onClose={() => setEditing(false)} /> : null}
    </div>
  )
}

function PickupsCard({ student, manage }: { student: StudentProfile; manage: boolean }) {
  const refresh = useRefreshStudent(student.id)
  const [adding, setAdding] = useState(false)
  const [deleting, setDeleting] = useState<StudentProfile['pickups'][number] | null>(null)
  const [form, setForm] = useState({ name: '', relation: '', phone: '' })
  const add = useMutation({
    mutationFn: () =>
      api(`/students/${student.id}/pickups`, {
        method: 'POST',
        body: { name: form.name, relation: form.relation, phone: form.phone || null },
      }),
    onSuccess: async () => {
      setAdding(false)
      setForm({ name: '', relation: '', phone: '' })
      await refresh()
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  const remove = useMutation({
    mutationFn: (id: string) => api(`/students/${student.id}/pickups/${id}`, { method: 'DELETE' }),
    onSuccess: async () => {
      setDeleting(null)
      await refresh()
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  return (
    <Card className="lg:col-span-3">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="font-bold">أشخاص آخرون مسموح لهم بالاستلام</h2>
        {manage ? (
          <Button variant="outline" size="sm" onClick={() => setAdding(true)}>
            <Plus className="size-4" aria-hidden />
            إضافة
          </Button>
        ) : null}
      </div>
      {student.pickups.length ? (
        <ul className="divide-y divide-border">
          {student.pickups.map((pickup) => (
            <li key={pickup.id} className="flex items-center justify-between gap-2 py-2 text-sm">
              <span>
                <span className="font-medium">{pickup.name}</span>
                {pickup.relation ? <span className="text-muted"> · {pickup.relation}</span> : null}
                {pickup.phone ? (
                  <span dir="ltr" className="ms-2 text-muted">
                    {phone(pickup.phone)}
                  </span>
                ) : null}
              </span>
              {manage ? (
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`حذف ${pickup.name}`}
                  className="text-danger-fg"
                  disabled={remove.isPending}
                  onClick={() => setDeleting(pickup)}
                >
                  <Trash2 className="size-4" aria-hidden />
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">لا أحد غير أولياء الأمور المسموح لهم.</p>
      )}
      <ConfirmDialog
        open={Boolean(deleting)}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={`إزالة ${deleting?.name ?? ''} من الاستلام؟`}
        description="لن يعود هذا الشخص ضمن الأشخاص الآخرين المسموح لهم باستلام الطفل."
        danger
        confirmLabel="إزالة الشخص"
        loading={remove.isPending}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
      />
      <Dialog
        open={adding}
        onOpenChange={setAdding}
        title="إضافة شخص مسموح له بالاستلام"
        footer={
          <Button
            loading={add.isPending}
            disabled={form.name.trim().length < 2}
            onClick={() => add.mutate()}
          >
            إضافة
          </Button>
        }
      >
        <div className="flex flex-col gap-3">
          <Field label="الاسم" required>
            {(props) => (
              <Input
                {...props}
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            )}
          </Field>
          <Field label="الصلة">
            {(props) => (
              <Input
                {...props}
                value={form.relation}
                onChange={(e) => setForm({ ...form, relation: e.target.value })}
              />
            )}
          </Field>
          <Field label="الهاتف">
            {(props) => (
              <Input
                {...props}
                type="tel"
                dir="ltr"
                className="text-start"
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
              />
            )}
          </Field>
        </div>
      </Dialog>
    </Card>
  )
}

function EditDialog({ student, onClose }: { student: StudentProfile; onClose: () => void }) {
  const me = useMe()
  const { branches } = useBranch()
  const refresh = useRefreshStudent(student.id)
  const [values, setValues] = useState({
    name: student.name,
    dob: student.dob,
    gender: student.gender ?? '',
    address: student.address,
    enrollmentDate: student.enrollmentDate,
    branchId: student.branchId,
    classId: student.classId ?? '',
  })
  const classes = useClasses(values.branchId)
  const save = useMutation({
    mutationFn: () => {
      const body: Record<string, unknown> = {}
      if (values.name !== student.name) body.name = values.name
      if (values.dob !== student.dob) body.dob = values.dob
      if ((values.gender || null) !== student.gender) body.gender = values.gender || null
      if (values.address !== student.address) body.address = values.address
      if (values.enrollmentDate !== student.enrollmentDate)
        body.enrollmentDate = values.enrollmentDate
      if (values.branchId !== student.branchId) body.branchId = values.branchId
      if ((values.classId || null) !== student.classId) body.classId = values.classId || null
      if (Object.keys(body).length === 0) return Promise.resolve(undefined)
      return api(`/students/${student.id}`, { method: 'PATCH', body })
    },
    onSuccess: async () => {
      toast.success('تم الحفظ')
      await refresh()
      onClose()
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  const set = (key: keyof typeof values) => (event: { target: { value: string } }) =>
    setValues((current) => ({
      ...current,
      [key]: event.target.value,
      ...(key === 'branchId' ? { classId: '' } : {}),
    }))
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="تعديل بيانات الطفل"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            إلغاء
          </Button>
          <Button loading={save.isPending} onClick={() => save.mutate()}>
            حفظ
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="الاسم" required className="sm:col-span-2">
          {(props) => <Input {...props} value={values.name} onChange={set('name')} />}
        </Field>
        <Field label="تاريخ الميلاد" required>
          {(props) => (
            <Input {...props} type="date" max={today()} value={values.dob} onChange={set('dob')} />
          )}
        </Field>
        <Field label="النوع">
          {(props) => (
            <Select {...props} value={values.gender} onChange={set('gender')}>
              <option value="">—</option>
              <option value="boy">ولد</option>
              <option value="girl">بنت</option>
            </Select>
          )}
        </Field>
        {me.role === 'super_admin' ? (
          <Field label="الفرع" hint="نقل الطفل لفرع آخر يلغي فصله الحالي.">
            {(props) => (
              <Select {...props} value={values.branchId} onChange={set('branchId')}>
                {branches.map((branch) => (
                  <option key={branch.id} value={branch.id}>
                    {branch.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        ) : null}
        <Field label="الفصل">
          {(props) => (
            <Select {...props} value={values.classId} onChange={set('classId')}>
              <option value="">بدون فصل</option>
              {(classes.data ?? []).map((cls) => (
                <option key={cls.id} value={cls.id}>
                  {cls.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="العنوان" className="sm:col-span-2">
          {(props) => <Input {...props} value={values.address} onChange={set('address')} />}
        </Field>
        <Field label="تاريخ الالتحاق">
          {(props) => (
            <Input
              {...props}
              type="date"
              value={values.enrollmentDate}
              onChange={set('enrollmentDate')}
            />
          )}
        </Field>
      </div>
    </Dialog>
  )
}
