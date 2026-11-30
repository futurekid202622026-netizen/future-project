import { NavLink, Outlet } from 'react-router-dom'
import { KeyRound, LogOut, Users, Video } from 'lucide-react'
import { useAuth } from '@/auth/AuthContext'
import { useBranchScope } from '@/auth/BranchContext'
import { BrandMark, branchOptionLabel } from '@/components/brand/BrandMark'
import { navForUser } from '@/lib/nav'
import { ROLE_LABELS_AR } from '@/types/auth'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  return `${parts[0]?.[0] ?? ''}${parts[1]?.[0] ?? ''}`.slice(0, 2)
}

const PARENT_NAV = [
  { to: '/parent', label: 'أبنائي', icon: Users, end: true },
  { to: '/parent/meetings', label: 'الاجتماعات', icon: Video, end: false },
]

export function AppShell() {
  const { user } = useAuth()
  const isParent = user?.role === 'parent'

  return isParent ? <ParentShell /> : <StaffShell />
}

function ParentShell() {
  const { user, logout } = useAuth()

  return (
    <div className="flex h-dvh w-full flex-col overflow-hidden bg-bg lg:flex-row">
      <div className="pointer-events-none fixed inset-0 -z-10 bg-[radial-gradient(ellipse_at_top,_var(--color-pastel-yellow)_0%,_transparent_52%),radial-gradient(ellipse_at_bottom_left,_var(--color-pastel-pink)_0%,_transparent_42%)] opacity-60" />

      <aside className="flex shrink-0 flex-col border-b border-navy/10 bg-white/80 lg:h-full lg:w-[272px] lg:border-b-0 lg:border-e lg:bg-navy lg:text-white">
        <div className="flex items-center justify-between gap-3 px-4 py-3 lg:px-5 lg:py-6">
          <div className="flex items-center gap-3">
            <img src="/logo.png" alt="" width={56} height={56} className="size-11 shrink-0 object-contain lg:size-12" />
            <BrandMark compact inverted="sidebar" subtitle="بوابة ولي الأمر" />
          </div>
          {user && (
            <div className="flex items-center gap-2 lg:hidden">
              <NavLink
                to="/account/password"
                className="rounded-xl p-2 text-navy/70 hover:bg-navy/5"
                aria-label="تغيير كلمة المرور"
              >
                <KeyRound className="size-4" />
              </NavLink>
              <Button type="button" variant="outline" size="sm" onClick={() => void logout()}>
                <LogOut className="size-4" aria-hidden />
                خروج
              </Button>
            </div>
          )}
        </div>

        <nav
          className="flex gap-1 overflow-x-auto px-3 pb-3 lg:flex-1 lg:flex-col lg:overflow-y-auto lg:overflow-x-hidden lg:px-3 lg:pb-4"
          aria-label="قائمة ولي الأمر"
        >
          {PARENT_NAV.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                cn(
                  'flex shrink-0 items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-medium transition-all duration-200',
                  isActive
                    ? 'bg-primary text-white shadow-[0_8px_18px_-10px_rgb(255_122_69_/_0.9)] lg:bg-white lg:text-navy lg:shadow-none'
                    : 'text-muted hover:bg-navy/5 hover:text-navy lg:text-white/70 lg:hover:bg-white/8 lg:hover:text-white',
                )
              }
            >
              <Icon className="size-4 shrink-0" aria-hidden />
              {label}
            </NavLink>
          ))}
        </nav>

        {user && (
          <div className="hidden border-t border-white/10 p-4 lg:block">
            <div className="flex items-center gap-3 rounded-2xl bg-white/8 px-3 py-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary/20 text-sm font-semibold text-white">
                {initials(user.name)}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-white">{user.name}</p>
                <p className="truncate text-xs text-white/50">
                  {ROLE_LABELS_AR[user.role]}
                </p>
              </div>
              <NavLink
                to="/account/password"
                className="rounded-xl p-2 text-white/60 transition hover:bg-white/10 hover:text-white"
                aria-label="تغيير كلمة المرور"
                title="تغيير كلمة المرور"
              >
                <KeyRound className="size-4" />
              </NavLink>
              <button
                type="button"
                onClick={() => void logout()}
                className="rounded-xl p-2 text-white/60 transition hover:bg-white/10 hover:text-white"
                aria-label="خروج"
              >
                <LogOut className="size-4" />
              </button>
            </div>
          </div>
        )}
      </aside>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-navy/8 bg-white/70 px-4 py-3 backdrop-blur-md sm:px-6 lg:hidden">
          {user && (
            <p className="truncate text-sm font-medium text-navy">
              {user.name}
              <span className="ms-2 text-xs font-normal text-muted">
                {ROLE_LABELS_AR[user.role]}
              </span>
            </p>
          )}
        </header>
        <main className="min-w-0 flex-1 overflow-y-auto px-4 py-6 sm:px-6 lg:px-8 xl:px-10">
          <Outlet />
        </main>
      </div>
    </div>
  )
}

function StaffShell() {
  const { user, logout, hasRole } = useAuth()
  const { branches, selectedBranchId, setSelectedBranchId, loading } =
    useBranchScope()
  const items = user ? navForUser(user) : []

  return (
    <div className="flex h-dvh w-full flex-col overflow-hidden bg-bg print:h-auto print:overflow-visible print:bg-white lg:flex-row">
      <div className="pointer-events-none fixed inset-0 -z-10 bg-[radial-gradient(ellipse_at_top,_var(--color-pastel-yellow)_0%,_transparent_52%),radial-gradient(ellipse_at_bottom_left,_var(--color-pastel-pink)_0%,_transparent_42%)] opacity-60 print:hidden" />

        <aside className="flex shrink-0 flex-col border-b border-navy/10 bg-white/80 print:hidden lg:h-full lg:w-[272px] lg:border-b-0 lg:border-e lg:bg-navy lg:text-white">
        <div className="flex items-center justify-between gap-3 px-4 py-3 lg:px-5 lg:py-6">
          <div className="flex items-center gap-3">
            <img src="/logo.png" alt="" width={56} height={56} className="size-11 shrink-0 object-contain lg:size-12" />
            <BrandMark compact inverted="sidebar" />
          </div>
          {user && (
            <div className="flex items-center gap-2 lg:hidden">
              <NavLink
                to="/account/password"
                className="rounded-xl p-2 text-navy/70 hover:bg-navy/5"
                aria-label="تغيير كلمة المرور"
              >
                <KeyRound className="size-4" />
              </NavLink>
              <Button type="button" variant="outline" size="sm" onClick={() => void logout()}>
                <LogOut className="size-4" aria-hidden />
                خروج
              </Button>
            </div>
          )}
        </div>

        <nav
          className="flex gap-1 overflow-x-auto px-3 pb-3 lg:flex-1 lg:flex-col lg:overflow-y-auto lg:overflow-x-hidden lg:px-3 lg:pb-4"
          aria-label="القائمة الرئيسية"
        >
          {items.map(({ to, label, icon: Icon, soon }) =>
            soon ? (
              <span
                key={to}
                className="flex shrink-0 cursor-not-allowed items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-sm text-muted/70 lg:text-white/40"
                title="قريباً"
              >
                <span className="flex items-center gap-2">
                  <Icon className="size-4 shrink-0" aria-hidden />
                  {label}
                </span>
              </span>
            ) : (
              <NavLink
                key={to}
                to={to}
                end={to === '/'}
                className={({ isActive }) =>
                  cn(
                    'flex shrink-0 items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-medium transition-all duration-200',
                    isActive
                      ? 'bg-primary text-white shadow-[0_8px_18px_-10px_rgb(255_122_69_/_0.9)] lg:bg-white lg:text-navy lg:shadow-none'
                      : 'text-muted hover:bg-navy/5 hover:text-navy lg:text-white/70 lg:hover:bg-white/8 lg:hover:text-white',
                  )
                }
              >
                <Icon className="size-4 shrink-0" aria-hidden />
                {label}
              </NavLink>
            ),
          )}
        </nav>

        {user && (
          <div className="hidden border-t border-white/10 p-4 lg:block">
            <div className="flex items-center gap-3 rounded-2xl bg-white/8 px-3 py-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary/20 text-sm font-semibold text-white">
                {initials(user.name)}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-white">{user.name}</p>
                <p className="truncate text-xs text-white/50">
                  {ROLE_LABELS_AR[user.role]}
                </p>
              </div>
              <NavLink
                to="/account/password"
                className="rounded-xl p-2 text-white/60 transition hover:bg-white/10 hover:text-white"
                aria-label="تغيير كلمة المرور"
                title="تغيير كلمة المرور"
              >
                <KeyRound className="size-4" />
              </NavLink>
              <button
                type="button"
                onClick={() => void logout()}
                className="rounded-xl p-2 text-white/60 transition hover:bg-white/10 hover:text-white"
                aria-label="خروج"
              >
                <LogOut className="size-4" />
              </button>
            </div>
          </div>
        )}
      </aside>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header
          className={cn(
            'flex shrink-0 items-center justify-between gap-3 border-b border-navy/8 bg-white/70 px-4 py-3 backdrop-blur-md print:hidden sm:px-6 lg:px-8',
            !hasRole('super_admin') && 'lg:hidden',
          )}
        >
            {user && (
              <p className="truncate text-sm font-medium text-navy">
                {user.name}
                <span className="ms-2 text-xs font-normal text-muted">
                  {ROLE_LABELS_AR[user.role]}
                </span>
              </p>
            )}

          {hasRole('super_admin') && (
            <label className="flex items-center gap-2 text-sm">
              <span className="hidden text-muted sm:inline">الفرع</span>
              <select
                className="h-10 min-w-[180px] rounded-xl border border-navy/10 bg-white px-3 text-sm shadow-sm"
                value={selectedBranchId ?? ''}
                disabled={loading}
                onChange={(e) => setSelectedBranchId(e.target.value || null)}
                aria-label="تبديل الفرع"
              >
                <option value="">كل الفروع</option>
                {branches
                  .filter((b) => b.status === 'active')
                  .map((b) => (
                    <option key={b.id} value={b.id}>
                      {branchOptionLabel(b.name, b.nameEn)}
                    </option>
                  ))}
              </select>
            </label>
          )}
        </header>

        <main className="min-w-0 flex-1 overflow-y-auto px-4 py-6 sm:px-6 lg:px-8 xl:px-10 print:overflow-visible print:p-0">
          <Outlet />
        </main>
      </div>
    </div>
  )
}
