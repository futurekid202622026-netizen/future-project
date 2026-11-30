import { Spinner } from '@fk/ui'
import type { Metadata } from 'next'
import { Suspense } from 'react'
import { SetPasswordFromLink } from '@/components/set-password'

export const metadata: Metadata = {
  title: 'تفعيل الحساب',
  robots: { index: false },
  referrer: 'no-referrer',
}

export default function ActivatePage() {
  return (
    <Suspense fallback={<Spinner className="min-h-dvh" />}>
      <SetPasswordFromLink
        endpoint="/auth/activate"
        title="تفعيل الحساب"
        subtitle="اختر كلمة مرور لحسابك. الرابط يعمل مرة واحدة فقط."
      />
    </Suspense>
  )
}
