'use client'

import {
  canLearnerOperation,
  canScopedLearnerOperation,
  canOperation,
  type Permission,
} from '@fk/shared'
import { Button, cn, Dialog, Select } from '@fk/ui'
import {
  BookOpen,
  Megaphone,
  Building2,
  Bus,
  CalendarCheck,
  CalendarDays,
  ChartColumn,
  GraduationCap,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  School,
  UserCog,
  Users,
  Wallet,
  Banknote,
  CircleUser,
  ShieldCheck,
  type LucideIcon,
} from 'lucide-react'
import Image from 'next/image'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useState, type ReactNode } from 'react'
import { useBranch } from '@/lib/branch'
import { ROLE_LABELS } from '@/lib/format'
import { can, useMe, useSession, type Me } from '@/lib/session'
import { canReadServices } from '@/lib/service-scopes'
import { ThemeToggle } from './theme-toggle'
import { NotificationBell } from './notification-center'

type NavItem = {
  href: string
  label: string
  icon: LucideIcon
  show: (me: Me) => boolean
}

const has = (permission: Permission) => (me: Me) => can(me, permission)

export const NAV: NavItem[] = [
  { href: '/app', label: 'الرئيسية', icon: LayoutDashboard, show: () => true },
  { href: '/app/students', label: 'الطلاب', icon: GraduationCap, show: has('students') },
  {
    href: '/app/learners',
    label: 'المتعلمون',
    icon: GraduationCap,
    show: (me) =>
      canLearnerOperation(me.role, me.permissions, 'read') ||
      canScopedLearnerOperation(me.role, me.permissions, 'read', me.scopeMode),
  },
  {
    href: '/app/attendance',
    label: 'الحضور',
    icon: CalendarCheck,
    show: (me) =>
      can(me, 'attendance') ||
      canOperation(me.role, me.permissions, 'attendance.scan') ||
      (me.scopeMode === 'branches' &&
        canOperation(me.role, me.permissions, 'attendance.staff.scan')),
  },
  { href: '/app/classes', label: 'الفصول', icon: School, show: has('classes') },
  { href: '/app/services', label: 'الخدمات والمجموعات', icon: BookOpen, show: canReadServices },
  {
    href: '/app/supervision',
    label: 'الإشراف',
    icon: ShieldCheck,
    show: (me) => canOperation(me.role, me.permissions, 'supervision.read'),
  },
  { href: '/app/lms', label: 'المنهج والدروس', icon: BookOpen, show: has('lms') },
  { href: '/app/finance', label: 'الحسابات', icon: Wallet, show: has('finance') },
  { href: '/app/payroll', label: 'المرتبات', icon: Banknote, show: has('payroll') },
  { href: '/app/users', label: 'المستخدمون', icon: Users, show: has('users') },
  {
    href: '/app/roles',
    label: 'الأدوار والصلاحيات',
    icon: ShieldCheck,
    show: (me) => me.role === 'super_admin' && me.permissions.includes('permissions'),
  },
  {
    href: '/app/branches',
    label: 'الفروع',
    icon: Building2,
    show: (me) => me.role === 'super_admin',
  },
  {
    href: '/app/timetable',
    label: 'جدول الحصص',
    icon: CalendarDays,
    show: (me) => canOperation(me.role, me.permissions, 'timetable.read'),
  },
  { href: '/app/meetings', label: 'الاجتماعات', icon: CalendarDays, show: has('meetings') },
  {
    href: '/app/transport',
    label: 'الحافلات',
    icon: Bus,
    show: (me) =>
      can(me, 'transport') || (me.role === 'custom_staff' && can(me, 'transport.pickup')),
  },
  { href: '/app/reports', label: 'التقارير', icon: ChartColumn, show: has('reports') },
  {
    href: '/app/audit',
    label: 'سجل العمليات',
    icon: History,
    show: (me) => me.role === 'super_admin' || me.role === 'branch_manager',
  },
  { href: '/app/account', label: 'حسابي', icon: UserCog, show: () => true },
  {
    href: '/app/announcements',
    label: 'الإعلانات',
    icon: Megaphone,
    show: (me) => me.role === 'super_admin',
  },
  {
    href: '/app/cms',
    label: 'إدارة الموقع',
    icon: BookOpen,
    show: (me) => me.role === 'super_admin',
  },
  {
    href: '/app/enquiries',
    label: 'طلبات الموقع',
    icon: Users,
    show: (me) => me.role === 'super_admin',
  },
]

const NAV_GROUPS = [
  { id: 'overview', label: 'نظرة عامة', hrefs: ['/app'] },
  {
    id: 'education',
    label: 'التعليم والتشغيل',
    hrefs: [
      '/app/students',
      '/app/learners',
      '/app/attendance',
      '/app/classes',
      '/app/services',
      '/app/supervision',
      '/app/lms',
      '/app/meetings',
      '/app/timetable',
      '/app/transport',
    ],
  },
  { id: 'finance', label: 'الحسابات والرواتب', hrefs: ['/app/finance', '/app/payroll'] },
  {
    id: 'management',
    label: 'الإدارة',
    hrefs: [
      '/app/reports',
      '/app/users',
      '/app/roles',
      '/app/branches',
      '/app/audit',
      '/app/cms',
      '/app/enquiries',
      '/app/announcements',
    ],
  },
  { id: 'account', label: 'الحساب الشخصي', hrefs: ['/app/account'] },
]

function isActive(pathname: string, href: string) {
  return href === '/app'
    ? pathname === '/app'
    : pathname === href || pathname.startsWith(`${href}/`)
}

function BranchPicker() {
  const { branches, branchId, setBranchId } = useBranch()
  const me = useMe()
  if (branches.length <= 1 && me.role !== 'super_admin') {
    const branch = branches[0]
    return branch ? (
      <span
        className="flex max-w-32 items-center gap-2 text-sm text-muted sm:max-w-44"
        title={branch.name}
        aria-label={`الفرع الحالي: ${branch.name}`}
      >
        <Building2 className="size-4 shrink-0" aria-hidden />
        <span className="truncate">{branch.name}</span>
      </span>
    ) : null
  }
  return (
    <label className="flex min-w-0 items-center gap-2 text-sm">
      <span className="sr-only">الفرع</span>
      <Select
        value={branchId ?? ''}
        onChange={(event) => setBranchId(event.target.value || null)}
        className="min-h-11 w-32 py-1 text-sm sm:w-44 lg:w-48"
      >
        <option value="">كل الفروع</option>
        {branches.map((branch) => (
          <option key={branch.id} value={branch.id}>
            {branch.name}
          </option>
        ))}
      </Select>
    </label>
  )
}

export function AppShell({ children }: { children: ReactNode }) {
  const me = useMe()
  const { signOut } = useSession()
  const pathname = usePathname()
  const [moreOpen, setMoreOpen] = useState(false)
  const items = NAV.filter((item) => item.show(me))
  const groups = NAV_GROUPS.map((group) => ({
    ...group,
    items: group.hrefs.flatMap((href) => items.filter((item) => item.href === href)),
  })).filter((group) => group.items.length > 0)
  const currentItem = items.find((item) => isActive(pathname, item.href))
  const currentGroup = groups.find((group) =>
    group.items.some((item) => item.href === currentItem?.href),
  )
  const roleName = me.customRoleName ?? ROLE_LABELS[me.role]
  // Phones: the four most used destinations stay one tap away; the rest is under "more".
  const primary = items.filter((item) => item.href !== '/app/account').slice(0, 4)
  const additionalActive = items.some(
    (item) => !primary.includes(item) && isActive(pathname, item.href),
  )

  return (
    <div className="min-h-dvh bg-bg lg:flex">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:right-2 focus:z-50 focus:rounded focus:bg-surface focus:p-2"
      >
        تخطي إلى المحتوى
      </a>

      <aside className="sticky top-0 hidden h-dvh w-68 shrink-0 flex-col bg-brand-navy text-brand-cream lg:flex">
        <Link href="/app" className="flex items-center gap-3 border-b border-white/10 px-5 py-5">
          <Image
            src="/media/logo.png"
            alt=""
            width={52}
            height={52}
            className="size-13 shrink-0 rounded-2xl bg-white p-1"
          />
          <div>
            <p className="text-lg font-bold leading-tight">فيوتشر كيد</p>
            <p className="mt-1 text-xs text-white/65">لوحة الإدارة</p>
          </div>
        </Link>
        <nav aria-label="القائمة الرئيسية" className="flex-1 overflow-y-auto px-3 py-4">
          {groups.map((group) => (
            <section key={group.id} className="mb-5 last:mb-0">
              <h2 className="mb-2 px-3 text-xs font-medium text-white/65">{group.label}</h2>
              <ul className="flex flex-col gap-1">
                {group.items.map((item) => (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      aria-current={isActive(pathname, item.href) ? 'page' : undefined}
                      className={cn(
                        'flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm font-medium text-white/80 transition-colors hover:bg-white/8 hover:text-white',
                        'aria-[current=page]:bg-primary aria-[current=page]:text-primary-fg',
                      )}
                    >
                      <item.icon className="size-[18px] shrink-0" aria-hidden />
                      {item.label}
                      {isActive(pathname, item.href) ? (
                        <span className="ms-auto size-1.5 rounded-full bg-current" aria-hidden />
                      ) : null}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </nav>
        <div className="border-t border-white/10 p-4">
          <div className="flex min-w-0 items-center gap-3">
            <span
              className="grid size-10 shrink-0 place-items-center rounded-full bg-white/10 font-semibold"
              aria-hidden
            >
              {me.name.slice(0, 1)}
            </span>
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{me.name}</p>
              <p className="mt-0.5 truncate text-xs text-white/65">{roleName}</p>
            </div>
          </div>
          <Button
            variant="ghost"
            size="sm"
            className="mt-3 min-h-11 w-full justify-start text-white/80 hover:bg-white/8 hover:text-white"
            onClick={() => void signOut()}
          >
            <LogOut className="size-4" aria-hidden />
            تسجيل الخروج
          </Button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex min-h-20 items-center justify-between gap-2 border-b border-border bg-surface/95 px-4 py-3 backdrop-blur lg:gap-4 lg:px-8">
          <Link
            href="/app"
            aria-label="فيوتشر كيد — الرئيسية"
            className="flex min-w-0 flex-1 items-center gap-2 lg:hidden"
          >
            <Image
              src="/media/logo.png"
              alt=""
              width={36}
              height={36}
              className="size-9 shrink-0 rounded-lg bg-white p-0.5"
            />
            <div className="hidden min-w-0 min-[400px]:block">
              <p className="truncate text-sm font-bold">فيوتشر كيد</p>
              <p className="mt-0.5 truncate text-xs text-muted">
                {currentItem?.label ?? 'لوحة الإدارة'}
              </p>
            </div>
          </Link>
          <div className="hidden min-w-0 lg:block">
            <p className="text-xs text-muted">{currentGroup?.label ?? 'لوحة الإدارة'}</p>
            <p className="mt-0.5 font-semibold">{currentItem?.label ?? 'فيوتشر كيد'}</p>
          </div>
          <div className="ms-auto flex shrink-0 items-center gap-2 lg:gap-3">
            {!isActive(pathname, '/app/services') ? <BranchPicker /> : null}
            <ThemeToggle />
            <NotificationBell />
            <Link
              href="/app/account"
              className="hidden min-h-11 items-center gap-2 rounded-xl px-2 text-sm hover:bg-fg/5 sm:flex lg:hidden"
            >
              <CircleUser className="size-5" aria-hidden />
              {me.name}
            </Link>
          </div>
        </header>

        <main
          id="main"
          className="mx-auto w-full max-w-7xl flex-1 px-4 pt-6 pb-28 lg:px-8 lg:pt-8 lg:pb-10"
        >
          {children}
        </main>
      </div>

      <nav
        aria-label="القائمة السريعة"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden"
      >
        <ul
          className={cn(
            'grid',
            primary.length === 1
              ? 'grid-cols-2'
              : primary.length === 2
                ? 'grid-cols-3'
                : primary.length === 3
                  ? 'grid-cols-4'
                  : 'grid-cols-5',
          )}
        >
          {primary.map((item) => (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={isActive(pathname, item.href) ? 'page' : undefined}
                className="flex min-h-16 flex-col items-center justify-center gap-1 border-t-2 border-transparent text-[11px] text-muted aria-[current=page]:border-primary aria-[current=page]:bg-primary/8 aria-[current=page]:font-semibold aria-[current=page]:text-link"
              >
                <item.icon className="size-5" aria-hidden />
                <span className="max-w-full truncate px-1">{item.label}</span>
              </Link>
            </li>
          ))}
          <li>
            <button
              type="button"
              onClick={() => setMoreOpen(true)}
              aria-expanded={moreOpen}
              aria-haspopup="dialog"
              className={cn(
                'flex min-h-16 w-full flex-col items-center justify-center gap-1 border-t-2 border-transparent text-[11px] text-muted',
                additionalActive && 'border-primary bg-primary/8 font-semibold text-link',
              )}
            >
              <Menu className="size-5" aria-hidden />
              المزيد
            </button>
          </li>
        </ul>
      </nav>

      <Dialog
        open={moreOpen}
        onOpenChange={setMoreOpen}
        title="القائمة"
        description="اختر القسم الذي تريد العمل عليه"
      >
        {groups.map((group) => (
          <section key={group.id} className="mb-5 last:mb-0">
            <h2 className="mb-2 text-xs font-semibold text-muted">{group.label}</h2>
            <ul className="grid grid-cols-2 gap-2">
              {group.items.map((item) => (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    onClick={() => setMoreOpen(false)}
                    aria-current={isActive(pathname, item.href) ? 'page' : undefined}
                    className="flex min-h-12 items-center gap-2 rounded-xl border border-border px-3 text-sm font-medium hover:bg-fg/5 aria-[current=page]:border-primary aria-[current=page]:bg-primary/10"
                  >
                    <item.icon className="size-5 shrink-0" aria-hidden />
                    {item.label}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
        <div className="mt-4 border-t border-border pt-4">
          <p className="text-sm font-medium">{me.name}</p>
          <p className="mt-1 text-xs text-muted">{roleName}</p>
          <Button variant="outline" className="mt-3 w-full" onClick={() => void signOut()}>
            <LogOut className="size-4" aria-hidden />
            تسجيل الخروج
          </Button>
        </div>
      </Dialog>
    </div>
  )
}
