import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { RotateCcw, Shield, UserRound } from 'lucide-react'
import { useAuth } from '@/auth/AuthContext'
import {
  listUsers,
  updateUserPermissions,
} from '@/lib/api'
import type { AuthUser } from '@/types/auth'
import { ROLE_LABELS_AR } from '@/types/auth'
import {
  PERMISSION_GROUPS,
  PERMISSION_HINTS_AR,
  PERMISSION_LABELS_AR,
  canEditUserPermissions,
  desiredMapFromUser,
  isPermissionLocked,
  roleDefaultPermissions,
  type Permission,
} from '@/lib/permissions'
import { cn } from '@/lib/utils'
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

export function PermissionsPage() {
  const { user: actor, refreshUser } = useAuth()
  const [searchParams, setSearchParams] = useSearchParams()
  const selectedId = searchParams.get('user')

  const [users, setUsers] = useState<AuthUser[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [desired, setDesired] = useState<Record<Permission, boolean> | null>(
    null,
  )

  const selected = users.find((item) => item.id === selectedId) ?? null
  const canEdit = actor && selected ? canEditUserPermissions(actor, selected) : false

  useEffect(() => {
    let cancelled = false
    async function load() {
      setLoading(true)
      setError(null)
      try {
        const result = await listUsers({ page: 1, limit: 100 })
        if (!cancelled) setUsers(result.users)
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'تعذر تحميل المستخدمين')
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!selected) {
      setDesired(null)
      return
    }
    setDesired(desiredMapFromUser(selected))
    setMessage(null)
  }, [selected])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return users
    return users.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        item.email.toLowerCase().includes(q) ||
        ROLE_LABELS_AR[item.role].includes(search.trim()),
    )
  }, [users, search])

  function selectUser(id: string) {
    setSearchParams({ user: id })
  }

  function toggle(key: Permission) {
    if (!actor || !selected || !desired) return
    if (!canEdit || isPermissionLocked(actor, selected, key)) return
    setDesired((current) =>
      current ? { ...current, [key]: !current[key] } : current,
    )
  }

  function resetToRole() {
    if (!selected) return
    const defaults = new Set(roleDefaultPermissions(selected.role))
    setDesired(
      Object.fromEntries(
        (Object.keys(PERMISSION_LABELS_AR) as Permission[]).map((key) => [
          key,
          defaults.has(key),
        ]),
      ) as Record<Permission, boolean>,
    )
  }

  async function save() {
    if (!selected || !desired || !actor) return
    setSaving(true)
    setError(null)
    setMessage(null)
    try {
      const updated = await updateUserPermissions(selected.id, desired)
      setUsers((current) =>
        current.map((item) => (item.id === updated.id ? updated : item)),
      )
      if (actor.id === updated.id) await refreshUser()
      setMessage('تم حفظ الصلاحيات. تظهر عند الشخص بعد تحديث الصفحة.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حفظ الصلاحيات')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-[1.75rem] font-semibold tracking-tight sm:text-[2rem]">إعدادات الصلاحيات</h1>
        <p className="mt-2 max-w-2xl text-muted">
          افتح أو اقفل أقسام النظام لكل شخص. الدور يحدد الأساس، وبعدها تقدر تخصّص
          اللي يظهر له.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-[280px_1fr]">
        <Card>
          <CardHeader>
            <CardTitle>الأشخاص</CardTitle>
            <CardDescription>اختر مستخدماً لتعديل صلاحياته</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="بحث بالاسم أو البريد"
            />
            {loading && <p className="text-sm text-muted">جارٍ التحميل…</p>}
            <div className="max-h-[560px] space-y-1 overflow-auto">
              {filtered.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => selectUser(item.id)}
                  className={cn(
                    'flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-right transition-colors',
                    selected?.id === item.id
                      ? 'bg-pastel-blue text-navy'
                      : 'hover:bg-pastel-yellow/50',
                  )}
                >
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-surface text-navy">
                    <UserRound className="size-4" aria-hidden />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">
                      {item.name}
                    </span>
                    <span className="block text-xs text-muted">
                      {ROLE_LABELS_AR[item.role]}
                    </span>
                  </span>
                </button>
              ))}
              {!loading && filtered.length === 0 && (
                <p className="px-2 py-6 text-center text-sm text-muted">
                  لا يوجد مستخدمون مطابقون.
                </p>
              )}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <Shield className="size-5" aria-hidden />
                  {selected ? selected.name : 'لم يتم اختيار شخص'}
                </CardTitle>
                <CardDescription>
                  {selected
                    ? `الدور الحالي: ${ROLE_LABELS_AR[selected.role]}`
                    : 'اختر شخصاً من القائمة لتظهر صلاحياته هنا.'}
                </CardDescription>
              </div>
              {selected && (
                <StatusBadge
                  status={selected.status}
                  label={selected.status === 'active' ? 'نشط' : 'معطّل'}
                />
              )}
            </div>
          </CardHeader>
          <CardContent className="space-y-5">
            {error && (
              <p className="rounded-xl bg-pastel-pink/70 px-4 py-3 text-sm">
                {error}
              </p>
            )}
            {message && (
              <p className="rounded-xl bg-pastel-green/60 px-4 py-3 text-sm">
                {message}
              </p>
            )}

            {!selected && (
              <p className="rounded-2xl bg-bg px-4 py-10 text-center text-sm text-muted">
                ابدأ باختيار معلم أو محاسب أو مدير فرع من اليمين.
              </p>
            )}

            {selected && desired && actor && (
              <>
                {selected.role === 'super_admin' && (
                  <p className="rounded-xl bg-pastel-yellow/70 px-4 py-3 text-sm">
                    مدير النظام يملك كل الصلاحيات ولا يمكن تقييدها.
                  </p>
                )}
                {!canEdit && selected.role !== 'super_admin' && (
                  <p className="rounded-xl bg-pastel-yellow/70 px-4 py-3 text-sm">
                    لا يمكنك تعديل صلاحيات هذا الحساب. مدير الفرع يعدّل المعلمين
                    والمحاسبين في فرعه فقط.
                  </p>
                )}

                <label className="flex items-center justify-between rounded-2xl border border-navy/10 bg-bg px-4 py-3">
                  <span>
                    <span className="block text-sm font-medium">لوحة التحكم</span>
                    <span className="text-xs text-muted">
                      مفتوحة دائماً لكل المستخدمين
                    </span>
                  </span>
                  <span className="rounded-full bg-pastel-green px-3 py-1 text-xs font-medium">
                    مفتوح
                  </span>
                </label>

                {PERMISSION_GROUPS.map((group) => (
                  <div key={group.title} className="space-y-2">
                    <h3 className="text-sm font-semibold text-navy">
                      {group.title}
                    </h3>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {group.keys.map((key) => {
                        const on = desired[key] === true
                        const locked = isPermissionLocked(actor, selected, key)
                        return (
                          <button
                            key={key}
                            type="button"
                            role="switch"
                            aria-checked={on}
                            disabled={!canEdit || locked}
                            onClick={() => toggle(key)}
                            className={cn(
                              'flex items-center justify-between rounded-2xl border px-4 py-3 text-right transition-colors',
                              on
                                ? 'border-primary/25 bg-pastel-green/50'
                                : 'border-navy/10 bg-bg',
                              (!canEdit || locked) && 'cursor-not-allowed opacity-70',
                            )}
                          >
                            <span>
                              <span className="block text-sm font-medium">
                                {PERMISSION_LABELS_AR[key]}
                              </span>
                              <span className="text-xs text-muted">
                                {PERMISSION_HINTS_AR[key]}
                              </span>
                            </span>
                            <span
                              className={cn(
                                'rounded-full px-3 py-1 text-xs font-medium',
                                on
                                  ? 'bg-pastel-green text-navy'
                                  : 'bg-navy/10 text-muted',
                              )}
                            >
                              {on ? 'مفتوح' : 'مقفل'}
                            </span>
                          </button>
                        )
                      })}
                    </div>
                  </div>
                ))}

                <div className="flex flex-wrap gap-2 pt-2">
                  <Button
                    type="button"
                    onClick={() => void save()}
                    disabled={!canEdit || saving}
                  >
                    {saving ? 'جارٍ الحفظ…' : 'حفظ الصلاحيات'}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={resetToRole}
                    disabled={!canEdit || saving}
                  >
                    <RotateCcw className="size-4" aria-hidden />
                    إعادة لصلاحيات الدور
                  </Button>
                </div>
              </>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
