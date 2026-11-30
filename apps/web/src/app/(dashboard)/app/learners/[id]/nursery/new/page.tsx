'use client'

import { canAdmitLearner, type LearnerIdentityDetail, uuidSchema } from '@fk/shared'
import { Alert, Card, Skeleton } from '@fk/ui'
import { useQuery, type UseQueryResult } from '@tanstack/react-query'
import { ArrowRight } from 'lucide-react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { useState } from 'react'
import { QueryState } from '@/components/query-state'
import { api } from '@/lib/api'
import { StudentRegistrationForm } from '../../../../students/student-registration-form'
import { useLearnerContext } from '../../../learner-context'

export default function NewLearnerNurseryPage() {
  const { id } = useParams<{ id: string }>()
  const context = useLearnerContext()
  const allowed = canAdmitLearner(context.me.role, context.me.permissions)
  const validId = uuidSchema.safeParse(id).success
  const query = useQuery({
    queryKey: ['learner', id, context.actor, context.branchId],
    queryFn: ({ signal }) => api<LearnerIdentityDetail>(`/learners/${id}`, { signal }),
    enabled: allowed && validId && context.branchReady,
    refetchOnWindowFocus: true,
    refetchOnReconnect: 'always',
  })
  return (
    <div className="min-w-0">
      <Link
        href={`/app/learners/${id}`}
        className="mb-3 inline-flex min-h-11 items-center gap-2 text-sm font-medium text-link hover:underline"
      >
        <ArrowRight className="size-4" aria-hidden />
        العودة لملف المتعلم
      </Link>
      {!allowed ? (
        <Alert tone="danger">ليست لديك صلاحية تسجيل المتعلم في الحضانة.</Alert>
      ) : !validId ? (
        <Alert tone="warning">رابط المتعلم غير صالح.</Alert>
      ) : !context.branchReady ? (
        <QueryState query={context.branchQuery}>{() => <Skeleton className="h-64" />}</QueryState>
      ) : (
        <QueryState query={query} loading={<Skeleton className="h-64" />}>
          {(learner) => (
            <NurseryRegistration
              key={`${id}:${context.actor}:${context.branchId ?? 'all'}`}
              learner={learner}
              query={query}
            />
          )}
        </QueryState>
      )}
    </div>
  )
}

function NurseryRegistration({
  learner,
  query,
}: {
  learner: LearnerIdentityDetail
  query: UseQueryResult<LearnerIdentityDetail>
}) {
  // Keep the initial eligibility decision; later reads may resolve an uncertain POST.
  // The reused form retains its draft and offers the existing file when that happens.
  const [initial] = useState(learner)
  if (initial.nurseryEnrollment)
    return (
      <Card>
        <h1 className="text-xl font-bold">قيد الحضانة موجود</h1>
        <p className="mt-3 text-sm text-muted">
          لهذا المتعلم قيد حضانة محفوظ بالفعل. افتح ملفه لمراجعة القيد أو تعديله.
        </p>
        <Link
          href={`/app/students/${initial.nurseryEnrollment.id}`}
          className="mt-3 inline-flex min-h-11 items-center text-link underline"
        >
          فتح ملف الحضانة الموجود
        </Link>
      </Card>
    )
  return <StudentRegistrationForm existingLearner={{ learner: initial, query }} />
}
