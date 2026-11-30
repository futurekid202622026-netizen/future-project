'use client'

import type { Enquiry } from '@fk/shared'
import { Alert, Badge, Button, Card, EmptyState, Field, PageHeader, Select } from '@fk/ui'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { errorMessage } from '@/lib/errors'
import { formatDateTime } from '@/lib/format'
import { usePagedList } from '@/lib/hooks'
import { useMe } from '@/lib/session'

const KINDS = { contact: 'استفسار', visit: 'طلب زيارة', newsletter: 'اشتراك بالأخبار' }
const STATUSES = { new: 'جديد', contacted: 'تم التواصل', closed: 'مغلق' }
export default function EnquiriesPage() {
  const me = useMe()
  if (me.role !== 'super_admin') return <Alert tone="danger">ليست لديك صلاحية لعرض الطلبات.</Alert>
  return <EnquiriesList />
}
function EnquiriesList() {
  const requestId = useSearchParams().get('requestId')
  const router = useRouter()
  const client = useQueryClient()
  const [kind, setKind] = useState('')
  const [status, setStatus] = useState('')
  const query = usePagedList<Enquiry>(['enquiries'], '/cms/enquiries', {
    kind: requestId ? undefined : kind,
    status: requestId ? undefined : status,
    id: requestId,
  })
  const update = useMutation({
    mutationFn: ({ id, status }: { id: string; status: Enquiry['status'] }) =>
      api(`/cms/enquiries/${id}`, { method: 'PATCH', body: { status } }),
    onSuccess: async () => {
      toast.success('تم تحديث حالة الطلب')
      await client.invalidateQueries({ queryKey: ['enquiries'] })
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  return (
    <>
      <PageHeader
        title="طلبات الموقع"
        description="طلبات الزيارة والاستفسارات والاشتراك بالأخبار، محفوظة مع موافقة صاحب الطلب."
      />
      {requestId ? (
        <div className="mb-6">
          <Button
            variant="outline"
            onClick={() => {
              setKind('')
              setStatus('')
              router.replace('/app/enquiries')
            }}
          >
            عرض كل الطلبات
          </Button>
        </div>
      ) : (
        <div className="mb-6 grid max-w-xl gap-3 sm:grid-cols-2">
          <Field label="نوع الطلب">
            {(props) => (
              <Select {...props} value={kind} onChange={(event) => setKind(event.target.value)}>
                <option value="">كل الأنواع</option>
                {Object.entries(KINDS).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="الحالة">
            {(props) => (
              <Select {...props} value={status} onChange={(event) => setStatus(event.target.value)}>
                <option value="">كل الحالات</option>
                {Object.entries(STATUSES).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>
      )}
      {query.isPending ? (
        <p role="status">جارٍ تحميل الطلبات…</p>
      ) : query.isError ? (
        <Alert tone="danger">
          {errorMessage(query.error)}
          <Button variant="outline" className="ms-3" onClick={() => void query.refetch()}>
            إعادة المحاولة
          </Button>
        </Alert>
      ) : !query.items.length ? (
        <EmptyState
          title="لا توجد طلبات"
          description="ستظهر الطلبات الجديدة هنا. يمكنك تغيير الفلاتر لعرض طلبات أخرى."
        />
      ) : (
        <ul className="grid gap-4 lg:grid-cols-2">
          {query.items.map((item) => (
            <li key={item.id}>
              <Card className="h-full">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-bold">{item.name ?? item.email}</h2>
                  <Badge
                    tone={
                      item.status === 'new'
                        ? 'warning'
                        : item.status === 'closed'
                          ? 'neutral'
                          : 'success'
                    }
                  >
                    {STATUSES[item.status]}
                  </Badge>
                </div>
                <p className="mt-1 text-xs text-muted">
                  {KINDS[item.kind]} · {item.locale.toUpperCase()} ·{' '}
                  {formatDateTime(item.createdAt)}
                </p>
                <dl className="mt-4 space-y-2 text-sm">
                  {item.phone ? (
                    <div>
                      <dt className="text-muted">الهاتف</dt>
                      <dd>
                        <a
                          href={`tel:${item.phone}`}
                          dir="ltr"
                          className="inline-flex min-h-9 items-center text-link underline"
                        >
                          {item.phone}
                        </a>
                      </dd>
                    </div>
                  ) : null}
                  {item.email ? (
                    <div>
                      <dt className="text-muted">البريد</dt>
                      <dd>
                        <a href={`mailto:${item.email}`} className="break-all text-link underline">
                          {item.email}
                        </a>
                      </dd>
                    </div>
                  ) : null}
                  {item.message ? (
                    <div>
                      <dt className="text-muted">الرسالة</dt>
                      <dd className="whitespace-pre-wrap break-words leading-7">{item.message}</dd>
                    </div>
                  ) : null}
                </dl>
                <p className="mt-4 text-xs text-muted">
                  الموافقة: {formatDateTime(item.consentAt)}
                </p>
                <div className="mt-4">
                  <Field label="تحديث الحالة">
                    {(props) => (
                      <Select
                        {...props}
                        value={item.status}
                        disabled={update.isPending}
                        onChange={(event) =>
                          update.mutate({
                            id: item.id,
                            status: event.target.value as Enquiry['status'],
                          })
                        }
                      >
                        {Object.entries(STATUSES).map(([key, label]) => (
                          <option key={key} value={key}>
                            {label}
                          </option>
                        ))}
                      </Select>
                    )}
                  </Field>
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
      {query.hasNextPage ? (
        <Button
          variant="outline"
          className="mt-5"
          loading={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
        >
          عرض المزيد
        </Button>
      ) : null}
    </>
  )
}
