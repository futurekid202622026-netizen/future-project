import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AuthProvider, useAuth } from '@/auth/AuthContext'
import { BranchProvider } from '@/auth/BranchContext'
import { ProtectedRoute, PublicOnlyRoute } from '@/auth/ProtectedRoute'
import { AppShell } from '@/layouts/AppShell'
import { HomePage } from '@/pages/HomePage'
import { LoginPage } from '@/pages/LoginPage'
import { UsersPage } from '@/pages/UsersPage'
import { BranchesPage } from '@/pages/BranchesPage'
import { ClassesPage } from '@/pages/ClassesPage'
import { StudentsPage } from '@/pages/StudentsPage'
import { StudentProfilePage } from '@/pages/StudentProfilePage'
import { AttendancePage } from '@/pages/AttendancePage'
import { StudentDevelopmentPage } from '@/pages/StudentDevelopmentPage'
import { StudentReportPage } from '@/pages/StudentReportPage'
import { StudentApplicationPage } from '@/pages/StudentApplicationPage'
import { TeachersPage } from '@/pages/TeachersPage'
import { PayrollPage } from '@/pages/PayrollPage'
import { FinancePage } from '@/pages/FinancePage'
import { ReportsPage } from '@/pages/ReportsPage'
import { PermissionsPage } from '@/pages/PermissionsPage'
import { LmsClassesPage } from '@/pages/LmsClassesPage'
import { LmsSubjectsPage } from '@/pages/LmsSubjectsPage'
import { LmsLessonsPage } from '@/pages/LmsLessonsPage'
import { ParentHomePage } from '@/pages/ParentHomePage'
import { ParentCurriculumPage } from '@/pages/ParentCurriculumPage'
import { ParentLessonPage } from '@/pages/ParentLessonPage'
import { ParentMeetingsPage } from '@/pages/ParentMeetingsPage'
import { MeetingsPage } from '@/pages/MeetingsPage'
import { TransportPage } from '@/pages/TransportPage'
import { ChangePasswordPage } from '@/pages/ChangePasswordPage'

function StaffHomeRedirect() {
  const { user } = useAuth()
  if (user?.role === 'parent') {
    return <Navigate to="/parent" replace />
  }
  return <HomePage />
}

function AuthenticatedTree() {
  const { user } = useAuth()
  const isParent = user?.role === 'parent'

  if (user?.mustChangePassword) {
    return <ChangePasswordPage forced />
  }

  if (isParent) {
    return (
      <Routes>
        <Route element={<AppShell />}>
          <Route path="parent" element={<ParentHomePage />} />
          <Route path="parent/meetings" element={<ParentMeetingsPage />} />
          <Route
            path="parent/children/:studentId"
            element={<ParentCurriculumPage />}
          />
          <Route path="parent/lessons/:id" element={<ParentLessonPage />} />
          <Route path="*" element={<Navigate to="/parent" replace />} />
        </Route>
      </Routes>
    )
  }

  return (
    <BranchProvider>
      <Routes>
        <Route element={<AppShell />}>
          <Route index element={<StaffHomeRedirect />} />
          <Route path="account/password" element={<ChangePasswordPage />} />
          <Route element={<ProtectedRoute permission="users" />}>
            <Route path="users" element={<UsersPage />} />
          </Route>
          <Route element={<ProtectedRoute permission="permissions" />}>
            <Route path="permissions" element={<PermissionsPage />} />
          </Route>
          <Route element={<ProtectedRoute permission="branches" />}>
            <Route path="branches" element={<BranchesPage />} />
          </Route>
          <Route element={<ProtectedRoute permission="classes" />}>
            <Route path="classes" element={<ClassesPage />} />
          </Route>
          <Route element={<ProtectedRoute permission="students" />}>
            <Route path="students" element={<StudentsPage />} />
            <Route path="students/:id" element={<StudentProfilePage />} />
            <Route
              path="students/:id/development"
              element={<StudentDevelopmentPage />}
            />
            <Route
              path="students/:id/report"
              element={<StudentReportPage />}
            />
            <Route
              path="students/:id/application"
              element={<StudentApplicationPage />}
            />
          </Route>
          <Route element={<ProtectedRoute permission="lms" />}>
            <Route path="lms" element={<LmsClassesPage />} />
            <Route path="lms/classes/:classId" element={<LmsSubjectsPage />} />
            <Route path="lms/subjects/:subjectId" element={<LmsLessonsPage />} />
          </Route>
          <Route element={<ProtectedRoute permission="meetings" />}>
            <Route path="meetings" element={<MeetingsPage />} />
          </Route>
          <Route element={<ProtectedRoute permission="transport" />}>
            <Route path="transport" element={<TransportPage />} />
          </Route>
          <Route element={<ProtectedRoute permission="attendance" />}>
            <Route path="attendance" element={<AttendancePage />} />
          </Route>
          <Route element={<ProtectedRoute permission="teachers" />}>
            <Route path="teachers" element={<TeachersPage />} />
          </Route>
          <Route element={<ProtectedRoute permission="payroll" />}>
            <Route path="payroll" element={<PayrollPage />} />
          </Route>
          <Route element={<ProtectedRoute permission="finance" />}>
            <Route path="finance" element={<FinancePage />} />
          </Route>
          <Route element={<ProtectedRoute permission="reports" />}>
            <Route path="reports" element={<ReportsPage />} />
          </Route>
          <Route path="parent/*" element={<Navigate to="/" replace />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </BranchProvider>
  )
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route element={<PublicOnlyRoute />}>
            <Route path="/login" element={<LoginPage />} />
          </Route>

          <Route element={<ProtectedRoute />}>
            <Route path="/*" element={<AuthenticatedTree />} />
          </Route>

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  )
}
