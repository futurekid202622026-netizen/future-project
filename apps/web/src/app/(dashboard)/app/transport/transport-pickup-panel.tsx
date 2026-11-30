'use client'

import type {
  TransportPickupChild,
  TransportPickupRecipient,
  TransportPickupRoute,
} from '@fk/shared'
import { Button, Card, Dialog, EmptyState, PageHeader } from '@fk/ui'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { QueryState } from '@/components/query-state'
import { api } from '@/lib/api'
import { useBranch } from '@/lib/branch'
import { RELATION_LABELS } from '@/lib/format'
import { useMe } from '@/lib/session'

const root = '/transport/pickup-routes'
const recipientLabels = {
  guardian: 'ولي أمر',
  delegation: 'تفويض معتمد',
  authorization: 'تصريح استلام',
}

export function TransportPickupPanel() {
  const me = useMe()
  const { branchId } = useBranch()
  const [routeId, setRouteId] = useState<string | null>(null)
  const routes = useQuery({
    queryKey: ['transport-pickup-routes', me.id],
    queryFn: ({ signal }) => api<{ items: TransportPickupRoute[] }>(root, { signal }),
    staleTime: 0,
    gcTime: 0,
  })

  return (
    <section>
      <PageHeader title="خطوط الاستلام المكلّف بها" />
      <QueryState query={routes}>
        {({ items }) => {
          const visible = items.filter((route) => !branchId || route.branchId === branchId)
          const selected = visible.find((route) => route.id === routeId)
          return visible.length ? (
            <>
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {visible.map((route) => (
                  <Card key={route.id} className="flex flex-col items-start gap-3">
                    <h2 className="font-bold">{route.name}</h2>
                    {route.busName ? <p className="text-sm text-muted">{route.busName}</p> : null}
                    <Button variant="outline" onClick={() => setRouteId(route.id)}>
                      أطفال الخط
                    </Button>
                  </Card>
                ))}
              </div>
              {selected ? (
                <RoutePickupDialog
                  key={selected.id}
                  route={selected}
                  onClose={() => setRouteId(null)}
                />
              ) : null}
            </>
          ) : (
            <EmptyState title="لا توجد خطوط استلام مكلّف بها" />
          )
        }}
      </QueryState>
    </section>
  )
}

function RoutePickupDialog({
  route,
  onClose,
}: {
  route: TransportPickupRoute
  onClose: () => void
}) {
  const me = useMe()
  const [childId, setChildId] = useState<string | null>(null)
  const path = `${root}/${route.id}/children`
  const children = useQuery({
    queryKey: ['transport-pickup-children', me.id, route.id],
    queryFn: ({ signal }) => api<{ items: TransportPickupChild[] }>(path, { signal }),
    staleTime: 0,
    gcTime: 0,
    refetchInterval: 15_000,
  })

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()} title={`أطفال خط ${route.name}`}>
      <QueryState query={children}>
        {({ items }) =>
          items.length ? (
            <ul className="space-y-3">
              {items.map((child) => (
                <li key={child.id} className="rounded-(--radius-control) border border-border p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium">{child.name}</span>
                    <Button
                      variant="outline"
                      size="sm"
                      aria-expanded={childId === child.id}
                      onClick={() => setChildId(childId === child.id ? null : child.id)}
                    >
                      {childId === child.id ? 'إخفاء المستلمين' : 'عرض المستلمين'}
                    </Button>
                  </div>
                  {childId === child.id ? (
                    <PickupRecipients path={`${path}/${child.id}/recipients`} />
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title="لا يوجد أطفال على الخط" />
          )
        }
      </QueryState>
    </Dialog>
  )
}

function PickupRecipients({ path }: { path: string }) {
  const me = useMe()
  const recipients = useQuery({
    queryKey: ['transport-pickup-recipients', me.id, path],
    queryFn: ({ signal }) => api<{ items: TransportPickupRecipient[] }>(path, { signal }),
    staleTime: 0,
    gcTime: 0,
    refetchInterval: 15_000,
  })
  return (
    <QueryState query={recipients}>
      {({ items }) =>
        items.length ? (
          <div className="mt-3 space-y-2">
            <p className="text-sm text-muted">طابق اسم المستلم مع هويته الرسمية وقت الاستلام.</p>
            <ul className="space-y-2">
              {items.map((person, index) => (
                <li key={`${person.name}-${person.kind}-${index}`}>
                  <span className="font-medium">{person.name}</span>{' '}
                  <span className="text-sm text-muted">
                    {[
                      recipientLabels[person.kind],
                      RELATION_LABELS[person.relation] ?? person.relation,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="mt-3 text-sm text-muted">لا يوجد مستلم مصرح له حاليًا.</p>
        )
      }
    </QueryState>
  )
}
