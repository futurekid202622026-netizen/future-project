export type Guardian = {
  id: string
  name: string
  phone: string
  email: string | null
  job: string
  qualification: string
  relation: 'father' | 'mother' | 'guardian' | 'other'
  isPrimary: boolean
  canPickup: boolean
  effectiveCanPickup?: boolean | null
  hasPortalAccount: boolean
  hasNationalId: boolean
}

export type Enrollment = {
  consentAt: string | null
  feeCycle: 'monthly' | 'annual' | null
  shift: 'morning' | 'evening' | 'both' | null
  monthlyFeeMinor: number
  annualFeeMinor: number
  currency: string
  deliveryMethod: 'nursery' | 'guardian' | null
  birthCertificateReceived: boolean | null
  birthCertificateFileId: string | null
  receivedUniform: boolean
  receivedBooks: boolean
  enrollmentPaymentMethod: 'cash' | 'wallet' | null
  paymentReceiptFileId: string | null
}

export type StudentProfile = {
  id: string
  branchId: string
  branchName: string | null
  classId: string | null
  className: string | null
  name: string
  dob: string
  gender: 'boy' | 'girl' | null
  address: string
  photoFileId: string | null
  status: 'active' | 'inactive' | 'withdrawn'
  enrollmentDate: string
  withdrawnOn: string | null
  guardians: Guardian[]
  health: { diseases: string; allergies: string; notes: string } | null
  enrollment: Enrollment | null
  pickups: { id: string; name: string; relation: string; phone: string | null }[]
}
