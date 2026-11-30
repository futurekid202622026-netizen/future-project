import { useEffect, useState, type FormEvent } from 'react'
import { useAuth } from '@/auth/AuthContext'
import { useBranchScope } from '@/auth/BranchContext'
import { BranchName } from '@/components/brand/BrandMark'
import {
  createBranch,
  deactivateBranch,
  listUsers,
  updateBranch,
} from '@/lib/api'
import type { AuthUser } from '@/types/auth'
import type { Branch } from '@/types/nursery'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { StatusBadge } from '@/components/ui/badge'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableMeta,
  TableRow,
} from '@/components/ui/table'

const emptyForm = {
  name: '',
  nameEn: '',
  address: '',
  phone: '',
  capacity: '50',
  managerId: '',
}

export function BranchesPage() {
  const { hasRole } = useAuth()
  const { branches, refreshBranches } = useBranchScope()
  const [managers, setManagers] = useState<AuthUser[]>([])
  const [form, setForm] = useState(emptyForm)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    void listUsers({ limit: 200 })
      .then((result) =>
        setManagers(
          result.users.filter(
            (u) => u.role === 'branch_manager' && u.status === 'active',
          ),
        ),
      )
      .catch(() => setManagers([]))
  }, [])

  function startEdit(branch: Branch) {
    setEditingId(branch.id)
    setForm({
      name: branch.name,
      nameEn: branch.nameEn ?? '',
      address: branch.address,
      phone: branch.phone,
      capacity: String(branch.capacity),
      managerId: branch.managerId ?? '',
    })
  }

  function resetForm() {
    setEditingId(null)
    setForm(emptyForm)
    setError(null)
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setSaving(true)
    setError(null)
    try {
      const payload = {
        name: form.name.trim(),
        nameEn: form.nameEn.trim(),
        address: form.address.trim(),
        phone: form.phone.trim(),
        capacity: Number(form.capacity) || 50,
        managerId: form.managerId || null,
      }
      if (editingId) {
        await updateBranch(editingId, payload)
      } else {
        await createBranch(payload)
      }
      resetForm()
      await refreshBranches()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر الحفظ')
    } finally {
      setSaving(false)
    }
  }

  async function onDeactivate(id: string) {
    if (!confirm('تعطيل هذا الفرع؟')) return
    try {
      await deactivateBranch(id)
      await refreshBranches()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر التعطيل')
    }
  }

  if (!hasRole('super_admin')) {
    return <p className="text-muted">غير مصرح</p>
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-[1.75rem] font-semibold tracking-tight sm:text-[2rem]">إدارة الفروع</h1>
        <p className="mt-2 text-muted">
          إنشاء وتعديل فروع الحضانة وتعيين مديري الفروع.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{editingId ? 'تعديل فرع' : 'فرع جديد'}</CardTitle>
          <CardDescription>
            بعد إنشاء الفرع يمكنك تعيين مستخدمين له من صفحة المستخدمين.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form
            className="grid gap-4 sm:grid-cols-2"
            onSubmit={(e) => void onSubmit(e)}
          >
            <div className="space-y-2">
              <label className="text-sm font-medium" htmlFor="b-name">
                اسم الفرع بالعربية
              </label>
              <Input
                id="b-name"
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                required
              />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium" htmlFor="b-name-en">
                اسم الفرع بالإنجليزية
              </label>
              <Input
                id="b-name-en"
                dir="ltr"
                value={form.nameEn}
                onChange={(e) => setForm((f) => ({ ...f, nameEn: e.target.value }))}
                placeholder="FUTURE KID ACADEMY — Maadi"
              />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium" htmlFor="b-phone">
                الهاتف
              </label>
              <Input
                id="b-phone"
                dir="ltr"
                value={form.phone}
                onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
              />
            </div>
            <div className="space-y-2 sm:col-span-2">
              <label className="text-sm font-medium" htmlFor="b-address">
                العنوان
              </label>
              <Input
                id="b-address"
                value={form.address}
                onChange={(e) =>
                  setForm((f) => ({ ...f, address: e.target.value }))
                }
                required
              />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium" htmlFor="b-capacity">
                السعة
              </label>
              <Input
                id="b-capacity"
                type="number"
                min={1}
                dir="ltr"
                value={form.capacity}
                onChange={(e) =>
                  setForm((f) => ({ ...f, capacity: e.target.value }))
                }
                required
              />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium" htmlFor="b-manager">
                مدير الفرع
              </label>
              <select
                id="b-manager"
                className="fk-select w-full"
                value={form.managerId}
                onChange={(e) =>
                  setForm((f) => ({ ...f, managerId: e.target.value }))
                }
              >
                <option value="">— بدون تعيين —</option>
                {managers.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} ({m.email})
                  </option>
                ))}
              </select>
            </div>

            {error && (
              <div className="sm:col-span-2 rounded-xl bg-pastel-pink/70 px-4 py-3 text-sm">
                {error}
              </div>
            )}

            <div className="sm:col-span-2 flex flex-wrap gap-2">
              <Button type="submit" disabled={saving}>
                {saving ? 'جارٍ الحفظ…' : editingId ? 'حفظ التعديل' : 'إنشاء فرع'}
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
          <CardTitle>قائمة الفروع</CardTitle>
        </CardHeader>
        <CardContent>
          {branches.length === 0 ? (
            <p className="text-sm text-muted">لا توجد فروع بعد.</p>
          ) : (
            <Table minWidth="680px">
              <TableHeader>
                <TableRow>
                  <TableHead>الاسم</TableHead>
                  <TableHead>العنوان</TableHead>
                  <TableHead>المدير</TableHead>
                  <TableHead>السعة</TableHead>
                  <TableHead>الحالة</TableHead>
                  <TableHead>إجراء</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {branches.map((b) => (
                  <TableRow key={b.id}>
                    <TableCell>
                      <TableMeta
                        primary={<BranchName name={b.name} nameEn={b.nameEn} />}
                        secondary={b.phone || undefined}
                        secondaryDir="ltr"
                      />
                    </TableCell>
                    <TableCell className="max-w-56 truncate text-muted">
                      {b.address}
                    </TableCell>
                    <TableCell>{b.managerName ?? '—'}</TableCell>
                    <TableCell dir="ltr">{b.capacity}</TableCell>
                    <TableCell>
                      <StatusBadge
                        status={b.status}
                        label={b.status === 'active' ? 'نشط' : 'معطّل'}
                      />
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => startEdit(b)}
                        >
                          تعديل
                        </Button>
                        {b.status === 'active' && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => void onDeactivate(b.id)}
                          >
                            تعطيل
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
