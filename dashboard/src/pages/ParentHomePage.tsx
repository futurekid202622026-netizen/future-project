import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '@/auth/AuthContext'
import {
  changePassword,
  listParentChildren,
  type ParentChild,
} from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { SecureImg } from '@/components/ui/secure-img'

export function ParentHomePage() {
  const { user } = useAuth()
  const [children, setChildren] = useState<ParentChild[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [showPassword, setShowPassword] = useState(false)
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [passwordMsg, setPasswordMsg] = useState<string | null>(null)
  const [passwordError, setPasswordError] = useState<string | null>(null)
  const [savingPassword, setSavingPassword] = useState(false)

  useEffect(() => {
    let cancelled = false
    async function load() {
      setLoading(true)
      setError(null)
      try {
        const list = await listParentChildren()
        if (!cancelled) setChildren(list)
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'تعذر التحميل')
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

  async function onChangePassword(e: FormEvent) {
    e.preventDefault()
    setPasswordMsg(null)
    setPasswordError(null)
    setSavingPassword(true)
    try {
      await changePassword(currentPassword, newPassword)
      setPasswordMsg('تم تغيير كلمة المرور بنجاح')
      setCurrentPassword('')
      setNewPassword('')
      setShowPassword(false)
    } catch (err) {
      setPasswordError(
        err instanceof Error ? err.message : 'تعذر تغيير كلمة المرور',
      )
    } finally {
      setSavingPassword(false)
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-[1.75rem] font-semibold tracking-tight sm:text-[2rem]">
            أهلاً {user?.name}
          </h1>
          <p className="mt-1 text-muted">
            تابع منهج أبنائك والدروس والواجبات ولينكات الاختبار والميتنج
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          onClick={() => setShowPassword((v) => !v)}
        >
          تغيير كلمة المرور
        </Button>
      </div>

      {showPassword && (
        <Card>
          <CardHeader>
            <CardTitle>تغيير كلمة المرور</CardTitle>
          </CardHeader>
          <CardContent>
            <form
              className="grid max-w-md gap-3"
              onSubmit={(e) => void onChangePassword(e)}
            >
              <Input
                type="password"
                placeholder="كلمة المرور الحالية"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                required
              />
              <Input
                type="password"
                placeholder="كلمة المرور الجديدة (8 أحرف على الأقل)"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                minLength={8}
                required
              />
              {passwordError && (
                <p className="text-sm text-red-700">{passwordError}</p>
              )}
              {passwordMsg && (
                <p className="text-sm text-emerald-700">{passwordMsg}</p>
              )}
              <Button type="submit" disabled={savingPassword}>
                حفظ
              </Button>
            </form>
          </CardContent>
        </Card>
      )}

      {error && (
        <p className="rounded-xl bg-pastel-pink/70 px-4 py-3 text-sm">{error}</p>
      )}

      <Card>
        <CardHeader>
          <CardTitle>أبنائي</CardTitle>
          <CardDescription>
            اختر ابناً لعرض المواد والدروس المنشورة
          </CardDescription>
        </CardHeader>
        <CardContent>
          {loading ? (
            <p className="text-sm text-muted">جارٍ التحميل…</p>
          ) : children.length === 0 ? (
            <p className="text-sm text-muted">
              لا يوجد أبناء مرتبطون بهذا الحساب بعد. تواصل مع الإدارة.
            </p>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {children.map((child) => (
                <Link
                  key={child.id}
                  to={`/parent/children/${child.id}`}
                  className="rounded-2xl border border-navy/10 bg-white p-4 shadow-sm transition hover:border-primary/40 hover:shadow-md"
                >
                  <div className="flex items-center gap-3">
                    {child.photoUrl ? (
                      <SecureImg
                        path={child.photoUrl}
                        alt={child.name}
                        className="size-14 rounded-2xl object-cover"
                      />
                    ) : (
                      <div className="flex size-14 items-center justify-center rounded-2xl bg-pastel-yellow text-lg font-semibold">
                        {child.name.slice(0, 1)}
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-navy">{child.name}</p>
                      <p className="text-sm text-muted">
                        {child.className ?? 'بدون فصل'}
                      </p>
                      {child.openHomeworkCount > 0 ? (
                        <span className="mt-2 inline-flex rounded-full bg-pastel-pink px-2.5 py-1 text-[11px] font-semibold">
                          فيه واجب ({child.openHomeworkCount})
                        </span>
                      ) : (
                        <span className="mt-2 inline-flex rounded-full bg-pastel-green/70 px-2.5 py-1 text-[11px] font-semibold">
                          لا توجد واجبات مفتوحة
                        </span>
                      )}
                    </div>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
