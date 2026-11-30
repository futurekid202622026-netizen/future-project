'use client'

import { Spinner } from '@fk/ui'
import { useRouter } from 'next/navigation'
import { useEffect } from 'react'
import { AuthShell } from '@/components/auth-shell'
import { ChangePasswordForm } from '@/components/change-password-form'
import { homeFor, useSession } from '@/lib/session'

/** Forced password change (an account marked "must change password" can do nothing else). */
export default function ChangePasswordPage() {
  const { state } = useSession()
  const router = useRouter()

  useEffect(() => {
    if (state.status === 'anonymous') router.replace('/login')
  }, [state.status, router])

  if (state.status !== 'authenticated') return <Spinner className="min-h-dvh" />
  return (
    <AuthShell title="تغيير كلمة المرور" subtitle="يجب اختيار كلمة مرور جديدة قبل المتابعة.">
      <ChangePasswordForm
        onDone={() => router.replace(homeFor({ ...state.me, mustChangePassword: false }))}
      />
    </AuthShell>
  )
}
