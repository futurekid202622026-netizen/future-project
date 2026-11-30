'use client'

import { type LearnerIdentity, type LearnerRegistryRecord, uuidSchema } from '@fk/shared'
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
  type Column,
} from '@fk/ui'
import { ArrowLeft, Plus, Search, UsersRound, X } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect } from 'react'
import { QueryState } from '@/components/query-state'
import { age } from '@/lib/format'
import { useDebounced, usePagedList } from '@/lib/hooks'
import { detailUrl, useListFilters, useListScroll } from '@/lib/list-context'
import { useLearnerContext } from './learner-context'

type LearnerListRecord = LearnerIdentity | LearnerRegistryRecord

export default function LearnersPage() {
  const router = useRouter()
  const { actor, read, create, endpoint, basicRead, branchId, branches, branchReady, branchQuery } =
    useLearnerContext()
  const [{ q: search, origin, branch: localBranch }, setFilter] = useListFilters({
    q: '',
    origin: '',
    branch: '',
  })
  const q = useDebounced(search.trim())
  const selectedBranch = branchId ?? localBranch
  const invalid =
    basicRead && origin
      ? 'نوع ملف الهوية غير متاح في العرض الأساسي. امسح الفلاتر لعرض المتعلمين المسندين إليك.'
      : !['', 'legacy_nursery', 'independent'].includes(origin)
        ? 'اختر نوع ملف صالحاً أو امسح الفلاتر.'
        : search.trim().length > 100
          ? 'البحث لا يزيد عن 100 حرف.'
          : selectedBranch &&
              (!uuidSchema.safeParse(selectedBranch).success ||
                (branchReady && !branches.some((item) => item.id === selectedBranch)))
            ? 'فرع الملف غير متاح. اختر فرعاً من القائمة أو امسح الفلاتر.'
            : null
  const list = usePagedList<LearnerListRecord>(
    ['learners', actor],
    endpoint,
    {
      q: q || null,
      branchId: selectedBranch || null,
      origin: origin || null,
    },
    30,
    read && branchReady && !invalid,
  )
  const { refetch } = list
  useEffect(() => {
    if (!read || !branchReady || invalid) return
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refetch()
    }, 30000)
    return () => window.clearInterval(interval)
  }, [read, branchReady, invalid, refetch])
  useListScroll('/app/learners', list.items.length)
  const filtered = Boolean(search || origin || localBranch)
  function clearFilters() {
    setFilter('q', '')
    setFilter('origin', '')
    setFilter('branch', '')
  }
  if (!read) return <Alert tone="danger">ليست لديك صلاحية عرض المتعلمين.</Alert>
  return (
    <div className="min-w-0">
      <PageHeader
        title="المتعلمون"
        description="هوية واحدة لكل متعلم، مع فصلها عن قيد الحضانة وتسجيل الخدمات."
        actions={
          create ? (
            <Link href="/app/learners/new" className={buttonClasses('primary')}>
              <Plus className="size-4" aria-hidden />
              إنشاء متعلم خارجي
            </Link>
          ) : null
        }
      />
      <Card className="mb-5 rounded-2xl! shadow-none!">
        <div className="mb-4 flex items-center gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-link">
            <UsersRound className="size-5" aria-hidden />
          </span>
          <div>
            <h2 className="font-bold">دليل المتعلمين</h2>
            <p className="mt-1 text-xs leading-relaxed text-muted">
              {basicRead
                ? 'المتعلمون المسندون إلى فصولك أو مجموعاتك، ببيانات تعليمية أساسية فقط.'
                : 'ابحث باسم المتعلم. نوع الملف يوضح مصدر الهوية، وليس حالة تسجيل خدمة.'}
            </p>
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <Field label="بحث المتعلمين">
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
                  placeholder="اسم المتعلم"
                  className="ps-9"
                />
              </div>
            )}
          </Field>
          {!basicRead ? (
            <Field label="نوع الملف">
              {(props) => (
                <Select
                  {...props}
                  value={['', 'legacy_nursery', 'independent'].includes(origin) ? origin : ''}
                  onChange={(event) => setFilter('origin', event.target.value)}
                >
                  <option value="">كل الملفات</option>
                  <option value="legacy_nursery">هوية أنشئت من ملف حضانة</option>
                  <option value="independent">هوية أنشئت مستقلة</option>
                </Select>
              )}
            </Field>
          ) : null}
          <Field
            label="فرع الملف"
            hint={
              basicRead
                ? 'يعرض الفروع التي تشمل تكليفاتك السارية فقط.'
                : 'يشمل فقط الفروع المسموحة لك؛ مصدر الهوية لا يحدد وجود قيد خدمة.'
            }
          >
            {(props) => (
              <Select
                {...props}
                value={selectedBranch}
                disabled={Boolean(branchId) || !branchReady}
                onChange={(event) => setFilter('branch', event.target.value)}
              >
                <option value="">كل الفروع</option>
                {selectedBranch && !branches.some((item) => item.id === selectedBranch) ? (
                  <option value={selectedBranch}>الفرع المحدد غير متاح</option>
                ) : null}
                {branches.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>
        {filtered ? (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
            <p className="text-xs text-muted">الفلاتر محفوظة عند العودة للقائمة.</p>
            <Button variant="ghost" size="sm" className="min-h-11" onClick={clearFilters}>
              <X className="size-4" aria-hidden />
              مسح الفلاتر
            </Button>
          </div>
        ) : null}
      </Card>
      {invalid ? (
        <Alert tone="warning">{invalid}</Alert>
      ) : !branchReady ? (
        <QueryState query={branchQuery}>{() => <Skeleton className="h-64" />}</QueryState>
      ) : (
        <QueryState
          query={list}
          onRetry={list.retryFailedPage}
          loading={<Skeleton className="h-64" />}
        >
          {() =>
            list.items.length === 0 ? (
              <EmptyState
                icon={<UsersRound className="size-10" />}
                title={filtered ? 'لا توجد نتائج مطابقة' : 'لا توجد ملفات متعلمين هنا'}
                description={
                  filtered
                    ? 'غيّر البحث أو الفلاتر للوصول للملف.'
                    : 'ستظهر ملفات المتعلمين ضمن النطاق المتاح.'
                }
                action={
                  filtered ? (
                    <Button variant="outline" onClick={clearFilters}>
                      مسح الفلاتر
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <>
                <p className="mb-3 text-sm text-muted">
                  {list.items.length} ملف معروض · افتح الصف لعرض هوية المتعلم.
                </p>
                <DataTable
                  caption="قائمة المتعلمين"
                  rows={list.items}
                  rowKey={(row) => row.id}
                  onRowClick={(row) => router.push(detailUrl('/app/learners', row.id))}
                  columns={[
                    {
                      key: 'name',
                      header: 'الاسم',
                      cell: (row) => (
                        <div>
                          <p className="font-semibold">{row.name}</p>
                          <span className="mt-1 inline-flex items-center gap-1 text-xs text-link">
                            عرض الملف
                            <ArrowLeft className="size-3" aria-hidden />
                          </span>
                        </div>
                      ),
                    },
                    {
                      key: 'age',
                      header: 'العمر',
                      cell: (row) => ('ageYears' in row ? `${row.ageYears} سنة` : age(row.dob)),
                    },
                    ...(!basicRead
                      ? ([
                          {
                            key: 'origin',
                            header: 'مصدر الهوية',
                            cell: (row: LearnerListRecord) =>
                              'origin' in row ? (
                                <Badge tone="neutral">
                                  {row.origin === 'legacy_nursery'
                                    ? 'أنشئت من ملف حضانة'
                                    : 'أنشئت مستقلة'}
                                </Badge>
                              ) : (
                                '—'
                              ),
                          },
                          {
                            key: 'branch',
                            header: 'فرع إنشاء الهوية المستقلة',
                            cell: (row: LearnerListRecord) =>
                              'origin' in row && row.origin === 'independent'
                                ? (row.registrationBranchName ?? '—')
                                : 'تفاصيل الفرع داخل قيد الحضانة',
                          },
                        ] satisfies Column<LearnerListRecord>[])
                      : []),
                  ]}
                />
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
              </>
            )
          }
        </QueryState>
      )}
    </div>
  )
}
