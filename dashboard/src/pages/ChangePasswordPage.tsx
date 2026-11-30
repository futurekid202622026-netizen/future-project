import { useState, type FormEvent } from 'react'
import { useAuth } from '@/auth/AuthContext'
import { changePassword } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'

/**
 * Change your own password (current password required). When the account was
 * issued a one-time password (`mustChangePassword`), this is the only screen
 * shown until it is replaced. Changing the password ends all sessions, so the
 * user signs in again with the new password.
 */
export function ChangePasswordPage({ forced = false }: { forced?: boolean }) {
  const { logout } = useAuth()
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (newPassword.length < 8) {
      setError('كلمة المرور الجديدة يجب ألا تقل عن 8 أحرف')
      return
    }
    if (newPassword !== confirmPassword) {
      setError('كلمتا المرور غير متطابقتين')
      return
    }
    setSaving(true)
    try {
      await changePassword(currentPassword, newPassword)
      await logout()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تغيير كلمة المرور')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="mx-auto w-full max-w-md p-4">
      <Card>
        <CardHeader>
          <CardTitle>تغيير كلمة المرور</CardTitle>
          <CardDescription>
            {forced
              ? 'حسابك يستخدم كلمة مرور مؤقتة. يجب تعيين كلمة مرور جديدة قبل المتابعة.'
              : 'بعد التغيير سيتم تسجيل خروجك من جميع الأجهزة.'}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form className="space-y-4" onSubmit={(e) => void onSubmit(e)}>
            <div className="space-y-2">
              <label htmlFor="current-password" className="text-sm font-medium">
                كلمة المرور الحالية
              </label>
              <Input
                id="current-password"
                type="password"
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                required
              />
            </div>
            <div className="space-y-2">
              <label htmlFor="new-password" className="text-sm font-medium">
                كلمة المرور الجديدة
              </label>
              <Input
                id="new-password"
                type="password"
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                minLength={8}
                required
              />
            </div>
            <div className="space-y-2">
              <label htmlFor="confirm-password" className="text-sm font-medium">
                تأكيد كلمة المرور الجديدة
              </label>
              <Input
                id="confirm-password"
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                minLength={8}
                required
              />
            </div>
            {error && (
              <p className="text-sm text-red-600" role="alert">
                {error}
              </p>
            )}
            <div className="flex gap-2">
              <Button type="submit" disabled={saving}>
                {saving ? 'جارٍ الحفظ…' : 'حفظ'}
              </Button>
              {forced && (
                <Button type="button" variant="outline" onClick={() => void logout()}>
                  خروج
                </Button>
              )}
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  )
}
