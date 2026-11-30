'use client'

import {
  editRevisionSchema,
  MANAGER_LOCKED_PERMISSIONS,
  FINANCE_OPERATION_PERMISSIONS,
  canFinanceOperation,
  isFinanceOperationPermission,
  canResource,
  PERMISSIONS,
  toggleRolePermission,
  type Permission,
} from '@fk/shared'
import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  ConfirmDialog,
  Dialog,
  Field,
  Input,
  PageHeader,
  Select,
  Spinner,
} from '@fk/ui'
import { onlineManager, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowRight,
  BookOpen,
  Building2,
  Clock3,
  KeyRound,
  LogOut,
  Mail,
  Pencil,
  ShieldCheck,
  ShieldOff,
  Trash2,
  UserRound,
} from 'lucide-react'
import Link from 'next/link'
import { useParams, useRouter, useSearchParams } from 'next/navigation'
import { useState, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { DraftGuard } from '@/components/draft-guard'
import { StaffAssignmentsCard } from '@/components/staff-assignments-card'
import { StaffServiceAssignmentsCard } from '@/components/staff-service-assignments-card'
import { TemporaryPasswordDialog } from '@/components/temporary-password'
import {
  ClassScopePicker,
  CustomRolePicker,
  permissionLabel,
} from '@/components/custom-role-picker'
import { api, ApiError } from '@/lib/api'
import { useBranch } from '@/lib/branch'
import { errorMessage } from '@/lib/errors'
import {
  formatDate,
  formatDateTime,
  money,
  PERMISSION_LABELS,
  phone,
  ROLE_LABELS,
  toMinor,
} from '@/lib/format'
import { can, canWrite, useMe } from '@/lib/session'
import { safeListReturn } from '@/lib/list-context'

type User = {
  id: string
  name: string
  email: string | null
  phone: string | null
  role: string
  customRoleId: string | null
  customRoleName: string | null
  rolePermissions: Permission[]
  scopeMode: 'branches' | 'classes'
  classIds: string[]
  assignmentConfigured?: boolean
  requireMfa: boolean
  status: 'active' | 'inactive'
  activated: boolean
  mustChangePassword: boolean
  lastLoginAt: string | null
  createdAt: string
  branchIds: string[]
  hireDate: string | null
  baseSalaryMinor: number | null
  permissions: Permission[]
}

export default function UserPage() {
  const { id } = useParams<{ id: string }>()
  const returnTo = safeListReturn(useSearchParams().get('returnTo'), '/app/users')
  const me = useMe()
  const { branches } = useBranch()
  const canRead = canResource(me.role, me.permissions, 'users', 'read')
  const editable = canWrite(me, 'users')
  const router = useRouter()
  const client = useQueryClient()
  const [dialog, setDialog] = useState<
    null | 'edit' | 'delete' | 'revoke' | '2fa' | 'temporary-password'
  >(null)
  const query = useQuery({
    queryKey: ['user', id, me.id, me.branchIds, me.permissions],
    queryFn: ({ signal }) => api<User>(`/users/${id}`, { signal }),
    enabled: canRead,
  })
  const refresh = async () => {
    await client.invalidateQueries({ queryKey: ['user', id] })
    await client.invalidateQueries({ queryKey: ['users'] })
    await client.invalidateQueries({ queryKey: ['teacher-assignments', id] })
  }
  const action = useMutation({
    mutationFn: (kind: 'activation' | 'password_reset' | 'revoke' | '2fa' | 'delete') => {
      if (kind === 'revoke') return api(`/users/${id}/revoke-sessions`, { method: 'POST' })
      if (kind === '2fa') return api(`/users/${id}/reset-2fa`, { method: 'POST' })
      if (kind === 'delete') return api(`/users/${id}`, { method: 'DELETE' })
      return api<{ delivery: 'queued' | 'manual' }>(`/users/${id}/links`, {
        method: 'POST',
        body: { kind },
      })
    },
    onSuccess: async (data, kind) => {
      setDialog(null)
      if (kind === 'delete') {
        toast.success('تم حذف الحساب')
        await client.invalidateQueries({ queryKey: ['users'] })
        router.replace(returnTo)
        return
      }
      toast.success(
        kind === 'revoke'
          ? 'تم تسجيل خروجه من كل الأجهزة'
          : kind === '2fa'
            ? 'أُعيد ضبط التحقق بخطوتين؛ سيُطلب منه إعداده من جديد'
            : (data as { delivery?: string } | undefined)?.delivery === 'queued'
              ? 'أُدرج الرابط في قائمة إرسال البريد'
              : 'أُنشئ الرابط. تواصل مع مسؤول النظام لتسليمه',
      )
      await refresh()
    },
    onError: (err) => toast.error(errorMessage(err)),
  })

  if (!canRead) return <Alert tone="danger">ليست لديك صلاحية عرض ملفات الموظفين.</Alert>
  if (query.isPending) return <Spinner label="جارٍ تحميل ملف الموظف…" />
  if (query.isError) return <Alert tone="danger">{errorMessage(query.error)}</Alert>
  const user = query.data
  const self = user.id === me.id
  const assignedBranches = branches.filter((branch) => user.branchIds.includes(branch.id))
  const showSalary =
    user.role !== 'super_admin' &&
    (me.role === 'super_admin' ||
      self ||
      ['teacher', 'accountant', 'custom_staff'].includes(user.role))
  const showClasses = user.role === 'teacher' && can(me, 'teachers')
  const roleName = user.customRoleName ?? ROLE_LABELS[user.role] ?? 'موظف'

  return (
    <>
      <Link
        href={returnTo}
        className="mb-3 inline-flex items-center gap-1 text-sm text-muted hover:text-fg"
      >
        <ArrowRight className="size-4" aria-hidden />
        العودة إلى الموظفين
      </Link>
      <PageHeader
        title={<span className="break-words">{user.name}</span>}
        description="ملف الموظف وحساب الدخول وتعيينات العمل."
        actions={
          editable ? (
            <Button variant="outline" onClick={() => setDialog('edit')}>
              <Pencil className="size-4" aria-hidden />
              تعديل الموظف
            </Button>
          ) : undefined
        }
      />
      <Card className="mb-5" aria-label="ملخص الموظف">
        <div className="flex min-w-0 items-start gap-3">
          <div
            className="flex size-12 shrink-0 items-center justify-center rounded-full bg-primary/10 text-link"
            aria-hidden
          >
            <UserRound className="size-6" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap gap-2">
              <Badge className="max-w-full whitespace-normal break-words">{roleName}</Badge>
              <Badge tone={user.status === 'inactive' ? 'warning' : 'success'}>
                {user.status === 'inactive' ? 'موقوف' : 'نشط'}
              </Badge>
              {!user.activated ? <Badge tone="info">بانتظار التفعيل</Badge> : null}
              {user.mustChangePassword ? (
                <Badge tone="warning">يلزم تغيير كلمة المرور</Badge>
              ) : null}
              {self ? <Badge>حسابك</Badge> : null}
            </div>
            <dl className="mt-4 grid gap-4 text-sm sm:grid-cols-3">
              <div className="min-w-0">
                <dt className="mb-1 flex items-center gap-1.5 text-muted">
                  <Building2 className="size-4" aria-hidden />
                  {user.assignmentConfigured ? 'الفروع المسجلة بأماكن العمل' : 'الفروع'}
                </dt>
                <dd className="break-words font-medium">
                  {user.role === 'super_admin'
                    ? 'كل الفروع'
                    : assignedBranches.length
                      ? assignedBranches.map((branch) => branch.name).join('، ')
                      : user.branchIds.length
                        ? 'الفروع المعينة ضمن نطاق الوصول'
                        : 'لم يُحدد فرع'}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="mb-1 flex items-center gap-1.5 text-muted">
                  <Clock3 className="size-4" aria-hidden />
                  آخر دخول
                </dt>
                <dd className="font-medium">{formatDateTime(user.lastLoginAt)}</dd>
              </div>
              <div className="min-w-0">
                <dt className="mb-1 flex items-center gap-1.5 text-muted">
                  <ShieldCheck className="size-4" aria-hidden />
                  نطاق الحساب
                </dt>
                <dd className="font-medium">
                  {user.role === 'super_admin'
                    ? 'إدارة المؤسسة'
                    : user.customRoleId && user.scopeMode === 'classes'
                      ? 'الفصول المحددة'
                      : 'الفروع المعينة'}
                </dd>
              </div>
            </dl>
          </div>
        </div>
      </Card>
      <nav aria-label="أقسام ملف الموظف" className="mb-5 flex flex-wrap gap-2 text-sm">
        {[
          ['user-contact', 'بيانات التواصل'],
          ...(user.role !== 'super_admin' ? [['user-branches', 'الفروع ونطاق العمل']] : []),
          ...(showClasses ? [['user-classes', 'الفصول الحالية']] : []),
          ...(me.role === 'super_admin' && !['super_admin', 'parent'].includes(user.role)
            ? [
                ['user-assignments', 'أماكن عمل الحضانة'],
                ['user-service-assignments', 'تكليفات الخدمات'],
              ]
            : []),
          ...(showSalary ? [['user-salary', 'الراتب والتعيين']] : []),
          ...(user.role !== 'super_admin' && !self ? [['user-permissions', 'الصلاحيات']] : []),
          ...(editable ? [['user-security', 'أمان الحساب']] : []),
        ].map(([target, label]) => (
          <a
            key={target}
            href={`#${target}`}
            className="inline-flex min-h-11 items-center rounded-(--radius-control) border border-control-border px-3 hover:bg-fg/5"
          >
            {label}
          </a>
        ))}
      </nav>
      <div className="grid min-w-0 gap-5 lg:grid-cols-2">
        <Card
          id="user-contact"
          className="min-w-0 scroll-mt-24"
          role="region"
          aria-labelledby="user-contact-heading"
        >
          <h2 id="user-contact-heading" className="mb-4 font-bold">
            بيانات التواصل
          </h2>
          <dl className="grid gap-4 text-sm">
            <div className="grid min-w-0 gap-1 sm:grid-cols-[6rem_minmax(0,1fr)]">
              <dt className="text-muted">البريد الإلكتروني</dt>
              <dd dir="ltr" className="min-w-0 break-all text-end">
                {user.email ?? 'لم يُسجل بريد إلكتروني'}
              </dd>
            </div>
            <div className="grid min-w-0 gap-1 sm:grid-cols-[6rem_minmax(0,1fr)]">
              <dt className="text-muted">الهاتف</dt>
              <dd dir="ltr" className="text-end">
                {user.phone ? phone(user.phone) : 'لم يُسجل رقم هاتف'}
              </dd>
            </div>
            <div className="grid gap-1 sm:grid-cols-[6rem_minmax(0,1fr)]">
              <dt className="text-muted">أُضيف في</dt>
              <dd>{formatDate(user.createdAt)}</dd>
            </div>
            {user.customRoleId ? (
              <div className="grid gap-1 sm:grid-cols-[6rem_minmax(0,1fr)]">
                <dt className="text-muted">التحقق بخطوتين</dt>
                <dd>{user.requireMfa ? 'مطلوب' : 'حسب الصلاحيات'}</dd>
              </div>
            ) : null}
          </dl>
        </Card>
        {user.role !== 'super_admin' ? (
          <BranchesCard key={`branches:${user.id}`} user={user} onSaved={refresh} />
        ) : null}
        {showClasses ? <ClassAssignmentsCard key={`classes:${user.id}`} userId={user.id} /> : null}
        {me.role === 'super_admin' && !['super_admin', 'parent'].includes(user.role) ? (
          <StaffAssignmentsCard key={`assignments:${user.id}`} userId={user.id} onSaved={refresh} />
        ) : null}
        {me.role === 'super_admin' && !['super_admin', 'parent'].includes(user.role) ? (
          <StaffServiceAssignmentsCard userId={user.id} onSaved={refresh} />
        ) : null}
        {showSalary ? <SalaryCard key={`salary:${user.id}`} user={user} onSaved={refresh} /> : null}
        {me.role === 'super_admin' && user.role !== 'parent' ? (
          <Card>
            <h2 className="font-bold">مسؤوليات الإشراف</h2>
            <Link
              className="mt-3 inline-flex min-h-11 items-center text-link underline"
              href={`/app/supervision?userId=${user.id}`}
            >
              عرض مسؤوليات الإشراف وإدارتها
            </Link>
          </Card>
        ) : null}
        {user.role !== 'super_admin' && !self ? (
          <PermissionsCard key={`permissions:${user.id}`} user={user} onSaved={refresh} />
        ) : null}
        {editable ? (
          <Card
            id="user-security"
            className="min-w-0 scroll-mt-24 lg:col-span-2"
            role="region"
            aria-labelledby="user-security-heading"
          >
            <h2 id="user-security-heading" className="mb-2 font-bold">
              أمان الحساب
            </h2>
            <p className="mb-4 text-sm text-muted">
              كلمة مرور مؤقتة أو روابط الدخول، وإدارة الأجهزة والتحقق بخطوتين.
            </p>
            <div className="flex flex-wrap items-start gap-2 [&>button]:max-w-full [&>button]:whitespace-normal">
              {!self ? (
                <Button variant="outline" onClick={() => setDialog('temporary-password')}>
                  <KeyRound className="size-4" aria-hidden />
                  تعيين كلمة مرور مؤقتة
                </Button>
              ) : null}
              {!user.activated ? (
                <Button
                  variant="outline"
                  loading={action.isPending}
                  onClick={() => action.mutate('activation')}
                >
                  <Mail className="size-4" aria-hidden />
                  إرسال رابط التفعيل من جديد
                </Button>
              ) : (
                <Button
                  variant="outline"
                  loading={action.isPending}
                  onClick={() => action.mutate('password_reset')}
                >
                  <KeyRound className="size-4" aria-hidden />
                  إرسال رابط إعادة تعيين كلمة المرور
                </Button>
              )}
              {!self ? (
                <Button variant="outline" onClick={() => setDialog('revoke')}>
                  <LogOut className="size-4" aria-hidden />
                  تسجيل خروجه من كل الأجهزة
                </Button>
              ) : null}
              {me.role === 'super_admin' &&
              !self &&
              (user.role === 'super_admin' || user.role === 'branch_manager' || user.requireMfa) ? (
                <Button variant="outline" onClick={() => setDialog('2fa')}>
                  <ShieldOff className="size-4" aria-hidden />
                  إعادة ضبط التحقق بخطوتين
                </Button>
              ) : null}
              {!self ? (
                <Button
                  variant="outline"
                  className="text-danger-fg"
                  onClick={() => setDialog('delete')}
                >
                  <Trash2 className="size-4" aria-hidden />
                  حذف الحساب
                </Button>
              ) : null}
            </div>
          </Card>
        ) : null}
      </div>
      {dialog === 'edit' ? (
        <EditUserDialog user={user} self={self} onClose={() => setDialog(null)} onSaved={refresh} />
      ) : null}
      {dialog === 'temporary-password' ? (
        <TemporaryPasswordDialog
          key={user.id}
          userId={user.id}
          name={user.name}
          onClose={() => setDialog(null)}
          onSaved={refresh}
        />
      ) : null}
      <ConfirmDialog
        open={dialog === 'revoke'}
        onOpenChange={(open) => !open && setDialog(null)}
        title="تسجيل الخروج من كل الأجهزة؟"
        description="سيحتاج لتسجيل الدخول من جديد. استخدمه إذا فُقد هاتفه أو شككت في حسابه."
        loading={action.isPending}
        onConfirm={() => action.mutate('revoke')}
      />
      <ConfirmDialog
        open={dialog === '2fa'}
        onOpenChange={(open) => !open && setDialog(null)}
        title="إعادة ضبط التحقق بخطوتين؟"
        description="يُستخدم إذا فقد هاتفه ورموز الاسترداد. سيُطلب منه إعداده من جديد عند الدخول، ويُسجَّل الإجراء باسمك."
        loading={action.isPending}
        onConfirm={() => action.mutate('2fa')}
      />
      <ConfirmDialog
        open={dialog === 'delete'}
        onOpenChange={(open) => !open && setDialog(null)}
        title={`حذف حساب ${user.name}؟`}
        description="يُغلق الحساب فوراً ويُخرج من كل الأجهزة. يبقى ما سجّله من بيانات محفوظاً."
        confirmLabel="حذف"
        danger
        loading={action.isPending}
        onConfirm={() => action.mutate('delete')}
      />
    </>
  )
}

function EditUserDialog({
  user,
  self,
  onClose,
  onSaved,
}: {
  user: User
  self: boolean
  onClose: () => void
  onSaved: () => Promise<void>
}) {
  const me = useMe()
  const [v, setV] = useState({
    name: user.name,
    email: user.email ?? '',
    phone: user.phone ?? '',
    role: user.role,
    customRoleId: user.customRoleId ?? '',
    scopeMode: user.scopeMode ?? 'branches',
    classIds: user.classIds ?? [],
    status: user.status,
  })
  const save = useMutation({
    mutationFn: () => {
      const body: Record<string, unknown> = {}
      if (v.name !== user.name) body.name = v.name
      if (v.email !== (user.email ?? '')) body.email = v.email
      if (v.phone !== (user.phone ?? '')) body.phone = v.phone || null
      if (v.role !== user.role) body.role = v.role
      if (
        v.role === 'custom_staff' &&
        (v.customRoleId !== user.customRoleId || v.role !== user.role)
      ) {
        body.role = 'custom_staff'
        body.customRoleId = v.customRoleId
        if (!user.assignmentConfigured) body.classIds = v.scopeMode === 'classes' ? v.classIds : []
      }
      if (v.status !== user.status) body.status = v.status
      return Object.keys(body).length
        ? api(`/users/${user.id}`, { method: 'PATCH', body })
        : Promise.resolve()
    },
    onSuccess: async () => {
      toast.success('تم الحفظ')
      await onSaved()
      onClose()
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="تعديل الموظف"
      footer={
        <Button
          loading={save.isPending}
          disabled={
            v.role === 'custom_staff' &&
            (!v.customRoleId ||
              (!user.assignmentConfigured && v.scopeMode === 'classes' && !v.classIds.length))
          }
          onClick={() => save.mutate()}
        >
          حفظ
        </Button>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="الاسم" className="sm:col-span-2">
          {(props) => (
            <Input
              {...props}
              value={v.name}
              onChange={(e) => setV({ ...v, name: e.target.value })}
            />
          )}
        </Field>
        <Field label="البريد">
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
        <Field label="الهاتف">
          {(props) => (
            <Input
              {...props}
              dir="ltr"
              className="text-start"
              value={v.phone}
              onChange={(e) => setV({ ...v, phone: e.target.value })}
            />
          )}
        </Field>
        {me.role === 'super_admin' && !self ? (
          <Field
            label="الدور"
            hint="تغيير الدور يعيد الصلاحيات للوضع الافتراضي ويُخرجه من كل الأجهزة."
          >
            {(props) => (
              <Select
                {...props}
                value={v.role}
                onChange={(e) => setV({ ...v, role: e.target.value })}
              >
                {(me.role === 'super_admin'
                  ? ['teacher', 'accountant', 'branch_manager', 'super_admin']
                  : ['teacher', 'accountant']
                ).map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABELS[r]}
                  </option>
                ))}
                <option value="custom_staff">دور مخصص</option>
              </Select>
            )}
          </Field>
        ) : null}
        {v.role === 'custom_staff' && !self && me.role === 'super_admin' ? (
          <CustomRolePicker
            value={v.customRoleId}
            currentName={user.customRoleName}
            disabled={save.isPending}
            onChange={(id, role) =>
              setV({ ...v, customRoleId: id, scopeMode: role?.scopeMode ?? 'branches' })
            }
          />
        ) : null}
        {v.role === 'custom_staff' &&
        v.scopeMode === 'classes' &&
        !self &&
        me.role === 'super_admin' ? (
          <ClassScopePicker
            branchIds={user.branchIds}
            classIds={v.classIds}
            onChange={(classIds) => setV({ ...v, classIds })}
            disabled={save.isPending || user.assignmentConfigured}
          />
        ) : null}
        {user.assignmentConfigured && !self && me.role === 'super_admin' ? (
          <Alert tone="info" className="sm:col-span-2">
            الفروع والفصول المسموحة تُدار من أماكن العمل المحددة بفترات. بعد تغيير الدور راجع
            الأماكن واحفظ نطاقًا مناسبًا له.
            <a
              href="#user-assignments"
              onClick={onClose}
              className="mt-2 block font-medium text-link"
            >
              فتح أماكن العمل
            </a>
          </Alert>
        ) : null}
        {!self ? (
          <Field label="الحالة" hint="الإيقاف يُخرجه فوراً من كل الأجهزة.">
            {(props) => (
              <Select
                {...props}
                value={v.status}
                onChange={(e) => setV({ ...v, status: e.target.value as 'active' | 'inactive' })}
              >
                <option value="active">نشط</option>
                <option value="inactive">موقوف</option>
              </Select>
            )}
          </Field>
        ) : null}
      </div>
    </Dialog>
  )
}

function ClassAssignmentsCard({ userId }: { userId: string }) {
  const me = useMe()
  const query = useQuery({
    queryKey: ['teacher-assignments', userId, me.id, me.branchIds, me.permissions],
    queryFn: ({ signal }) =>
      api<{ classes: { id: string; name: string }[] }>(`/teachers/${userId}`, { signal }),
  })
  return (
    <Card
      id="user-classes"
      className="min-w-0 scroll-mt-24"
      role="region"
      aria-labelledby="user-classes-heading"
    >
      <div className="mb-2 flex items-center gap-2">
        <BookOpen className="size-5 text-muted" aria-hidden />
        <h2 id="user-classes-heading" className="font-bold">
          الفصول الحالية
        </h2>
        {query.isSuccess ? <Badge>{query.data.classes.length}</Badge> : null}
      </div>
      <p className="mb-4 text-sm text-muted">الفصول المعين بها المعلم ضمن الفروع المتاحة لك.</p>
      {query.isPending ? (
        <Spinner label="جارٍ تحميل تعيينات المعلم…" />
      ) : query.isError ? (
        <Alert tone="danger">
          {errorMessage(query.error)}
          <Button
            className="mt-2"
            variant="outline"
            size="sm"
            loading={query.isFetching}
            onClick={() => void query.refetch()}
          >
            إعادة المحاولة
          </Button>
        </Alert>
      ) : query.data.classes.length ? (
        <ul className="grid gap-2" aria-label="تعيينات المعلم">
          {query.data.classes.map((assignedClass) => (
            <li
              key={assignedClass.id}
              className="min-w-0 rounded-(--radius-control) border border-border"
            >
              {can(me, 'classes') ? (
                <Link
                  href={`/app/classes?q=${encodeURIComponent(assignedClass.name)}`}
                  className="flex min-h-11 items-center gap-2 p-3 text-sm font-medium text-link hover:bg-fg/5"
                >
                  <BookOpen className="size-4 shrink-0" aria-hidden />
                  <span className="min-w-0 break-words">{assignedClass.name}</span>
                </Link>
              ) : (
                <span className="block break-words p-3 text-sm font-medium">
                  {assignedClass.name}
                </span>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-(--radius-control) bg-bg p-3 text-sm text-muted">
          لا توجد فصول معينة للمعلم ضمن نطاق وصولك.
        </p>
      )}
    </Card>
  )
}

type SalarySnapshot = { revision: string; baseSalaryMinor: number; hireDate: string | null }
const subscribeOnline = (changed: () => void) => onlineManager.subscribe(changed)
const readOnline = () => onlineManager.isOnline()

function SalaryCard({ user, onSaved }: { user: User; onSaved: () => Promise<void> }) {
  const me = useMe()
  const editable =
    canWrite(me, 'users') &&
    (me.role === 'super_admin' || ['teacher', 'accountant', 'custom_staff'].includes(user.role))
  const client = useQueryClient()
  const online = useSyncExternalStore(subscribeOnline, readOnline, () => true)
  const form = (value: { baseSalaryMinor: number | null; hireDate: string | null }) => ({
    salary: value.baseSalaryMinor ? String(value.baseSalaryMinor / 100) : '',
    hireDate: value.hireDate ?? '',
  })
  const [editing, setEditing] = useState(false)
  const [v, setV] = useState(form(user))
  const [baseline, setBaseline] = useState<SalarySnapshot | null>(null)
  const [serverConflict, setServerConflict] = useState(false)
  const [confirmReload, setConfirmReload] = useState(false)
  const queryKey = ['user-profile', user.id]
  const queryFn = async ({ signal }: { signal: AbortSignal }) => {
    const result = await api<SalarySnapshot>(`/users/${user.id}/profile`, { signal })
    if (!editRevisionSchema.safeParse(result.revision).success)
      throw new Error('Missing edit revision')
    return result
  }
  const latest = useQuery({
    queryKey,
    queryFn,
    enabled: editing,
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchOnReconnect: 'always',
    refetchInterval: editing ? 30_000 : false,
  })
  const begin = useMutation({
    mutationFn: () => client.fetchQuery({ queryKey, queryFn, staleTime: 0 }),
    onSuccess: (snapshot) => {
      setBaseline(snapshot)
      setV(form(snapshot))
      setServerConflict(false)
      setConfirmReload(false)
      setEditing(true)
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  const dirty =
    editing && Boolean(baseline) && JSON.stringify(v) !== JSON.stringify(form(baseline!))
  const conflict =
    editing &&
    (serverConflict ||
      Boolean(baseline && latest.data && baseline.revision !== latest.data.revision))
  const readBlocked =
    !online ||
    !baseline ||
    !latest.data ||
    latest.isError ||
    latest.isPaused ||
    latest.isFetching ||
    begin.isPending ||
    begin.isPaused
  const cancel = () => {
    setV(form(latest.data ?? user))
    setBaseline(null)
    setServerConflict(false)
    setEditing(false)
  }
  const save = useMutation({
    mutationFn: () => {
      if (readBlocked || conflict)
        throw new Error('Refresh the saved salary baseline before saving')
      return api<{ profileRevision: string; baseSalaryMinor: number; hireDate: string | null }>(
        `/users/${user.id}/profile`,
        {
          method: 'PUT',
          body: {
            baseSalaryMinor: v.salary ? toMinor(v.salary) : 0,
            hireDate: v.hireDate || null,
            expectedRevision: baseline!.revision,
          },
        },
      )
    },
    onSuccess: async (data) => {
      toast.success('تم الحفظ')
      client.setQueryData<SalarySnapshot>(queryKey, {
        revision: data.profileRevision,
        baseSalaryMinor: data.baseSalaryMinor,
        hireDate: data.hireDate,
      })
      setEditing(false)
      setBaseline(null)
      await client.invalidateQueries({ queryKey })
      await onSaved()
    },
    onError: (err) => {
      if (err instanceof ApiError && err.status === 409) {
        setServerConflict(true)
        void latest.refetch()
      }
      toast.error(errorMessage(err))
    },
  })
  const current = latest.data ?? user
  return (
    <Card
      id="user-salary"
      className="min-w-0 scroll-mt-24"
      role="region"
      aria-labelledby="user-salary-heading"
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 id="user-salary-heading" className="font-bold">
          الراتب والتعيين
        </h2>
        {!editing && editable ? (
          <Button
            size="sm"
            variant="outline"
            loading={begin.isPending && !begin.isPaused}
            disabled={!online || begin.isPaused}
            onClick={() => begin.mutate()}
          >
            تعديل
          </Button>
        ) : null}
      </div>
      {!online || begin.isPaused ? (
        <Alert tone="warning" className="mb-4">
          أنت غير متصل بالإنترنت. لا يمكن تحميل القيم الحالية أو حفظ المسودة حتى يعود الاتصال؛
          سيستأنف التحميل المعلّق عند عودته.
        </Alert>
      ) : null}
      {begin.isError ? (
        <Alert tone="danger" className="mb-4">
          {errorMessage(begin.error)}. أعد فتح التعديل لتحميل القيم الحالية.
        </Alert>
      ) : null}
      {editing ? (
        <div className="flex flex-col gap-3">
          {conflict ? (
            <Alert tone="warning">
              تغير الراتب أو تاريخ التعيين في جلسة أخرى. مسودتك محفوظة؛ ألغِ التعديل أو حمّل القيم
              الحالية قبل الحفظ.
              <Button
                variant="outline"
                size="sm"
                className="mt-2"
                loading={begin.isPending && !begin.isPaused}
                disabled={!online || begin.isPaused || save.isPending}
                onClick={() => (dirty ? setConfirmReload(true) : begin.mutate())}
              >
                تحميل القيم الحالية
              </Button>
            </Alert>
          ) : null}
          {latest.isError || latest.isPaused || !online ? (
            <Alert tone="danger">
              {!online || latest.isPaused
                ? 'الإنترنت غير متاح للتحقق من البيانات الحالية؛ مسودتك محفوظة ولا يمكن الحفظ حتى يعود الاتصال وتنجح القراءة.'
                : 'تعذر التحقق من البيانات الحالية؛ مسودتك محفوظة ولا يمكن الحفظ حتى تنجح القراءة.'}
              <Button
                variant="outline"
                size="sm"
                className="mt-2"
                loading={latest.isFetching && !latest.isPaused}
                disabled={!online || save.isPending}
                onClick={() => void latest.refetch()}
              >
                إعادة المحاولة
              </Button>
            </Alert>
          ) : null}
          <Field label="الراتب الأساسي (ج.م)">
            {(props) => (
              <Input
                {...props}
                inputMode="decimal"
                dir="ltr"
                className="text-start"
                value={v.salary}
                disabled={save.isPending}
                onChange={(e) => setV({ ...v, salary: e.target.value })}
              />
            )}
          </Field>
          <Field label="تاريخ التعيين">
            {(props) => (
              <Input
                {...props}
                type="date"
                value={v.hireDate}
                disabled={save.isPending}
                onChange={(e) => setV({ ...v, hireDate: e.target.value })}
              />
            )}
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button
              loading={save.isPending}
              disabled={!dirty || readBlocked || conflict}
              onClick={() => save.mutate()}
            >
              حفظ
            </Button>
            <Button variant="outline" disabled={save.isPending} onClick={cancel}>
              إلغاء
            </Button>
            <Button
              variant="ghost"
              loading={latest.isFetching && !latest.isPaused}
              disabled={!online || save.isPending}
              onClick={() => void latest.refetch()}
            >
              التحقق من التغييرات
            </Button>
          </div>
        </div>
      ) : (
        <dl className="grid grid-cols-2 gap-3 text-sm">
          <dt className="text-muted">الراتب الأساسي</dt>
          <dd>{current.baseSalaryMinor ? money(current.baseSalaryMinor) : '—'}</dd>
          <dt className="text-muted">تاريخ التعيين</dt>
          <dd>{formatDate(current.hireDate)}</dd>
        </dl>
      )}
      <ConfirmDialog
        open={confirmReload}
        onOpenChange={setConfirmReload}
        title="استبدال المسودة بالقيم الحالية؟"
        description={
          !online || begin.isPaused
            ? 'الإنترنت غير متاح. تبقى مسودتك محفوظة؛ أعد المحاولة بعد عودة الاتصال.'
            : 'سيُحذف ما كتبته في هذه المسودة وتُحمّل آخر بيانات محفوظة.'
        }
        confirmLabel="تحميل القيم الحالية"
        loading={begin.isPending && !begin.isPaused}
        onConfirm={() => {
          if (online && !begin.isPending) begin.mutate()
        }}
      />
      <DraftGuard
        dirty={dirty}
        save={() => save.mutateAsync()}
        discard={cancel}
        canSave={!readBlocked && !conflict && !save.isPending}
      />
    </Card>
  )
}

function BranchesCard({ user, onSaved }: { user: User; onSaved: () => Promise<void> }) {
  const me = useMe()
  const editable = canWrite(me, 'users') && !user.assignmentConfigured
  const { branches } = useBranch()
  const [ids, setIds] = useState(user.branchIds)
  const [classIds, setClassIds] = useState(user.classIds ?? [])
  const custom = user.role === 'custom_staff'
  const dirty =
    ids.length !== user.branchIds.length ||
    ids.some((id) => !user.branchIds.includes(id)) ||
    classIds.length !== (user.classIds ?? []).length ||
    classIds.some((id) => !(user.classIds ?? []).includes(id))
  const save = useMutation({
    mutationFn: () =>
      api(`/users/${user.id}/${custom ? 'scope' : 'branches'}`, {
        method: 'PUT',
        body: {
          branchIds: ids,
          ...(custom ? { classIds: user.scopeMode === 'classes' ? classIds : [] } : {}),
        },
      }),
    onSuccess: async () => {
      toast.success('تم الحفظ')
      await onSaved()
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  return (
    <Card
      id="user-branches"
      className="min-w-0 scroll-mt-24"
      role="region"
      aria-labelledby="user-branches-heading"
    >
      <h2 id="user-branches-heading" className="mb-2 font-bold">
        الفروع ونطاق العمل
      </h2>
      <p className="mb-4 text-sm text-muted">
        {user.assignmentConfigured
          ? 'الفروع والفصول المسجلة في أماكن العمل، وتشمل الفترات القادمة والمنتهية. راجع أماكن عمل الموظف لمعرفة المتاح اليوم.'
          : custom
            ? 'يعمل الدور المخصص داخل الفروع المحددة له.'
            : 'الفروع المعين بها الموظف.'}
        {user.role === 'teacher' && editable
          ? ' إزالة فرع تُزيل المعلم أيضاً من فصول ذلك الفرع.'
          : null}
      </p>
      {user.assignmentConfigured ? (
        <Alert tone="info" className="mb-3">
          أماكن عمل هذا الموظف محددة بفترات؛ تعديلها يتم من قسم أماكن عمل الموظف.
          {me.role === 'super_admin' ? (
            <a href="#user-assignments" className="mt-2 block font-medium text-link">
              فتح أماكن العمل
            </a>
          ) : null}
        </Alert>
      ) : null}
      <div className="grid gap-2 sm:grid-cols-2">
        {branches.map((b) => (
          <div
            key={b.id}
            className="min-w-0 rounded-(--radius-control) border border-border px-3 py-1"
          >
            <Checkbox
              label={b.name}
              checked={ids.includes(b.id)}
              disabled={!editable || save.isPending}
              onChange={(e) =>
                setIds(e.target.checked ? [...ids, b.id] : ids.filter((id) => id !== b.id))
              }
            />
          </div>
        ))}
      </div>
      {!branches.length ? (
        <p className="text-sm text-muted">لا توجد فروع متاحة ضمن نطاق وصولك.</p>
      ) : null}
      {custom && user.scopeMode === 'classes' ? (
        <ClassScopePicker
          branchIds={ids}
          classIds={classIds}
          onChange={setClassIds}
          disabled={!editable || save.isPending}
        />
      ) : null}
      {editable ? (
        <Button
          className="mt-3"
          size="sm"
          loading={save.isPending}
          disabled={
            !dirty || !ids.length || (custom && user.scopeMode === 'classes' && !classIds.length)
          }
          onClick={() => save.mutate()}
        >
          حفظ الفروع
        </Button>
      ) : null}
    </Card>
  )
}

function PermissionsCard({ user, onSaved }: { user: User; onSaved: () => Promise<void> }) {
  const me = useMe()
  const [granted, setGranted] = useState<Set<string>>(new Set(user.permissions))
  const locked = new Set<string>(
    me.role === 'super_admin'
      ? ['branches', 'dashboard']
      : [...MANAGER_LOCKED_PERMISSIONS, 'dashboard'],
  )
  // Only the system administrator delegates registry access; role ceilings still apply.
  if (me.role !== 'super_admin' || ['accountant', 'parent'].includes(user.role)) {
    for (const key of ['learners', 'learners.read', 'learners.create', 'learners.write'])
      locked.add(key)
  } else if (
    user.role === 'teacher' ||
    (user.role === 'custom_staff' && user.scopeMode === 'classes')
  ) {
    locked.add('learners.create')
    locked.add('learners.write')
  }
  if (me.role !== 'super_admin') {
    for (const key of FINANCE_OPERATION_PERMISSIONS) {
      if (!canFinanceOperation(me, key)) locked.add(key)
    }
  }
  if (user.role === 'custom_staff') {
    for (const key of PERMISSIONS) {
      if (!(user.rolePermissions ?? []).includes(key)) locked.add(key)
    }
  }
  const canEdit =
    canWrite(me, 'users') &&
    me.permissions.includes('permissions') &&
    (user.role !== 'custom_staff' || me.role === 'super_admin')
  const save = useMutation({
    mutationFn: () =>
      api(`/users/${user.id}/permissions`, {
        method: 'PUT',
        body: {
          permissions: Object.fromEntries(
            PERMISSIONS.filter((p) => !locked.has(p)).map((p) => [p, granted.has(p)]),
          ),
        },
      }),
    onSuccess: async () => {
      toast.success('تم تحديث الصلاحيات؛ تسري فوراً')
      await onSaved()
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  return (
    <Card
      id="user-permissions"
      className="min-w-0 scroll-mt-24 lg:col-span-2"
      role="region"
      aria-labelledby="user-permissions-heading"
    >
      <h2 id="user-permissions-heading" className="mb-2 font-bold">
        الصلاحيات
      </h2>
      <p className="mb-3 text-xs text-muted">
        تحدد الشاشات والعمليات المتاحة، داخل فروعه وفصوله. عمليات الحسابات تحتاج أيضاً إلى صلاحية
        المالية.
      </p>
      <p className="mb-3 text-sm text-muted">
        هذه صلاحيات الموظف بعد أي تعديلات خاصة به. الفروع والفصول المسموحة تتحدد من «أماكن عمل
        الموظف».
        {me.role === 'super_admin' ? (
          <Link className="ms-1 underline" href="/app/roles">
            عرض صلاحيات الأدوار الافتراضية والمخصصة
          </Link>
        ) : null}
      </p>
      {user.role === 'custom_staff' ? (
        <Alert className="mb-3">
          الدور المخصص يحدد الحد الأقصى للصلاحيات. يمكنك سحب صلاحية من هذا المستخدم أو استعادة
          صلاحية يمنحها الدور؛ إضافة صلاحية خارج الدور تحتاج تعديل تعريف الدور.
        </Alert>
      ) : null}
      <div className="grid gap-x-4 sm:grid-cols-2 lg:grid-cols-3">
        {PERMISSIONS.filter((permission) => !isFinanceOperationPermission(permission)).map(
          (permission) => (
            <Checkbox
              key={permission}
              label={permissionLabel(permission)}
              checked={granted.has(permission)}
              disabled={!canEdit || locked.has(permission)}
              onChange={(e) => {
                if (permission === 'learners' || permission.startsWith('learners.')) {
                  setGranted(
                    new Set(
                      toggleRolePermission(
                        [...granted] as Permission[],
                        permission,
                        e.target.checked,
                      ),
                    ),
                  )
                  return
                }
                const next = new Set(granted)
                if (e.target.checked) next.add(permission)
                else next.delete(permission)
                setGranted(next)
              }}
            />
          ),
        )}
      </div>
      <h3 className="mb-2 mt-5 font-bold">عمليات الحسابات</h3>
      <p className="mb-3 text-xs text-muted">
        التحصيل مستقل عن إصدار الفواتير والعكس والخصومات. المدير يمنح فقط العمليات المتاحة له.
      </p>
      <div className="grid gap-x-4 sm:grid-cols-2 lg:grid-cols-3">
        {FINANCE_OPERATION_PERMISSIONS.map((permission) => (
          <Checkbox
            key={permission}
            label={PERMISSION_LABELS[permission]}
            checked={granted.has(permission)}
            disabled={!canEdit || locked.has(permission)}
            onChange={(e) => {
              const next = new Set(granted)
              if (e.target.checked) next.add(permission)
              else next.delete(permission)
              setGranted(next)
            }}
          />
        ))}
      </div>
      {canEdit ? (
        <Button className="mt-3" size="sm" loading={save.isPending} onClick={() => save.mutate()}>
          حفظ الصلاحيات
        </Button>
      ) : null}
    </Card>
  )
}
