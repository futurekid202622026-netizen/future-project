'use client'

import { canResource, STAFF_ROLES } from '@fk/shared'
import {
  Alert,
  Badge,
  Button,
  buttonClasses,
  Card,
  Checkbox,
  DataTable,
  Dialog,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Select,
  Skeleton,
  Spinner,
} from '@fk/ui'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Building2, Plus, Search, UserRound, Users, X } from 'lucide-react'
import { useRouter, useSearchParams } from 'next/navigation'
import { useState } from 'react'
import { toast } from 'sonner'
import { QueryState } from '@/components/query-state'
import { confirmTemporaryPassword, TemporaryPasswordFields } from '@/components/temporary-password'
import { ClassScopePicker, CustomRolePicker } from '@/components/custom-role-picker'
import { api, ApiError } from '@/lib/api'
import { useBranch } from '@/lib/branch'
import { errorMessage, fieldErrors } from '@/lib/errors'
import { formatDateTime, phone, ROLE_LABELS, toMinor } from '@/lib/format'
import { useDebounced, usePagedList } from '@/lib/hooks'
import { can, canWrite, useMe } from '@/lib/session'
import Link from 'next/link'
import { detailUrl, useListFilters, useListScroll } from '@/lib/list-context'

export type UserRow = {
  id: string
  name: string
  email: string | null
  phone: string | null
  role: string
  customRoleId: string | null
  customRoleName: string | null
  status: 'active' | 'inactive'
  activated: boolean
  mustChangePassword?: boolean
  lastLoginAt: string | null
  branchIds: string[]
}

export default function UsersPage() {
  const me = useMe()
  const params = useSearchParams()
  const { branchId, branches } = useBranch()
  const [{ q: search, role, status }, setFilter] = useListFilters({
    q: '',
    role: '',
    status: 'active',
  })
  const scope = [
    me.id,
    me.role,
    me.customRoleId,
    me.scopeMode,
    me.permissions,
    me.branchIds,
    me.classIds ?? [],
  ]
  const dialogScope = JSON.stringify([...scope, branchId])
  const [adding, setAdding] = useState<string | null>(null)
  const allowed = canResource(me.role, me.permissions, 'users', 'read')
  const manage = canWrite(me, 'users')
  const q = useDebounced(search.trim())
  const validRole = !role || STAFF_ROLES.includes(role as (typeof STAFF_ROLES)[number])
  const invalid = !validRole
    ? 'اختر دورًا صالحًا للموظف أو امسح الفلاتر.'
    : !['', 'active', 'inactive'].includes(status)
      ? 'اختر حالة صالحة للموظف أو امسح الفلاتر.'
      : search.trim().length > 100
        ? 'استخدم كلمة بحث لا تزيد عن 100 حرف.'
        : undefined
  const list = usePagedList<UserRow>(
    ['users', ...scope],
    '/users',
    { branchId, role: role || null, status: status || null, q: q || null },
    30,
    allowed && !invalid,
  )
  useListScroll('/app/users', list.items.length)
  const branchNames = (row: UserRow) =>
    row.role === 'super_admin'
      ? 'كل الفروع'
      : row.branchIds.length
        ? row.branchIds
            .map((id) => branches.find((b) => b.id === id)?.name ?? 'فرع غير متاح')
            .join('، ')
        : 'بدون فرع معيّن'
  const filtered = Boolean(search.trim() || role || status !== 'active')
  const selectedBranch = branches.find((branch) => branch.id === branchId)
  const returnTo = `/app/users${params.size ? `?${params.toString()}` : ''}`
  function clearFilters() {
    setFilter('q', '')
    setFilter('role', '')
    setFilter('status', 'active')
  }

  if (!allowed) return <Alert tone="danger">ليست لديك صلاحية عرض حسابات الموظفين.</Alert>

  return (
    <>
      <PageHeader
        title="المستخدمون والموظفون"
        description="تابع المعلمين والموظفين وحالة حساباتهم ضمن نطاقك. حسابات أولياء الأمور تُدار من ملف الطفل."
        actions={
          <div className="flex flex-wrap gap-2">
            {me.role === 'super_admin' && can(me, 'permissions') ? (
              <Link href="/app/roles" className={buttonClasses('outline')}>
                الأدوار والصلاحيات
              </Link>
            ) : null}
            {manage ? (
              <Button onClick={() => setAdding(dialogScope)}>
                <Plus className="size-4" aria-hidden />
                موظف جديد
              </Button>
            ) : null}
          </div>
        }
      />
      <Card className="mb-5 rounded-2xl! shadow-none!">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-link">
              <Users className="size-5" aria-hidden />
            </span>
            <div className="min-w-0">
              <h2 className="font-bold">دليل الموظفين</h2>
              <p className="mt-1 text-xs leading-relaxed text-muted">
                ابحث بالاسم أو البريد أو الهاتف، ثم افتح ملف الموظف.
              </p>
            </div>
          </div>
          <span className="inline-flex min-w-0 items-center gap-1.5 text-xs text-muted">
            <Building2 className="size-4 shrink-0" aria-hidden />
            <span className="wrap-break-word">{selectedBranch?.name ?? 'كل الفروع ضمن نطاقك'}</span>
          </span>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
          <Field label="بحث الموظفين">
            {(props) => (
              <div className="relative">
                <Search
                  className="pointer-events-none absolute top-3.5 start-3 size-4 text-muted"
                  aria-hidden
                />
                <Input
                  {...props}
                  type="search"
                  maxLength={100}
                  value={search}
                  onChange={(event) => setFilter('q', event.target.value)}
                  placeholder="الاسم، البريد الإلكتروني أو الهاتف"
                  className="ps-9"
                />
              </div>
            )}
          </Field>
          <Field label="الدور">
            {(props) => (
              <Select
                {...props}
                value={validRole ? role : ''}
                onChange={(event) => setFilter('role', event.target.value)}
              >
                <option value="">كل الأدوار</option>
                {(me.role === 'super_admin' || role === 'super_admin'
                  ? ['super_admin', 'branch_manager', 'teacher', 'accountant']
                  : ['branch_manager', 'teacher', 'accountant']
                ).map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABELS[r]}
                  </option>
                ))}
                <option value="custom_staff">الأدوار المخصصة</option>
              </Select>
            )}
          </Field>
          <Field label="حالة الموظف">
            {(props) => (
              <Select
                {...props}
                value={['', 'active', 'inactive'].includes(status) ? status : ''}
                onChange={(event) => setFilter('status', event.target.value)}
              >
                <option value="active">النشطون</option>
                <option value="inactive">الموقوفون</option>
                <option value="">كل الحالات</option>
              </Select>
            )}
          </Field>
        </div>
        {filtered ? (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
            <p className="text-xs text-muted">البحث والفلاتر محفوظة عند الرجوع للقائمة.</p>
            <Button variant="ghost" size="sm" className="min-h-11" onClick={clearFilters}>
              <X className="size-4" aria-hidden />
              مسح الفلاتر
            </Button>
          </div>
        ) : null}
      </Card>
      {invalid ? (
        <Alert tone="warning">{invalid}</Alert>
      ) : (
        <QueryState
          query={list}
          keepDataOnError={list.items.length > 0}
          onRetry={list.retryFailedPage}
          loading={
            <div className="space-y-3">
              <Skeleton className="h-8 w-40" />
              <Skeleton className="h-64" />
            </div>
          }
        >
          {() =>
            list.items.length === 0 ? (
              <EmptyState
                icon={<Users className="size-10" />}
                title={filtered ? 'لا يوجد موظفون مطابقون' : 'لا يوجد موظفون هنا بعد'}
                description={
                  filtered
                    ? 'جرّب كلمة أخرى أو غيّر الفلاتر.'
                    : 'ستظهر هنا حسابات الموظفين التي يمكنك الاطلاع عليها.'
                }
                action={
                  filtered ? (
                    <Button variant="outline" onClick={clearFilters}>
                      مسح الفلاتر
                    </Button>
                  ) : manage ? (
                    <Button onClick={() => setAdding(dialogScope)}>موظف جديد</Button>
                  ) : null
                }
              />
            ) : (
              <>
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold">قائمة الموظفين</h2>
                  <p className="text-xs text-muted">
                    {list.items.length} موظف معروض{list.hasNextPage ? ' · توجد نتائج إضافية' : ''}
                  </p>
                </div>
                <DataTable
                  caption="قائمة الموظفين"
                  rows={list.items}
                  rowKey={(row) => row.id}
                  columns={[
                    {
                      key: 'name',
                      header: 'الاسم',
                      cell: (row) => (
                        <Link
                          href={`/app/users/${row.id}?returnTo=${encodeURIComponent(returnTo)}`}
                          prefetch={false}
                          onClick={() => {
                            detailUrl('/app/users', row.id)
                          }}
                          aria-label={`عرض ملف ${row.name}`}
                          className="flex min-h-11 items-center gap-3 rounded-lg text-link hover:underline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary"
                        >
                          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-fg/5 text-muted">
                            <UserRound className="size-4" aria-hidden />
                          </span>
                          <span className="min-w-0">
                            <span className="block wrap-break-word font-semibold">{row.name}</span>
                            <span className="mt-1 inline-flex items-center gap-1 text-xs">
                              عرض الملف
                              <ArrowLeft className="size-3" aria-hidden />
                            </span>
                          </span>
                        </Link>
                      ),
                    },
                    {
                      key: 'role',
                      header: 'الدور',
                      cell: (row) => (
                        <span className="wrap-break-word">
                          {row.customRoleName ?? ROLE_LABELS[row.role] ?? 'موظف'}
                        </span>
                      ),
                    },
                    {
                      key: 'branches',
                      header: 'الفروع',
                      cell: (row) => <span className="wrap-break-word">{branchNames(row)}</span>,
                      secondary: true,
                    },
                    {
                      key: 'contact',
                      header: 'التواصل',
                      cell: (row) => (
                        <div className="grid min-w-0 gap-1">
                          {row.email ? (
                            <bdi dir="ltr" className="break-all">
                              {row.email}
                            </bdi>
                          ) : null}
                          {row.phone ? (
                            <bdi dir="ltr" className="break-all">
                              {phone(row.phone)}
                            </bdi>
                          ) : null}
                          {!row.email && !row.phone ? 'لا توجد بيانات تواصل' : null}
                        </div>
                      ),
                      secondary: true,
                    },
                    {
                      key: 'status',
                      header: 'الحالة',
                      cell: (row) =>
                        row.status === 'inactive' ? (
                          <Badge tone="warning">موقوف</Badge>
                        ) : (
                          <Badge tone="success">نشط</Badge>
                        ),
                    },
                    {
                      key: 'activation',
                      header: 'تفعيل الحساب',
                      cell: (row) => (
                        <Badge tone={row.activated ? 'neutral' : 'info'}>
                          {row.mustChangePassword
                            ? 'يلزم تغيير كلمة المرور'
                            : row.activated
                              ? 'مفعّل'
                              : 'بانتظار التفعيل'}
                        </Badge>
                      ),
                    },
                    {
                      key: 'login',
                      header: 'آخر دخول',
                      cell: (row) =>
                        row.lastLoginAt ? (
                          <time dateTime={row.lastLoginAt}>{formatDateTime(row.lastLoginAt)}</time>
                        ) : (
                          'لم يسجل الدخول بعد'
                        ),
                      secondary: true,
                    },
                  ]}
                />
                {list.hasNextPage && !list.isError && !list.isPaused ? (
                  <div className="mt-4 flex justify-center">
                    <Button
                      variant="outline"
                      loading={list.isFetchingNextPage}
                      onClick={() => void list.fetchNextPage()}
                    >
                      عرض المزيد
                    </Button>
                  </div>
                ) : null}
                {list.isFetching && !list.isFetchingNextPage ? (
                  <Spinner label="تحديث الموظفين…" />
                ) : null}
              </>
            )
          }
        </QueryState>
      )}
      {manage && adding === dialogScope ? (
        <NewUserDialog key={dialogScope} onClose={() => setAdding(null)} />
      ) : null}
    </>
  )
}

function NewUserDialog({ onClose }: { onClose: () => void }) {
  const me = useMe()
  const router = useRouter()
  const client = useQueryClient()
  const { branches, defaultBranchId } = useBranch()
  const [v, setV] = useState({
    name: '',
    email: '',
    phone: '',
    role: 'teacher',
    customRoleId: '',
    scopeMode: 'branches' as 'branches' | 'classes',
    classIds: [] as string[],
    branchIds: defaultBranchId ? [defaultBranchId] : ([] as string[]),
    baseSalary: '',
    hireDate: '',
    credentialSetup: 'temporary_password',
    temporaryPassword: '',
    temporaryPasswordConfirm: '',
  })
  const [errors, setErrors] = useState<Record<string, string>>({})
  const roles =
    me.role === 'super_admin'
      ? ['teacher', 'accountant', 'branch_manager', 'super_admin']
      : ['teacher', 'accountant']
  const save = useMutation({
    mutationFn: () => {
      if (!canWrite(me, 'users'))
        throw new ApiError(403, 'FORBIDDEN', 'ليست لديك صلاحية إضافة الموظفين.')
      if (v.credentialSetup === 'temporary_password')
        confirmTemporaryPassword(v.temporaryPassword, v.temporaryPasswordConfirm)
      return api<{ id: string; delivery: 'queued' | 'manual' | 'temporary_password' }>('/users', {
        method: 'POST',
        body: {
          name: v.name,
          email: v.email,
          phone: v.phone || null,
          role: v.role,
          ...(v.role === 'custom_staff'
            ? {
                customRoleId: v.customRoleId,
                classIds: v.scopeMode === 'classes' ? v.classIds : [],
              }
            : {}),
          branchIds: v.role === 'super_admin' ? [] : v.branchIds,
          baseSalaryMinor: v.baseSalary ? toMinor(v.baseSalary) : 0,
          hireDate: v.hireDate || null,
          ...(v.credentialSetup === 'temporary_password'
            ? { temporaryPassword: v.temporaryPassword }
            : {}),
        },
      })
    },
    onSuccess: async (user) => {
      toast.success(
        user.delivery === 'temporary_password'
          ? 'أُضيف الموظف بكلمة مرور مؤقتة؛ يجب تغييرها عند أول دخول'
          : user.delivery === 'queued'
            ? 'أُضيف الموظف وأُدرج رابط التفعيل في قائمة الإرسال'
            : 'أُضيف الموظف. تواصل مع مسؤول النظام لتسليم رابط التفعيل',
      )
      setV((value) => ({ ...value, temporaryPassword: '', temporaryPasswordConfirm: '' }))
      await client.invalidateQueries({ queryKey: ['users'] })
      router.push(`/app/users/${user.id}`)
    },
    onError: (err) => {
      const fields = fieldErrors(err)
      setErrors(fields)
      if (!Object.keys(fields).length) toast.error(errorMessage(err))
    },
  })
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="موظف جديد"
      description="اختر كلمة مرور مؤقتة يغيّرها الموظف عند أول دخول، أو رابط تفعيل ليختار كلمة مروره بنفسه."
      footer={
        <Button
          loading={save.isPending}
          disabled={
            v.role === 'custom_staff' &&
            (!v.customRoleId || (v.scopeMode === 'classes' && !v.classIds.length))
          }
          onClick={() => save.mutate()}
        >
          إضافة
        </Button>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="طريقة إعداد الدخول" className="sm:col-span-2">
          {(props) => (
            <Select
              {...props}
              value={v.credentialSetup}
              disabled={save.isPending}
              onChange={(event) => {
                setV({
                  ...v,
                  credentialSetup: event.target.value,
                  temporaryPassword: '',
                  temporaryPasswordConfirm: '',
                })
                setErrors({})
              }}
            >
              <option value="temporary_password">كلمة مرور مؤقتة وتغييرها عند أول دخول</option>
              <option value="activation_link">رابط تفعيل</option>
            </Select>
          )}
        </Field>
        {v.credentialSetup === 'temporary_password' ? (
          <TemporaryPasswordFields
            password={v.temporaryPassword}
            confirm={v.temporaryPasswordConfirm}
            onPassword={(temporaryPassword) => setV({ ...v, temporaryPassword })}
            onConfirm={(temporaryPasswordConfirm) => setV({ ...v, temporaryPasswordConfirm })}
            errors={errors}
            disabled={save.isPending}
          />
        ) : (
          <Alert tone="info" className="sm:col-span-2">
            سيُرسل رابط التفعيل بالبريد عند تفعيل الإرسال، أو يسلّمه مسؤول النظام مباشرة.
          </Alert>
        )}
        <Field label="الاسم" required error={errors.name} className="sm:col-span-2">
          {(props) => (
            <Input
              {...props}
              value={v.name}
              onChange={(e) => setV({ ...v, name: e.target.value })}
            />
          )}
        </Field>
        <Field label="البريد الإلكتروني" required error={errors.email}>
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
        <Field label="الهاتف" error={errors.phone}>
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
        <Field label="الدور" required>
          {(props) => (
            <Select
              {...props}
              value={v.role}
              onChange={(e) => setV({ ...v, role: e.target.value })}
            >
              {roles.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABELS[r]}
                </option>
              ))}
              <option value="custom_staff">دور مخصص</option>
            </Select>
          )}
        </Field>
        {v.role === 'custom_staff' ? (
          <CustomRolePicker
            value={v.customRoleId}
            disabled={save.isPending}
            error={errors.customRoleId}
            onChange={(id, role) =>
              setV({
                ...v,
                customRoleId: id,
                scopeMode: role?.scopeMode ?? 'branches',
                classIds: [],
              })
            }
          />
        ) : null}
        {v.role !== 'super_admin' ? (
          <>
            <Field label="الراتب الأساسي (ج.م)">
              {(props) => (
                <Input
                  {...props}
                  inputMode="decimal"
                  dir="ltr"
                  className="text-start"
                  value={v.baseSalary}
                  onChange={(e) => setV({ ...v, baseSalary: e.target.value })}
                />
              )}
            </Field>
            <Field label="تاريخ التعيين">
              {(props) => (
                <Input
                  {...props}
                  type="date"
                  value={v.hireDate}
                  onChange={(e) => setV({ ...v, hireDate: e.target.value })}
                />
              )}
            </Field>
            <fieldset className="sm:col-span-2">
              <legend className="mb-1 text-sm font-medium">
                الفروع <span className="text-danger-fg">*</span>
              </legend>
              {errors.branchIds ? (
                <p className="text-sm text-danger-fg">{errors.branchIds}</p>
              ) : null}
              <div className="grid gap-x-4 sm:grid-cols-2">
                {branches.map((b) => (
                  <Checkbox
                    key={b.id}
                    label={b.name}
                    checked={v.branchIds.includes(b.id)}
                    onChange={(e) =>
                      setV({
                        ...v,
                        branchIds: e.target.checked
                          ? [...v.branchIds, b.id]
                          : v.branchIds.filter((id) => id !== b.id),
                      })
                    }
                  />
                ))}
              </div>
            </fieldset>
            {v.role === 'custom_staff' && v.scopeMode === 'classes' ? (
              <ClassScopePicker
                branchIds={v.branchIds}
                classIds={v.classIds}
                disabled={save.isPending}
                error={errors.classIds}
                onChange={(classIds) => setV({ ...v, classIds })}
              />
            ) : null}
          </>
        ) : null}
      </div>
    </Dialog>
  )
}
