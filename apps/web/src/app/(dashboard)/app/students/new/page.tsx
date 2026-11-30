'use client'

import { Alert } from '@fk/ui'
import { canWrite, useMe } from '@/lib/session'
import { StudentRegistrationForm } from '../student-registration-form'

export default function NewStudentPage() {
  const me = useMe()
  if (!canWrite(me, 'students'))
    return <Alert tone="danger">ليست لديك صلاحية تسجيل طفل جديد.</Alert>
  return <StudentRegistrationForm />
}
