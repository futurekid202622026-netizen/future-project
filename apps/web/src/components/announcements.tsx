'use client'
import {
  announcementDraftSchema,
  announcementFeedSchema,
  announcementSchema,
  type Announcement,
  type AnnouncementDraft,
} from '@fk/shared'
import {
  Alert,
  Badge,
  Button,
  Card,
  ConfirmDialog,
  Dialog,
  Field,
  Input,
  PageHeader,
  Select,
  Textarea,
} from '@fk/ui'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { useBranch } from '@/lib/branch'
import { errorMessage } from '@/lib/errors'
import { formatDateTime } from '@/lib/format'
import { useMe } from '@/lib/session'
import { QueryState } from './query-state'

const audiences = { parents: 'أولياء الأمور', staff: 'الموظفون', both: 'أولياء الأمور والموظفون' }
const scopes = { branch: 'الفرع', class: 'الفصل', group: 'مجموعة خدمة' }
const statuses = { draft: 'مسودة', published: 'منشور', withdrawn: 'مسحوب' }
function Preview({ item }: { item: Announcement }) {
  return (
    <div className="grid gap-3 break-words" data-announcement-preview>
      <Badge>{statuses[item.status]}</Badge>
      <h2 className="text-xl font-bold">{item.title}</h2>
      <p className="text-sm text-muted">
        {item.branchName} · {scopes[item.targetKind]}: {item.targetName}
      </p>
      <p className="font-semibold">المستلمون: {audiences[item.audience]}</p>
      <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{item.body}</p>
      {item.publishedAt ? (
        <p className="text-sm text-muted">نُشر: {formatDateTime(item.publishedAt)}</p>
      ) : null}
      {!item.targetAvailable ? (
        <Alert tone="danger">هذا النطاق لم يعد نشطًا؛ لا يمكن نشر المسودة قبل تعديله.</Alert>
      ) : null}
    </div>
  )
}
export function Announcements() {
  const { branchId } = useBranch()
  return <AnnouncementsForBranch key={branchId ?? 'all'} />
}
function AnnouncementsForBranch() {
  const me = useMe(),
    { branchId, defaultBranchId } = useBranch(),
    client = useQueryClient()
  const [status, setStatus] = useState(''),
    [cursors, setCursors] = useState<(string | null)[]>([null])
  const [editor, setEditor] = useState<Announcement | 'new' | null>(null),
    [review, setReview] = useState<string | null>(null),
    [withdraw, setWithdraw] = useState<Announcement | null>(null)
  const query = useQuery({
    queryKey: ['announcements', me.id, branchId, status, cursors.at(-1)],
    queryFn: async ({ signal }) =>
      announcementFeedSchema.parse(
        await api('/announcements', {
          signal,
          query: { branchId, status: status || undefined, cursor: cursors.at(-1) },
        }),
      ),
    enabled: me.role === 'super_admin',
    refetchInterval: 5000,
    gcTime: 0,
    retry: false,
  })
  const detail = useQuery({
    queryKey: ['announcement-review', me.id, review],
    queryFn: async ({ signal }) =>
      announcementSchema.parse(await api(`/announcements/${review}`, { signal })),
    enabled: !!review && me.role === 'super_admin',
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: 'always',
    refetchInterval: 5000,
  })
  const change = useMutation({
    mutationFn: ({ item, action }: { item: Announcement; action: 'publish' | 'withdraw' }) =>
      api(`/announcements/${item.id}/${action}`, {
        method: 'POST',
        body: { expectedRevision: item.revision },
      }),
    onSuccess: () => {
      setReview(null)
      setWithdraw(null)
      void client.invalidateQueries({ queryKey: ['announcements'] })
      void client.invalidateQueries({ queryKey: ['notification-inbox'] })
      toast.success('تم تحديث الإعلان')
    },
    onError: (err) => {
      toast.error(errorMessage(err))
      void client.invalidateQueries({ queryKey: ['announcement-review'] })
    },
  })
  if (me.role !== 'super_admin')
    return <Alert tone="danger">إدارة الإعلانات متاحة لمدير النظام.</Alert>
  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader
        title="الإعلانات"
        description="اكتب مسودة، راجع النص والمستلمين، ثم انشر. يصل التنبيه داخل المنصة للمستلمين المخولين حاليًا."
        actions={<Button onClick={() => setEditor('new')}>إعلان جديد</Button>}
      />
      <div className="mb-4 max-w-xs">
        <Field label="حالة الإعلان">
          {(p) => (
            <Select
              {...p}
              value={status}
              onChange={(e) => {
                setStatus(e.target.value)
                setCursors([null])
              }}
            >
              <option value="">كل الحالات</option>
              {Object.entries(statuses).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>
      <QueryState query={query}>
        {(data) => (
          <>
            {!data.items.length ? (
              <Card>
                <p className="text-muted">لا توجد إعلانات هنا. ابدأ بإعلان جديد واحفظه كمسودة.</p>
              </Card>
            ) : null}
            <div className="grid gap-3 sm:grid-cols-2">
              {data.items.map((item) => (
                <Card key={item.id} data-announcement={item.id} className="min-w-0">
                  <Badge>{statuses[item.status]}</Badge>
                  <h2 className="mt-2 break-words font-bold">{item.title}</h2>
                  <p className="mt-1 text-sm text-muted">
                    {item.branchName} · {item.targetName}
                  </p>
                  <p className="mt-1 text-sm">{audiences[item.audience]}</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button size="sm" variant="outline" onClick={() => setReview(item.id)}>
                      {item.status === 'draft' ? 'مراجعة ونشر' : 'عرض الإعلان'}
                    </Button>
                    {item.status === 'draft' ? (
                      <Button size="sm" variant="outline" onClick={() => setEditor(item)}>
                        تعديل المسودة
                      </Button>
                    ) : null}
                    {item.status === 'published' ? (
                      <Button size="sm" variant="ghost" onClick={() => setWithdraw(item)}>
                        سحب الإعلان
                      </Button>
                    ) : null}
                  </div>
                </Card>
              ))}
            </div>
            <div className="mt-4 flex justify-between">
              <Button
                variant="outline"
                disabled={cursors.length === 1}
                onClick={() => setCursors((s) => s.slice(0, -1))}
              >
                السابق
              </Button>
              <Button
                variant="outline"
                disabled={!data.nextCursor}
                onClick={() => setCursors((s) => [...s, data.nextCursor])}
              >
                التالي
              </Button>
            </div>
          </>
        )}
      </QueryState>
      {editor ? (
        <AnnouncementEditor
          key={editor === 'new' ? 'new' : editor.id}
          item={editor === 'new' ? null : editor}
          defaultBranchId={defaultBranchId}
          onClose={() => setEditor(null)}
          onSaved={(id) => {
            setEditor(null)
            setReview(id)
            void client.invalidateQueries({ queryKey: ['announcements'] })
          }}
        />
      ) : null}
      <Dialog
        open={!!review}
        onOpenChange={(open) => {
          if (!open && !change.isPending) setReview(null)
        }}
        title="مراجعة الإعلان"
        description="النشر يعتمد النسخة المحفوظة المعروضة هنا. الإعلان المنشور لا يُعدّل؛ يمكنك سحبه وإنشاء إعلان جديد."
      >
        <QueryState query={detail}>
          {(item) => (
            <>
              <Preview item={item} />
              {item.status === 'draft' ? (
                <Button
                  className="mt-5"
                  disabled={!item.targetAvailable}
                  loading={change.isPending}
                  onClick={() => change.mutate({ item, action: 'publish' })}
                >
                  نشر الإعلان الآن
                </Button>
              ) : null}
            </>
          )}
        </QueryState>
      </Dialog>
      <ConfirmDialog
        open={!!withdraw}
        onOpenChange={(open) => {
          if (!open && !change.isPending) setWithdraw(null)
        }}
        title="سحب الإعلان؟"
        description="سيختفي الإعلان من إشعارات المستلمين ومن صفحة قراءته. يظل محفوظًا في سجل الإدارة."
        confirmLabel="سحب الإعلان"
        danger
        loading={change.isPending}
        onConfirm={() => {
          if (withdraw) change.mutate({ item: withdraw, action: 'withdraw' })
        }}
      />
    </div>
  )
}
function AnnouncementEditor({
  item,
  defaultBranchId,
  onClose,
  onSaved,
}: {
  item: Announcement | null
  defaultBranchId: string | null
  onClose: () => void
  onSaved: (id: string) => void
}) {
  const { branches } = useBranch()
  const [draft, setDraft] = useState<AnnouncementDraft>(() =>
    item
      ? {
          branchId: item.branchId,
          targetKind: item.targetKind,
          classId: item.classId,
          groupId: item.groupId,
          audience: item.audience,
          title: item.title,
          body: item.body,
        }
      : {
          branchId: defaultBranchId ?? '',
          targetKind: 'branch',
          classId: null,
          groupId: null,
          audience: 'parents',
          title: '',
          body: '',
        },
  )
  const targets = useQuery({
    queryKey: ['announcement-targets', draft.branchId, draft.targetKind],
    queryFn: ({ signal }) =>
      api<{ items: { id: string; name: string }[] }>('/announcements/targets', {
        signal,
        query: { branchId: draft.branchId, kind: draft.targetKind },
      }),
    enabled: !!draft.branchId && draft.targetKind !== 'branch',
    gcTime: 0,
    retry: false,
  })
  const save = useMutation({
    mutationFn: async () => {
      const parsed = announcementDraftSchema.safeParse(draft)
      if (!parsed.success) throw new Error('اكتب العنوان والنص، واختر الفرع والنطاق المطلوبين')
      return announcementSchema.parse(
        await api(item ? `/announcements/${item.id}` : '/announcements', {
          method: item ? 'PUT' : 'POST',
          body: item ? { ...parsed.data, expectedRevision: item.revision } : parsed.data,
        }),
      )
    },
    onSuccess: (result) => {
      toast.success('تم حفظ المسودة؛ راجعها قبل النشر')
      onSaved(result.id)
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !save.isPending) onClose()
      }}
      title={item ? 'تعديل المسودة' : 'إعلان جديد'}
      description="حفظ المسودة لا يرسل أي إشعار."
    >
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          save.mutate()
        }}
      >
        <Field label="عنوان الإعلان" required>
          {(p) => (
            <Input
              {...p}
              required
              maxLength={200}
              value={draft.title}
              onChange={(e) => setDraft({ ...draft, title: e.target.value })}
            />
          )}
        </Field>
        <Field label="نص الإعلان" required>
          {(p) => (
            <Textarea
              {...p}
              required
              rows={5}
              maxLength={5000}
              value={draft.body}
              onChange={(e) => setDraft({ ...draft, body: e.target.value })}
            />
          )}
        </Field>
        <Field label="فرع الإعلان" required>
          {(p) => (
            <Select
              {...p}
              required
              value={draft.branchId}
              onChange={(e) =>
                setDraft({ ...draft, branchId: e.target.value, classId: null, groupId: null })
              }
            >
              <option value="">اختر الفرع</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="نطاق الإعلان">
          {(p) => (
            <Select
              {...p}
              value={draft.targetKind}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  targetKind: e.target.value as AnnouncementDraft['targetKind'],
                  classId: null,
                  groupId: null,
                })
              }
            >
              {Object.entries(scopes).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </Select>
          )}
        </Field>
        {draft.targetKind !== 'branch' ? (
          <QueryState query={targets}>
            {(data) => (
              <Field
                label={draft.targetKind === 'class' ? 'الفصل المستهدف' : 'المجموعة المستهدفة'}
                required
              >
                {(p) => (
                  <Select
                    {...p}
                    required
                    value={(draft.targetKind === 'class' ? draft.classId : draft.groupId) ?? ''}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        ...(draft.targetKind === 'class'
                          ? { classId: e.target.value || null }
                          : { groupId: e.target.value || null }),
                      })
                    }
                  >
                    <option value="">اختر من النطاقات المتاحة</option>
                    {data.items.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            )}
          </QueryState>
        ) : null}
        <Field label="المستلمون">
          {(p) => (
            <Select
              {...p}
              value={draft.audience}
              onChange={(e) =>
                setDraft({ ...draft, audience: e.target.value as AnnouncementDraft['audience'] })
              }
            >
              {Object.entries(audiences).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <p className="text-xs text-muted">
          يشمل فقط العلاقات والتكليفات السارية. الموظفون وأولياء الأمور خارج النطاق لا يستلمون
          الإعلان.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" loading={save.isPending}>
            حفظ المسودة ومراجعتها
          </Button>
          <Button type="button" variant="outline" disabled={save.isPending} onClick={onClose}>
            إلغاء
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
