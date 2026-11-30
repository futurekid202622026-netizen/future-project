'use client'

import { normalizeArabic, uuidSchema } from '@fk/shared'
import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  ConfirmDialog,
  Dialog,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Select,
  Skeleton,
} from '@fk/ui'
import { onlineManager, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowLeft,
  Baby,
  Building2,
  Layers3,
  Pencil,
  Plus,
  School,
  Search,
  Trash2,
  Users,
  X,
} from 'lucide-react'
import Link from 'next/link'
import { useState, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { EducationStagesDialog } from '@/components/education-stages-dialog'
import { canShowStaleQueryData, QueryState } from '@/components/query-state'
import { api, ApiError } from '@/lib/api'
import { useBranch } from '@/lib/branch'
import { errorMessage } from '@/lib/errors'
import { classAgeRange, useEducationStages } from '@/lib/education-stages'
import { can, canWrite, useMe } from '@/lib/session'
import { useDebounced, usePagedList } from '@/lib/hooks'
import { useListFilters } from '@/lib/list-context'

type ClassRow = {
  id: string
  branchId: string
  name: string
  capacity: number
  ageMin: number
  ageMax: number
  status: 'active' | 'inactive'
  studentCount: number
  teachers: { id: string; name: string; assignmentConfigured?: boolean }[]
  teacherBindingIds?: string[]
  stageId: string | null
  stageName: string | null
  stageStatus: 'active' | 'inactive' | null
  stageAgeMin: number | null
  stageAgeMax: number | null
}

const subscribeOnline = (changed: () => void) => onlineManager.subscribe(changed)
const readOnline = () => onlineManager.isOnline()

export default function ClassesPage() {
  const me = useMe()
  const { branchId, branches, setBranchId } = useBranch()
  const manage = canWrite(me, 'classes')
  const viewClasses = can(me, 'classes')
  const viewStudents = can(me, 'students')
  const actorScope = JSON.stringify({
    actorId: me.id,
    role: me.role,
    customRoleId: me.customRoleId,
    scopeMode: me.scopeMode,
    permissions: me.permissions,
    branchIds: me.branchIds,
    classIds: me.classIds,
  })
  // The API count follows student-row RLS; classes.read alone cannot reveal occupancy.
  const showStudentCounts =
    me.role !== 'custom_staff' ||
    can(me, 'students.read') ||
    can(me, 'finance.read') ||
    can(me, 'transport.read')
  const [{ q: search, status, stageId, availability, age }, setFilter] = useListFilters({
    q: '',
    status: '',
    stageId: '',
    availability: '',
    age: '',
  })
  const stages = useEducationStages()
  const stageOptions =
    stages.isSuccess || canShowStaleQueryData(stages) ? (stages.data?.items ?? []) : []
  const selectedStage = stageOptions.find((stage) => stage.id === stageId)
  const childAge = age.trim() === '' ? null : Number(age)
  const invalid = !['', 'active', 'inactive'].includes(status)
    ? 'اختر حالة صالحة للفصل أو امسح الفلاتر.'
    : !['', 'available', 'full'].includes(availability)
      ? 'اختر فلترًا صالحًا للأماكن أو امسح الفلاتر.'
      : availability && !showStudentCounts
        ? 'تصفية الأماكن غير متاحة لهذا الدور. امسح فلتر الأماكن لعرض الفصول.'
        : age &&
            (!/^\d{1,2}(?:\.\d+)?$/.test(age.trim()) ||
              !Number.isFinite(childAge) ||
              childAge! < 0 ||
              childAge! > 18)
          ? 'اكتب عمرًا من 0 إلى 18 سنة، ويمكن استخدام نصف السنة مثل 3.5.'
          : stageId && stageId !== 'none' && !uuidSchema.safeParse(stageId).success
            ? 'رابط المرحلة غير صالح. امسح فلتر المرحلة واخترها من القائمة.'
            : stageId && stageId !== 'none' && stages.isSuccess && !selectedStage
              ? 'المرحلة المحددة غير متاحة. امسح فلتر المرحلة واختر مرحلة موجودة.'
              : undefined
  const normalizedSearch = normalizeArabic(search)
  const hasFilters = Boolean(branchId || search.trim() || status || stageId || availability || age)
  const clearFilters = () => {
    setBranchId(null)
    setFilter('q', '')
    setFilter('status', '')
    setFilter('stageId', '')
    setFilter('availability', '')
    setFilter('age', '')
  }
  const [stageManagement, setStageManagement] = useState<string | null>(null)
  const [dialog, setDialog] = useState<
    | null
    | { scope: string; kind: 'edit'; row: ClassRow | null }
    | { scope: string; kind: 'delete'; row: ClassRow }
  >(null)
  const client = useQueryClient()
  const query = useQuery({
    queryKey: [
      'classes-full',
      {
        actorId: me.id,
        role: me.role,
        customRoleId: me.customRoleId,
        scopeMode: me.scopeMode,
        permissions: me.permissions,
        branchIds: me.branchIds,
        classIds: me.classIds,
        branchId,
      },
    ],
    queryFn: ({ signal }) =>
      api<{ items: ClassRow[] }>('/classes', { query: { branchId }, signal }),
    enabled: viewClasses,
  })
  const remove = useMutation({
    mutationFn: (id: string) => api(`/classes/${id}`, { method: 'DELETE' }),
    onSuccess: async () => {
      toast.success('تم حذف الفصل')
      setDialog(null)
      await client.invalidateQueries({ queryKey: ['classes-full'] })
      await client.invalidateQueries({ queryKey: ['classes'] })
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  const branchName = (id: string) => branches.find((b) => b.id === id)?.name ?? ''
  const filterRows = (rows: ClassRow[]) =>
    rows.filter(
      (row) =>
        (!status || row.status === status) &&
        (!stageId || (stageId === 'none' ? !row.stageId : row.stageId === stageId)) &&
        (!availability ||
          (showStudentCounts &&
            row.status === 'active' &&
            (availability === 'available'
              ? row.studentCount < row.capacity
              : row.studentCount >= row.capacity))) &&
        (childAge === null ||
          (childAge >= classAgeRange(row).min && childAge <= classAgeRange(row).max)) &&
        (!normalizedSearch ||
          normalizeArabic(
            [
              row.name,
              row.stageName ?? '',
              branchName(row.branchId),
              ...row.teachers.map((teacher) => teacher.name),
            ].join(' '),
          ).includes(normalizedSearch)),
    )

  return (
    <>
      <PageHeader
        title="الفصول"
        description={
          viewStudents
            ? 'تابع سعة كل فصل والمعلمين، وافتح قائمة طلابه.'
            : 'تابع سعة كل فصل والمعلمين.'
        }
        actions={
          manage ? (
            <div className="flex flex-wrap gap-2">
              {me.role === 'super_admin' ? (
                <Button variant="outline" onClick={() => setStageManagement(actorScope)}>
                  <Layers3 className="size-4" aria-hidden />
                  إدارة المراحل
                </Button>
              ) : null}
              <Button
                disabled={!query.isSuccess || query.isPaused}
                onClick={() => setDialog({ scope: actorScope, kind: 'edit', row: null })}
              >
                <Plus className="size-4" aria-hidden />
                فصل جديد
              </Button>
            </div>
          ) : null
        }
      />
      <Card role="region" aria-label="فلاتر الفصول" className="mb-3 rounded-xl! p-3! shadow-none!">
        <div className="grid grid-cols-2 items-end gap-2 md:grid-cols-3 xl:grid-cols-6">
          <Field label="بحث الفصول" className="col-span-2 gap-1 sm:col-span-1">
            {(props) => (
              <div className="relative">
                <Search
                  className="pointer-events-none absolute inset-s-3 top-1/2 size-4 -translate-y-1/2 text-muted"
                  aria-hidden
                />
                <Input
                  {...props}
                  type="search"
                  className="min-w-0 ps-9"
                  value={search}
                  placeholder="اسم الفصل أو المعلم…"
                  maxLength={100}
                  onChange={(event) => setFilter('q', event.target.value)}
                />
              </div>
            )}
          </Field>
          <Field label="فرع الفصول" className="min-w-0 gap-1">
            {(props) => (
              <Select
                {...props}
                value={branchId ?? ''}
                onChange={(event) => setBranchId(event.target.value || null)}
              >
                <option value="">كل الفروع المتاحة</option>
                {branches.map((branch) => (
                  <option key={branch.id} value={branch.id}>
                    {branch.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="المرحلة التعليمية" className="min-w-0 gap-1">
            {(props) => (
              <Select
                {...props}
                value={stageId}
                disabled={stages.isPending || stages.isError || stages.isPaused}
                onChange={(event) => setFilter('stageId', event.target.value)}
              >
                <option value="">كل المراحل</option>
                <option value="none">بدون مرحلة</option>
                {stageId && stageId !== 'none' && !selectedStage ? (
                  <option value={stageId}>المرحلة المحددة</option>
                ) : null}
                {stageOptions.map((stage) => (
                  <option key={stage.id} value={stage.id}>
                    {stage.name}
                    {stage.status === 'inactive' ? ' · مؤرشفة' : ''}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="الأماكن المتاحة" className="min-w-0 gap-1">
            {(props) => (
              <Select
                {...props}
                value={availability}
                disabled={!showStudentCounts}
                onChange={(event) => setFilter('availability', event.target.value)}
              >
                <option value="">كل الفصول</option>
                <option value="available">بها أماكن متاحة</option>
                <option value="full">مكتملة أو تجاوزت السعة</option>
                {availability && !['available', 'full'].includes(availability) ? (
                  <option value={availability}>الفلتر المحدد غير صالح</option>
                ) : null}
              </Select>
            )}
          </Field>
          <Field label="عمر الطفل بالسنوات" className="min-w-0 gap-1">
            {(props) => (
              <Input
                {...props}
                type="number"
                min={0}
                max={18}
                step="any"
                placeholder="مثل 3.5"
                value={age}
                onChange={(event) => setFilter('age', event.target.value)}
              />
            )}
          </Field>
          <Field label="حالة الفصل" className="min-w-0 gap-1">
            {(props) => (
              <Select
                {...props}
                value={status}
                onChange={(event) => setFilter('status', event.target.value)}
              >
                <option value="">كل الحالات</option>
                <option value="active">نشط</option>
                <option value="inactive">غير نشط</option>
              </Select>
            )}
          </Field>
        </div>
        <div className="mt-1 flex flex-wrap items-center justify-between gap-x-3">
          <p className="text-xs text-muted">
            {availability && showStudentCounts
              ? 'فلتر الأماكن يعرض الفصول النشطة فقط.'
              : !showStudentCounts
                ? 'تصفية الأماكن غير متاحة لهذا الدور.'
                : 'اختيار الفرع متزامن مع الفرع أعلى الصفحة.'}
          </p>
          <Button
            variant="ghost"
            size="sm"
            className="min-h-11"
            disabled={!hasFilters}
            onClick={clearFilters}
          >
            <X className="size-4" aria-hidden />
            مسح الفلاتر
          </Button>
        </div>
        {stages.isError || stages.isPaused ? (
          <Alert tone="warning" className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <span>
              تعذر تحميل المراحل التعليمية.{' '}
              {stageId ? 'فلتر المرحلة المحددة ما زال محفوظًا.' : 'يمكنك متابعة عرض الفصول.'}{' '}
              {stages.isError ? errorMessage(stages.error) : ''}
            </span>
            <Button
              variant="outline"
              size="sm"
              loading={stages.isFetching}
              onClick={() => void stages.refetch()}
            >
              إعادة تحميل المراحل
            </Button>
          </Alert>
        ) : null}
      </Card>

      {invalid ? (
        <Alert tone="warning" className="flex flex-wrap items-center justify-between gap-3">
          <span>{invalid}</span>
          <Button variant="outline" size="sm" onClick={clearFilters}>
            مسح الفلاتر
          </Button>
        </Alert>
      ) : viewClasses ? (
        <QueryState
          query={query}
          keepDataOnError
          loading={
            <div
              role="status"
              aria-label="جارٍ تحميل الفصول"
              className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4"
            >
              {[0, 1, 2].map((index) => (
                <Card key={index} className="space-y-3 rounded-xl! p-3! shadow-none!">
                  <Skeleton className="h-6 w-2/3" />
                  <Skeleton className="h-24 w-full" />
                  <Skeleton className="h-11 w-1/2" />
                </Card>
              ))}
            </div>
          }
        >
          {(data) => {
            const rows = filterRows(data.items)
            const activeRows = rows.filter((row) => row.status === 'active')
            const available = showStudentCounts
              ? activeRows.reduce(
                  (total, row) => total + Math.max(0, row.capacity - row.studentCount),
                  0,
                )
              : null
            return (
              <div className="space-y-3">
                <section
                  aria-label="ملخص الفصول"
                  className={showStudentCounts ? 'grid gap-2 sm:grid-cols-3' : 'grid gap-2'}
                >
                  <ClassMetric
                    label="الفصول المعروضة"
                    value={rows.length}
                    hint={`من ${data.items.length} فصل في النطاق المحدد`}
                    kind="classes"
                  />
                  {showStudentCounts ? (
                    <>
                      <ClassMetric
                        label="طلاب الفصول المعروضة"
                        value={rows.reduce((total, row) => total + row.studentCount, 0)}
                        hint="الطلاب النشطون حسب البحث والفلاتر الحالية"
                        kind="students"
                      />
                      <ClassMetric
                        label="أماكن متاحة في الفصول النشطة"
                        value={available!}
                        hint={`في ${activeRows.length} فصل نشط ضمن النتائج`}
                        kind="capacity"
                      />
                    </>
                  ) : null}
                </section>
                <p className="text-xs text-muted" role="status">
                  {rows.length} فصل {hasFilters ? 'مطابق للفلاتر' : 'في النطاق المحدد'}
                </p>
                {rows.length ? (
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
                    {rows.map((row) => (
                      <ClassCard
                        key={row.id}
                        row={row}
                        branchName={branchName(row.branchId)}
                        manage={manage}
                        viewStudents={viewStudents}
                        showStudentCounts={showStudentCounts}
                        disabled={query.isError || query.isPaused}
                        onEdit={() => setDialog({ scope: actorScope, kind: 'edit', row })}
                        onDelete={() => setDialog({ scope: actorScope, kind: 'delete', row })}
                      />
                    ))}
                  </div>
                ) : !query.isError && !query.isPaused ? (
                  <EmptyState
                    icon={<School className="size-10" />}
                    title={hasFilters ? 'لا توجد فصول مطابقة' : 'لا توجد فصول بعد'}
                    description={
                      hasFilters
                        ? 'جرّب اسمًا آخر أو غيّر حالة الفصل لعرض المزيد.'
                        : 'ستظهر هنا الفصول المتاحة لك في الفرع المحدد.'
                    }
                    action={
                      hasFilters ? (
                        <Button variant="outline" onClick={clearFilters}>
                          مسح الفلاتر
                        </Button>
                      ) : null
                    }
                  />
                ) : null}
              </div>
            )
          }}
        </QueryState>
      ) : (
        <Alert tone="danger">ليس لديك صلاحية عرض الفصول.</Alert>
      )}
      {me.role === 'super_admin' && manage && stageManagement === actorScope ? (
        <EducationStagesDialog key={actorScope} onClose={() => setStageManagement(null)} />
      ) : null}
      {viewClasses &&
      manage &&
      (query.isSuccess || canShowStaleQueryData(query)) &&
      dialog?.scope === actorScope &&
      dialog.kind === 'edit' ? (
        <ClassDialog
          row={dialog.row}
          listReady={query.isSuccess && !query.isPaused}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {viewClasses &&
      manage &&
      query.isSuccess &&
      !query.isPaused &&
      dialog?.scope === actorScope &&
      dialog.kind === 'delete' ? (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && setDialog(null)}
          title={`حذف فصل ${dialog.row.name}؟`}
          description="لا يمكن حذف فصل به أطفال؛ انقلهم لفصل آخر أولاً."
          confirmLabel="حذف"
          danger
          loading={remove.isPending}
          onConfirm={() => remove.mutate(dialog.row.id)}
        />
      ) : null}
    </>
  )
}

function ClassMetric({
  label,
  value,
  hint,
  kind,
}: {
  label: string
  value: number
  hint: string
  kind: 'classes' | 'students' | 'capacity'
}) {
  const Icon = kind === 'classes' ? School : kind === 'students' ? Users : Baby
  return (
    <Card className="rounded-xl! px-3! py-2! shadow-none!">
      <div className="flex items-center gap-2">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-fg/5 text-link">
          <Icon className="size-4" aria-hidden />
        </span>
        <p className="min-w-0 flex-1 text-xs leading-relaxed text-muted">{label}</p>
        <p className="text-xl font-bold tabular-nums">{value}</p>
      </div>
      <p className="mt-1 text-xs leading-relaxed text-muted">{hint}</p>
    </Card>
  )
}

function ClassCard({
  row,
  branchName,
  manage,
  viewStudents,
  showStudentCounts,
  disabled,
  onEdit,
  onDelete,
}: {
  row: ClassRow
  branchName: string
  manage: boolean
  viewStudents: boolean
  showStudentCounts: boolean
  disabled: boolean
  onEdit: () => void
  onDelete: () => void
}) {
  const remaining = showStudentCounts ? row.capacity - row.studentCount : null
  const full = remaining === 0
  const exceeded = remaining !== null && remaining < 0
  const occupancy = showStudentCounts
    ? Math.max(0, Math.min(100, (row.studentCount / Math.max(1, row.capacity)) * 100))
    : null
  const ages = classAgeRange(row)
  return (
    <Card
      role="article"
      aria-labelledby={`class-name-${row.id}`}
      className="flex min-w-0 flex-col gap-2.5 rounded-xl! p-3! shadow-none!"
    >
      <div className="flex items-start gap-2">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-link">
          <School className="size-4" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id={`class-name-${row.id}`} className="break-words text-base font-bold leading-snug">
            {row.name}
          </h2>
          {branchName ? (
            <p className="mt-0.5 flex items-start gap-1 text-xs leading-relaxed text-muted">
              <Building2 className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              <span className="min-w-0 break-words">{branchName}</span>
            </p>
          ) : null}
        </div>
        <Badge tone={row.status === 'active' ? 'success' : 'neutral'} className="shrink-0">
          {row.status === 'active' ? 'نشط' : 'غير نشط'}
        </Badge>
      </div>
      <div className="rounded-lg bg-fg/3 px-2.5 py-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-muted">{showStudentCounts ? 'الأطفال' : 'سعة الفصل'}</p>
          <p className="font-semibold tabular-nums">
            {showStudentCounts ? (
              <>
                {row.studentCount}{' '}
                <span className="text-sm font-normal text-muted">/ {row.capacity}</span>
              </>
            ) : (
              `${row.capacity} طفل`
            )}
          </p>
        </div>
        {showStudentCounts ? (
          <>
            <div className="my-1.5 h-1.5 overflow-hidden rounded-full bg-fg/8" aria-hidden>
              <div
                className={`h-full rounded-full ${exceeded ? 'bg-danger' : full ? 'bg-warning' : 'bg-primary'}`}
                style={{ width: `${occupancy}%` }}
              />
            </div>
            <p
              className={`text-xs font-medium ${exceeded ? 'text-danger-fg' : full ? 'text-warning-fg' : 'text-muted'}`}
            >
              {exceeded
                ? `تجاوز السعة بـ ${Math.abs(remaining!)} طفل`
                : full
                  ? 'الفصل مكتمل'
                  : `${remaining} أماكن متاحة${row.status === 'inactive' ? ' · الفصل غير نشط' : ''}`}
            </p>
          </>
        ) : (
          <p className="mt-2 text-xs leading-relaxed text-muted">عدد الطلاب غير متاح لهذا الدور</p>
        )}
      </div>
      <dl className="grid grid-cols-2 gap-x-2 gap-y-2 text-xs">
        <div className="min-w-0">
          <dt className="flex items-center gap-1 text-xs text-muted">
            <Layers3 className="size-3.5 shrink-0" aria-hidden />
            المرحلة التعليمية
          </dt>
          <dd className="mt-0.5 flex flex-wrap items-center gap-1 break-words">
            <span>{row.stageName ?? 'بدون مرحلة'}</span>
            {row.stageStatus === 'inactive' ? <Badge tone="neutral">مؤرشفة</Badge> : null}
          </dd>
        </div>
        <div>
          <dt className="flex items-center gap-1 text-xs text-muted">
            <Baby className="size-3.5 shrink-0" aria-hidden />
            الأعمار
          </dt>
          <dd className="mt-0.5">
            {ages.min}–{ages.max} سنوات
            {ages.fromStage ? (
              <span className="block text-xs text-muted">حسب المرحلة التعليمية</span>
            ) : null}
          </dd>
        </div>
        <div className="col-span-2 min-w-0">
          <dt className="flex items-center gap-1 text-xs text-muted">
            <Users className="size-3.5 shrink-0" aria-hidden />
            المعلمون
          </dt>
          <dd className="mt-0.5 break-words leading-relaxed">
            {row.teachers.length
              ? row.teachers.map((teacher) => teacher.name).join('، ')
              : 'لا يوجد معلم'}
          </dd>
        </div>
      </dl>
      {viewStudents || manage ? (
        <div className="mt-auto flex flex-wrap items-center gap-1 border-t border-border pt-1">
          {viewStudents ? (
            <Link
              href={`/app/students?classId=${row.id}`}
              className="me-auto inline-flex min-h-11 items-center gap-2 px-2 text-sm font-semibold text-link hover:underline"
            >
              الطلاب
              <ArrowLeft className="size-4" aria-hidden />
            </Link>
          ) : null}
          {manage ? (
            <>
              <Button
                size="sm"
                variant="ghost"
                className="min-h-11"
                disabled={disabled}
                onClick={onEdit}
              >
                <Pencil className="size-4" aria-hidden />
                تعديل
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="min-h-11 text-danger-fg"
                disabled={disabled}
                onClick={onDelete}
              >
                <Trash2 className="size-4" aria-hidden />
                حذف
              </Button>
            </>
          ) : null}
        </div>
      ) : null}
    </Card>
  )
}

function ClassDialog({
  row,
  listReady,
  onClose,
}: {
  row: ClassRow | null
  listReady: boolean
  onClose: () => void
}) {
  const me = useMe()
  const client = useQueryClient()
  const online = useSyncExternalStore(subscribeOnline, readOnline, () => true)
  const stages = useEducationStages(true)
  const stageOptions =
    stages.isSuccess || canShowStaleQueryData(stages) ? (stages.data?.items ?? []) : []
  const { branches, defaultBranchId } = useBranch()
  const [v, setV] = useState({
    branchId: row?.branchId ?? defaultBranchId ?? '',
    name: row?.name ?? '',
    capacity: String(row?.capacity ?? 20),
    ageMin: String(row?.ageMin ?? 2),
    ageMax: String(row?.ageMax ?? 5),
    status: row?.status ?? 'active',
    stageId: row?.stageId ?? '',
  })
  const selectedStage = stageOptions.find((stage) => stage.id === v.stageId)
  const stageAges =
    selectedStage?.ageMin != null && selectedStage.ageMax != null
      ? { min: selectedStage.ageMin, max: selectedStage.ageMax }
      : null
  const [teacherIds, setTeacherIds] = useState<string[]>(
    row?.teacherBindingIds ?? row?.teachers.map((t) => t.id) ?? [],
  )
  const [search, setSearch] = useState('')
  const q = useDebounced(search)
  const teachers = usePagedList<{ id: string; name: string; assignmentConfigured?: boolean }>(
    ['teachers', v.branchId],
    '/teachers',
    { branchId: v.branchId, q },
    30,
    Boolean(v.branchId),
  )
  const save = useMutation({
    mutationFn: async () => {
      if (
        !online ||
        !listReady ||
        !canWrite(me, 'classes') ||
        !teachers.isSuccess ||
        teachers.isPaused ||
        !stages.isSuccess ||
        stages.isFetching ||
        stages.isPaused
      )
        throw new Error('CLASS_STAGE_CATALOG_UNAVAILABLE')
      const stageId = v.stageId || null
      if (
        stageId &&
        (!selectedStage || (selectedStage.status === 'inactive' && row?.stageId !== stageId))
      )
        throw new Error('CLASS_STAGE_UNAVAILABLE')
      const numbers = {
        capacity: Number(v.capacity),
        ageMin: Number(v.ageMin),
        ageMax: Number(v.ageMax),
      }
      if (row) {
        await api(`/classes/${row.id}`, {
          method: 'PATCH',
          body: { name: v.name, status: v.status, stageId, teacherIds, ...numbers },
        })
      } else {
        await api('/classes', {
          method: 'POST',
          body: { branchId: v.branchId, name: v.name, stageId, teacherIds, ...numbers },
        })
      }
    },
    onSuccess: async () => {
      toast.success('تم الحفظ')
      await client.invalidateQueries({ queryKey: ['classes-full'] })
      await client.invalidateQueries({ queryKey: ['classes'] })
      onClose()
    },
    onError: (err) => {
      if (err instanceof ApiError && err.details.some((detail) => detail.path === 'stageId')) {
        toast.error(
          'المرحلة المختارة لم تعد متاحة. أعد تحميل المراحل وراجع اختيارك؛ الاختيار الحالي محفوظ.',
        )
        void stages.refetch()
      } else toast.error(errorMessage(err))
    },
  })
  const valid =
    v.name.trim().length > 0 &&
    v.branchId &&
    Number(v.ageMax) >= Number(v.ageMin) &&
    Number(v.capacity) > 0 &&
    (!v.stageId ||
      (selectedStage && (selectedStage.status === 'active' || row?.stageId === v.stageId)))
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && !save.isPending && onClose()}
      title={row ? `تعديل ${row.name}` : 'فصل جديد'}
      footer={
        <Button
          loading={save.isPending}
          disabled={
            !online ||
            !listReady ||
            !valid ||
            !teachers.isSuccess ||
            teachers.isPaused ||
            !stages.isSuccess ||
            stages.isFetching ||
            stages.isPaused
          }
          onClick={() => save.mutate()}
        >
          حفظ
        </Button>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {!online ? (
          <Alert tone="warning" className="sm:col-span-2">
            اتصل بالإنترنت لحفظ الفصل.
          </Alert>
        ) : null}
        {!row ? (
          <Field label="الفرع" required>
            {(props) => (
              <Select
                {...props}
                value={v.branchId}
                onChange={(e) => (setV({ ...v, branchId: e.target.value }), setTeacherIds([]))}
              >
                <option value="">اختر</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        ) : null}
        <Field label="اسم الفصل" required>
          {(props) => (
            <Input
              {...props}
              value={v.name}
              onChange={(e) => setV({ ...v, name: e.target.value })}
            />
          )}
        </Field>
        <div className="sm:col-span-2">
          <Field
            label="المرحلة التعليمية"
            hint="اختيار المرحلة لا يغير اسم الفصل؛ يمكن تركه بدون مرحلة."
          >
            {(props) => (
              <Select
                {...props}
                value={v.stageId}
                disabled={!stages.isSuccess || stages.isFetching || stages.isPaused}
                onChange={(event) => setV({ ...v, stageId: event.target.value })}
              >
                <option value="">بدون مرحلة</option>
                {v.stageId && !selectedStage ? (
                  <option value={v.stageId}>
                    {row?.stageId === v.stageId
                      ? (row.stageName ?? 'المرحلة المرتبطة بالفصل')
                      : 'المرحلة المحددة'}
                  </option>
                ) : null}
                {stageOptions
                  .filter((stage) => stage.status === 'active' || stage.id === row?.stageId)
                  .map((stage) => (
                    <option key={stage.id} value={stage.id} disabled={stage.status === 'inactive'}>
                      {stage.name}
                      {stage.status === 'inactive' ? ' · مؤرشفة؛ مرتبطة بهذا الفصل' : ''}
                    </option>
                  ))}
              </Select>
            )}
          </Field>
          {stages.isPending ? (
            <p className="mt-2 text-xs text-muted" role="status">
              جارٍ تحميل المراحل التعليمية…
            </p>
          ) : null}
          {stages.isError || stages.isPaused ? (
            <Alert
              tone="warning"
              className="mt-2 flex flex-wrap items-center justify-between gap-2"
            >
              <span>
                تعذر تحميل المراحل. الاختيار الحالي محفوظ، ولن يتم حفظ الفصل حتى تُحمّل القائمة.{' '}
                {stages.isError ? errorMessage(stages.error) : ''}
              </span>
              <Button
                variant="outline"
                size="sm"
                loading={stages.isFetching}
                onClick={() => void stages.refetch()}
              >
                إعادة تحميل المراحل
              </Button>
            </Alert>
          ) : null}
          {stages.isSuccess && v.stageId && !selectedStage ? (
            <Alert tone="warning" className="mt-2">
              المرحلة الحالية غير متاحة. اختر مرحلة موجودة أو اختر بدون مرحلة قبل الحفظ.
            </Alert>
          ) : null}
        </div>
        <Field label="السعة">
          {(props) => (
            <Input
              {...props}
              type="number"
              min={1}
              value={v.capacity}
              onChange={(e) => setV({ ...v, capacity: e.target.value })}
            />
          )}
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="من عمر">
            {(props) => (
              <Input
                {...props}
                type="number"
                min={0}
                max={18}
                value={stageAges ? String(stageAges.min) : v.ageMin}
                readOnly={Boolean(stageAges)}
                onChange={(e) => setV({ ...v, ageMin: e.target.value })}
              />
            )}
          </Field>
          <Field label="إلى عمر">
            {(props) => (
              <Input
                {...props}
                type="number"
                min={0}
                max={18}
                value={stageAges ? String(stageAges.max) : v.ageMax}
                readOnly={Boolean(stageAges)}
                onChange={(e) => setV({ ...v, ageMax: e.target.value })}
              />
            )}
          </Field>
        </div>
        {stageAges ? (
          <p className="text-xs leading-relaxed text-muted sm:col-span-2">
            حسب المرحلة المختارة: {stageAges.min}–{stageAges.max} سنوات. عند إزالة المرحلة تُستخدم
            أعمار الفصل السابقة.
          </p>
        ) : null}
        {row ? (
          <Field label="الحالة">
            {(props) => (
              <Select
                {...props}
                value={v.status}
                onChange={(e) => setV({ ...v, status: e.target.value as 'active' | 'inactive' })}
              >
                <option value="active">نشط</option>
                <option value="inactive">غير نشط</option>
              </Select>
            )}
          </Field>
        ) : null}
        <fieldset className="sm:col-span-2">
          <legend className="mb-1 text-sm font-medium">المعلمون</legend>
          {v.branchId ? (
            <>
              <Field label="بحث عن معلم">
                {(props) => (
                  <Input {...props} value={search} onChange={(e) => setSearch(e.target.value)} />
                )}
              </Field>
              <QueryState
                query={teachers}
                keepDataOnError
                onRetry={() =>
                  teachers.isFetchNextPageError ? teachers.fetchNextPage() : teachers.refetch()
                }
              >
                {() => (
                  <>
                    {teachers.items.length || row?.teachers.length ? (
                      <div className="grid gap-x-4 sm:grid-cols-2">
                        {[
                          ...new Map(
                            [...(row?.teachers ?? []), ...teachers.items].map((teacher) => [
                              teacher.id,
                              teacher,
                            ]),
                          ).values(),
                        ].map((teacher) => (
                          <div key={teacher.id} className="min-w-0">
                            <Checkbox
                              key={teacher.id}
                              label={teacher.name}
                              checked={teacherIds.includes(teacher.id)}
                              disabled={
                                teachers.isError ||
                                teachers.isPaused ||
                                teacher.assignmentConfigured
                              }
                              onChange={(e) =>
                                setTeacherIds(
                                  e.target.checked
                                    ? [...teacherIds, teacher.id]
                                    : teacherIds.filter((id) => id !== teacher.id),
                                )
                              }
                            />
                            {teacher.assignmentConfigured ? (
                              <p className="mb-2 text-xs text-muted">
                                الفصول السارية لهذا الموظف تُدار من أماكن العمل. الاختيار هنا للعرض
                                فقط.
                                {me.role === 'super_admin' ? (
                                  <Link
                                    href={`/app/users/${teacher.id}#user-assignments`}
                                    className="ms-1 font-medium text-link"
                                  >
                                    إدارة أماكن العمل
                                  </Link>
                                ) : null}
                              </p>
                            ) : null}
                          </div>
                        ))}
                      </div>
                    ) : !teachers.isError && !teachers.isPaused ? (
                      <p className="text-sm text-muted">
                        {v.branchId ? 'لا يوجد معلمون في هذا الفرع.' : 'اختر الفرع أولاً.'}
                      </p>
                    ) : null}
                    {teachers.hasNextPage ? (
                      <Button
                        variant="outline"
                        loading={teachers.isFetchingNextPage}
                        disabled={teachers.isError || teachers.isPaused}
                        onClick={() => void teachers.fetchNextPage()}
                      >
                        عرض المزيد من المعلمين
                      </Button>
                    ) : null}
                  </>
                )}
              </QueryState>
            </>
          ) : (
            <p className="text-sm text-muted">اختر الفرع أولاً.</p>
          )}
        </fieldset>
      </div>
    </Dialog>
  )
}
