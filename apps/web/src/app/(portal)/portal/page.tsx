'use client'

import { Card, EmptyState, PageHeader } from '@fk/ui'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CalendarDays, ChevronLeft, ExternalLink, User } from 'lucide-react'
import Link from 'next/link'
import { useEffect } from 'react'
import { ProtectedImage } from '@/components/file-upload'
import { QueryState } from '@/components/query-state'
import { api } from '@/lib/api'
import { age, formatDateTime } from '@/lib/format'
import { PORTAL_CHILD_FEATURES, portalActorKey, type PortalChild } from '@/lib/portal-rights'
import { useMe } from '@/lib/session'
type Meeting = {
  id: string
  title: string
  startsAt: string
  meetingUrl: string | null
  notes: string
  branchName: string | null
}

export default function PortalHome() {
  const actor = portalActorKey(useMe())
  const client = useQueryClient()
  const children = useQuery({
    queryKey: ['portal-children', actor],
    queryFn: ({ signal }) => api<{ items: PortalChild[] }>('/portal/children', { signal }),
    staleTime: 0,
    refetchInterval: 5000,
    refetchOnWindowFocus: 'always',
    refetchOnReconnect: 'always',
  })
  const currentChildren = children.isError || children.isPaused ? undefined : children.data?.items
  const meetingScope =
    currentChildren
      ?.filter((child) => child.capabilities.meetings)
      .map((child) => child.id)
      .sort()
      .join(',') ?? ''
  useEffect(() => {
    if (children.isPending) return
    let active = true
    const predicate = (query: { queryKey: readonly unknown[]; state: { data?: unknown } }) => {
      const [kind, queryActor, childId] = query.queryKey
      if (queryActor !== actor) return false
      if (kind === 'portal-meetings') return childId !== meetingScope || !meetingScope
      const currentChild = currentChildren?.find((child) => child.id === childId)
      if (kind === 'portal-child') {
        const cached = query.state.data as PortalChild | undefined
        return (
          !currentChild ||
          (cached != null &&
            (['education', 'attendance', 'meetings', 'pickup'] as const).some(
              (right) => cached.capabilities[right] !== currentChild.capabilities[right],
            ))
        )
      }
      for (const [capability, keys] of Object.entries(PORTAL_CHILD_FEATURES)) {
        if ((keys as readonly unknown[]).includes(kind))
          return (
            !currentChild || !currentChild.capabilities[capability as 'education' | 'attendance']
          )
      }
      return false
    }
    void client.cancelQueries({ predicate }).then(() => {
      if (active) client.removeQueries({ predicate })
    })
    return () => {
      active = false
    }
  }, [actor, children.isPending, client, currentChildren, meetingScope])
  return (
    <>
      <PageHeader title="أطفالي" description="متابعة أطفالك في الحضانة." />
      <QueryState query={children}>
        {(data) =>
          data.items.length === 0 ? (
            <EmptyState
              title="لا يوجد أطفال مرتبطون بحسابك"
              description="تواصل مع إدارة الحضانة إن كان هذا غير صحيح."
            />
          ) : (
            <ul className="grid gap-3 sm:grid-cols-2">
              {data.items.map((child) => (
                <li key={child.id}>
                  <Link href={`/portal/children/${child.id}`}>
                    <Card className="flex items-center gap-4 transition-colors hover:border-primary">
                      {(child.capabilities.education || child.capabilities.pickup) &&
                      child.photoFileId ? (
                        <ProtectedImage
                          fileId={child.photoFileId}
                          alt=""
                          className="size-16 shrink-0 rounded-2xl bg-fg/5 object-cover"
                        />
                      ) : (
                        <div className="grid size-16 shrink-0 place-items-center rounded-2xl bg-pastel-blue text-brand-navy">
                          <User className="size-8" aria-hidden />
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-lg font-bold">{child.name}</p>
                        <p className="text-sm text-muted">
                          {[
                            child.capabilities.education && child.dob ? age(child.dob) : null,
                            child.className ?? 'بدون فصل',
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      </div>
                      <ChevronLeft className="size-5 text-muted" aria-hidden />
                    </Card>
                  </Link>
                </li>
              ))}
            </ul>
          )
        }
      </QueryState>
      {meetingScope ? <Meetings key={meetingScope} actor={actor} scope={meetingScope} /> : null}
    </>
  )
}

function Meetings({ actor, scope }: { actor: string; scope: string }) {
  const meetings = useQuery({
    queryKey: ['portal-meetings', actor, scope],
    queryFn: ({ signal }) => api<{ items: Meeting[] }>('/portal/meetings', { signal }),
    staleTime: 0,
    refetchInterval: 5000,
    refetchOnWindowFocus: 'always',
    refetchOnReconnect: 'always',
  })
  return (
    <>
      <h2 className="mt-8 mb-3 flex items-center gap-2 text-lg font-bold">
        <CalendarDays className="size-5" aria-hidden />
        الاجتماعات القادمة
      </h2>
      <QueryState query={meetings}>
        {(data) =>
          data.items.length === 0 ? (
            <p className="text-sm text-muted">لا توجد اجتماعات قادمة.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {data.items.map((meeting) => (
                <li key={meeting.id}>
                  <Card className="p-4 sm:p-4">
                    <p className="font-medium">{meeting.title}</p>
                    <p className="text-sm text-muted">
                      {formatDateTime(meeting.startsAt)} · {meeting.branchName}
                    </p>
                    {meeting.notes ? <p className="mt-1 text-sm">{meeting.notes}</p> : null}
                    {meeting.meetingUrl ? (
                      <a
                        href={meeting.meetingUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-2 inline-flex min-h-9 items-center gap-1 text-sm text-link hover:underline"
                      >
                        <ExternalLink className="size-4" aria-hidden />
                        الانضمام
                      </a>
                    ) : null}
                  </Card>
                </li>
              ))}
            </ul>
          )
        }
      </QueryState>
    </>
  )
}
