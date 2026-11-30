import type { Permission } from '@/lib/permissions'
import { userHasPermission } from '@/lib/permissions'
import type { AuthUser } from '@/types/auth'
import {
  LayoutDashboard,
  Users,
  Building2,
  School,
  GraduationCap,
  ClipboardCheck,
  UserRound,
  Banknote,
  Wallet,
  FileBarChart,
  Shield,
  BookOpen,
  Bus,
  Video,
} from 'lucide-react'

export type NavItem = {
  to: string
  label: string
  icon: typeof LayoutDashboard
  permission: Permission
  soon?: boolean
}

export const NAV_ITEMS: NavItem[] = [
  {
    to: '/',
    label: 'لوحة التحكم',
    icon: LayoutDashboard,
    permission: 'dashboard',
  },
  {
    to: '/users',
    label: 'المستخدمون',
    icon: Users,
    permission: 'users',
  },
  {
    to: '/permissions',
    label: 'الصلاحيات',
    icon: Shield,
    permission: 'permissions',
  },
  {
    to: '/branches',
    label: 'الفروع',
    icon: Building2,
    permission: 'branches',
  },
  {
    to: '/classes',
    label: 'الفصول',
    icon: School,
    permission: 'classes',
  },
  {
    to: '/students',
    label: 'الطلاب',
    icon: GraduationCap,
    permission: 'students',
  },
  {
    to: '/lms',
    label: 'المنهج',
    icon: BookOpen,
    permission: 'lms',
  },
  {
    to: '/meetings',
    label: 'الاجتماعات',
    icon: Video,
    permission: 'meetings',
  },
  {
    to: '/transport',
    label: 'الحافلات',
    icon: Bus,
    permission: 'transport',
  },
  {
    to: '/attendance',
    label: 'الحضور',
    icon: ClipboardCheck,
    permission: 'attendance',
  },
  {
    to: '/teachers',
    label: 'المعلمون',
    icon: UserRound,
    permission: 'teachers',
  },
  {
    to: '/payroll',
    label: 'المرتبات',
    icon: Banknote,
    permission: 'payroll',
  },
  {
    to: '/finance',
    label: 'المالية',
    icon: Wallet,
    permission: 'finance',
  },
  {
    to: '/reports',
    label: 'التقارير',
    icon: FileBarChart,
    permission: 'reports',
  },
]

export function navForUser(user: AuthUser): NavItem[] {
  return NAV_ITEMS.filter((item) => userHasPermission(user, item.permission))
}
