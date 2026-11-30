'use client'

import {
  PERMISSIONS,
  CUSTOM_ROLE_FORBIDDEN_PERMISSIONS,
  ROLE_DEFAULT_PERMISSIONS,
  ROLE_LABELS,
  requiresMfa,
  rolePermissionDependencies,
  toggleRolePermission,
  type Permission,
  type Role,
} from '@fk/shared'
import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  DataTable,
  Dialog,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Select,
  Spinner,
  Textarea,
} from '@fk/ui'
import { onlineManager, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Copy, Eye, Pencil, Plus, Search, ShieldCheck } from 'lucide-react'
import { useState, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { type CustomRole, permissionLabel } from '@/components/custom-role-picker'
import { QueryState } from '@/components/query-state'
import { api, ApiError } from '@/lib/api'
import { errorMessage, fieldErrors } from '@/lib/errors'
import { useDebounced, usePagedList } from '@/lib/hooks'
import { useListFilters } from '@/lib/list-context'
import { useMe } from '@/lib/session'
import { serviceActorKey } from '@/lib/service-scopes'

type Draft = {
  name: string
  description: string
  permissions: Permission[]
  scopeMode: 'branches' | 'classes'
  requireMfa: boolean
  status: 'active' | 'inactive'
}
type Impact = {
  revision: string
  memberCount: number
  affectedUsers: { id: string; name: string; status: string }[]
  addedPermissions: Permission[]
  removedPermissions: Permission[]
  scopeChanged: boolean
  mfaChanged: boolean
}
type PermissionTarget =
  | { kind: 'system'; role: Exclude<Role, 'custom_staff'> }
  | { kind: 'custom'; id: string; name: string }
type CustomizableRole = 'branch_manager' | 'teacher' | 'accountant'
const canCustomize = (role: Role): role is CustomizableRole =>
  role === 'branch_manager' || role === 'teacher' || role === 'accountant'
const forbiddenForScope = (permission: Permission, scope: Draft['scopeMode']) =>
  CUSTOM_ROLE_FORBIDDEN_PERMISSIONS.includes(permission) ||
  (scope === 'classes' &&
    (['payroll', 'finance', 'transport', 'meetings'].includes(permission.split('.')[0]!) ||
      permission === 'attendance.staff.scan' ||
      permission === 'learners.create' ||
      permission === 'learners.write'))

/** Start with a valid subset of the system role; never add authority to complete a template. */
function templateFor(role: CustomizableRole): Draft {
  const scopeMode = role === 'teacher' ? 'classes' : 'branches'
  let permissions = ROLE_DEFAULT_PERMISSIONS[role].filter(
    (permission) => !forbiddenForScope(permission, scopeMode),
  )
  let changed = true
  while (changed) {
    const next = permissions.filter((permission) =>
      rolePermissionDependencies(permission).every((dependency) =>
        permissions.includes(dependency),
      ),
    )
    changed = next.length !== permissions.length
    permissions = next
  }
  return {
    name: `${ROLE_LABELS[role].ar} مخصص`,
    description: `دور مخصص بدأ من الصلاحيات المتاحة لدور ${ROLE_LABELS[role].ar}، دون نقل المستخدمين.`,
    permissions,
    scopeMode,
    requireMfa: requiresMfa(role, ROLE_DEFAULT_PERMISSIONS[role]),
    status: 'active',
  }
}

const PERMISSION_GROUPS = [
  { name: 'إدارة النظام', sections: ['dashboard', 'users', 'permissions', 'branches', 'roles'] },
  { name: 'الطلاب والأسرة', sections: ['students', 'learners'] },
  { name: 'الفصول والخدمات', sections: ['classes', 'services'] },
  { name: 'الحضور', sections: ['attendance'] },
  { name: 'المعلمون والمرتبات', sections: ['teachers', 'payroll'] },
  { name: 'الحسابات', sections: ['finance'] },
  { name: 'التعليم والاجتماعات', sections: ['lms', 'meetings'] },
  { name: 'جدول الحصص', sections: ['timetable'] },
  { name: 'الإشراف', sections: ['supervision'] },
  { name: 'التقارير والنقل والملفات', sections: [] as string[] },
]
const permissionGroup = (permission: Permission) =>
  PERMISSION_GROUPS.find((group) => group.sections.includes(permission.split('.')[0]!)) ??
  PERMISSION_GROUPS[PERMISSION_GROUPS.length - 1]!

const subscribeOnline = (changed: () => void) => onlineManager.subscribe(changed)
const readOnline = () => onlineManager.isOnline()
const form = (role?: CustomRole): Draft => ({
  name: role?.name ?? '',
  description: role?.description ?? '',
  permissions: role?.permissions ?? ['dashboard'],
  scopeMode: role?.scopeMode ?? 'branches',
  requireMfa: role?.requireMfa ?? false,
  status: role?.status ?? 'active',
})

export default function RolesPage() {
  const me = useMe()
  if (me.role !== 'super_admin' || !me.permissions.includes('permissions'))
    return <Alert tone="danger">إدارة تعريفات الأدوار متاحة لمدير النظام فقط.</Alert>
  return <RolesList key={serviceActorKey(me)} />
}

function RolesList() {
  const [{ q: search, status }, setFilter] = useListFilters({ q: '', status: '' })
  const q = useDebounced(search.trim())
  const list = usePagedList<CustomRole>(['custom-roles'], '/roles', {
    q: q || null,
    status: status || null,
  })
  const [editing, setEditing] = useState<CustomRole | 'new' | null>(null)
  const [customizing, setCustomizing] = useState<CustomizableRole | null>(null)
  const [cloning, setCloning] = useState<CustomRole | null>(null)
  const [viewing, setViewing] = useState<PermissionTarget | null>(null)
  const begin = useMutation({
    mutationFn: (id: string) => api<CustomRole>(`/roles/${id}`),
    onSuccess: setEditing,
    onError: (error) => toast.error(errorMessage(error)),
  })
  const hasFilters = Boolean(search.trim() || status)
  const showCustomFilters = list.items.length > 0 || hasFilters
  return (
    <>
      <PageHeader
        title="الأدوار والصلاحيات"
        description="أنشئ دوراً باسم وصلاحيات ونطاق محدد، ثم عيّنه للمستخدمين."
        actions={
          <Button onClick={() => setEditing('new')}>
            <Plus className="size-4" aria-hidden />
            دور جديد
          </Button>
        }
      />
      <p className="mb-4 text-sm text-muted">
        الدور يحدد الموظف مسموح له يعمل إيه. أماكن العمل تحدد الفروع والفصول المسموحة له. افتح «عرض
        الصلاحيات» للتفاصيل، وصلاحيات موظف بعينه موجودة في ملفه.
      </p>
      <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {(['super_admin', 'branch_manager', 'teacher', 'accountant', 'parent'] as const).map(
          (role) => (
            <Card key={role} className="p-4">
              <h2 className="font-bold">{ROLE_LABELS[role].ar}</h2>
              <Badge className="my-2">دور نظامي</Badge>
              <p className="text-xs text-muted">
                {ROLE_DEFAULT_PERMISSIONS[role].length} صلاحية افتراضية · محفوظ دون تعديل
              </p>
              <Button
                className="mt-3 w-full"
                size="sm"
                variant="outline"
                aria-label={`عرض صلاحيات ${ROLE_LABELS[role].ar}`}
                onClick={() => setViewing({ kind: 'system', role })}
              >
                <Eye className="size-4" aria-hidden />
                عرض الصلاحيات
              </Button>
              {canCustomize(role) ? (
                <Button
                  className="mt-2 w-full"
                  size="sm"
                  variant="outline"
                  aria-label={`تخصيص صلاحيات ${ROLE_LABELS[role].ar}`}
                  onClick={() => setCustomizing(role)}
                >
                  <Pencil className="size-4" aria-hidden />
                  تخصيص الصلاحيات
                </Button>
              ) : null}
            </Card>
          ),
        )}
      </div>
      {showCustomFilters ? (
        <div className="mb-3">
          <h2 className="font-bold">الأدوار المخصصة</h2>
          <p className="mt-1 text-sm text-muted">
            البحث والتصفية هنا يخصان الأدوار التي أنشأتها، ولا يغيران الأدوار النظامية بالأعلى.
          </p>
        </div>
      ) : null}
      {showCustomFilters ? (
        <div className="mb-4 grid max-w-3xl gap-2 sm:grid-cols-[1fr_auto]">
          <label className="relative">
            <span className="sr-only">بحث عن دور مخصص</span>
            <Search
              className="pointer-events-none absolute inset-y-0 start-3 my-auto size-4 text-muted"
              aria-hidden
            />
            <Input
              type="search"
              value={search}
              onChange={(event) => setFilter('q', event.target.value)}
              placeholder="بحث باسم دور مخصص…"
              className="ps-9"
            />
          </label>
          <label>
            <span className="sr-only">حالة الدور</span>
            <Select value={status} onChange={(event) => setFilter('status', event.target.value)}>
              <option value="">كل الحالات</option>
              <option value="active">نشط</option>
              <option value="inactive">معطل</option>
            </Select>
          </label>
        </div>
      ) : null}
      {hasFilters ? (
        <Button
          variant="ghost"
          size="sm"
          className="mb-3"
          onClick={() => {
            setFilter('q', '')
            setFilter('status', '')
          }}
        >
          مسح تصفية الأدوار المخصصة
        </Button>
      ) : null}
      <QueryState query={list} keepDataOnError onRetry={list.retryFailedPage}>
        {() =>
          list.items.length ? (
            <>
              <DataTable
                caption="الأدوار المخصصة"
                rows={list.items}
                rowKey={(row) => row.id}
                columns={[
                  {
                    key: 'name',
                    header: 'الدور',
                    cell: (row) => (
                      <div>
                        <p className="font-medium">{row.name}</p>
                        {row.description ? (
                          <p className="mt-1 text-xs text-muted">{row.description}</p>
                        ) : null}
                      </div>
                    ),
                  },
                  {
                    key: 'scope',
                    header: 'النطاق',
                    cell: (row) => (row.scopeMode === 'classes' ? 'فصول محددة' : 'فروع محددة'),
                  },
                  { key: 'users', header: 'المستخدمون', cell: (row) => row.memberCount },
                  {
                    key: 'mfa',
                    header: 'التحقق بخطوتين',
                    cell: (row) => (row.requireMfa ? 'مطلوب' : 'حسب الصلاحيات'),
                    secondary: true,
                  },
                  {
                    key: 'status',
                    header: 'الحالة',
                    cell: (row) => (
                      <Badge tone={row.status === 'active' ? 'success' : 'warning'}>
                        {row.status === 'active' ? 'نشط' : 'معطل'}
                      </Badge>
                    ),
                  },
                  {
                    key: 'actions',
                    header: 'الإجراءات',
                    cell: (row) => (
                      <div className="flex flex-wrap gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={list.isError || list.isPaused}
                          onClick={() => setViewing({ kind: 'custom', id: row.id, name: row.name })}
                          aria-label={`عرض صلاحيات ${row.name}`}
                        >
                          <Eye className="size-4" aria-hidden />
                          عرض الصلاحيات
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={list.isError || list.isPaused || begin.isPending}
                          onClick={() => begin.mutate(row.id)}
                          aria-label={`تعديل ${row.name}`}
                        >
                          <Pencil className="size-4" aria-hidden />
                          تعديل الصلاحيات
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={list.isError || list.isPaused}
                          onClick={() => setCloning(row)}
                          aria-label={`نسخ ${row.name}`}
                        >
                          <Copy className="size-4" aria-hidden />
                          نسخ
                        </Button>
                      </div>
                    ),
                  },
                ]}
              />
              {list.hasNextPage && !list.isError && !list.isPaused ? (
                <Button
                  className="mt-4"
                  variant="outline"
                  loading={list.isFetchingNextPage}
                  onClick={() => void list.fetchNextPage()}
                >
                  عرض المزيد
                </Button>
              ) : null}
            </>
          ) : hasFilters ? (
            <EmptyState
              icon={<ShieldCheck className="size-10" />}
              title="لا توجد أدوار مخصصة مطابقة"
              description="غيّر البحث أو امسح التصفية لعرض الأدوار التي أنشأتها."
            />
          ) : null
        }
      </QueryState>
      {editing ? (
        <RoleDialog
          role={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
      {cloning ? <CloneDialog role={cloning} onClose={() => setCloning(null)} /> : null}
      {customizing ? (
        <RoleDialog template={customizing} onClose={() => setCustomizing(null)} />
      ) : null}
      {viewing ? (
        <RolePermissionViewer
          key={viewing.kind === 'system' ? viewing.role : viewing.id}
          target={viewing}
          onClose={() => setViewing(null)}
          editing={begin.isPending}
          onEdit={(id) => begin.mutate(id, { onSuccess: () => setViewing(null) })}
          onCustomize={(role) => {
            setViewing(null)
            setCustomizing(role)
          }}
        />
      ) : null}
    </>
  )
}

function RolePermissionViewer({
  target,
  onClose,
  editing,
  onEdit,
  onCustomize,
}: {
  target: PermissionTarget
  onClose: () => void
  editing: boolean
  onEdit: (id: string) => void
  onCustomize: (role: CustomizableRole) => void
}) {
  const me = useMe()
  const actor = serviceActorKey(me)
  const online = useSyncExternalStore(subscribeOnline, readOnline, () => true)
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('granted')
  const custom = useQuery({
    queryKey: ['role-permissions-view', target.kind === 'custom' ? target.id : null, actor],
    queryFn: ({ signal }) => {
      if (target.kind !== 'custom') throw new Error('Custom role required')
      return api<CustomRole>(`/roles/${target.id}`, { signal })
    },
    enabled: target.kind === 'custom',
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: 'always',
    refetchOnReconnect: 'always',
  })
  const name =
    target.kind === 'system' ? ROLE_LABELS[target.role].ar : (custom.data?.name ?? target.name)
  const unavailable = target.kind === 'custom' && (custom.isError || custom.isPaused || !online)
  const loading = target.kind === 'custom' && (custom.isPending || custom.isFetching)
  const definition = target.kind === 'custom' ? custom.data : null
  const permissions =
    target.kind === 'system'
      ? ROLE_DEFAULT_PERMISSIONS[target.role]
      : (definition?.permissions ?? [])
  const granted = new Set(permissions)
  const parent = target.kind === 'system' && target.role === 'parent'
  const scope =
    target.kind === 'custom'
      ? definition?.scopeMode === 'classes'
        ? 'داخل الفصول المحددة للموظف فقط.'
        : 'داخل الفروع المحددة للموظف فقط.'
      : target.role === 'super_admin'
        ? 'إدارة المؤسسة بكل فروعها، مع بقاء شروط كل عملية مطبقة.'
        : target.role === 'parent'
          ? 'أبناؤه فقط، حسب روابط الأسرة والحقوق المسموحة له في بوابة الأسرة.'
          : target.role === 'teacher'
            ? 'داخل الفصول المحددة للمعلم. تحديد فرع عمل وحده لا يفتح له كل فصوله.'
            : 'داخل الفروع المحددة للموظف، حسب صلاحية الإجراء.'
  const mfa = requiresMfa(
    target.kind === 'system' ? target.role : 'custom_staff',
    permissions,
    definition?.requireMfa ?? false,
  )
  const needle = search.trim().toLocaleLowerCase()
  const visible = PERMISSIONS.filter(
    (permission) =>
      (filter === 'all' ||
        (filter === 'granted' ? granted.has(permission) : !granted.has(permission))) &&
      (!needle ||
        permissionLabel(permission).toLocaleLowerCase().includes(needle) ||
        permission.toLowerCase().includes(needle)),
  )
  return (
    <Dialog
      open
      wide
      title={`صلاحيات دور: ${name}`}
      description="عرض فقط لتعريف الدور. عرض هذه التفاصيل لا يغير أي صلاحيات."
      onOpenChange={(open) => !open && onClose()}
      footer={
        <>
          {target.kind === 'custom' ? (
            <Button
              disabled={unavailable || loading || !definition || editing}
              loading={editing}
              onClick={() => onEdit(target.id)}
            >
              <Pencil className="size-4" aria-hidden />
              تعديل الصلاحيات
            </Button>
          ) : canCustomize(target.role) ? (
            <Button onClick={() => canCustomize(target.role) && onCustomize(target.role)}>
              <Pencil className="size-4" aria-hidden />
              تخصيص الصلاحيات
            </Button>
          ) : null}
          <Button variant="outline" onClick={onClose}>
            إغلاق العرض
          </Button>
        </>
      }
    >
      {unavailable ? (
        <Alert tone="danger">
          <p>صلاحيات هذا الدور غير متاحة حاليًا. أعد تحميلها قبل الاعتماد على التفاصيل.</p>
          {custom.error ? <p className="mt-2 text-sm">{errorMessage(custom.error)}</p> : null}
          <Button className="mt-3" variant="outline" onClick={() => void custom.refetch()}>
            إعادة تحميل صلاحيات الدور
          </Button>
        </Alert>
      ) : loading ? (
        <Spinner label="جارٍ تحميل صلاحيات الدور الحالية…" />
      ) : (
        <div className="min-w-0 space-y-4">
          <div className="flex flex-wrap gap-2">
            <Badge>قراءة فقط</Badge>
            <Badge>
              {target.kind === 'system' ? 'الصلاحيات الافتراضية للدور' : 'تعريف الدور المحفوظ'}
            </Badge>
            {definition?.status === 'inactive' ? <Badge tone="warning">الدور معطل</Badge> : null}
          </div>
          <p className="text-sm">نطاق العمل: {scope}</p>
          <p className="text-sm">
            التحقق بخطوتين: {mfa ? 'مطلوب لهذا الدور.' : 'غير مفروض من تعريف هذا الدور وحده.'}
          </p>
          {definition?.status === 'inactive' ? (
            <Alert tone="warning">الدور معطل؛ عرض تعريفه لا يعني أن صلاحياته فعالة للموظفين.</Alert>
          ) : null}
          {parent ? (
            <Alert>
              ولي الأمر يستخدم بوابة الأسرة لمتابعة أبنائه حسب الحقوق المحددة له. ظهور صفر هنا يعني
              عدم وجود صلاحيات لوحة الموظفين؛ لا يعني عدم وجود وصول لبوابة الأسرة.
            </Alert>
          ) : null}
          {target.kind === 'system' ? (
            <p className="text-sm text-muted">
              {canCustomize(target.role)
                ? 'تخصيص الصلاحيات ينشئ دورًا مستقلًا يمكنك تعديله وتعيينه للموظفين. الصلاحيات النظامية والمستخدمون الحاليون لا تتغير تلقائيًا.'
                : target.role === 'super_admin'
                  ? 'هذا دور إدارة النظام. أنشئ دور موظف مخصصًا لمن يحتاج صلاحيات أقل، أو عدّل صلاحيات موظف بعينه من ملفه.'
                  : 'صلاحيات بوابة الأسرة تتحدد بعلاقة ولي الأمر بأبنائه والحقوق المسجلة لكل طفل.'}
            </p>
          ) : null}
          <p className="text-sm text-muted">
            المعروض هو إعداد الدور. صلاحيات موظف بعينه قد تتأثر بتعديلاته الخاصة وأماكن عمله وحالة
            حسابه. إتاحة أي إجراء تظل مرتبطة بشروطه ونطاق البيانات المسموح.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="بحث عن صلاحية">
              {(props) => (
                <Input
                  {...props}
                  type="search"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="مثل: حضور، تحصيل، الملف الصحي…"
                />
              )}
            </Field>
            <Field label="الصلاحيات المعروضة">
              {(props) => (
                <Select
                  {...props}
                  value={filter}
                  onChange={(event) => setFilter(event.target.value)}
                >
                  <option value="granted">المضافة للدور</option>
                  <option value="missing">غير المضافة للدور</option>
                  <option value="all">كل إعدادات الصلاحيات</option>
                </Select>
              )}
            </Field>
          </div>
          <p className="text-sm text-muted">
            المضافة: {PERMISSIONS.filter((permission) => granted.has(permission)).length} من{' '}
            {PERMISSIONS.length} إعدادًا · نتائج العرض: {visible.length}
          </p>
          {visible.length ? (
            <ul aria-label="قائمة صلاحيات الدور" className="space-y-4">
              {PERMISSION_GROUPS.map((group) => {
                const items = visible.filter((permission) => permissionGroup(permission) === group)
                if (!items.length) return null
                return (
                  <li key={group.name} className="space-y-2">
                    <h3 className="font-bold">{group.name}</h3>
                    <ul className="space-y-2">
                      {items.map((permission) => (
                        <li
                          key={permission}
                          data-permission={permission}
                          data-granted={granted.has(permission) ? 'true' : 'false'}
                          className="flex min-w-0 flex-wrap items-start justify-between gap-2 rounded-xl border border-border p-3 text-sm"
                        >
                          <span className="min-w-0 wrap-break-word">
                            {permissionLabel(permission)}
                          </span>
                          <Badge tone={granted.has(permission) ? 'success' : 'neutral'}>
                            {granted.has(permission) ? 'مضافة للدور' : 'غير مضافة'}
                          </Badge>
                        </li>
                      ))}
                    </ul>
                  </li>
                )
              })}
            </ul>
          ) : (
            <p className="rounded-xl border border-border p-3 text-sm text-muted">
              {!needle && filter === 'granted'
                ? 'لا توجد صلاحيات لوحة موظفين مضافة لهذا الدور.'
                : 'لا توجد صلاحيات تطابق البحث والتصفية.'}
            </p>
          )}
        </div>
      )}
    </Dialog>
  )
}

function RoleDialog({
  role,
  template,
  onClose,
}: {
  role?: CustomRole
  template?: CustomizableRole
  onClose: () => void
}) {
  const client = useQueryClient()
  const online = useSyncExternalStore(subscribeOnline, readOnline, () => true)
  const [v, setV] = useState<Draft>(template ? templateFor(template) : form(role))
  const [baseline, setBaseline] = useState(role?.revision)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [conflict, setConflict] = useState(false)
  const [review, setReview] = useState<{ body: Draft; impact: Impact } | null>(null)
  const latest = useQuery({
    queryKey: ['custom-role', role?.id],
    queryFn: ({ signal }) => api<CustomRole>(`/roles/${role!.id}`, { signal }),
    enabled: Boolean(role),
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchOnReconnect: 'always',
    refetchInterval: role ? 30_000 : false,
  })
  const stale = conflict || Boolean(role && latest.data && latest.data.revision !== baseline)
  const blocked =
    !online ||
    Boolean(role && (latest.isError || latest.isPaused || latest.isFetching || !latest.data))
  const changed = JSON.stringify(v) !== JSON.stringify(form(role))
  const body = () => ({ ...v, description: v.description || null })
  const showError = (error: unknown) => {
    setErrors(fieldErrors(error))
    if (error instanceof ApiError && error.status === 409) {
      setConflict(true)
      void latest.refetch()
    }
    toast.error(errorMessage(error))
  }
  const preview = useMutation({
    mutationFn: () =>
      api<Impact>(`/roles/${role!.id}/preview`, {
        method: 'POST',
        body: { ...body(), expectedRevision: baseline },
      }),
    onSuccess: (impact) => setReview({ body: { ...v, permissions: [...v.permissions] }, impact }),
    onError: showError,
  })
  const save = useMutation({
    mutationFn: () => {
      if (blocked || stale) throw new Error('Read the current role before saving')
      if (
        role &&
        (!review ||
          review.impact.revision !== baseline ||
          JSON.stringify(review.body) !== JSON.stringify(v))
      )
        throw new Error('Review the proposed role before saving')
      return api<CustomRole>(role ? `/roles/${role.id}` : '/roles', {
        method: role ? 'PATCH' : 'POST',
        body: { ...body(), ...(role ? { expectedRevision: baseline } : {}) },
      })
    },
    onSuccess: async () => {
      toast.success(role ? 'تم تحديث الدور والصلاحيات' : 'تم إنشاء الدور')
      await Promise.all([
        client.invalidateQueries({ queryKey: ['custom-roles'] }),
        client.invalidateQueries({ queryKey: ['users'] }),
        client.invalidateQueries({ queryKey: ['user'] }),
      ])
      onClose()
    },
    onError: showError,
  })
  const busy = save.isPending || preview.isPending
  const update = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    setV({ ...v, [key]: value })
    setReview(null)
  }
  const forbidden = (permission: Permission) =>
    CUSTOM_ROLE_FORBIDDEN_PERMISSIONS.includes(permission)
  const classForbidden = (permission: Permission) => forbiddenForScope(permission, 'classes')
  const fieldset = (title: string, permissions: readonly Permission[]) => (
    <fieldset className="mt-4">
      <legend className="mb-2 font-bold">{title}</legend>
      <div className="grid gap-x-4 sm:grid-cols-2">
        {permissions.map((permission) => (
          <Checkbox
            key={permission}
            label={permissionLabel(permission)}
            checked={v.permissions.includes(permission)}
            disabled={
              busy ||
              permission === 'dashboard' ||
              forbidden(permission) ||
              (v.scopeMode === 'classes' && classForbidden(permission))
            }
            onChange={(event) =>
              update(
                'permissions',
                toggleRolePermission(v.permissions, permission, event.target.checked),
              )
            }
          />
        ))}
      </div>
    </fieldset>
  )
  return (
    <Dialog
      open
      wide
      onOpenChange={(open) => !open && !busy && onClose()}
      title={
        role
          ? `تعديل الدور: ${role.name}`
          : template
            ? `تخصيص صلاحيات: ${ROLE_LABELS[template].ar}`
            : 'دور جديد'
      }
      description="الأدوار المخصصة لا ترث صلاحيات مدير أو معلم؛ اختر الشاشات والعمليات المطلوبة وحدد نطاق الوصول."
      footer={
        review ? (
          <>
            <Button variant="outline" disabled={busy} onClick={() => setReview(null)}>
              العودة للتعديل
            </Button>
            <Button
              loading={save.isPending}
              disabled={
                blocked || stale || (v.status === 'inactive' && review.impact.memberCount > 0)
              }
              onClick={() => save.mutate()}
            >
              تطبيق التغييرات
            </Button>
          </>
        ) : (
          <Button
            loading={busy}
            disabled={blocked || stale || !v.name.trim() || (Boolean(role) && !changed)}
            onClick={() => (role ? preview.mutate() : save.mutate())}
          >
            {role ? 'مراجعة التأثير' : 'إنشاء الدور'}
          </Button>
        )
      }
    >
      {template ? (
        <Alert className="mb-4">
          <p>
            ستنشئ دورًا مخصصًا مستقلًا. عدّل الاسم والصلاحيات ثم اضغط «إنشاء الدور»، وبعدها اختره في
            ملف الموظف. لن تتغير صلاحيات الدور النظامي أو مستخدميه تلقائيًا.
          </p>
          {ROLE_DEFAULT_PERMISSIONS[template].some(
            (permission) => !templateFor(template).permissions.includes(permission),
          ) ? (
            <p className="mt-2 text-sm">
              لم تُنسخ هذه الصلاحيات لأنها تحتاج إدارة النظام أو نطاقًا أو صلاحيات إضافية:{' '}
              {ROLE_DEFAULT_PERMISSIONS[template]
                .filter((permission) => !templateFor(template).permissions.includes(permission))
                .map(permissionLabel)
                .join('، ')}
              . راجع الاختيارات قبل إنشاء الدور.
            </p>
          ) : null}
        </Alert>
      ) : null}
      {stale ? (
        <Alert tone="warning" className="mb-4">
          تغير الدور في جلسة أخرى. مسودتك محفوظة؛ حمّل النسخة الحالية قبل إعادة المراجعة.
          <Button
            size="sm"
            variant="outline"
            className="mt-2"
            disabled={busy || !online || latest.isError || latest.isFetching}
            onClick={() => {
              if (latest.data) {
                setBaseline(latest.data.revision)
                setConflict(false)
                setReview(null)
              }
            }}
          >
            اعتماد النسخة الحالية مع الاحتفاظ بالمسودة
          </Button>
        </Alert>
      ) : null}
      {blocked ? (
        <Alert tone="warning" className="mb-4">
          تعذر التحقق من الدور الحالي أو الاتصال. المسودة محفوظة ولا يمكن الحفظ حتى تنجح القراءة.
          <Button
            size="sm"
            variant="outline"
            className="mt-2"
            disabled={!online || busy}
            onClick={() => void latest.refetch()}
          >
            إعادة المحاولة
          </Button>
        </Alert>
      ) : null}
      {review ? (
        <div className="space-y-4">
          <Alert>
            <p className="font-bold">سيتأثر {review.impact.memberCount} مستخدم بهذا التعديل.</p>
            <p className="mt-1 text-sm">
              تسري الصلاحيات الجديدة على الطلبات التالية. قد يحتاج المستخدمون لتسجيل الدخول أو إعداد
              التحقق بخطوتين من جديد.
            </p>
          </Alert>
          {v.status === 'inactive' && review.impact.memberCount > 0 ? (
            <Alert tone="danger">
              لا يمكن تعطيل الدور وهو معيّن لمستخدمين. أعد تعيينهم لدور آخر أولاً.
            </Alert>
          ) : null}
          <div>
            <h3 className="font-bold">صلاحيات مضافة</h3>
            <p className="text-sm">
              {review.impact.addedPermissions.map(permissionLabel).join('، ') || 'لا يوجد'}
            </p>
          </div>
          <div>
            <h3 className="font-bold">صلاحيات محذوفة</h3>
            <p className="text-sm">
              {review.impact.removedPermissions.map(permissionLabel).join('، ') || 'لا يوجد'}
            </p>
          </div>
          {review.impact.scopeChanged ? (
            <Alert tone="warning">
              سيتغير نطاق الوصول إلى{' '}
              {v.scopeMode === 'classes' ? 'الفصول المحددة' : 'الفروع المحددة'}.
            </Alert>
          ) : null}
          {review.impact.mfaChanged ? (
            <Alert tone="warning">سيتغير شرط التحقق بخطوتين.</Alert>
          ) : null}
          {review.impact.affectedUsers.length ? (
            <div>
              <h3 className="font-bold">المستخدمون المرتبطون</h3>
              <ul className="mt-2 space-y-1 text-sm">
                {review.impact.affectedUsers.map((user) => (
                  <li key={user.id}>
                    {user.name} · {user.status === 'active' ? 'نشط' : 'موقوف'}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="اسم الدور" required error={errors.name} className="sm:col-span-2">
              {(props) => (
                <Input
                  {...props}
                  value={v.name}
                  maxLength={80}
                  disabled={busy}
                  onChange={(event) => update('name', event.target.value)}
                />
              )}
            </Field>
            <Field label="الوصف" error={errors.description} className="sm:col-span-2">
              {(props) => (
                <Textarea
                  {...props}
                  value={v.description}
                  maxLength={500}
                  disabled={busy}
                  onChange={(event) => update('description', event.target.value)}
                />
              )}
            </Field>
            <Field
              label="نطاق البيانات"
              error={errors.scopeMode}
              hint="يُختار الفرع والفصول لكل مستخدم عند تعيين الدور."
            >
              {(props) => (
                <Select
                  {...props}
                  value={v.scopeMode}
                  disabled={busy}
                  onChange={(event) => {
                    const mode = event.target.value as Draft['scopeMode']
                    setV({
                      ...v,
                      scopeMode: mode,
                      permissions:
                        mode === 'classes'
                          ? v.permissions.filter((permission) => !classForbidden(permission))
                          : v.permissions,
                    })
                    setReview(null)
                  }}
                >
                  <option value="branches">الفروع المحددة</option>
                  <option value="classes">الفصول المحددة</option>
                </Select>
              )}
            </Field>
            {role ? (
              <Field label="حالة الدور" hint="أعد تعيين المستخدمين قبل تعطيل الدور.">
                {(props) => (
                  <Select
                    {...props}
                    value={v.status}
                    disabled={busy}
                    onChange={(event) => update('status', event.target.value as Draft['status'])}
                  >
                    <option value="active">نشط</option>
                    <option value="inactive">معطل</option>
                  </Select>
                )}
              </Field>
            ) : null}
          </div>
          <Checkbox
            className="mt-3"
            label="إلزام المستخدم بالتحقق بخطوتين"
            checked={v.requireMfa}
            disabled={busy}
            onChange={(event) => update('requireMfa', event.target.checked)}
          />
          {!v.requireMfa && requiresMfa('custom_staff', v.permissions) ? (
            <Alert className="mt-2">
              التحقق بخطوتين إلزامي تلقائياً لأن الدور يتيح عمليات مالية أو بيانات شخصية حساسة.
            </Alert>
          ) : null}
          {errors.permissions ? (
            <p role="alert" className="text-sm text-danger-fg">
              {errors.permissions}
            </p>
          ) : null}
          {fieldset(
            'الشاشات',
            PERMISSIONS.filter((permission) => !permission.includes('.')),
          )}
          {fieldset(
            'العمليات',
            PERMISSIONS.filter((permission) => permission.includes('.')),
          )}
          <p className="mt-4 text-xs text-muted">
            صلاحية الشاشة وحدها لا تتيح تعديل البيانات. اختر صلاحيات العمليات اللازمة أيضاً؛ النطاق
            يقيّد كل عملية.
          </p>
        </>
      )}
    </Dialog>
  )
}

function CloneDialog({ role, onClose }: { role: CustomRole; onClose: () => void }) {
  const client = useQueryClient()
  const online = useSyncExternalStore(subscribeOnline, readOnline, () => true)
  const [name, setName] = useState(`${role.name} — نسخة`)
  const clone = useMutation({
    mutationFn: () => api(`/roles/${role.id}/clone`, { method: 'POST', body: { name } }),
    onSuccess: async () => {
      toast.success('تم نسخ الدور')
      await client.invalidateQueries({ queryKey: ['custom-roles'] })
      onClose()
    },
    onError: (error) => toast.error(errorMessage(error)),
  })
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && !clone.isPending && onClose()}
      title="نسخ الدور"
      description="تُنسخ الصلاحيات والنطاق إلى دور نشط جديد، دون نقل المستخدمين."
      footer={
        <Button
          disabled={!online || !name.trim()}
          loading={clone.isPending}
          onClick={() => clone.mutate()}
        >
          نسخ الدور
        </Button>
      }
    >
      <Field label="اسم الدور الجديد" required>
        {(props) => (
          <Input
            {...props}
            value={name}
            maxLength={80}
            disabled={clone.isPending}
            onChange={(event) => setName(event.target.value)}
          />
        )}
      </Field>
    </Dialog>
  )
}
