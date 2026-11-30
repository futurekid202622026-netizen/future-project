'use client'

import { Button } from '@fk/ui'
import { CircleUser, LogOut } from 'lucide-react'
import Link from 'next/link'
import type { ReactNode } from 'react'
import { AreaGuard } from '@/components/guard'
import { useMe, useSession } from '@/lib/session'
import { NotificationBell } from '@/components/notification-center'

function PortalHeader() {
  const me = useMe()
  const { signOut } = useSession()
  return (
    <header className="sticky top-0 z-30 border-b border-border bg-bg/90 backdrop-blur">
      <div className="mx-auto flex max-w-4xl items-center justify-between gap-3 px-4 py-2">
        <Link
          href="/portal"
          aria-label="بوابة أولياء الأمور"
          className="flex min-w-0 items-center gap-2"
        >
          <span className="grid size-9 place-items-center rounded-lg bg-primary font-bold text-primary-fg">
            F
          </span>
          <span className="hidden font-bold min-[400px]:inline">بوابة أولياء الأمور</span>
        </Link>
        <div className="flex items-center gap-1">
          <Link href="/portal/timetable" className="inline-flex min-h-11 items-center px-2 text-sm">
            الحصص
          </Link>
          <NotificationBell />
          <Link
            href="/portal/account"
            aria-label="حسابي"
            className="inline-flex min-h-11 items-center gap-2 rounded-(--radius-control) px-2 text-sm hover:bg-fg/5"
          >
            <CircleUser className="size-5" aria-hidden />
            <span className="hidden sm:inline">{me.name}</span>
          </Link>
          <Button
            variant="ghost"
            size="icon"
            aria-label="تسجيل الخروج"
            onClick={() => void signOut()}
          >
            <LogOut className="size-5" aria-hidden />
          </Button>
        </div>
      </div>
    </header>
  )
}

export default function PortalLayout({ children }: { children: ReactNode }) {
  return (
    <AreaGuard area="parent">
      <PortalHeader />
      <main id="main" className="mx-auto w-full max-w-4xl px-4 py-6">
        {children}
      </main>
    </AreaGuard>
  )
}
