import { Spinner } from '@fk/ui'
import type { Metadata } from 'next'
import { Suspense } from 'react'
import { SetPasswordFromLink } from '@/components/set-password'

export const metadata: Metadata = {
  title: 'كلمة مرور جديدة',
  robots: { index: false },
  referrer: 'no-referrer',
}

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={<Spinner className="min-h-dvh" />}>
      <SetPasswordFromLink
        endpoint="/auth/password-reset/complete"
        title="كلمة مرور جديدة"
        subtitle="بعد الحفظ سيتم تسجيل خروجك من كل الأجهزة."
      />
    </Suspense>
  )
}
