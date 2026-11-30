import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { useAuth } from '@/auth/AuthContext'
import type { UserRole } from '@/types/auth'
import type { Permission } from '@/lib/permissions'

export function ProtectedRoute({
  roles,
  permission,
}: {
  roles?: UserRole[]
  permission?: Permission | Permission[]
}) {
  const { user, loading, hasPermission } = useAuth()
  const location = useLocation()

  if (loading) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-bg">
        <p className="rounded-full bg-white px-4 py-2 text-sm text-muted shadow-sm">
          جارٍ التحقق من الجلسة…
        </p>
      </div>
    )
  }

  if (!user) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />
  }

  if (roles && roles.length > 0 && !roles.includes(user.role)) {
    return (
      <Navigate
        to={user.role === 'parent' ? '/parent' : '/'}
        replace
      />
    )
  }

  if (permission) {
    const keys = Array.isArray(permission) ? permission : [permission]
    if (!keys.some((key) => hasPermission(key))) {
      return (
        <Navigate
          to={user.role === 'parent' ? '/parent' : '/'}
          replace
        />
      )
    }
  }

  return <Outlet />
}

export function PublicOnlyRoute() {
  const { user, loading } = useAuth()

  if (loading) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-bg">
        <p className="rounded-full bg-white px-4 py-2 text-sm text-muted shadow-sm">
          جارٍ التحميل…
        </p>
      </div>
    )
  }

  if (user) {
    return (
      <Navigate
        to={user.role === 'parent' ? '/parent' : '/'}
        replace
      />
    )
  }
  return <Outlet />
}
