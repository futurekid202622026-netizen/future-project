'use client'

import { canResource } from '@fk/shared'
import { Alert, Badge, Card, PageHeader, Skeleton, Spinner, TabPanel, Tabs } from '@fk/ui'
import { useQuery } from '@tanstack/react-query'
import {
  ArrowRight,
  Building2,
  CalendarCheck,
  CalendarDays,
  GraduationCap,
  HeartPulse,
  School,
  Star,
  ThumbsUp,
  UserRound,
  UsersRound,
  Wallet,
  type LucideIcon,
} from 'lucide-react'
import Link from 'next/link'
import { useParams, useSearchParams } from 'next/navigation'
import { useState, type ReactNode } from 'react'
import { QueryState } from '@/components/query-state'
import { BillingNotificationContactCard } from '@/components/billing-notification-contact'
import { api } from '@/lib/api'
import { age, formatDate, STATUS_LABELS } from '@/lib/format'
import { safeListReturn } from '@/lib/list-context'
import { requestNavigation } from '@/lib/navigation'
import { can, canWrite, useMe } from '@/lib/session'
import { StudentActions } from './actions'
import { AttendanceTab, BehaviorTab, EvaluationsTab } from './care-tabs'
import { DetailsTab } from './details-tab'
import { FeesTab } from './fees-tab'
import { GuardiansTab } from './guardians-tab'
import { HealthTab } from './health-tab'
import type { StudentProfile } from './types'

export default function StudentPage() {
  const { id } = useParams<{ id: string }>()
  const params = useSearchParams()
  const returnTo = safeListReturn(params.get('returnTo'), '/app/students')
  const me = useMe()
  const [tab, setTab] = useState('details')
  const read = canResource(me.role, me.permissions, 'students', 'read')
  const manage = me.role === 'super_admin' || me.role === 'branch_manager'
  const custom = me.role === 'custom_staff'
  const guardiansRead = canResource(me.role, me.permissions, 'guardians', 'read')
  const healthRead =
    read && (custom ? can(me, 'students.health.read') : manage || me.role === 'teacher')
  const enrollmentRead =
    read && (custom ? can(me, 'students.enrollment.read') : manage || me.role === 'accountant')
  const financeRead =
    canResource(me.role, me.permissions, 'payments', 'read') && me.role !== 'teacher'
  const attendanceRead = canResource(me.role, me.permissions, 'attendance', 'read')
  const evaluationsRead = canResource(me.role, me.permissions, 'evaluations', 'read')
  const behaviorRead = canResource(me.role, me.permissions, 'behavior', 'read')
  const query = useQuery({
    queryKey: [
      'student',
      id,
      me.id,
      me.role,
      me.customRoleId ?? null,
      me.scopeMode ?? null,
      [...me.permissions].sort().join(','),
      [...me.branchIds].sort().join(','),
      [...(me.classIds ?? [])].sort().join(','),
    ],
    queryFn: ({ signal }) => api<StudentProfile>(`/students/${id}`, { signal }),
    enabled: read,
    refetchOnWindowFocus: true,
    refetchOnReconnect: 'always',
  })
  const feesRead = (enrollmentRead && query.data?.enrollment != null) || financeRead
  const tabItem = (value: string, label: string, Icon: LucideIcon) => ({
    value,
    label: (
      <span className="inline-flex items-center gap-2">
        <Icon className="size-4" aria-hidden />
        {label}
      </span>
    ),
  })
  const tabs = [
    tabItem('details', 'البيانات', UserRound),
    ...(guardiansRead ? [tabItem('guardians', 'أولياء الأمور', UsersRound)] : []),
    ...(healthRead ? [tabItem('health', 'الصحة', HeartPulse)] : []),
    ...(feesRead ? [tabItem('fees', 'الرسوم', Wallet)] : []),
    ...(attendanceRead ? [tabItem('attendance', 'الحضور', CalendarCheck)] : []),
    ...(evaluationsRead ? [tabItem('evaluations', 'التقييمات', Star)] : []),
    ...(behaviorRead ? [tabItem('behavior', 'السلوك', ThumbsUp)] : []),
  ]
  const activeTab = tabs.some((item) => item.value === tab) ? tab : 'details'

  return (
    <div className="min-w-0">
      <Link
        href={returnTo}
        className="mb-3 inline-flex min-h-11 items-center gap-2 text-sm font-medium text-link hover:underline"
      >
        <ArrowRight className="size-4" aria-hidden />
        العودة للطلاب
      </Link>
      <PageHeader title="ملف الطالب" description="بيانات الطالب ومتابعته الدراسية." />
      {!read ? (
        <Alert tone="danger">ليس لديك صلاحية عرض ملف الطالب.</Alert>
      ) : (
        <QueryState query={query} loading={<ProfileLoading />}>
          {(student) => (
            <div className="space-y-5">
              <ProfileSummary
                student={student}
                actions={manage ? <StudentActions student={student} /> : null}
              />
              {student.status === 'withdrawn' ? (
                <Alert tone="warning">
                  انسحب الطفل في {formatDate(student.withdrawnOn)}. روابط مشاركة العقد أُلغيت
                  تلقائياً.
                </Alert>
              ) : null}
              <div className="min-w-0 [&_[role=tablist]]:mx-0 [&_[role=tablist]]:rounded-2xl [&_[role=tablist]]:border-0 [&_[role=tablist]]:bg-fg/4 [&_[role=tablist]]:p-1 [&_[role=tab]]:rounded-xl [&_[role=tab]]:border-0 [&_[role=tab][data-state=active]]:bg-surface [&_[role=tab][data-state=active]]:text-link [&_[role=tabpanel]_.shadow-soft]:rounded-2xl [&_[role=tabpanel]_.shadow-soft]:shadow-none">
                <Tabs
                  value={activeTab}
                  onValueChange={(value) => requestNavigation(() => setTab(value))}
                  items={tabs}
                >
                  <TabPanel value="details">
                    <DetailsTab student={student} manage={canWrite(me, 'students')} />
                  </TabPanel>
                  {guardiansRead ? (
                    <TabPanel value="guardians">
                      <GuardiansTab
                        student={student}
                        manage={custom ? can(me, 'students.guardians.write') : manage}
                      />
                      {me.role === 'super_admin' ? (
                        <BillingNotificationContactCard learnerId={id} />
                      ) : null}
                    </TabPanel>
                  ) : null}
                  {healthRead ? (
                    <TabPanel value="health">
                      <HealthTab
                        student={student}
                        manage={custom ? can(me, 'students.health.write') : manage}
                      />
                    </TabPanel>
                  ) : null}
                  {feesRead ? (
                    <TabPanel value="fees">
                      <FeesTab
                        student={enrollmentRead ? student : { ...student, enrollment: null }}
                        manage={custom ? can(me, 'students.enrollment.write') : manage}
                      />
                    </TabPanel>
                  ) : null}
                  {attendanceRead ? (
                    <TabPanel value="attendance">
                      <AttendanceTab studentId={student.id} />
                    </TabPanel>
                  ) : null}
                  {evaluationsRead ? (
                    <TabPanel value="evaluations">
                      <EvaluationsTab
                        studentId={student.id}
                        canWrite={student.status === 'active' && canWrite(me, 'evaluations')}
                      />
                    </TabPanel>
                  ) : null}
                  {behaviorRead ? (
                    <TabPanel value="behavior">
                      <BehaviorTab studentId={student.id} canDelete={manage} />
                    </TabPanel>
                  ) : null}
                </Tabs>
              </div>
            </div>
          )}
        </QueryState>
      )}
    </div>
  )
}

function ProfileSummary({ student, actions }: { student: StudentProfile; actions: ReactNode }) {
  const facts = [
    { label: 'العمر', value: age(student.dob), icon: CalendarDays },
    { label: 'الفصل', value: student.className ?? 'بدون فصل', icon: School },
    { label: 'الفرع', value: student.branchName ?? '—', icon: Building2 },
    { label: 'تاريخ الالتحاق', value: formatDate(student.enrollmentDate), icon: CalendarCheck },
  ]
  return (
    <Card className="rounded-2xl! shadow-none!" role="region" aria-label="ملخص ملف الطالب">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-link">
            <GraduationCap className="size-6" aria-hidden />
          </span>
          <div className="min-w-0">
            <p className="mb-1 text-xs text-muted">الطالب</p>
            <h2 className="break-words text-xl font-bold sm:text-2xl">{student.name}</h2>
            <Badge
              className="mt-2"
              tone={
                student.status === 'active'
                  ? 'success'
                  : student.status === 'inactive'
                    ? 'warning'
                    : 'neutral'
              }
            >
              {STATUS_LABELS[student.status]}
            </Badge>
          </div>
        </div>
      </div>
      <dl className="mt-5 grid grid-cols-1 gap-3 border-t border-border pt-4 min-[380px]:grid-cols-2 lg:grid-cols-4">
        {facts.map(({ label, value, icon: Icon }) => (
          <div key={label} className="min-w-0 rounded-xl bg-fg/3 p-3">
            <dt className="flex items-center gap-2 text-xs text-muted">
              <Icon className="size-4 shrink-0" aria-hidden />
              {label}
            </dt>
            <dd className="mt-1 ms-6 break-words text-sm font-medium">{value}</dd>
          </div>
        ))}
      </dl>
      {actions ? (
        <div className="mt-4 flex flex-wrap gap-2 border-t border-border pt-4 [&_button]:min-h-11">
          {actions}
        </div>
      ) : null}
    </Card>
  )
}

function ProfileLoading() {
  return (
    <div role="status" aria-label="جارٍ تحميل ملف الطالب" className="space-y-5">
      <Card className="rounded-2xl! shadow-none!">
        <div className="flex items-start gap-3">
          <Skeleton className="size-12 shrink-0" />
          <div className="flex-1 space-y-3">
            <Skeleton className="h-6 w-2/3 max-w-64" />
            <Skeleton className="h-4 w-20" />
          </div>
        </div>
        <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {Array.from({ length: 4 }, (_, index) => (
            <Skeleton key={index} className="h-16" />
          ))}
        </div>
      </Card>
      <Spinner label="جارٍ تحميل ملف الطالب…" />
    </div>
  )
}
