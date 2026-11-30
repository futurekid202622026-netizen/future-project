import type { AuthUser } from '@/types/auth'
import type {
  AttendanceRecord,
  AttendanceRosterItem,
  AttendanceStatus,
  AttendanceSummary,
  Behavior,
  BehaviorType,
  Branch,
  ClassRoom,
  Evaluation,
  EvaluationCriterion,
  Student,
  StudentReport,
} from '@/types/nursery'
import {
  clearTokens,
  getAccessToken,
  getRefreshToken,
  setTokens,
} from '@/lib/token-storage'

const API_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:5000/api'
const API_ORIGIN = API_URL.replace(/\/api\/?$/, '')

export function mediaUrl(path: string) {
  if (!path) return ''
  if (/^(https?:|data:|blob:)/i.test(path)) return path
  return `${API_ORIGIN}${path.startsWith('/') ? path : `/${path}`}`
}

/** True for files served by our API (private, need the bearer token). */
export function isPrivateMedia(path: string) {
  return Boolean(path) && !/^(https?:|data:|blob:)/i.test(path)
}

/**
 * fetch() with the bearer token and one refresh-and-retry on 401. Used for
 * binary responses (uploads, exports) that cannot go through apiFetch.
 */
export async function authorizedFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const send = () => {
    const headers = new Headers(init.headers)
    const token = getAccessToken()
    if (token) headers.set('Authorization', `Bearer ${token}`)
    return fetch(url, { ...init, headers })
  }
  const res = await send()
  if (res.status !== 401) return res
  refreshPromise ??= refreshAccessToken().finally(() => {
    refreshPromise = null
  })
  return (await refreshPromise) ? send() : res
}

/** Fetches a private uploaded file and returns an object URL for it. */
export async function fetchMediaObjectUrl(path: string): Promise<string> {
  const res = await authorizedFetch(mediaUrl(path))
  if (!res.ok) throw new Error('تعذر تحميل الملف')
  return URL.createObjectURL(await res.blob())
}

function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  // Revoking synchronously can cancel the download in some browsers.
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

export type HealthResponse = {
  status: 'ok' | 'degraded'
  db: string
  error?: string
}

export type PaginatedMeta = {
  total: number
  page: number
  limit: number
  totalPages: number
}

function listQuery(params?: Record<string, string | number | null | undefined>) {
  const search = new URLSearchParams()
  if (!params) return ''
  for (const [key, value] of Object.entries(params)) {
    if (value != null && value !== '') search.set(key, String(value))
  }
  return search.size ? `?${search}` : ''
}

type AuthResponse = {
  user: AuthUser
  accessToken: string
  refreshToken: string
}

let refreshPromise: Promise<string | null> | null = null

async function refreshAccessToken(): Promise<string | null> {
  const refreshToken = getRefreshToken()
  if (!refreshToken) return null

  const res = await fetch(`${API_URL}/auth/refresh`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refreshToken }),
  })

  if (!res.ok) {
    clearTokens()
    return null
  }

  const data = (await res.json()) as AuthResponse
  setTokens(data.accessToken, data.refreshToken)
  return data.accessToken
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit = {},
  retry = true,
): Promise<T> {
  const headers = new Headers(options.headers)
  if (!headers.has('Content-Type') && options.body && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json')
  }

  const accessToken = getAccessToken()
  if (accessToken) {
    headers.set('Authorization', `Bearer ${accessToken}`)
  }

  const res = await fetch(`${API_URL}${path}`, { ...options, headers })

  if (res.status === 401 && retry) {
    refreshPromise ??= refreshAccessToken().finally(() => {
      refreshPromise = null
    })
    const nextToken = await refreshPromise
    if (nextToken) {
      return apiFetch<T>(path, options, false)
    }
  }

  if (!res.ok) {
    let message = `Request failed (${res.status})`
    try {
      const body = (await res.json()) as { message?: string }
      if (body.message) message = body.message
    } catch {
      // ignore
    }
    throw new Error(message)
  }

  if (res.status === 204) return undefined as T
  return res.json() as Promise<T>
}

export type StudentReportRow = {
  id: string
  name: string
  dob: string
  branch: string
  className: string
  guardian: string
  phone: string
  status: string
  enrollmentDate: string
}
export type AttendanceReportRow = {
  date: string
  personType: string
  person: string
  className: string
  status: string
  note: string
}
export type ReportsFilters = {
  branchId?: string | null
  classId?: string | null
  dateFrom?: string
  dateTo?: string
}
function reportQuery(filters: ReportsFilters) {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(filters)) if (value) query.set(key, value)
  return query.toString() ? `?${query}` : ''
}
export async function fetchStudentReportList(filters: ReportsFilters) {
  return apiFetch<{ generatedAt: string; totals: { active: number; inactive: number; withdrawn: number; total: number }; rows: StudentReportRow[] }>(`/reports/students${reportQuery(filters)}`)
}
export async function fetchAttendanceReport(filters: ReportsFilters) {
  return apiFetch<{ generatedAt: string; summary: AttendanceSummary; rows: AttendanceReportRow[] }>(`/reports/attendance${reportQuery(filters)}`)
}
export async function fetchFinancialReport(filters: ReportsFilters) {
  return apiFetch<{ generatedAt: string; summary: FinanceSummary; breakdowns: { byFeeType: { name: string; amount: number }[]; byExpenseCategory: { name: string; amount: number }[] }; payments: Record<string, unknown>[]; expenses: Record<string, unknown>[]; payroll: Record<string, unknown>[] }>(`/reports/financial${reportQuery(filters)}`)
}
export async function downloadReport(kind: 'students' | 'attendance' | 'financial', format: 'xlsx' | 'pdf', filters: ReportsFilters) {
  const response = await authorizedFetch(`${API_URL}/reports/${kind}/export.${format}${reportQuery(filters)}`)
  if (!response.ok) throw new Error('تعذر تصدير التقرير')
  saveBlob(await response.blob(), `${kind}-report.${format}`)
}

export async function fetchStudentApplicationFile(id: string, studentName: string) {
  const response = await authorizedFetch(`${API_URL}/students/${id}/application.pdf`)
  if (!response.ok) throw new Error('تعذر تحميل عقد الالتحاق')
  const blob = await response.blob()
  const safe = (studentName || 'طالب').replace(/[\\/:*?"<>|]+/g, '-')
  return new File([blob], `عقد-التحاق-${safe}.pdf`, { type: 'application/pdf' })
}

export async function createStudentApplicationShare(id: string) {
  const data = await apiFetch<{ url: string }>(`/students/${id}/application-share`)
  return data.url
}

export async function downloadStudentApplication(id: string, studentName: string) {
  const file = await fetchStudentApplicationFile(id, studentName)
  const url = URL.createObjectURL(file)
  const link = document.createElement('a')
  link.href = url
  link.download = file.name
  link.click()
  URL.revokeObjectURL(url)
}

export async function fetchHealth(): Promise<HealthResponse> {
  return apiFetch<HealthResponse>('/health', {}, false)
}

export async function loginRequest(
  identifier: string,
  password: string,
): Promise<AuthResponse> {
  const data = await apiFetch<AuthResponse>(
    '/auth/login',
    {
      method: 'POST',
      body: JSON.stringify({ identifier, password }),
    },
    false,
  )
  setTokens(data.accessToken, data.refreshToken)
  return data
}

export async function fetchMe(): Promise<AuthUser> {
  const data = await apiFetch<{ user: AuthUser }>('/auth/me')
  return data.user
}

export async function logoutRequest(): Promise<void> {
  try {
    await apiFetch('/auth/logout', { method: 'POST' })
  } finally {
    clearTokens()
  }
}

export async function changePassword(
  currentPassword: string,
  newPassword: string,
): Promise<void> {
  await apiFetch('/auth/change-password', {
    method: 'POST',
    body: JSON.stringify({ currentPassword, newPassword }),
  })
}

export async function listUsers(params?: {
  page?: number
  limit?: number
  search?: string
}): Promise<{ users: AuthUser[] } & PaginatedMeta> {
  return apiFetch(`/users${listQuery(params)}`)
}

export async function createUser(payload: {
  name: string
  email: string
  phone?: string
  password: string
  role: AuthUser['role']
  branchId?: string | null
  status?: AuthUser['status']
}): Promise<AuthUser> {
  const data = await apiFetch<{ user: AuthUser }>('/users', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
  return data.user
}

export async function updateUser(
  id: string,
  payload: Partial<{
    name: string
    email: string
    phone: string
    password: string
    role: AuthUser['role']
    branchId: string | null
    status: AuthUser['status']
  }>,
): Promise<AuthUser> {
  const data = await apiFetch<{ user: AuthUser }>(`/users/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  })
  return data.user
}

export async function deactivateUser(id: string): Promise<AuthUser> {
  const data = await apiFetch<{ user: AuthUser }>(`/users/${id}`, {
    method: 'DELETE',
  })
  return data.user
}

export async function deleteUser(id: string): Promise<void> {
  await apiFetch(`/users/${id}/permanent`, { method: 'DELETE' })
}

export async function updateUserPermissions(
  id: string,
  permissions: Record<string, boolean>,
): Promise<AuthUser> {
  const data = await apiFetch<{ user: AuthUser }>(`/users/${id}/permissions`, {
    method: 'PATCH',
    body: JSON.stringify({ permissions }),
  })
  return data.user
}

export async function listBranches(): Promise<Branch[]> {
  const data = await apiFetch<{ branches: Branch[] }>('/branches')
  return data.branches
}

export async function createBranch(payload: {
  name: string
  nameEn?: string
  address: string
  phone?: string
  managerId?: string | null
  capacity: number
  status?: 'active' | 'inactive'
}): Promise<Branch> {
  const data = await apiFetch<{ branch: Branch }>('/branches', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
  return data.branch
}

export async function updateBranch(
  id: string,
  payload: Partial<{
    name: string
    nameEn: string
    address: string
    phone: string
    managerId: string | null
    capacity: number
    status: 'active' | 'inactive'
  }>,
): Promise<Branch> {
  const data = await apiFetch<{ branch: Branch }>(`/branches/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  })
  return data.branch
}

export async function deactivateBranch(id: string): Promise<Branch> {
  const data = await apiFetch<{ branch: Branch }>(`/branches/${id}`, {
    method: 'DELETE',
  })
  return data.branch
}

export async function listClasses(branchId?: string | null): Promise<ClassRoom[]> {
  const qs = branchId ? `?branchId=${encodeURIComponent(branchId)}` : ''
  const data = await apiFetch<{ classes: ClassRoom[] }>(`/classes${qs}`)
  return data.classes
}

export async function createClass(payload: {
  name: string
  branchId: string
  teacherIds?: string[]
  capacity: number
  ageRange: { min: number; max: number }
  status?: 'active' | 'inactive'
}): Promise<ClassRoom> {
  const data = await apiFetch<{ class: ClassRoom }>('/classes', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
  return data.class
}

export async function updateClass(
  id: string,
  payload: Partial<{
    name: string
    branchId: string
    teacherIds: string[]
    capacity: number
    ageRange: { min: number; max: number }
    status: 'active' | 'inactive'
  }>,
): Promise<ClassRoom> {
  const data = await apiFetch<{ class: ClassRoom }>(`/classes/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  })
  return data.class
}

export async function deactivateClass(id: string): Promise<ClassRoom> {
  const data = await apiFetch<{ class: ClassRoom }>(`/classes/${id}`, {
    method: 'DELETE',
  })
  return data.class
}

export async function listStudents(params?: {
  branchId?: string | null
  classId?: string | null
  status?: string | null
  page?: number
  limit?: number
  search?: string
}): Promise<{ students: Student[] } & PaginatedMeta> {
  return apiFetch(`/students${listQuery(params ?? undefined)}`)
}

export async function getStudent(id: string): Promise<Student> {
  const data = await apiFetch<{ student: Student }>(`/students/${id}`)
  return data.student
}

export async function uploadFile(file: File): Promise<string> {
  const body = new FormData()
  body.append('file', file)
  const data = await apiFetch<{ url: string }>('/uploads', {
    method: 'POST',
    body,
  })
  return data.url
}

export async function createStudent(payload: {
  name: string
  dob: string
  gender?: Student['gender']
  address?: string
  photoUrl?: string
  branchId: string
  classId?: string | null
  father?: Student['father']
  mother?: Student['mother']
  pickup?: Student['pickup']
  health?: Student['health']
  guardianName?: string
  guardianPhone?: string
  guardianRelation?: Student['guardianRelation']
  medicalNotes?: string
  enrollmentDate?: string
  applicationConsent?: boolean
  feeCycle?: Student['feeCycle']
  nurseryShift?: Student['nurseryShift']
  monthlyFee?: number
  annualFee?: number
  birthCertificateReceived?: boolean
  birthCertificateUrl?: string
  receivedUniform?: boolean
  receivedBooks?: boolean
  enrollmentPaymentMethod?: Student['enrollmentPaymentMethod']
  paymentReceiptUrl?: string
  status?: Student['status']
}): Promise<Student> {
  const data = await apiFetch<{ student: Student }>('/students', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
  return data.student
}

export async function updateStudent(
  id: string,
  payload: Partial<{
    name: string
    dob: string
    gender: Student['gender']
    address: string
    photoUrl: string
    branchId: string
    classId: string | null
    father: Student['father']
    mother: Student['mother']
    pickup: Student['pickup']
    health: Student['health']
    guardianName: string
    guardianPhone: string
    guardianRelation: Student['guardianRelation']
    medicalNotes: string
    enrollmentDate: string
    applicationConsent: boolean
    feeCycle: Student['feeCycle']
    nurseryShift: Student['nurseryShift']
    monthlyFee: number
    annualFee: number
    birthCertificateReceived: boolean
    birthCertificateUrl: string
    receivedUniform: boolean
    receivedBooks: boolean
    enrollmentPaymentMethod: Student['enrollmentPaymentMethod']
    paymentReceiptUrl: string
    status: Student['status']
  }>,
): Promise<Student> {
  const data = await apiFetch<{ student: Student }>(`/students/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  })
  return data.student
}

export async function withdrawStudent(
  id: string,
  status: Student['status'] = 'withdrawn',
): Promise<Student> {
  const data = await apiFetch<{ student: Student }>(`/students/${id}`, {
    method: 'DELETE',
    body: JSON.stringify({ status }),
  })
  return data.student
}

export async function fetchAttendanceRoster(
  classId: string,
  date: string,
): Promise<{ date: string; classId: string; roster: AttendanceRosterItem[] }> {
  const qs = new URLSearchParams({ classId, date })
  return apiFetch(`/attendance/roster?${qs.toString()}`)
}

async function downloadAuthorizedFile(path: string, filename: string) {
  const response = await authorizedFetch(`${API_URL}${path}`)
  if (!response.ok) {
    let message = 'تعذر التصدير'
    try {
      const body = (await response.json()) as { message?: string }
      if (body.message) message = body.message
    } catch {
      // ignore
    }
    throw new Error(message)
  }
  saveBlob(await response.blob(), filename)
}

export async function exportAttendanceExcel(params?: {
  branchId?: string | null
  classId?: string | null
  date?: string | null
  dateFrom?: string | null
  dateTo?: string | null
  month?: string | null
  template?: boolean
}) {
  const search = new URLSearchParams()
  if (params?.branchId) search.set('branchId', params.branchId)
  if (params?.classId) search.set('classId', params.classId)
  if (params?.date) search.set('date', params.date)
  if (params?.dateFrom) search.set('dateFrom', params.dateFrom)
  if (params?.dateTo) search.set('dateTo', params.dateTo)
  if (params?.month) search.set('month', params.month)
  if (params?.template) search.set('template', '1')
  const qs = search.toString() ? `?${search}` : ''
  const stamp = params?.date || params?.month || 'attendance'
  const filename = params?.template
    ? `قالب-حضور-${stamp}.xlsx`
    : `حضور-${stamp}.xlsx`
  await downloadAuthorizedFile(`/attendance/export.xlsx${qs}`, filename)
}

export async function importAttendanceExcel(
  file: File,
  params?: { classId?: string | null },
): Promise<{ imported: number; skipped: number; errors: string[] }> {
  const body = new FormData()
  body.append('file', file)
  if (params?.classId) body.append('classId', params.classId)
  return apiFetch('/attendance/import', { method: 'POST', body })
}

export async function markAttendanceBatch(payload: {
  date: string
  classId: string
  records: Array<{
    studentId: string
    status: AttendanceStatus
    note?: string
    checkIn?: string | null
    checkOut?: string | null
  }>
}): Promise<AttendanceRecord[]> {
  const data = await apiFetch<{ attendances: AttendanceRecord[] }>(
    '/attendance/mark-batch',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
  )
  return data.attendances
}

export async function markAttendance(payload: {
  personType?: 'student' | 'teacher'
  studentId?: string
  teacherId?: string
  date: string
  status: AttendanceStatus
  note?: string
  classId?: string | null
  checkIn?: string | null
  checkOut?: string | null
}): Promise<AttendanceRecord> {
  const data = await apiFetch<{ attendance: AttendanceRecord }>(
    '/attendance/mark',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
  )
  return data.attendance
}

export async function listAttendance(params?: {
  branchId?: string | null
  classId?: string | null
  studentId?: string | null
  date?: string | null
  dateFrom?: string | null
  dateTo?: string | null
  personType?: string | null
}): Promise<AttendanceRecord[]> {
  const search = new URLSearchParams()
  if (params?.branchId) search.set('branchId', params.branchId)
  if (params?.classId) search.set('classId', params.classId)
  if (params?.studentId) search.set('studentId', params.studentId)
  if (params?.date) search.set('date', params.date)
  if (params?.dateFrom) search.set('dateFrom', params.dateFrom)
  if (params?.dateTo) search.set('dateTo', params.dateTo)
  if (params?.personType) search.set('personType', params.personType)
  const qs = search.toString() ? `?${search.toString()}` : ''
  const data = await apiFetch<{ attendances: AttendanceRecord[] }>(
    `/attendance${qs}`,
  )
  return data.attendances
}

export async function fetchAttendanceSummary(params: {
  month: string
  classId?: string | null
  studentId?: string | null
  branchId?: string | null
}): Promise<{
  month: string
  scope: string
  summary: AttendanceSummary
  byPerson?: Array<{ id: string; name: string; summary: AttendanceSummary }>
}> {
  const search = new URLSearchParams({ month: params.month })
  if (params.classId) search.set('classId', params.classId)
  if (params.studentId) search.set('studentId', params.studentId)
  if (params.branchId) search.set('branchId', params.branchId)
  return apiFetch(`/attendance/summary?${search.toString()}`)
}

export type Teacher = {
  id: string
  name: string
  email: string
  phone: string
  branchId: string | null
  branchName: string | null
  status: 'active' | 'inactive'
  hireDate: string | null
  baseSalary: number
  classIds: string[]
  classNames: string[]
  createdAt: string
}

export type PayrollAdjustment = {
  id: string
  type: 'bonus' | 'deduction'
  amount: number
  note: string
  createdAt: string
}

export type Payroll = {
  id: string
  teacherId: string
  teacherName: string | null
  branchId: string
  branchName: string | null
  month: string
  baseSalary: number
  absenceDays: number
  deductions: number
  extraDeductions: number
  bonuses: number
  adjustments: PayrollAdjustment[]
  netAmount: number
  status: 'pending' | 'paid'
  paidAt: string | null
  notes: string
  createdAt: string
  updatedAt: string
}

export async function listTeachers(params?: {
  branchId?: string | null
  page?: number
  limit?: number
  search?: string
}): Promise<{ teachers: Teacher[] } & PaginatedMeta> {
  return apiFetch(`/teachers${listQuery(params ?? undefined)}`)
}

export async function updateTeacher(
  id: string,
  payload: Partial<{
    name: string
    phone: string
    status: 'active' | 'inactive'
    hireDate: string | null
    baseSalary: number
    branchId: string | null
  }>,
): Promise<Teacher> {
  const data = await apiFetch<{ teacher: Teacher }>(`/teachers/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  })
  return data.teacher
}

export async function listPayroll(params?: {
  month?: string | null
  branchId?: string | null
  status?: string | null
}): Promise<Payroll[]> {
  const search = new URLSearchParams()
  if (params?.month) search.set('month', params.month)
  if (params?.branchId) search.set('branchId', params.branchId)
  if (params?.status) search.set('status', params.status)
  const qs = search.toString() ? `?${search.toString()}` : ''
  const data = await apiFetch<{ payrolls: Payroll[] }>(`/payroll${qs}`)
  return data.payrolls
}

export async function generatePayroll(payload: {
  month: string
  branchId?: string
  bonusesByTeacher?: Record<string, number>
  notes?: string
}): Promise<Payroll[]> {
  const data = await apiFetch<{ payrolls: Payroll[] }>('/payroll/generate', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
  return data.payrolls
}

export async function adjustPayroll(payload: {
  teacherId: string
  month: string
  type: 'bonus' | 'deduction'
  amount: number
  note?: string
  branchId?: string
}): Promise<Payroll> {
  const data = await apiFetch<{ payroll: Payroll }>('/payroll/adjust', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
  return data.payroll
}

export async function markPayrollPaid(id: string): Promise<Payroll> {
  const data = await apiFetch<{ payroll: Payroll }>(`/payroll/${id}/pay`, {
    method: 'POST',
  })
  return data.payroll
}

export async function updatePayroll(
  id: string,
  payload: Partial<{
    bonuses: number
    extraDeductions: number
    notes: string
    status: 'pending' | 'paid'
  }>,
): Promise<Payroll> {
  const data = await apiFetch<{ payroll: Payroll }>(`/payroll/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  })
  return data.payroll
}

export async function fetchCriteriaTemplate(ageGroup?: string): Promise<{
  ageGroup: string
  criteria: EvaluationCriterion[]
}> {
  const qs = ageGroup ? `?ageGroup=${encodeURIComponent(ageGroup)}` : ''
  return apiFetch(`/evaluations/criteria-template${qs}`)
}

export async function listEvaluations(studentId?: string | null): Promise<Evaluation[]> {
  const qs = studentId ? `?studentId=${encodeURIComponent(studentId)}` : ''
  const data = await apiFetch<{ evaluations: Evaluation[] }>(`/evaluations${qs}`)
  return data.evaluations
}

export async function createEvaluation(payload: {
  studentId: string
  period: string
  ageGroup?: string
  criteria: EvaluationCriterion[]
  overallNote?: string
}): Promise<Evaluation> {
  const data = await apiFetch<{ evaluation: Evaluation }>('/evaluations', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
  return data.evaluation
}

export async function deleteEvaluation(id: string): Promise<void> {
  await apiFetch(`/evaluations/${id}`, { method: 'DELETE' })
}

export async function listBehaviors(params?: {
  studentId?: string | null
  type?: BehaviorType | null
}): Promise<Behavior[]> {
  const search = new URLSearchParams()
  if (params?.studentId) search.set('studentId', params.studentId)
  if (params?.type) search.set('type', params.type)
  const qs = search.toString() ? `?${search.toString()}` : ''
  const data = await apiFetch<{ behaviors: Behavior[] }>(`/behaviors${qs}`)
  return data.behaviors
}

export async function createBehavior(payload: {
  studentId: string
  type: BehaviorType
  description: string
  date?: string
}): Promise<Behavior> {
  const data = await apiFetch<{ behavior: Behavior }>('/behaviors', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
  return data.behavior
}

export async function deleteBehavior(id: string): Promise<void> {
  await apiFetch(`/behaviors/${id}`, { method: 'DELETE' })
}

export async function fetchStudentReport(studentId: string): Promise<StudentReport> {
  const data = await apiFetch<{ report: StudentReport }>(
    `/students/${studentId}/report`,
  )
  return data.report
}

export type PaymentStatus = 'due' | 'paid' | 'overdue'
export type Payment = {
  id: string
  studentId: string | null
  studentName: string | null
  guardianName: string | null
  guardianPhone: string | null
  branchId: string
  branchName: string | null
  feeType: string
  amount: number
  dueDate: string
  paidDate: string | null
  status: PaymentStatus
  method: 'cash' | 'card' | 'transfer' | 'other'
  note: string
}
export type Expense = {
  id: string
  branchId: string
  branchName: string | null
  category: 'supplies' | 'maintenance' | 'utilities' | 'rent' | 'transport' | 'other'
  amount: number
  date: string
  description: string
  attachmentUrl: string
}
export type FinanceSummary = {
  revenue: number
  canteenRevenue: number
  tuitionRevenue: number
  expenses: number
  payroll: number
  outstanding: number
  net: number
}

export type DashboardOverview = {
  generatedAt: string
  canViewFinance: boolean
  scope: { branchId: string | null; branchName: string | null }
  kpis: {
    activeStudents: number
    activeTeachers: number
    activeClasses: number
    todayPresent: number
    todayAbsent: number
    todayLate: number
    todayUnmarked: number
    todayRate: number
    monthRevenue: number
    monthNet: number
    outstandingFees: number
    pendingPayroll: number
    overdueCount: number
  }
  attendanceTrend: {
    date: string
    present: number
    absent: number
    late: number
  }[]
  finance: FinanceSummary | null
  recentStudents: {
    id: string
    name: string
    className: string | null
    createdAt: string
  }[]
  alerts: {
    type: 'warning' | 'info' | 'danger'
    message: string
    href?: string
  }[]
}

export async function fetchDashboardOverview(branchId?: string | null) {
  return apiFetch<{ overview: DashboardOverview }>(
    `/dashboard/overview${listQuery({ branchId })}`,
  )
}

export async function listPayments(params?: {
  branchId?: string | null
  status?: PaymentStatus | null
  page?: number
  limit?: number
  search?: string
}) {
  return apiFetch<{ payments: Payment[] } & PaginatedMeta>(
    `/payments${listQuery(params ?? undefined)}`,
  )
}
export async function createPayment(payload: {
  studentId?: string | null
  branchId?: string | null
  feeType?: string
  amount: number
  dueDate: string
  paidDate?: string | null
  status?: PaymentStatus
  method?: Payment['method']
  note?: string
}) {
  const data = await apiFetch<{ payment: Payment }>('/payments', { method: 'POST', body: JSON.stringify(payload) })
  return data.payment
}
export async function markPaymentPaid(id: string) {
  const data = await apiFetch<{ payment: Payment }>(`/payments/${id}/pay`, { method: 'POST' })
  return data.payment
}
export async function updatePayment(
  id: string,
  payload: Partial<{
    feeType: string
    amount: number
    dueDate: string
    status: PaymentStatus
    method: Payment['method']
    note: string
  }>,
) {
  const data = await apiFetch<{ payment: Payment }>(`/payments/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  })
  return data.payment
}
export async function deletePayment(id: string) {
  await apiFetch(`/payments/${id}`, { method: 'DELETE' })
}
export async function listExpenses(params?: {
  branchId?: string | null
  page?: number
  limit?: number
  search?: string
}) {
  return apiFetch<{ expenses: Expense[] } & PaginatedMeta>(
    `/expenses${listQuery(params ?? undefined)}`,
  )
}
export async function createExpense(payload: {
  branchId?: string; category: Expense['category']; amount: number; date: string
  description?: string; attachmentUrl?: string
}) {
  const data = await apiFetch<{ expense: Expense }>('/expenses', { method: 'POST', body: JSON.stringify(payload) })
  return data.expense
}
export async function updateExpense(
  id: string,
  payload: Partial<{
    category: Expense['category']
    amount: number
    date: string
    description: string
    attachmentUrl: string
  }>,
) {
  const data = await apiFetch<{ expense: Expense }>(`/expenses/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  })
  return data.expense
}
export async function deleteExpense(id: string) {
  await apiFetch(`/expenses/${id}`, { method: 'DELETE' })
}
export async function fetchFinanceSummary(params?: { branchId?: string | null; dateFrom?: string; dateTo?: string }) {
  const search = new URLSearchParams()
  if (params?.branchId) search.set('branchId', params.branchId)
  if (params?.dateFrom) search.set('dateFrom', params.dateFrom)
  if (params?.dateTo) search.set('dateTo', params.dateTo)
  return apiFetch<FinanceSummary>(`/payments/summary${search.size ? `?${search}` : ''}`)
}

/** LMS */
export type LmsClassSummary = {
  id: string
  name: string
  branchId: string
  subjectCount: number
  publishedLessonCount: number
}

export type LmsSubject = {
  id: string
  classId: string
  branchId: string
  name: string
  order: number
  status: 'active' | 'inactive'
  lessonCount: number
  className?: string | null
  createdAt: string
  updatedAt: string
}

export type LmsLesson = {
  id: string
  subjectId: string
  classId: string
  branchId: string
  title: string
  order: number
  published: boolean
  pdfUrl: string
  videoUrl: string
  homeworkText: string
  homeworkDueAt: string | null
  quizUrl: string
  meetingUrl: string
  textbookId: string | null
  textbookTitle: string | null
  pageFrom: number | null
  pageTo: number | null
  hasOpenHomework: boolean
  subjectName?: string | null
  createdAt: string
  updatedAt: string
}

export type LmsTextbook = {
  id: string
  subjectId: string
  classId: string
  branchId: string
  title: string
  fileUrl: string
  notes: string
}

export type ParentAccountStatus = {
  linked: boolean
  parentId: string | null
  parentName: string | null
  phone: string
  status: 'active' | 'inactive' | null
  linkedChildrenCount: number
}

export type ParentChild = {
  id: string
  name: string
  classId: string | null
  className: string | null
  openHomeworkCount: number
  photoUrl: string
}

export type ParentCurriculum = {
  studentId: string
  studentName?: string
  classId: string | null
  className: string | null
  subjects: (LmsSubject & { lessons: LmsLesson[]; textbooks?: LmsTextbook[] })[]
}

export async function listLmsClasses(branchId?: string | null): Promise<LmsClassSummary[]> {
  const data = await apiFetch<{ classes: LmsClassSummary[] }>(
    `/lms/classes${listQuery({ branchId })}`,
  )
  return data.classes
}

export async function listLmsSubjects(classId: string): Promise<LmsSubject[]> {
  const data = await apiFetch<{ subjects: LmsSubject[] }>(
    `/lms/classes/${classId}/subjects`,
  )
  return data.subjects
}

export async function createLmsSubject(
  classId: string,
  payload: { name: string; order?: number; status?: 'active' | 'inactive' },
): Promise<LmsSubject> {
  const data = await apiFetch<{ subject: LmsSubject }>(
    `/lms/classes/${classId}/subjects`,
    { method: 'POST', body: JSON.stringify(payload) },
  )
  return data.subject
}

export async function getLmsSubject(id: string): Promise<LmsSubject> {
  const data = await apiFetch<{ subject: LmsSubject }>(`/lms/subjects/${id}`)
  return data.subject
}

export async function updateLmsSubject(
  id: string,
  payload: Partial<{ name: string; order: number; status: 'active' | 'inactive' }>,
): Promise<LmsSubject> {
  const data = await apiFetch<{ subject: LmsSubject }>(`/lms/subjects/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  })
  return data.subject
}

export async function deleteLmsSubject(id: string): Promise<void> {
  await apiFetch(`/lms/subjects/${id}`, { method: 'DELETE' })
}

export async function listLmsLessons(subjectId: string): Promise<LmsLesson[]> {
  const data = await apiFetch<{ lessons: LmsLesson[] }>(
    `/lms/subjects/${subjectId}/lessons`,
  )
  return data.lessons
}

export async function createLmsLesson(
  subjectId: string,
  payload: {
    title: string
    order?: number
    published?: boolean
    pdfUrl?: string
    videoUrl?: string
    homeworkText?: string
    homeworkDueAt?: string | null
    quizUrl?: string
    meetingUrl?: string
    textbookId?: string | null
    pageFrom?: number | null
    pageTo?: number | null
  },
): Promise<LmsLesson> {
  const data = await apiFetch<{ lesson: LmsLesson }>(
    `/lms/subjects/${subjectId}/lessons`,
    { method: 'POST', body: JSON.stringify(payload) },
  )
  return data.lesson
}

export async function updateLmsLesson(
  id: string,
  payload: Partial<{
    title: string
    order: number
    published: boolean
    pdfUrl: string
    videoUrl: string
    homeworkText: string
    homeworkDueAt: string | null
    quizUrl: string
    meetingUrl: string
    textbookId: string | null
    pageFrom: number | null
    pageTo: number | null
  }>,
): Promise<LmsLesson> {
  const data = await apiFetch<{ lesson: LmsLesson }>(`/lms/lessons/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  })
  return data.lesson
}

export async function deleteLmsLesson(id: string): Promise<void> {
  await apiFetch(`/lms/lessons/${id}`, { method: 'DELETE' })
}

export async function getStudentParentAccount(
  studentId: string,
): Promise<ParentAccountStatus> {
  const data = await apiFetch<{ parentAccount: ParentAccountStatus }>(
    `/students/${studentId}/parent-account`,
  )
  return data.parentAccount
}

export async function createOrLinkStudentParentAccount(studentId: string): Promise<{
  status: ParentAccountStatus
  temporaryPassword: string | null
  created: boolean
}> {
  return apiFetch(`/students/${studentId}/parent-account`, { method: 'POST' })
}

export async function listParentChildren(): Promise<ParentChild[]> {
  const data = await apiFetch<{ children: ParentChild[] }>('/lms/parent/children')
  return data.children
}

export async function getParentCurriculum(
  studentId: string,
): Promise<ParentCurriculum> {
  const data = await apiFetch<{ curriculum: ParentCurriculum }>(
    `/lms/parent/children/${studentId}/curriculum`,
  )
  return data.curriculum
}

export async function getParentLesson(id: string): Promise<LmsLesson> {
  const data = await apiFetch<{ lesson: LmsLesson }>(`/lms/parent/lessons/${id}`)
  return data.lesson
}

export async function listLmsTextbooks(subjectId: string): Promise<LmsTextbook[]> {
  const data = await apiFetch<{ textbooks: LmsTextbook[] }>(
    `/lms/subjects/${subjectId}/textbooks`,
  )
  return data.textbooks
}

export async function createLmsTextbook(
  subjectId: string,
  payload: { title: string; fileUrl?: string; notes?: string },
): Promise<LmsTextbook> {
  const data = await apiFetch<{ textbook: LmsTextbook }>(
    `/lms/subjects/${subjectId}/textbooks`,
    { method: 'POST', body: JSON.stringify(payload) },
  )
  return data.textbook
}

export async function deleteLmsTextbook(id: string): Promise<void> {
  await apiFetch(`/lms/textbooks/${id}`, { method: 'DELETE' })
}

export type MeetingAudience = 'parents' | 'teachers' | 'both'
export type Meeting = {
  id: string
  branchId: string
  branchName: string | null
  title: string
  audience: MeetingAudience
  meetingUrl: string
  startsAt: string
  notes: string
  createdByName: string | null
}

export async function listMeetings(branchId?: string | null): Promise<Meeting[]> {
  const data = await apiFetch<{ meetings: Meeting[] }>(
    `/meetings${listQuery({ branchId })}`,
  )
  return data.meetings
}

export async function listParentMeetings(): Promise<Meeting[]> {
  const data = await apiFetch<{ meetings: Meeting[] }>('/meetings/parent')
  return data.meetings
}

export async function createMeeting(payload: {
  branchId: string
  title: string
  audience: MeetingAudience
  meetingUrl?: string
  startsAt: string
  notes?: string
}): Promise<Meeting> {
  const data = await apiFetch<{ meeting: Meeting }>('/meetings', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
  return data.meeting
}

export async function updateMeeting(
  id: string,
  payload: Partial<{
    title: string
    audience: MeetingAudience
    meetingUrl: string
    startsAt: string
    notes: string
  }>,
): Promise<Meeting> {
  const data = await apiFetch<{ meeting: Meeting }>(`/meetings/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  })
  return data.meeting
}

export async function deleteMeeting(id: string): Promise<void> {
  await apiFetch(`/meetings/${id}`, { method: 'DELETE' })
}

export type TransportKind = 'to_nursery' | 'from_nursery' | 'round_trip' | 'trip'
export type TransportRoute = {
  id: string
  branchId: string
  branchName: string | null
  name: string
  busName: string
  driverId: string | null
  driverName: string
  kind: TransportKind
  studentIds: string[]
  studentNames: string[]
  feeAmount: number
  durationMonths: number
  notes: string
  status: 'active' | 'inactive'
}

export async function listTransportRoutes(branchId?: string | null): Promise<TransportRoute[]> {
  const data = await apiFetch<{ routes: TransportRoute[] }>(
    `/transport${listQuery({ branchId })}`,
  )
  return data.routes
}

export async function createTransportRoute(payload: {
  branchId: string
  name: string
  busName?: string
  driverId?: string | null
  driverName?: string
  kind: TransportKind
  studentIds?: string[]
  feeAmount?: number
  durationMonths?: number
  notes?: string
  status?: 'active' | 'inactive'
}): Promise<TransportRoute> {
  const data = await apiFetch<{ route: TransportRoute }>('/transport', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
  return data.route
}

export async function updateTransportRoute(
  id: string,
  payload: Partial<{
    name: string
    busName: string
    driverId: string | null
    driverName: string
    kind: TransportKind
    studentIds: string[]
    feeAmount: number
    durationMonths: number
    notes: string
    status: 'active' | 'inactive'
  }>,
): Promise<TransportRoute> {
  const data = await apiFetch<{ route: TransportRoute }>(`/transport/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  })
  return data.route
}

export async function deleteTransportRoute(id: string): Promise<void> {
  await apiFetch(`/transport/${id}`, { method: 'DELETE' })
}

export { API_URL }
