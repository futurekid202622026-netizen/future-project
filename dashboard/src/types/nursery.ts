export type Branch = {
  id: string
  name: string
  nameEn: string
  address: string
  phone: string
  managerId: string | null
  managerName: string | null
  capacity: number
  status: 'active' | 'inactive'
  createdAt: string
  updatedAt: string
}

export type ClassRoom = {
  id: string
  name: string
  branchId: string
  branchName: string | null
  teacherIds: string[]
  teacherNames: string[]
  capacity: number
  ageRange: { min: number; max: number }
  status: 'active' | 'inactive'
  createdAt: string
  updatedAt: string
}

export type StudentStatus = 'active' | 'inactive' | 'withdrawn'
export type GuardianRelation = 'father' | 'mother' | 'guardian' | 'other'
export type StudentGender = 'boy' | 'girl' | ''
export type DeliveryMethod = 'nursery' | 'guardian' | ''
export type FeeCycle = 'monthly' | 'annual' | ''
export type NurseryShift = 'morning' | 'evening' | 'both' | ''
export type EnrollmentPaymentMethod = 'cash' | 'wallet' | ''

export type StudentParent = {
  name: string
  qualification: string
  job: string
  phone: string
  idFrontUrl: string
  idBackUrl: string
}

export type StudentPickup = {
  method: DeliveryMethod
  authorizedName: string
  authorizedRelation: string
}

export type StudentHealth = {
  diseases: string
  allergies: string
  otherNotes: string
}

export type Student = {
  id: string
  name: string
  dob: string
  gender: StudentGender
  address: string
  photoUrl: string
  branchId: string
  branchName: string | null
  classId: string | null
  className: string | null
  father: StudentParent
  mother: StudentParent
  pickup: StudentPickup
  health: StudentHealth
  guardianName: string
  guardianPhone: string
  guardianRelation: GuardianRelation
  medicalNotes: string
  enrollmentDate: string
  applicationConsentAt: string | null
  feeCycle: FeeCycle
  nurseryShift: NurseryShift
  monthlyFee: number
  annualFee: number
  birthCertificateReceived: boolean
  birthCertificateUrl: string
  receivedUniform: boolean
  receivedBooks: boolean
  enrollmentPaymentMethod: EnrollmentPaymentMethod
  paymentReceiptUrl: string
  status: StudentStatus
  feePlanId: string | null
  createdAt: string
  updatedAt: string
}

export const GUARDIAN_LABELS_AR: Record<GuardianRelation, string> = {
  father: 'أب',
  mother: 'أم',
  guardian: 'ولي أمر',
  other: 'آخر',
}

export const GENDER_LABELS_AR: Record<Exclude<StudentGender, ''>, string> = {
  boy: 'ولد',
  girl: 'بنت',
}

export const DELIVERY_LABELS_AR: Record<Exclude<DeliveryMethod, ''>, string> = {
  nursery: 'الحضانة',
  guardian: 'بمعرفة ولي الأمر',
}

export const FEE_CYCLE_LABELS_AR: Record<Exclude<FeeCycle, ''>, string> = {
  monthly: 'شهري',
  annual: 'سنوي',
}

export const ENROLLMENT_PAYMENT_LABELS_AR: Record<
  Exclude<EnrollmentPaymentMethod, ''>,
  string
> = {
  cash: 'نقدي',
  wallet: 'كاش',
}

export const NURSERY_SHIFT_LABELS_AR: Record<Exclude<NurseryShift, ''>, string> = {
  morning: 'الفترة الصباحية (7:30 صباحاً : 1:00 ظهراً)',
  evening: 'الفترة المسائية (1:00 ظهراً : 4:00 عصراً)',
  both: 'الفترتان (صباحية ومسائية)',
}

export const emptyStudentParent = (): StudentParent => ({
  name: '',
  qualification: '',
  job: '',
  phone: '',
  idFrontUrl: '',
  idBackUrl: '',
})

export const emptyStudentPickup = (): StudentPickup => ({
  method: '',
  authorizedName: '',
  authorizedRelation: '',
})

export const emptyStudentHealth = (): StudentHealth => ({
  diseases: '',
  allergies: '',
  otherNotes: '',
})

export const STUDENT_STATUS_LABELS_AR: Record<StudentStatus, string> = {
  active: 'نشط',
  inactive: 'غير نشط',
  withdrawn: 'منسحب',
}

export type AttendanceStatus = 'present' | 'absent' | 'late'

export type AttendanceRecord = {
  id: string
  personType: 'student' | 'teacher'
  studentId: string | null
  teacherId: string | null
  personName: string | null
  branchId: string
  classId: string | null
  className: string | null
  date: string
  status: AttendanceStatus
  checkIn: string | null
  checkOut: string | null
  note: string
  markedBy: string
  createdAt: string
  updatedAt: string
}

export type AttendanceRosterItem = {
  studentId: string
  studentName: string
  attendance: AttendanceRecord | null
}

export type AttendanceSummary = {
  present: number
  absent: number
  late: number
  total: number
  rate: number
}

export const ATTENDANCE_STATUS_LABELS_AR: Record<AttendanceStatus, string> = {
  present: 'حاضر',
  absent: 'غائب',
  late: 'متأخر',
}

export type EvaluationCriterion = {
  name: string
  score: number
  note: string
}

export type Evaluation = {
  id: string
  studentId: string
  studentName: string | null
  branchId: string
  period: string
  ageGroup: string
  criteria: EvaluationCriterion[]
  overallNote: string
  averageScore: number
  evaluatedBy: string
  evaluatedByName: string | null
  createdAt: string
  updatedAt: string
}

export type BehaviorType = 'positive' | 'negative'

export type Behavior = {
  id: string
  studentId: string
  studentName: string | null
  branchId: string
  type: BehaviorType
  description: string
  reportedBy: string
  reportedByName: string | null
  date: string
  createdAt: string
  updatedAt: string
}

export type StudentReport = {
  generatedAt: string
  student: Student
  attendance: {
    currentMonth: string
    summary: AttendanceSummary
    recent: AttendanceRecord[]
  }
  evaluations: Evaluation[]
  behaviors: {
    positiveCount: number
    negativeCount: number
    items: Behavior[]
  }
}

export const BEHAVIOR_TYPE_LABELS_AR: Record<BehaviorType, string> = {
  positive: 'إيجابي',
  negative: 'سلبي',
}

export const AGE_GROUP_LABELS_AR: Record<string, string> = {
  '2-3': '٢–٣ سنوات',
  '3-4': '٣–٤ سنوات',
  '4-5': '٤–٥ سنوات',
  general: 'عام',
}
