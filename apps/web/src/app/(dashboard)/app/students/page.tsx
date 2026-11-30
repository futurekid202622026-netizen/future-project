'use client'

import { canOperation, uuidSchema } from '@fk/shared'
import {
  Alert,
  Badge,
  Button,
  buttonClasses,
  Card,
  DataTable,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Select,
  Skeleton,
  Spinner,
} from '@fk/ui'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, GraduationCap, Plus, Search, X } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { canShowStaleQueryData, QueryState } from '@/components/query-state'
import { api } from '@/lib/api'
import { useBranch } from '@/lib/branch'
import { errorMessage } from '@/lib/errors'
import { age, phone, STATUS_LABELS } from '@/lib/format'
import { useClassLabel, useDebounced, usePagedList, type ClassOption } from '@/lib/hooks'
import { can, canWrite, useMe } from '@/lib/session'
import { detailUrl, useListFilters, useListScroll } from '@/lib/list-context'

type StudentRow = {
  id: string
  name: string
  dob: string
  status: 'active' | 'inactive' | 'withdrawn'
  className: string | null
  branchName: string | null
  guardianName: string | null
  guardianPhone: string | null
}

const STATUS_TONE = { active: 'success', inactive: 'warning', withdrawn: 'neutral' } as const

export default function StudentsPage() {
  const me = useMe()
  const router = useRouter()
  const { branchId } = useBranch()
  const [{ q: search, classId, status }, setFilter] = useListFilters({
    q: '',
    classId: '',
    status: 'active',
  })
  const q = useDebounced(search.trim())
  const classLabel = useClassLabel()
  const allowed = can(me, 'students')
  const canReadClasses = allowed && can(me, 'classes')
  const showGuardians =
    me.role !== 'custom_staff' || canOperation(me.role, me.permissions, 'students.guardians.read')
  const scope = [
    me.id,
    me.role,
    me.customRoleId,
    me.scopeMode,
    me.permissions,
    me.branchIds,
    me.classIds ?? [],
  ]
  const classes = useQuery({
    queryKey: ['classes', 'student-filter', ...scope, branchId],
    queryFn: ({ signal }) =>
      api<{ items: ClassOption[] }>('/classes', { query: { branchId }, signal }),
    select: (data) => data.items,
    enabled: canReadClasses,
    refetchOnReconnect: 'always',
  })
  const classOptions =
    canReadClasses && (classes.isSuccess || canShowStaleQueryData(classes))
      ? (classes.data ?? [])
      : []
  const knownClass = classOptions.find((cls) => cls.id === classId)
  const invalid = !['', 'active', 'inactive', 'withdrawn'].includes(status)
    ? 'اختر حالة صالحة للطلاب'
    : classId && !uuidSchema.safeParse(classId).success
      ? 'رابط الفصل غير صالح. امسح فلتر الفصل واختره من القائمة.'
      : undefined
  // The chosen class is part of the request even while its label is unavailable.
  const list = usePagedList<StudentRow>(
    ['students', ...scope],
    '/students',
    { branchId, classId: classId || null, status: status || null, q: q || null },
    30,
    allowed && !invalid,
  )
  useListScroll('/app/students', list.items.length)
  const canAdd =
    canWrite(me, 'students') &&
    (me.role !== 'custom_staff' ||
      (can(me, 'students.enrollment.write') && can(me, 'students.guardians.write')))
  const filtered = Boolean(search || classId || status !== 'active')

  function clearFilters() {
    setFilter('q', '')
    setFilter('classId', '')
    setFilter('status', 'active')
  }

  if (!allowed) return <Alert tone="danger">ليست لديك صلاحية عرض الطلاب.</Alert>

  return (
    <>
      <PageHeader
        title="الطلاب"
        description="تابع الطلاب وفصولهم، وافتح ملف الطفل من القائمة."
        actions={
          canAdd ? (
            <Link href="/app/students/new" className={buttonClasses('primary')}>
              <Plus className="size-4" aria-hidden />
              تسجيل طفل جديد
            </Link>
          ) : null
        }
      />

      <Card className="mb-5 rounded-2xl! shadow-none!">
        <div className="mb-4 flex items-center gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-link">
            <GraduationCap className="size-5" aria-hidden />
          </span>
          <div>
            <h2 className="font-bold">دليل الطلاب</h2>
            <p className="mt-1 text-xs leading-relaxed text-muted">
              {showGuardians ? 'ابحث باسم الطالب أو ولي الأمر أو رقم الهاتف.' : 'ابحث باسم الطالب.'}
            </p>
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
          <Field label="بحث الطلاب">
            {(props) => (
              <div className="relative">
                <Search
                  className="pointer-events-none absolute top-3.5 start-3 size-4 text-muted"
                  aria-hidden
                />
                <Input
                  {...props}
                  type="search"
                  value={search}
                  maxLength={100}
                  onChange={(event) => setFilter('q', event.target.value)}
                  placeholder={showGuardians ? 'اسم الطالب، ولي الأمر أو الهاتف' : 'اسم الطالب'}
                  className="ps-9"
                />
              </div>
            )}
          </Field>
          <Field label="الفصل">
            {(props) => (
              <Select
                {...props}
                value={classId}
                disabled={
                  !canReadClasses || classes.isPending || classes.isError || classes.isPaused
                }
                onChange={(event) => setFilter('classId', event.target.value)}
              >
                <option value="">كل الفصول ضمن نطاقك</option>
                {classId && !knownClass ? <option value={classId}>الفصل المحدد</option> : null}
                {classOptions.map((cls) => (
                  <option key={cls.id} value={cls.id}>
                    {classLabel(cls)}
                    {cls.status === 'inactive' ? ' · غير نشط' : ''}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="الحالة">
            {(props) => (
              <Select
                {...props}
                value={['', 'active', 'inactive', 'withdrawn'].includes(status) ? status : ''}
                onChange={(event) => setFilter('status', event.target.value)}
              >
                <option value="active">النشطون</option>
                <option value="inactive">غير النشطين</option>
                <option value="withdrawn">المنسحبون</option>
                <option value="">كل الحالات</option>
              </Select>
            )}
          </Field>
        </div>
        {filtered ? (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
            <p className="text-xs text-muted">البحث والفلاتر محفوظة عند الرجوع للقائمة.</p>
            <Button variant="ghost" size="sm" className="min-h-11" onClick={clearFilters}>
              <X className="size-4" aria-hidden />
              مسح الفلاتر
            </Button>
          </div>
        ) : null}
        {canReadClasses && (classes.isError || classes.isPaused) ? (
          <Alert tone="warning" className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <span>
              تعذر تحميل قائمة الفصول.{' '}
              {classId ? 'فلتر الفصل المحدد ما زال مطبقًا.' : 'يمكنك متابعة البحث في الطلاب.'}{' '}
              {classes.isError ? errorMessage(classes.error) : ''}
            </span>
            <Button
              variant="outline"
              size="sm"
              loading={classes.isFetching}
              onClick={() => void classes.refetch()}
            >
              إعادة تحميل الفصول
            </Button>
          </Alert>
        ) : null}
      </Card>

      {invalid ? (
        <Alert tone="warning">{invalid}</Alert>
      ) : (
        <QueryState
          query={list}
          keepDataOnError={list.items.length > 0}
          onRetry={list.retryFailedPage}
          loading={
            <div className="space-y-3">
              <Skeleton className="h-8 w-40" />
              <Skeleton className="h-64" />
            </div>
          }
        >
          {() =>
            list.items.length === 0 ? (
              <EmptyState
                icon={<GraduationCap className="size-10" />}
                title={filtered ? 'لا توجد نتائج مطابقة' : 'لا يوجد طلاب هنا بعد'}
                description={
                  filtered
                    ? 'جرّب كلمة أخرى أو غيّر الفلاتر.'
                    : 'ستظهر هنا بيانات الطلاب المسجلين ضمن نطاقك.'
                }
                action={
                  filtered ? (
                    <Button variant="outline" onClick={clearFilters}>
                      مسح الفلاتر
                    </Button>
                  ) : canAdd ? (
                    <Link href="/app/students/new" className={buttonClasses('primary', 'sm')}>
                      تسجيل طفل جديد
                    </Link>
                  ) : null
                }
              />
            ) : (
              <>
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-semibold">قائمة الطلاب</p>
                  <p className="text-xs text-muted">
                    {list.items.length} طالب معروض · افتح الصف لعرض الملف
                  </p>
                </div>
                <div className="[&_th]:text-xs [&_tbody_tr:hover]:bg-fg/3">
                  <DataTable
                    caption="قائمة الطلاب"
                    rows={list.items}
                    rowKey={(row) => row.id}
                    onRowClick={(row) => router.push(detailUrl('/app/students', row.id))}
                    columns={[
                      {
                        key: 'name',
                        header: 'الاسم',
                        cell: (row) => (
                          <div className="flex items-center gap-3">
                            <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-fg/5 text-muted">
                              <GraduationCap className="size-4" aria-hidden />
                            </span>
                            <div className="min-w-0">
                              <p className="font-semibold">{row.name}</p>
                              <span className="mt-1 inline-flex items-center gap-1 text-xs text-muted">
                                عرض الملف
                                <ArrowLeft className="size-3" aria-hidden />
                              </span>
                            </div>
                          </div>
                        ),
                      },
                      {
                        key: 'class',
                        header: 'الفصل',
                        // With every branch listed, "KG1" alone would be ambiguous.
                        cell: (row) =>
                          branchId
                            ? (row.className ?? 'بدون فصل')
                            : `${row.className ?? 'بدون فصل'} · ${row.branchName ?? ''}`,
                      },
                      { key: 'age', header: 'العمر', cell: (row) => age(row.dob) },
                      ...(showGuardians
                        ? [
                            {
                              key: 'guardian',
                              header: 'ولي الأمر',
                              cell: (row: StudentRow) => row.guardianName ?? '—',
                              secondary: true,
                            },
                            {
                              key: 'phone',
                              header: 'الهاتف',
                              cell: (row: StudentRow) => (
                                <bdi dir="ltr" className="break-all">
                                  {phone(row.guardianPhone)}
                                </bdi>
                              ),
                            },
                          ]
                        : []),
                      {
                        key: 'status',
                        header: 'الحالة',
                        cell: (row) => (
                          <Badge tone={STATUS_TONE[row.status]}>{STATUS_LABELS[row.status]}</Badge>
                        ),
                        secondary: true,
                      },
                    ]}
                  />
                </div>
                {list.hasNextPage && !list.isError && !list.isPaused ? (
                  <div className="mt-4 flex justify-center">
                    <Button
                      variant="outline"
                      loading={list.isFetchingNextPage}
                      onClick={() => void list.fetchNextPage()}
                    >
                      عرض المزيد
                    </Button>
                  </div>
                ) : null}
                {list.isFetching && !list.isFetchingNextPage ? <Spinner label="تحديث…" /> : null}
              </>
            )
          }
        </QueryState>
      )}
    </>
  )
}
