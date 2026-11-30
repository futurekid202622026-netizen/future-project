'use client'

import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  Dialog,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Select,
} from '@fk/ui'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Building2, Pencil, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { QueryState } from '@/components/query-state'
import { api } from '@/lib/api'
import { errorMessage } from '@/lib/errors'
import { phone } from '@/lib/format'

type BranchRow = {
  id: string
  name: string
  nameEn: string | null
  address: string
  phone: string | null
  capacity: number
  status: 'active' | 'inactive'
  studentCount: number
}

export default function BranchesPage() {
  const client = useQueryClient()
  const [dialog, setDialog] = useState<
    null | { kind: 'edit'; row: BranchRow | null } | { kind: 'delete'; row: BranchRow }
  >(null)
  const query = useQuery({
    queryKey: ['branches-all'],
    queryFn: ({ signal }) => api<{ items: BranchRow[] }>('/branches', { signal }),
  })
  const refresh = async () => {
    await client.invalidateQueries({ queryKey: ['branches-all'] })
    await client.invalidateQueries({ queryKey: ['branches'] })
  }
  const remove = useMutation({
    mutationFn: (id: string) => api(`/branches/${id}`, { method: 'DELETE' }),
    onSuccess: async () => {
      toast.success('تم حذف الفرع')
      setDialog(null)
      await refresh()
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  return (
    <>
      <PageHeader
        title="الفروع"
        actions={
          <Button onClick={() => setDialog({ kind: 'edit', row: null })}>
            <Plus className="size-4" aria-hidden />
            فرع جديد
          </Button>
        }
      />
      <QueryState query={query}>
        {(data) =>
          data.items.length === 0 ? (
            <EmptyState icon={<Building2 className="size-10" />} title="لا توجد فروع بعد" />
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {data.items.map((row) => (
                <Card key={row.id} className="flex flex-col gap-2">
                  <div className="flex items-start justify-between">
                    <h2 className="text-lg font-bold">{row.name}</h2>
                    {row.status === 'inactive' ? <Badge tone="warning">غير نشط</Badge> : null}
                  </div>
                  <p className="text-sm text-muted">{row.address || 'بدون عنوان'}</p>
                  {row.phone ? (
                    <p dir="ltr" className="text-end text-sm">
                      {phone(row.phone)}
                    </p>
                  ) : null}
                  <p className="text-sm">
                    {row.studentCount} طفل من سعة {row.capacity}
                  </p>
                  <div className="mt-auto flex gap-2 border-t border-border pt-3">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setDialog({ kind: 'edit', row })}
                    >
                      <Pencil className="size-4" aria-hidden />
                      تعديل
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-danger-fg"
                      onClick={() => setDialog({ kind: 'delete', row })}
                    >
                      <Trash2 className="size-4" aria-hidden />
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
        <BranchDialog row={dialog.row} onClose={() => setDialog(null)} onSaved={refresh} />
      ) : null}
      {dialog?.kind === 'delete' ? (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && setDialog(null)}
          title={`حذف ${dialog.row.name}؟`}
          description="لا يمكن حذف فرع به أطفال أو فصول."
          confirmLabel="حذف"
          danger
          loading={remove.isPending}
          onConfirm={() => remove.mutate(dialog.row.id)}
        />
      ) : null}
    </>
  )
}

function BranchDialog({
  row,
  onClose,
  onSaved,
}: {
  row: BranchRow | null
  onClose: () => void
  onSaved: () => Promise<void>
}) {
  const [v, setV] = useState({
    name: row?.name ?? '',
    address: row?.address ?? '',
    phone: row?.phone ?? '',
    capacity: String(row?.capacity ?? 100),
    status: row?.status ?? 'active',
  })
  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: v.name,
        address: v.address,
        phone: v.phone || null,
        capacity: Number(v.capacity),
      }
      return row
        ? api(`/branches/${row.id}`, { method: 'PATCH', body: { ...body, status: v.status } })
        : api('/branches', { method: 'POST', body })
    },
    onSuccess: async () => {
      toast.success('تم الحفظ')
      await onSaved()
      onClose()
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={row ? `تعديل ${row.name}` : 'فرع جديد'}
      footer={
        <Button
          loading={save.isPending}
          disabled={!v.name.trim() || Number(v.capacity) < 1}
          onClick={() => save.mutate()}
        >
          حفظ
        </Button>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="اسم الفرع" required className="sm:col-span-2">
          {(props) => (
            <Input
              {...props}
              value={v.name}
              onChange={(e) => setV({ ...v, name: e.target.value })}
            />
          )}
        </Field>
        <Field label="العنوان" className="sm:col-span-2">
          {(props) => (
            <Input
              {...props}
              value={v.address}
              onChange={(e) => setV({ ...v, address: e.target.value })}
            />
          )}
        </Field>
        <Field label="الهاتف">
          {(props) => (
            <Input
              {...props}
              type="tel"
              dir="ltr"
              className="text-start"
              value={v.phone}
              onChange={(e) => setV({ ...v, phone: e.target.value })}
            />
          )}
        </Field>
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
      </div>
    </Dialog>
  )
}
