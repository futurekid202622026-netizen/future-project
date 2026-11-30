import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '@/auth/AuthContext'
import { useBranchScope } from '@/auth/BranchContext'
import { branchOptionLabel } from '@/components/brand/BrandMark'
import {
  createUser,
  deleteUser,
  listUsers,
  updateUser,
} from '@/lib/api'
import type { AuthUser, UserRole } from '@/types/auth'
import { ROLE_LABELS_AR } from '@/types/auth'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { StatusSwitch } from '@/components/ui/status-switch'
import {
  Table,
  TableBody,
  TableCell,
  TableEmpty,
  TableHead,
  TableHeader,
  TableMeta,
  TableRow,
} from '@/components/ui/table'
import { TableToolbar } from '@/components/ui/table-toolbar'
import { Pagination } from '@/components/ui/pagination'

const SUPER_ROLES: UserRole[] = [
  'branch_manager',
  'teacher',
  'accountant',
  'super_admin',
]
const MANAGER_ROLES: UserRole[] = ['teacher', 'accountant']

const emptyForm = {
  name: '',
  email: '',
  phone: '',
  password: '',
  role: 'teacher' as UserRole,
  branchId: '',
  status: 'active' as AuthUser['status'],
}

export function UsersPage() {
  const { user, hasRole, hasPermission } = useAuth()
  const { branches, selectedBranchId } = useBranchScope()
  const [users, setUsers] = useState<AuthUser[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [page, setPage] = useState(1)
  const [total, setTotal] = useState(0)
  const [totalPages, setTotalPages] = useState(1)
  const [editingId, setEditingId] = useState<string | null>(null)

  const creatableRoles = hasRole('super_admin') ? SUPER_ROLES : MANAGER_ROLES
  const activeBranches = branches.filter((b) => b.status === 'active')
  const defaultBranch =
    user?.branchId ??
    selectedBranchId ??
    activeBranches[0]?.id ??
    ''

  const [form, setForm] = useState({
    ...emptyForm,
    role: creatableRoles[0],
    branchId: defaultBranch,
  })

  useEffect(() => {
    setForm((f) => ({
      ...f,
      branchId: f.branchId || defaultBranch,
    }))
  }, [defaultBranch])

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 300)
    return () => window.clearTimeout(timer)
  }, [search])

  useEffect(() => {
    setPage(1)
  }, [debouncedSearch])

  async function load() {
    setLoading(true)
    setError(null)
    try {
      const result = await listUsers({
        page,
        limit: 15,
        search: debouncedSearch || undefined,
      })
      setUsers(result.users)
      setTotal(result.total)
      setTotalPages(result.totalPages)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل المستخدمين')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [page, debouncedSearch])

  function resetForm() {
    setEditingId(null)
    setFormError(null)
    setForm({
      ...emptyForm,
      role: creatableRoles[0],
      branchId: defaultBranch,
    })
  }

  function startEdit(target: AuthUser) {
    setEditingId(target.id)
    setFormError(null)
    setForm({
      name: target.name,
      email: target.email,
      phone: target.phone ?? '',
      password: '',
      role: target.role,
      branchId: target.branchId ?? defaultBranch,
      status: target.status,
    })
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setFormError(null)
    setSaving(true)
    try {
      const branchId =
        form.role === 'super_admin'
          ? null
          : form.branchId.trim() || user?.branchId || null

      if (form.role !== 'super_admin' && !branchId) {
        setFormError('اختر فرعاً للمستخدم')
        setSaving(false)
        return
      }

      if (editingId) {
        await updateUser(editingId, {
          name: form.name.trim(),
          email: form.email.trim(),
          phone: form.phone.trim(),
          role: form.role,
          branchId,
          status: form.status,
          ...(form.password.trim() ? { password: form.password } : {}),
        })
      } else {
        await createUser({
          name: form.name.trim(),
          email: form.email.trim(),
          phone: form.phone.trim() || undefined,
          password: form.password,
          role: form.role,
          branchId,
          status: form.status,
        })
      }
      resetForm()
      await load()
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'تعذر حفظ المستخدم')
    } finally {
      setSaving(false)
    }
  }

  async function onToggleStatus(target: AuthUser, next: boolean) {
    if (target.id === user?.id) return
    try {
      await updateUser(target.id, { status: next ? 'active' : 'inactive' })
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تغيير الحالة')
    }
  }

  async function onDelete(id: string) {
    if (!confirm('حذف هذا المستخدم نهائياً؟ لا يمكن التراجع.')) return
    try {
      await deleteUser(id)
      if (editingId === id) resetForm()
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر الحذف')
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[1.75rem] font-semibold tracking-tight sm:text-[2rem]">إدارة المستخدمين</h1>
          <p className="mt-2 text-muted">
            إنشاء المديرين والمعلمين والمحاسبين، وتعديل بياناتهم أو تعطيلهم وحذفهم.
          </p>
        </div>
        {hasPermission('permissions') && (
          <Button asChild variant="outline">
            <Link to="/permissions">إعدادات الصلاحيات</Link>
          </Button>
        )}
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{editingId ? 'تعديل مستخدم' : 'مستخدم جديد'}</CardTitle>
          <CardDescription>
            {hasRole('super_admin')
              ? 'كمسؤول نظام يمكنك إنشاء أي دور وتعيينه لفرع.'
              : 'كمدير فرع يمكنك إنشاء معلمين ومحاسبين لفرعك فقط.'}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form
            className="grid gap-4 sm:grid-cols-2"
            onSubmit={(e) => void onSubmit(e)}
          >
            <div className="space-y-2">
              <label className="text-sm font-medium" htmlFor="name">
                الاسم
              </label>
              <Input
                id="name"
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                required
              />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium" htmlFor="email">
                البريد
              </label>
              <Input
                id="email"
                type="email"
                dir="ltr"
                value={form.email}
                onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
                required
              />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium" htmlFor="phone">
                الهاتف
              </label>
              <Input
                id="phone"
                dir="ltr"
                value={form.phone}
                onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
              />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium" htmlFor="password">
                كلمة المرور {editingId ? '(اختياري للتغيير)' : ''}
              </label>
              <Input
                id="password"
                type="password"
                value={form.password}
                onChange={(e) =>
                  setForm((f) => ({ ...f, password: e.target.value }))
                }
                minLength={editingId ? undefined : 8}
                required={!editingId}
              />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium" htmlFor="role">
                الدور
              </label>
              <select
                id="role"
                className="fk-select w-full"
                value={form.role}
                onChange={(e) =>
                  setForm((f) => ({ ...f, role: e.target.value as UserRole }))
                }
              >
                {creatableRoles.map((role) => (
                  <option key={role} value={role}>
                    {ROLE_LABELS_AR[role]}
                  </option>
                ))}
              </select>
            </div>
            {form.role !== 'super_admin' && hasRole('super_admin') && (
              <div className="space-y-2">
                <label className="text-sm font-medium" htmlFor="branchId">
                  الفرع
                </label>
                <select
                  id="branchId"
                  className="fk-select w-full"
                  value={form.branchId}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, branchId: e.target.value }))
                  }
                  required
                >
                  <option value="">— اختر فرعاً —</option>
                  {activeBranches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {branchOptionLabel(b.name, b.nameEn)}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className="space-y-2 sm:col-span-2">
              <p className="text-sm font-medium">حالة المستخدم</p>
              <StatusSwitch
                checked={form.status === 'active'}
                onCheckedChange={(next) =>
                  setForm((f) => ({ ...f, status: next ? 'active' : 'inactive' }))
                }
              />
            </div>

            {formError && (
              <div className="sm:col-span-2 rounded-xl bg-pastel-pink/70 px-4 py-3 text-sm">
                {formError}
              </div>
            )}

            <div className="sm:col-span-2 flex flex-wrap gap-2">
              <Button type="submit" disabled={saving}>
                {saving
                  ? 'جارٍ الحفظ…'
                  : editingId
                    ? 'حفظ التعديل'
                    : 'إنشاء مستخدم'}
              </Button>
              {editingId && (
                <Button type="button" variant="outline" onClick={resetForm}>
                  إلغاء
                </Button>
              )}
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>قائمة المستخدمين</CardTitle>
        </CardHeader>
        <CardContent>
          <TableToolbar
            search={search}
            onSearchChange={setSearch}
            placeholder="بحث بالاسم أو البريد أو الهاتف"
          />
          {loading && <p className="text-sm text-muted">جارٍ التحميل…</p>}
          {error && (
            <p className="rounded-xl bg-pastel-pink/70 px-4 py-3 text-sm">{error}</p>
          )}
          {!loading && !error && (
            <Table minWidth="720px">
              <TableHeader>
                <TableRow>
                  <TableHead>الاسم</TableHead>
                  <TableHead>البريد</TableHead>
                  <TableHead>الدور</TableHead>
                  <TableHead>الحالة</TableHead>
                  <TableHead>إجراء</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {users.length === 0 ? (
                  <TableEmpty colSpan={5}>لا يوجد مستخدمون مطابقون.</TableEmpty>
                ) : (
                  users.map((u) => (
                    <TableRow key={u.id}>
                      <TableCell>
                        <TableMeta primary={u.name} />
                      </TableCell>
                      <TableCell dir="ltr" className="font-medium text-muted">
                        {u.email}
                      </TableCell>
                      <TableCell>{ROLE_LABELS_AR[u.role]}</TableCell>
                      <TableCell>
                        <StatusSwitch
                          checked={u.status === 'active'}
                          disabled={u.id === user?.id}
                          onCheckedChange={(next) => void onToggleStatus(u, next)}
                        />
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap gap-1">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => startEdit(u)}
                          >
                            تعديل
                          </Button>
                          {hasPermission('permissions') && (
                            <Button asChild variant="ghost" size="sm">
                              <Link to={`/permissions?user=${u.id}`}>صلاحيات</Link>
                            </Button>
                          )}
                          {u.id !== user?.id && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => void onDelete(u.id)}
                            >
                              حذف
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          )}
          {!loading && !error && (
            <Pagination
              page={page}
              totalPages={totalPages}
              total={total}
              onPageChange={setPage}
            />
          )}
        </CardContent>
      </Card>
    </div>
  )
}
