import { Spinner } from '@fk/ui'
import type { Metadata } from 'next'
import { Suspense } from 'react'
import { LoginFlow } from './login-flow'

export const metadata: Metadata = { title: 'تسجيل الدخول', robots: { index: false } }

// One sign-in for every role; people land on their own area afterwards.
export default function LoginPage() {
  return (
    <Suspense fallback={<Spinner className="min-h-dvh" />}>
      <LoginFlow />
    </Suspense>
  )
}
