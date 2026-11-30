'use client'

import { editRevisionSchema } from '@fk/shared'
import { Alert, Button, Card, ConfirmDialog, Field, Textarea } from '@fk/ui'
import { onlineManager, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { HeartPulse } from 'lucide-react'
import { useState, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { DraftGuard } from '@/components/draft-guard'
import { api, ApiError } from '@/lib/api'
import { errorMessage } from '@/lib/errors'
import { useRefreshStudent } from './details-tab'
import type { StudentProfile } from './types'

type Health = NonNullable<StudentProfile['health']>
type HealthSnapshot = { revision: string; value: Health | null }
const emptyHealth = () => ({ diseases: '', allergies: '', notes: '' })
const subscribeOnline = (changed: () => void) => onlineManager.subscribe(changed)
const readOnline = () => onlineManager.isOnline()

export function HealthTab({ student, manage }: { student: StudentProfile; manage: boolean }) {
  const refresh = useRefreshStudent(student.id)
  const client = useQueryClient()
  const online = useSyncExternalStore(subscribeOnline, readOnline, () => true)
  const [editing, setEditing] = useState(false)
  const [v, setV] = useState<Health>(student.health ?? emptyHealth())
  const [baseline, setBaseline] = useState<HealthSnapshot | null>(null)
  const [serverConflict, setServerConflict] = useState(false)
  const [confirmReload, setConfirmReload] = useState(false)
  const queryKey = ['student-health', student.id]
  const queryFn = async ({ signal }: { signal: AbortSignal }) => {
    const result = await api<HealthSnapshot>(`/students/${student.id}/health`, { signal })
    if (!editRevisionSchema.safeParse(result.revision).success)
      throw new Error('Missing edit revision')
    return result
  }
  const latest = useQuery({
    queryKey,
    queryFn,
    enabled: editing,
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchOnReconnect: 'always',
    refetchInterval: editing ? 30_000 : false,
  })
  const begin = useMutation({
    mutationFn: () => client.fetchQuery({ queryKey, queryFn, staleTime: 0 }),
    onSuccess: (snapshot) => {
      setBaseline(snapshot)
      setV(snapshot.value ?? emptyHealth())
      setServerConflict(false)
      setConfirmReload(false)
      setEditing(true)
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  const dirty =
    editing &&
    Boolean(baseline) &&
    JSON.stringify(v) !== JSON.stringify(baseline!.value ?? emptyHealth())
  const conflict =
    editing &&
    (serverConflict ||
      Boolean(baseline && latest.data && baseline.revision !== latest.data.revision))
  const readBlocked =
    !online ||
    !baseline ||
    !latest.data ||
    latest.isError ||
    latest.isPaused ||
    latest.isFetching ||
    begin.isPending ||
    begin.isPaused
  const cancel = () => {
    setV(latest.data?.value ?? student.health ?? emptyHealth())
    setBaseline(null)
    setServerConflict(false)
    setEditing(false)
  }
  const save = useMutation({
    mutationFn: () => {
      if (readBlocked || conflict)
        throw new Error('Refresh the saved health baseline before saving')
      return api<{ health: Health; healthRevision: string }>(`/students/${student.id}/health`, {
        method: 'PUT',
        body: { ...v, expectedRevision: baseline!.revision },
      })
    },
    onSuccess: async (data) => {
      toast.success('تم الحفظ')
      client.setQueryData<HealthSnapshot>(queryKey, {
        revision: data.healthRevision,
        value: data.health,
      })
      setEditing(false)
      setBaseline(null)
      await client.invalidateQueries({ queryKey })
      await refresh()
    },
    onError: (err) => {
      if (err instanceof ApiError && err.status === 409) {
        setServerConflict(true)
        void latest.refetch()
      }
      toast.error(errorMessage(err))
    },
  })
  const health = latest.data ? latest.data.value : student.health
  const hasAllergy = Boolean(health?.allergies)

  return (
    <Card>
      <div className="mb-4 flex items-center justify-between">
        <h2 className="flex items-center gap-2 font-bold">
          <HeartPulse className="size-5 text-danger-fg" aria-hidden />
          الحالة الصحية
        </h2>
        {manage && !editing ? (
          <Button
            variant="outline"
            size="sm"
            loading={begin.isPending && !begin.isPaused}
            disabled={!online || begin.isPaused}
            onClick={() => begin.mutate()}
          >
            تعديل
          </Button>
        ) : null}
      </div>
      {!online || begin.isPaused ? (
        <Alert tone="warning" className="mb-4">
          أنت غير متصل بالإنترنت. لا يمكن تحميل القيم الحالية أو حفظ المسودة حتى يعود الاتصال؛
          سيستأنف التحميل المعلّق عند عودته.
        </Alert>
      ) : null}
      {begin.isError ? (
        <Alert tone="danger" className="mb-4">
          {errorMessage(begin.error)}. أعد فتح التعديل لتحميل القيم الحالية.
        </Alert>
      ) : null}
      {hasAllergy && !editing ? (
        <Alert tone="danger" className="mb-4">
          حساسية: {health!.allergies}
        </Alert>
      ) : null}
      {editing ? (
        <div className="flex flex-col gap-4">
          {conflict ? (
            <Alert tone="warning">
              تغيرت البيانات الصحية في جلسة أخرى. مسودتك محفوظة؛ ألغِ التعديل أو حمّل القيم الحالية
              قبل الحفظ.
              <Button
                variant="outline"
                size="sm"
                className="mt-2"
                loading={begin.isPending && !begin.isPaused}
                disabled={!online || begin.isPaused || save.isPending}
                onClick={() => (dirty ? setConfirmReload(true) : begin.mutate())}
              >
                تحميل القيم الحالية
              </Button>
            </Alert>
          ) : null}
          {latest.isError || latest.isPaused || !online ? (
            <Alert tone="danger">
              {!online || latest.isPaused
                ? 'الإنترنت غير متاح للتحقق من البيانات الحالية؛ مسودتك محفوظة ولا يمكن الحفظ حتى يعود الاتصال وتنجح القراءة.'
                : 'تعذر التحقق من البيانات الحالية؛ مسودتك محفوظة ولا يمكن الحفظ حتى تنجح القراءة.'}
              <Button
                variant="outline"
                size="sm"
                className="mt-2"
                loading={latest.isFetching && !latest.isPaused}
                disabled={!online || save.isPending}
                onClick={() => void latest.refetch()}
              >
                إعادة المحاولة
              </Button>
            </Alert>
          ) : null}
          <Field label="الأمراض">
            {(props) => (
              <Textarea
                {...props}
                value={v.diseases}
                disabled={save.isPending}
                onChange={(e) => setV({ ...v, diseases: e.target.value })}
              />
            )}
          </Field>
          <Field label="الحساسية">
            {(props) => (
              <Textarea
                {...props}
                value={v.allergies}
                disabled={save.isPending}
                onChange={(e) => setV({ ...v, allergies: e.target.value })}
              />
            )}
          </Field>
          <Field label="ملاحظات">
            {(props) => (
              <Textarea
                {...props}
                value={v.notes}
                disabled={save.isPending}
                onChange={(e) => setV({ ...v, notes: e.target.value })}
              />
            )}
          </Field>
          <div className="flex gap-2">
            <Button
              loading={save.isPending}
              disabled={!dirty || readBlocked || conflict}
              onClick={() => save.mutate()}
            >
              حفظ
            </Button>
            <Button variant="outline" disabled={save.isPending} onClick={cancel}>
              إلغاء
            </Button>
            <Button
              variant="ghost"
              loading={latest.isFetching && !latest.isPaused}
              disabled={!online || save.isPending}
              onClick={() => void latest.refetch()}
            >
              التحقق من التغييرات
            </Button>
          </div>
        </div>
      ) : health ? (
        <dl className="grid gap-4 sm:grid-cols-3">
          {(
            [
              ['الأمراض', health.diseases],
              ['الحساسية', health.allergies],
              ['ملاحظات', health.notes],
            ] as const
          ).map(([label, value]) => (
            <div key={label}>
              <dt className="text-xs text-muted">{label}</dt>
              <dd className="whitespace-pre-line">{value || 'لا يوجد'}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="text-sm text-muted">لم تُسجَّل بيانات صحية.</p>
      )}
      <p className="mt-4 text-xs text-muted">
        تُحفظ هذه البيانات مشفرة، وتظهر للإدارة ولمعلمة الفصل فقط.
      </p>
      <ConfirmDialog
        open={confirmReload}
        onOpenChange={setConfirmReload}
        title="استبدال المسودة بالقيم الحالية؟"
        description={
          !online || begin.isPaused
            ? 'الإنترنت غير متاح. تبقى مسودتك محفوظة؛ أعد المحاولة بعد عودة الاتصال.'
            : 'سيُحذف ما كتبته في هذه المسودة وتُحمّل آخر بيانات محفوظة.'
        }
        confirmLabel="تحميل القيم الحالية"
        loading={begin.isPending && !begin.isPaused}
        onConfirm={() => {
          if (online && !begin.isPending) begin.mutate()
        }}
      />
      <DraftGuard
        dirty={dirty}
        save={() => save.mutateAsync()}
        discard={cancel}
        canSave={!readBlocked && !conflict && !save.isPending}
      />
    </Card>
  )
}
