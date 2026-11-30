'use client'

import { Card, PageHeader } from '@fk/ui'
import { ChangePasswordForm } from '@/components/change-password-form'
import { useMe } from '@/lib/session'

export default function PortalAccountPage() {
  const me = useMe()
  return (
    <>
      <PageHeader title="حسابي" description={me.name} />
      <Card className="max-w-lg">
        <h2 className="mb-4 font-bold">تغيير كلمة المرور</h2>
        <ChangePasswordForm />
      </Card>
    </>
  )
}
