'use client'

import { createEducationStageSchema, updateEducationStageSchema } from '@fk/shared'
import { Alert, Badge, Button, DataTable, Dialog, EmptyState, Field, Input, Skeleton } from '@fk/ui'
import { onlineManager, useMutation, useQueryClient } from '@tanstack/react-query'
import { Archive, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react'
import { useState, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { api, ApiError } from '@/lib/api'
import { useEducationStages, type StageRow } from '@/lib/education-stages'
import { errorMessage } from '@/lib/errors'
import { canWrite, useMe } from '@/lib/session'
import { canShowStaleQueryData, QueryState } from './query-state'

const subscribeOnline = (changed: () => void) => onlineManager.subscribe(changed)
const readOnline = () => onlineManager.isOnline()

type StageAction = { kind: 'archive' | 'restore' | 'delete'; stage: StageRow }

function stageError(error: unknown) {
  if (error instanceof ApiError) {
    if (error.message === 'This education stage is linked to classes; archive it instead')
      return 'هذه المرحلة مرتبطة بفصول، لذلك لا يمكن حذفها. يمكنك أرشفتها مع الاحتفاظ بالفصول المرتبطة.'
    if (
      error.message === 'This education stage changed; reload before saving' ||
      error.message === 'This education stage changed; reload before deleting'
    )
      return 'تغيرت المرحلة أثناء العمل. حدّث القائمة ثم افتح المرحلة وراجع التغيير من جديد.'
  }
  return errorMessage(error)
}

export function EducationStagesDialog({ onClose }: { onClose: () => void }) {
  const me = useMe()
  const query = useEducationStages(true)
  const client = useQueryClient()
  const online = useSyncExternalStore(subscribeOnline, readOnline, () => true)
  const [editing, setEditing] = useState<StageRow | 'new' | null>(null)
  const [action, setAction] = useState<StageAction | null>(null)
  const [commandError, setCommandError] = useState<string | null>(null)
  const [authorizationFailure, setAuthorizationFailure] = useState<ApiError | null>(null)
  const allowed = me.role === 'super_admin' && canWrite(me, 'classes')
  const authorizationDenied =
    query.isError && query.error instanceof ApiError && [401, 403].includes(query.error.status)
  const refresh = async () => {
    await client.invalidateQueries({ queryKey: ['education-stages'] })
    await client.invalidateQueries({ queryKey: ['classes-full'] })
    await client.invalidateQueries({ queryKey: ['classes'] })
  }
  const begin = useMutation({
    mutationFn: async ({
      kind,
      stage,
    }: {
      kind: 'edit' | StageAction['kind']
      stage: StageRow
    }) => {
      if (!allowed || !online || !query.isSuccess || query.isFetching || query.isPaused)
        throw new Error('STAGE_COMMAND_UNAVAILABLE')
      const fresh = await api<StageRow>(`/education-stages/${stage.id}`)
      return { kind, stage: fresh, authorizationFailure }
    },
    onSuccess: ({ kind, stage, authorizationFailure: startedAfterFailure }) => {
      if (
        !allowed ||
        !online ||
        !query.isSuccess ||
        query.isPaused ||
        startedAfterFailure !== authorizationFailure
      )
        return
      setCommandError(null)
      if (kind === 'edit') setEditing(stage)
      else setAction({ kind, stage })
    },
    onError: (error) => setCommandError(stageError(error)),
  })
  const change = useMutation({
    mutationFn: async (intent: StageAction) => {
      if (!allowed || !online || !query.isSuccess || query.isFetching || query.isPaused)
        throw new Error('STAGE_COMMAND_UNAVAILABLE')
      if (intent.kind === 'delete')
        return api(`/education-stages/${intent.stage.id}`, {
          method: 'DELETE',
          body: { expectedRevision: intent.stage.revision },
        })
      return api(`/education-stages/${intent.stage.id}`, {
        method: 'PATCH',
        body: {
          status: intent.kind === 'archive' ? 'inactive' : 'active',
          expectedRevision: intent.stage.revision,
        },
      })
    },
    onSuccess: async (_, intent) => {
      toast.success(
        intent.kind === 'delete'
          ? 'تم حذف المرحلة'
          : intent.kind === 'archive'
            ? 'تمت أرشفة المرحلة'
            : 'تمت استعادة المرحلة',
      )
      setAction(null)
      setCommandError(null)
      await refresh()
    },
    onError: (error) => {
      setAction(null)
      setCommandError(stageError(error))
    },
  })
  const ready =
    allowed &&
    online &&
    query.isSuccess &&
    !query.isFetching &&
    !query.isPaused &&
    !begin.isPending &&
    !change.isPending
  // A restored catalog requires a deliberate fresh read, never a pre-denial intent.
  if (authorizationDenied && authorizationFailure !== query.error) {
    setAuthorizationFailure(query.error as ApiError)
    setEditing(null)
    setAction(null)
  }
  if (!allowed) return <Alert tone="danger">إدارة المراحل التعليمية متاحة لمدير النظام فقط.</Alert>

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()} title="إدارة المراحل التعليمية">
      <p className="mb-4 text-sm leading-relaxed text-muted">
        المرحلة مثل Pre أو KG1 مستقلة عن اسم الفصل. تحديد أعمارها اختياري، ويُستخدم للفصول المرتبطة
        بها.
      </p>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <Button disabled={!ready} onClick={() => setEditing('new')}>
          <Plus className="size-4" aria-hidden />
          مرحلة جديدة
        </Button>
        <Button
          variant="outline"
          loading={query.isFetching}
          disabled={!online || begin.isPending || change.isPending}
          onClick={() => void query.refetch()}
        >
          تحديث المراحل
        </Button>
      </div>
      {!online ? (
        <Alert tone="warning" className="mb-3">
          اتصل بالإنترنت لإدارة المراحل.
        </Alert>
      ) : null}
      {commandError ? (
        <Alert tone="danger" className="mb-3">
          {commandError}
        </Alert>
      ) : null}
      <QueryState query={query} keepDataOnError loading={<Skeleton className="h-56" />}>
        {(data) =>
          data.items.length ? (
            <DataTable
              caption="المراحل التعليمية"
              rows={data.items}
              rowKey={(row) => row.id}
              columns={[
                {
                  key: 'name',
                  header: 'المرحلة',
                  cell: (row) => <span className="font-semibold">{row.name}</span>,
                },
                {
                  key: 'age',
                  header: 'الأعمار',
                  cell: (row) =>
                    row.ageMin != null && row.ageMax != null
                      ? `${row.ageMin}–${row.ageMax} سنوات`
                      : 'غير محددة',
                },
                {
                  key: 'status',
                  header: 'الحالة',
                  cell: (row) => (
                    <Badge tone={row.status === 'active' ? 'success' : 'neutral'}>
                      {row.status === 'active' ? 'نشطة' : 'مؤرشفة'}
                    </Badge>
                  ),
                },
                {
                  key: 'actions',
                  header: 'الإجراءات',
                  cell: (row) => (
                    <div className="flex flex-wrap gap-1">
                      <Button
                        variant="ghost"
                        size="sm"
                        className="min-h-11"
                        disabled={!ready}
                        aria-label={`تعديل ${row.name}`}
                        onClick={() => begin.mutate({ kind: 'edit', stage: row })}
                      >
                        <Pencil className="size-4" aria-hidden />
                        تعديل
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="min-h-11"
                        disabled={!ready}
                        aria-label={`${row.status === 'active' ? 'أرشفة' : 'استعادة'} ${row.name}`}
                        onClick={() =>
                          begin.mutate({
                            kind: row.status === 'active' ? 'archive' : 'restore',
                            stage: row,
                          })
                        }
                      >
                        {row.status === 'active' ? (
                          <Archive className="size-4" aria-hidden />
                        ) : (
                          <RotateCcw className="size-4" aria-hidden />
                        )}
                        {row.status === 'active' ? 'أرشفة' : 'استعادة'}
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="min-h-11 text-danger-fg"
                        disabled={!ready}
                        aria-label={`حذف ${row.name}`}
                        onClick={() => begin.mutate({ kind: 'delete', stage: row })}
                      >
                        <Trash2 className="size-4" aria-hidden />
                        حذف
                      </Button>
                    </div>
                  ),
                },
              ]}
            />
          ) : (
            <EmptyState
              title="لا توجد مراحل تعليمية"
              description="أضف المراحل التي تستخدمها المؤسسة، ثم اربط بها الفصول."
            />
          )
        }
      </QueryState>
      {editing && (query.isSuccess || canShowStaleQueryData(query)) ? (
        <StageEditor
          stage={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={refresh}
        />
      ) : null}
      {action && (query.isSuccess || canShowStaleQueryData(query)) ? (
        <Dialog
          open
          onOpenChange={(open) => !open && !change.isPending && setAction(null)}
          title={`${action.kind === 'delete' ? 'حذف' : action.kind === 'archive' ? 'أرشفة' : 'استعادة'} مرحلة ${action.stage.name}؟`}
          footer={
            <>
              <Button variant="outline" disabled={change.isPending} onClick={() => setAction(null)}>
                إلغاء
              </Button>
              <Button
                variant={action.kind === 'delete' ? 'danger' : 'primary'}
                loading={change.isPending}
                disabled={!ready}
                onClick={() => change.mutate(action)}
              >
                {action.kind === 'delete' ? 'حذف' : action.kind === 'archive' ? 'أرشفة' : 'استعادة'}
              </Button>
            </>
          }
        >
          <p className="text-sm leading-relaxed text-muted">
            {action.kind === 'delete'
              ? 'لا يمكن حذف مرحلة مرتبطة بأي فصل. الأرشفة تمنع استخدامها في فصول جديدة وتحتفظ بالارتباطات الحالية.'
              : action.kind === 'archive'
                ? 'ستظل الفصول الحالية مرتبطة بهذه المرحلة، ولن تظهر لاختيارها في فصول جديدة.'
                : 'ستظهر المرحلة ضمن اختيارات الفصول من جديد.'}
          </p>
          {!online ? (
            <Alert tone="warning" className="mt-3">
              اتصل بالإنترنت لتطبيق التغيير.
            </Alert>
          ) : null}
        </Dialog>
      ) : null}
    </Dialog>
  )
}

function StageEditor({
  stage,
  onClose,
  onSaved,
}: {
  stage: StageRow | null
  onClose: () => void
  onSaved: () => Promise<void>
}) {
  const me = useMe()
  const catalog = useEducationStages()
  const online = useSyncExternalStore(subscribeOnline, readOnline, () => true)
  const [draft, setDraft] = useState({
    name: stage?.name ?? '',
    ageMin: stage?.ageMin != null ? String(stage.ageMin) : '',
    ageMax: stage?.ageMax != null ? String(stage.ageMax) : '',
    sortOrder: String(stage?.sortOrder ?? 0),
  })
  const [message, setMessage] = useState<string | null>(null)
  const fields = {
    name: draft.name.trim(),
    ageMin: draft.ageMin === '' ? null : Number(draft.ageMin),
    ageMax: draft.ageMax === '' ? null : Number(draft.ageMax),
    sortOrder: Number(draft.sortOrder),
  }
  const input = stage ? { ...fields, expectedRevision: stage.revision } : fields
  const parsed = stage
    ? updateEducationStageSchema.safeParse(input)
    : createEducationStageSchema.safeParse(input)
  const allowed = me.role === 'super_admin' && canWrite(me, 'classes')
  const ready = allowed && online && catalog.isSuccess && !catalog.isFetching && !catalog.isPaused
  const save = useMutation({
    mutationFn: async () => {
      if (!ready || !parsed.success) throw new Error('STAGE_COMMAND_UNAVAILABLE')
      return api(stage ? `/education-stages/${stage.id}` : '/education-stages', {
        method: stage ? 'PATCH' : 'POST',
        body: parsed.data,
      })
    },
    onSuccess: async () => {
      toast.success(stage ? 'تم تعديل المرحلة' : 'تمت إضافة المرحلة')
      await onSaved()
      onClose()
    },
    onError: (error) => setMessage(stageError(error)),
  })
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && !save.isPending && onClose()}
      title={stage ? `تعديل المرحلة: ${stage.name}` : 'مرحلة تعليمية جديدة'}
      footer={
        <Button
          loading={save.isPending}
          disabled={!ready || !parsed.success}
          onClick={() => {
            setMessage(null)
            save.mutate()
          }}
        >
          حفظ المرحلة
        </Button>
      }
    >
      <div className="space-y-4">
        {catalog.isError || catalog.isPaused ? (
          <Alert tone="warning" className="flex flex-wrap items-center justify-between gap-2">
            <span>
              تعذر تحميل المراحل. مسودتك محفوظة، ولن يتم الحفظ حتى تُحمّل القائمة.{' '}
              {catalog.isError ? errorMessage(catalog.error) : ''}
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={!online || save.isPending}
              loading={catalog.isFetching}
              onClick={() => void catalog.refetch()}
            >
              إعادة تحميل المراحل
            </Button>
          </Alert>
        ) : null}
        <Field label="اسم المرحلة" required>
          {(props) => (
            <Input
              {...props}
              value={draft.name}
              maxLength={80}
              onChange={(event) => setDraft({ ...draft, name: event.target.value })}
            />
          )}
        </Field>
        <p className="text-xs leading-relaxed text-muted">
          اترك العمرين فارغين إن لم تحدد المؤسسة نطاقًا للمرحلة. عند تحديدهما تستخدم الفصول هذا
          النطاق.
        </p>
        <div className="grid grid-cols-2 gap-3">
          <Field label="من عمر المرحلة">
            {(props) => (
              <Input
                {...props}
                type="number"
                min={0}
                max={18}
                step={1}
                value={draft.ageMin}
                onChange={(event) => setDraft({ ...draft, ageMin: event.target.value })}
              />
            )}
          </Field>
          <Field label="إلى عمر المرحلة">
            {(props) => (
              <Input
                {...props}
                type="number"
                min={0}
                max={18}
                step={1}
                value={draft.ageMax}
                onChange={(event) => setDraft({ ...draft, ageMax: event.target.value })}
              />
            )}
          </Field>
        </div>
        <Field label="ترتيب العرض">
          {(props) => (
            <Input
              {...props}
              type="number"
              min={0}
              step={1}
              value={draft.sortOrder}
              onChange={(event) => setDraft({ ...draft, sortOrder: event.target.value })}
            />
          )}
        </Field>
        {!parsed.success && (draft.name || draft.ageMin || draft.ageMax) ? (
          <Alert tone="warning">
            اكتب اسمًا صالحًا، وحدد العمرين من 0 إلى 18 سنة مع جعل العمر الأخير أكبر من أو يساوي
            الأول، أو اتركهما معًا فارغين.
          </Alert>
        ) : null}
        {message ? <Alert tone="danger">{message}</Alert> : null}
        {!online ? <Alert tone="warning">اتصل بالإنترنت لحفظ المرحلة.</Alert> : null}
      </div>
    </Dialog>
  )
}
