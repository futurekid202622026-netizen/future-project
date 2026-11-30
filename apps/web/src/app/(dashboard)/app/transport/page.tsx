'use client'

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
} from '@fk/ui'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Bus, Plus, Users } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { QueryState } from '@/components/query-state'
import { api } from '@/lib/api'
import { useBranch } from '@/lib/branch'
import { errorMessage } from '@/lib/errors'
import { money, toMinor } from '@/lib/format'
import { readAllPages, useDebounced, usePagedList } from '@/lib/hooks'
import { can, canWrite, useMe } from '@/lib/session'
import { TransportPickupPanel } from './transport-pickup-panel'

type Route = {
  id: string
  branchId: string
  name: string
  busName: string
  driverName: string
  pickupStaffUserId?: string | null
  kind: 'to_nursery' | 'from_nursery' | 'round_trip' | 'trip'
  feeMinor: number
  status: 'active' | 'inactive'
  riderCount: number
  notes: string
}

const KINDS: Record<Route['kind'], string> = {
  round_trip: 'ذهاب وعودة',
  to_nursery: 'ذهاب فقط',
  from_nursery: 'عودة فقط',
  trip: 'رحلة',
}

export default function TransportPage() {
  const me = useMe()
  const pickup = me.role === 'custom_staff' && can(me, 'transport.pickup')
  const manageView = can(me, 'transport')
  if (!manageView && !pickup)
    return <Alert tone="danger">ليست لديك صلاحية عرض خطوط الحافلات.</Alert>
  return (
    <>
      {manageView ? <TransportManagement /> : null}
      {pickup ? <TransportPickupPanel /> : null}
    </>
  )
}

function TransportManagement() {
  const manage = canWrite(useMe(), 'transport')
  const { branchId, branches } = useBranch()
  const client = useQueryClient()
  const [dialog, setDialog] = useState<
    | null
    | { kind: 'edit'; route: Route | null }
    | { kind: 'riders'; route: Route }
    | { kind: 'delete'; route: Route }
  >(null)
  const query = useQuery({
    queryKey: ['routes', branchId],
    queryFn: ({ signal }) =>
      api<{ items: Route[] }>('/transport/routes', { query: { branchId }, signal }),
  })
  const remove = useMutation({
    mutationFn: (id: string) => api(`/transport/routes/${id}`, { method: 'DELETE' }),
    onSuccess: async () => {
      setDialog(null)
      await client.invalidateQueries({ queryKey: ['routes'] })
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  return (
    <>
      <PageHeader
        title="الحافلات"
        actions={
          <Button disabled={!manage} onClick={() => setDialog({ kind: 'edit', route: null })}>
            <Plus className="size-4" aria-hidden />
            خط جديد
          </Button>
        }
      />
      <QueryState query={query}>
        {(data) =>
          data.items.length === 0 ? (
            <EmptyState icon={<Bus className="size-10" />} title="لا توجد خطوط حافلات" />
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {data.items.map((route) => (
                <Card key={route.id} className="flex flex-col gap-2">
                  <div className="flex items-start justify-between gap-2">
                    <h2 className="font-bold">{route.name}</h2>
                    <Badge tone={route.status === 'active' ? 'success' : 'warning'}>
                      {route.status === 'active' ? 'نشط' : 'متوقف'}
                    </Badge>
                  </div>
                  <p className="text-sm text-muted">
                    {KINDS[route.kind]}
                    {route.busName ? ` · ${route.busName}` : ''}
                    {!branchId
                      ? ` · ${branches.find((b) => b.id === route.branchId)?.name ?? ''}`
                      : ''}
                  </p>
                  {route.driverName ? <p className="text-sm">السائق: {route.driverName}</p> : null}
                  <p className="text-sm">
                    الاشتراك: {money(route.feeMinor)} ·{' '}
                    <Users className="inline size-4" aria-hidden /> {route.riderCount} طفل
                  </p>
                  <div className="mt-auto flex flex-wrap gap-2 border-t border-border pt-3">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setDialog({ kind: 'riders', route })}
                    >
                      الأطفال
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setDialog({ kind: 'edit', route })}
                      disabled={!manage}
                    >
                      تعديل
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-danger-fg"
                      onClick={() => setDialog({ kind: 'delete', route })}
                      disabled={!manage}
                    >
                      حذف
                    </Button>
                  </div>
                </Card>
              ))}
            </div>
          )
        }
      </QueryState>
      {dialog?.kind === 'edit' ? (
        <RouteDialog route={dialog.route} onClose={() => setDialog(null)} />
      ) : null}
      {dialog?.kind === 'riders' ? (
        <RidersDialog route={dialog.route} onClose={() => setDialog(null)} />
      ) : null}
      {dialog?.kind === 'delete' ? (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && setDialog(null)}
          title={`حذف خط ${dialog.route.name}؟`}
          confirmLabel="حذف"
          danger
          loading={remove.isPending}
          onConfirm={() => remove.mutate(dialog.route.id)}
        />
      ) : null}
    </>
  )
}

function RouteDialog({ route, onClose }: { route: Route | null; onClose: () => void }) {
  const me = useMe()
  const canAssignPickup =
    (me.role === 'super_admin' || me.role === 'branch_manager') && can(me, 'users')
  const client = useQueryClient()
  const { branches, defaultBranchId } = useBranch()
  const [v, setV] = useState({
    branchId: route?.branchId ?? defaultBranchId ?? branches[0]?.id ?? '',
    name: route?.name ?? '',
    busName: route?.busName ?? '',
    driverName: route?.driverName ?? '',
    pickupStaffUserId: route?.pickupStaffUserId ?? '',
    kind: route?.kind ?? 'round_trip',
    fee: route ? String(route.feeMinor / 100) : '',
    status: route?.status ?? 'active',
  })
  const selectedBranchId = v.branchId || defaultBranchId || branches[0]?.id || ''
  const staff = useQuery({
    queryKey: ['transport-pickup-staff', me.id, selectedBranchId],
    enabled: canAssignPickup && Boolean(selectedBranchId),
    queryFn: ({ signal }) =>
      readAllPages<{ id: string; name: string }>(
        '/users',
        { branchId: selectedBranchId, status: 'active', role: 'custom_staff' },
        signal,
      ),
  })
  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: v.name,
        busName: v.busName,
        driverName: v.driverName,
        kind: v.kind,
        feeMinor: v.fee ? toMinor(v.fee) : 0,
        ...(canAssignPickup && v.pickupStaffUserId !== (route?.pickupStaffUserId ?? '')
          ? { pickupStaffUserId: v.pickupStaffUserId || null }
          : {}),
      }
      return route
        ? api(`/transport/routes/${route.id}`, {
            method: 'PATCH',
            body: { ...body, status: v.status },
          })
        : api('/transport/routes', {
            method: 'POST',
            body: { ...body, branchId: selectedBranchId },
          })
    },
    onSuccess: async () => {
      toast.success('تم الحفظ')
      await client.invalidateQueries({ queryKey: ['routes'] })
      onClose()
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={route ? 'تعديل الخط' : 'خط جديد'}
      footer={
        <Button
          loading={save.isPending}
          disabled={!v.name.trim() || (!route && !selectedBranchId)}
          onClick={() => save.mutate()}
        >
          حفظ
        </Button>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="اسم الخط" required>
          {(props) => (
            <Input
              {...props}
              value={v.name}
              onChange={(e) => setV({ ...v, name: e.target.value })}
            />
          )}
        </Field>
        {!route ? (
          <Field label="الفرع">
            {(props) => (
              <Select
                {...props}
                value={selectedBranchId}
                onChange={(e) => setV({ ...v, branchId: e.target.value, pickupStaffUserId: '' })}
              >
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        ) : (
          <Field label="الحالة">
            {(props) => (
              <Select
                {...props}
                value={v.status}
                onChange={(e) => setV({ ...v, status: e.target.value as Route['status'] })}
              >
                <option value="active">نشط</option>
                <option value="inactive">متوقف</option>
              </Select>
            )}
          </Field>
        )}
        <Field label="النوع">
          {(props) => (
            <Select
              {...props}
              value={v.kind}
              onChange={(e) => setV({ ...v, kind: e.target.value as Route['kind'] })}
            >
              {Object.entries(KINDS).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="الاشتراك (ج.م)">
          {(props) => (
            <Input
              {...props}
              inputMode="decimal"
              dir="ltr"
              className="text-start"
              value={v.fee}
              onChange={(e) => setV({ ...v, fee: e.target.value })}
            />
          )}
        </Field>
        <Field label="الحافلة">
          {(props) => (
            <Input
              {...props}
              value={v.busName}
              onChange={(e) => setV({ ...v, busName: e.target.value })}
            />
          )}
        </Field>
        <Field label="السائق">
          {(props) => (
            <Input
              {...props}
              value={v.driverName}
              onChange={(e) => setV({ ...v, driverName: e.target.value })}
            />
          )}
        </Field>
        {canAssignPickup && selectedBranchId ? (
          <QueryState query={staff}>
            {(employees) => (
              <Field
                label="مسؤول الاستلام على الخط"
                hint="يحتاج الموظف صلاحية عرض المستلمين لأطفال الخطوط المكلّف بها."
              >
                {(props) => (
                  <Select
                    {...props}
                    value={v.pickupStaffUserId}
                    onChange={(e) => setV({ ...v, pickupStaffUserId: e.target.value })}
                  >
                    <option value="">بدون تكليف</option>
                    {v.pickupStaffUserId &&
                    !employees.some((employee) => employee.id === v.pickupStaffUserId) ? (
                      <option value={v.pickupStaffUserId}>الموظف الحالي غير متاح</option>
                    ) : null}
                    {employees.map((employee) => (
                      <option key={employee.id} value={employee.id}>
                        {employee.name}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            )}
          </QueryState>
        ) : null}
      </div>
    </Dialog>
  )
}

function RidersDialog({ route, onClose }: { route: Route; onClose: () => void }) {
  const me = useMe()
  const manage = canWrite(me, 'transport')
  const canChooseStudents = manage && can(me, 'students')
  const client = useQueryClient()
  const detail = useQuery({
    queryKey: ['route', route.id],
    queryFn: ({ signal }) =>
      api<{ riders: { id: string; name: string }[] }>(`/transport/routes/${route.id}`, { signal }),
  })
  const [search, setSearch] = useState('')
  const q = useDebounced(search)
  const students = usePagedList<{ id: string; name: string }>(
    ['route-candidates', route.branchId],
    '/students',
    { branchId: route.branchId, status: 'active', q },
    30,
    canChooseStudents,
  )
  const [picked, setPicked] = useState<string[] | null>(null)
  const [confirmEmpty, setConfirmEmpty] = useState(false)
  const current = picked ?? detail.data?.riders.map((r) => r.id) ?? []
  const dirty =
    picked !== null &&
    (current.length !== detail.data?.riders.length ||
      current.some((id) => !detail.data?.riders.some((r) => r.id === id)))
  const ready = manage && detail.isSuccess && students.isSuccess && dirty
  const save = useMutation({
    mutationFn: () => {
      if (!ready) throw new Error('Rider baseline is not ready')
      return api(`/transport/routes/${route.id}/students`, {
        method: 'PUT',
        body: { studentIds: current },
      })
    },
    onSuccess: async () => {
      toast.success('تم الحفظ')
      await client.invalidateQueries({ queryKey: ['routes'] })
      await client.invalidateQueries({ queryKey: ['route', route.id] })
      onClose()
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`أطفال خط ${route.name}`}
      description="أطفال فرع الخط فقط."
      footer={
        <Button
          loading={save.isPending}
          disabled={!ready}
          onClick={() =>
            current.length === 0 && detail.data!.riders.length > 0
              ? setConfirmEmpty(true)
              : save.mutate()
          }
        >
          حفظ ({current.length})
        </Button>
      }
    >
      <QueryState query={detail}>
        {(data) => (
          <>
            {canChooseStudents ? (
              <Field label="بحث عن طفل">
                {(props) => (
                  <Input {...props} value={search} onChange={(e) => setSearch(e.target.value)} />
                )}
              </Field>
            ) : null}
            {!canChooseStudents ? (
              <div className="flex flex-col gap-2">
                {data.riders.map((student) => (
                  <p key={student.id}>{student.name}</p>
                ))}
                {!data.riders.length ? (
                  <p className="text-sm text-muted">لا يوجد أطفال على هذا الخط.</p>
                ) : null}
                {manage ? <Alert>اختيار أطفال للخط يحتاج أيضاً صلاحية عرض الطلاب.</Alert> : null}
              </div>
            ) : (
              <QueryState query={students}>
                {() => (
                  <>
                    <div className="grid gap-x-4 sm:grid-cols-2">
                      {[
                        ...new Map(
                          [...data.riders, ...students.items].map((student) => [
                            student.id,
                            student,
                          ]),
                        ).values(),
                      ].map((student) => (
                        <Checkbox
                          key={student.id}
                          label={student.name}
                          checked={current.includes(student.id)}
                          disabled={!manage || save.isPending}
                          onChange={(e) =>
                            setPicked(
                              e.target.checked
                                ? [...current, student.id]
                                : current.filter((id) => id !== student.id),
                            )
                          }
                        />
                      ))}
                    </div>
                    {students.hasNextPage ? (
                      <Button
                        variant="outline"
                        loading={students.isFetchingNextPage}
                        onClick={() => void students.fetchNextPage()}
                      >
                        عرض المزيد من الأطفال
                      </Button>
                    ) : null}
                  </>
                )}
              </QueryState>
            )}
          </>
        )}
      </QueryState>
      <ConfirmDialog
        open={confirmEmpty}
        onOpenChange={setConfirmEmpty}
        title={`إفراغ خط ${route.name}؟`}
        description="سيُزال جميع الأطفال من هذا الخط. يمكن إضافتهم مرة أخرى."
        confirmLabel="إفراغ الخط"
        danger
        loading={save.isPending}
        onConfirm={() => save.mutate()}
      />
    </Dialog>
  )
}
