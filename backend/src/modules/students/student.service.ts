import { z } from 'zod'
import mongoose from 'mongoose'
import {
  Student,
  GUARDIAN_RELATIONS,
  STUDENT_STATUSES,
  STUDENT_GENDERS,
  DELIVERY_METHODS,
  FEE_CYCLES,
  ENROLLMENT_PAYMENT_METHODS,
  NURSERY_SHIFTS,
} from './student.model.js'
import { Branch } from '../branches/branch.model.js'
import { ClassRoom } from '../classes/class.model.js'
import type { AuthUser } from '../users/user.types.js'
import { HttpError } from '../users/user.types.js'
import { paginated, parsePagination, searchFilter } from '../../lib/pagination.js'

const parentSchema = z.object({
  name: z.string().optional().default(''),
  qualification: z.string().optional().default(''),
  job: z.string().optional().default(''),
  phone: z.string().optional().default(''),
  idFrontUrl: z.string().optional().default(''),
  idBackUrl: z.string().optional().default(''),
})

const pickupSchema = z.object({
  method: z.enum([...DELIVERY_METHODS, '']).optional().default(''),
  authorizedName: z.string().optional().default(''),
  authorizedRelation: z.string().optional().default(''),
})

const healthSchema = z.object({
  diseases: z.string().optional().default(''),
  allergies: z.string().optional().default(''),
  otherNotes: z.string().optional().default(''),
})

const emptyParent = {
  name: '',
  qualification: '',
  job: '',
  phone: '',
  idFrontUrl: '',
  idBackUrl: '',
}

const emptyPickup = {
  method: '' as const,
  authorizedName: '',
  authorizedRelation: '',
}

const emptyHealth = {
  diseases: '',
  allergies: '',
  otherNotes: '',
}

export type ParentDto = typeof emptyParent
export type PickupDto = {
  method: (typeof DELIVERY_METHODS)[number] | ''
  authorizedName: string
  authorizedRelation: string
}
export type HealthDto = typeof emptyHealth

const applicationFields = {
  gender: z.enum([...STUDENT_GENDERS, '']).optional().default(''),
  address: z.string().optional().default(''),
  father: parentSchema.optional().default(emptyParent),
  mother: parentSchema.optional().default(emptyParent),
  pickup: pickupSchema.optional().default(emptyPickup),
  health: healthSchema.optional().default(emptyHealth),
  applicationConsent: z.boolean().optional(),
  feeCycle: z.enum([...FEE_CYCLES, '']).optional().default(''),
  nurseryShift: z.enum([...NURSERY_SHIFTS, '']).optional().default(''),
  monthlyFee: z.coerce.number().min(0).optional().default(0),
  annualFee: z.coerce.number().min(0).optional().default(0),
  birthCertificateReceived: z.boolean().optional().default(false),
  birthCertificateUrl: z.string().optional().default(''),
  receivedUniform: z.boolean().optional().default(false),
  receivedBooks: z.boolean().optional().default(false),
  enrollmentPaymentMethod: z
    .enum([...ENROLLMENT_PAYMENT_METHODS, ''])
    .optional()
    .default(''),
  paymentReceiptUrl: z.string().optional().default(''),
}

export const createStudentSchema = z
  .object({
    name: z.string().min(2),
    dob: z.coerce.date(),
    photoUrl: z.string().optional().default(''),
    branchId: z.string().min(1),
    classId: z.string().nullable().optional(),
    guardianName: z.string().min(2).optional(),
    guardianPhone: z.string().min(5).optional(),
    guardianRelation: z.enum(GUARDIAN_RELATIONS).optional(),
    medicalNotes: z.string().optional().default(''),
    enrollmentDate: z.coerce.date().optional(),
    status: z.enum(STUDENT_STATUSES).optional().default('active'),
    ...applicationFields,
  })
  .superRefine((data, ctx) => {
    const name = (
      data.guardianName?.trim() ||
      data.father.name.trim() ||
      data.mother.name.trim()
    )
    const phone = (
      data.guardianPhone?.trim() ||
      data.father.phone.trim() ||
      data.mother.phone.trim()
    )
    if (name.length < 2) {
      ctx.addIssue({
        code: 'custom',
        message: 'اسم الأم أو ولي الأمر مطلوب',
        path: ['mother', 'name'],
      })
    }
    if (phone.length < 5) {
      ctx.addIssue({
        code: 'custom',
        message: 'رقم هاتف الأب أو الأم مطلوب',
        path: ['father', 'phone'],
      })
    }
    if (!data.applicationConsent) {
      ctx.addIssue({
        code: 'custom',
        message: 'يجب الموافقة على تعليمات التسجيل',
        path: ['applicationConsent'],
      })
    }
  })

export const updateStudentSchema = z.object({
  name: z.string().min(2).optional(),
  dob: z.coerce.date().optional(),
  photoUrl: z.string().optional(),
  branchId: z.string().min(1).optional(),
  classId: z.string().nullable().optional(),
  guardianName: z.string().min(2).optional(),
  guardianPhone: z.string().min(5).optional(),
  guardianRelation: z.enum(GUARDIAN_RELATIONS).optional(),
  medicalNotes: z.string().optional(),
  enrollmentDate: z.coerce.date().optional(),
  status: z.enum(STUDENT_STATUSES).optional(),
  gender: z.enum([...STUDENT_GENDERS, '']).optional(),
  address: z.string().optional(),
  father: parentSchema.optional(),
  mother: parentSchema.optional(),
  pickup: pickupSchema.optional(),
  health: healthSchema.optional(),
  applicationConsent: z.boolean().optional(),
  feeCycle: z.enum([...FEE_CYCLES, '']).optional(),
  nurseryShift: z.enum([...NURSERY_SHIFTS, '']).optional(),
  monthlyFee: z.coerce.number().min(0).optional(),
  annualFee: z.coerce.number().min(0).optional(),
  birthCertificateReceived: z.boolean().optional(),
  birthCertificateUrl: z.string().optional(),
  receivedUniform: z.boolean().optional(),
  receivedBooks: z.boolean().optional(),
  enrollmentPaymentMethod: z.enum([...ENROLLMENT_PAYMENT_METHODS, '']).optional(),
  paymentReceiptUrl: z.string().optional(),
})

export type StudentDto = {
  id: string
  name: string
  dob: string
  gender: (typeof STUDENT_GENDERS)[number] | ''
  address: string
  photoUrl: string
  branchId: string
  branchName: string | null
  classId: string | null
  className: string | null
  father: ParentDto
  mother: ParentDto
  pickup: PickupDto
  health: HealthDto
  guardianName: string
  guardianPhone: string
  guardianRelation: (typeof GUARDIAN_RELATIONS)[number]
  medicalNotes: string
  enrollmentDate: string
  applicationConsentAt: string | null
  feeCycle: (typeof FEE_CYCLES)[number] | ''
  nurseryShift: (typeof NURSERY_SHIFTS)[number] | ''
  monthlyFee: number
  annualFee: number
  birthCertificateReceived: boolean
  birthCertificateUrl: string
  receivedUniform: boolean
  receivedBooks: boolean
  enrollmentPaymentMethod: (typeof ENROLLMENT_PAYMENT_METHODS)[number] | ''
  paymentReceiptUrl: string
  status: (typeof STUDENT_STATUSES)[number]
  feePlanId: string | null
  createdAt: string
  updatedAt: string
}

function normalizeParent(value?: Partial<ParentDto> | null): ParentDto {
  return {
    name: value?.name?.trim() ?? '',
    qualification: value?.qualification?.trim() ?? '',
    job: value?.job?.trim() ?? '',
    phone: value?.phone?.trim() ?? '',
    idFrontUrl: value?.idFrontUrl?.trim() ?? '',
    idBackUrl: value?.idBackUrl?.trim() ?? '',
  }
}

function normalizePickup(value?: Partial<PickupDto> | null): PickupDto {
  return {
    method: value?.method === 'nursery' || value?.method === 'guardian' ? value.method : '',
    authorizedName: value?.authorizedName?.trim() ?? '',
    authorizedRelation: value?.authorizedRelation?.trim() ?? '',
  }
}

function normalizeHealth(value?: Partial<HealthDto> | null): HealthDto {
  return {
    diseases: value?.diseases?.trim() ?? '',
    allergies: value?.allergies?.trim() ?? '',
    otherNotes: value?.otherNotes?.trim() ?? '',
  }
}

function composeMedicalNotes(health: HealthDto, fallback = '') {
  const parts: string[] = []
  if (health.diseases) parts.push(`أمراض: ${health.diseases}`)
  if (health.allergies) parts.push(`حساسية: ${health.allergies}`)
  if (health.otherNotes) parts.push(health.otherNotes)
  return parts.length ? parts.join('\n') : fallback
}

function resolveGuardian(input: {
  guardianName?: string
  guardianPhone?: string
  guardianRelation?: (typeof GUARDIAN_RELATIONS)[number]
  father: ParentDto
  mother: ParentDto
}) {
  const guardianName = (
    input.guardianName?.trim() ||
    input.father.name ||
    input.mother.name
  ).trim()
  const guardianPhone = (
    input.guardianPhone?.trim() ||
    input.father.phone ||
    input.mother.phone
  ).trim()

  let guardianRelation = input.guardianRelation
  if (!guardianRelation) {
    if (input.father.phone && guardianPhone === input.father.phone) {
      guardianRelation = 'father'
    } else if (input.mother.phone && guardianPhone === input.mother.phone) {
      guardianRelation = 'mother'
    } else {
      guardianRelation = 'guardian'
    }
  }

  if (guardianName.length < 2) {
    throw new HttpError(400, 'اسم الأم أو ولي الأمر مطلوب')
  }
  if (guardianPhone.length < 5) {
    throw new HttpError(400, 'رقم هاتف الأب أو الأم مطلوب')
  }

  return { guardianName, guardianPhone, guardianRelation }
}

function assertObjectId(id: string | null | undefined, field: string) {
  if (id == null || id === '') return null
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new HttpError(400, `Invalid ${field}`)
  }
  return id
}

function resolveBranchScope(actor: AuthUser, requestedBranchId?: string | null) {
  if (actor.role === 'super_admin') {
    return requestedBranchId ?? null
  }
  if (!actor.branchId) {
    throw new HttpError(403, 'No branch assigned')
  }
  if (requestedBranchId && requestedBranchId !== actor.branchId) {
    throw new HttpError(403, 'Insufficient permissions')
  }
  return actor.branchId
}

async function teacherClassIds(teacherId: string): Promise<string[]> {
  const classes = await ClassRoom.find({
    teacherIds: teacherId,
    status: 'active',
  }).select('_id')
  return classes.map((c) => c._id.toString())
}

async function assertClassInBranch(classId: string | null, branchId: string) {
  if (!classId) return
  const classroom = await ClassRoom.findById(classId)
  if (!classroom || classroom.status !== 'active') {
    throw new HttpError(400, 'Class not found or inactive')
  }
  if (classroom.branchId.toString() !== branchId) {
    throw new HttpError(400, 'Class must belong to the student branch')
  }
}

export async function toStudentDto(doc: {
  _id: { toString(): string }
  name: string
  dob: Date
  gender?: (typeof STUDENT_GENDERS)[number] | '' | null
  address?: string | null
  photoUrl?: string | null
  branchId: { toString(): string }
  classId?: { toString(): string } | null
  father?: Partial<ParentDto> | null
  mother?: Partial<ParentDto> | null
  pickup?: Partial<PickupDto> | null
  health?: Partial<HealthDto> | null
  guardianName: string
  guardianPhone: string
  guardianRelation: (typeof GUARDIAN_RELATIONS)[number]
  medicalNotes?: string | null
  enrollmentDate: Date
  applicationConsentAt?: Date | null
  feeCycle?: (typeof FEE_CYCLES)[number] | '' | null
  nurseryShift?: (typeof NURSERY_SHIFTS)[number] | '' | null
  monthlyFee?: number | null
  annualFee?: number | null
  birthCertificateReceived?: boolean | null
  birthCertificateUrl?: string | null
  receivedUniform?: boolean | null
  receivedBooks?: boolean | null
  enrollmentPaymentMethod?: (typeof ENROLLMENT_PAYMENT_METHODS)[number] | '' | null
  paymentReceiptUrl?: string | null
  status: (typeof STUDENT_STATUSES)[number]
  feePlanId?: { toString(): string } | null
  createdAt?: Date
  updatedAt?: Date
}): Promise<StudentDto> {
  const branchId = doc.branchId.toString()
  const classId = doc.classId ? doc.classId.toString() : null

  const [branch, classroom] = await Promise.all([
    Branch.findById(branchId).select('name'),
    classId ? ClassRoom.findById(classId).select('name') : Promise.resolve(null),
  ])

  return {
    id: doc._id.toString(),
    name: doc.name,
    dob: doc.dob.toISOString(),
    gender: doc.gender === 'boy' || doc.gender === 'girl' ? doc.gender : '',
    address: doc.address ?? '',
    photoUrl: doc.photoUrl ?? '',
    branchId,
    branchName: branch?.name ?? null,
    classId,
    className: classroom?.name ?? null,
    father: normalizeParent(doc.father),
    mother: normalizeParent(doc.mother),
    pickup: normalizePickup(doc.pickup),
    health: normalizeHealth(doc.health),
    guardianName: doc.guardianName,
    guardianPhone: doc.guardianPhone,
    guardianRelation: doc.guardianRelation,
    medicalNotes: doc.medicalNotes ?? '',
    enrollmentDate: doc.enrollmentDate.toISOString(),
    applicationConsentAt: doc.applicationConsentAt
      ? doc.applicationConsentAt.toISOString()
      : null,
    feeCycle: doc.feeCycle === 'monthly' || doc.feeCycle === 'annual' ? doc.feeCycle : '',
    nurseryShift:
      doc.nurseryShift === 'morning' ||
      doc.nurseryShift === 'evening' ||
      doc.nurseryShift === 'both'
        ? doc.nurseryShift
        : '',
    monthlyFee: Number(doc.monthlyFee ?? 0),
    annualFee: Number(doc.annualFee ?? 0),
    birthCertificateReceived: Boolean(doc.birthCertificateReceived),
    birthCertificateUrl: doc.birthCertificateUrl ?? '',
    receivedUniform: Boolean(doc.receivedUniform),
    receivedBooks: Boolean(doc.receivedBooks),
    enrollmentPaymentMethod:
      doc.enrollmentPaymentMethod === 'cash' || doc.enrollmentPaymentMethod === 'wallet'
        ? doc.enrollmentPaymentMethod
        : '',
    paymentReceiptUrl: doc.paymentReceiptUrl ?? '',
    status: doc.status,
    feePlanId: doc.feePlanId ? doc.feePlanId.toString() : null,
    createdAt: (doc.createdAt ?? new Date()).toISOString(),
    updatedAt: (doc.updatedAt ?? new Date()).toISOString(),
  }
}

export async function listStudents(
  actor: AuthUser,
  query: {
    branchId?: string | null
    classId?: string | null
    status?: string | null
    page?: unknown
    limit?: unknown
    search?: unknown
  },
) {
  const filter: Record<string, unknown> = {}
  const { page, limit, skip, search } = parsePagination(query)

  if (actor.role === 'teacher') {
    const classIds = await teacherClassIds(actor.id)
    if (classIds.length === 0) {
      return paginated<StudentDto>([], 0, page, limit)
    }
    if (query.classId) {
      if (!classIds.includes(query.classId)) {
        throw new HttpError(403, 'Insufficient permissions')
      }
      filter.classId = query.classId
    } else {
      filter.classId = { $in: classIds }
    }
    if (actor.branchId) filter.branchId = actor.branchId
  } else {
    const branchId = resolveBranchScope(actor, query.branchId ?? null)
    if (branchId) filter.branchId = branchId
    if (query.classId) {
      assertObjectId(query.classId, 'classId')
      filter.classId = query.classId
    }
  }

  if (query.status && STUDENT_STATUSES.includes(query.status as (typeof STUDENT_STATUSES)[number])) {
    filter.status = query.status
  }

  const searchClause = searchFilter(search, [
    'name',
    'guardianName',
    'guardianPhone',
    'address',
    'father.name',
    'father.phone',
    'mother.name',
    'mother.phone',
  ])
  if (searchClause) Object.assign(filter, searchClause)

  const [total, students] = await Promise.all([
    Student.countDocuments(filter),
    Student.find(filter).sort({ name: 1 }).skip(skip).limit(limit),
  ])

  const items = await Promise.all(students.map((s) => toStudentDto(s)))
  return { ...paginated(items, total, page, limit), students: items }
}

export async function getStudent(actor: AuthUser, id: string) {
  assertObjectId(id, 'id')
  const student = await Student.findById(id)
  if (!student) throw new HttpError(404, 'Student not found')

  if (actor.role === 'teacher') {
    const classIds = await teacherClassIds(actor.id)
    const classId = student.classId ? student.classId.toString() : null
    if (!classId || !classIds.includes(classId)) {
      throw new HttpError(403, 'Insufficient permissions')
    }
  } else {
    resolveBranchScope(actor, student.branchId.toString())
  }

  return toStudentDto(student)
}

export async function getStudentDtoById(id: string) {
  assertObjectId(id, 'id')
  const student = await Student.findById(id)
  if (!student) throw new HttpError(404, 'Student not found')
  return toStudentDto(student)
}

export async function createStudent(
  actor: AuthUser,
  input: z.infer<typeof createStudentSchema>,
) {
  if (actor.role !== 'super_admin' && actor.role !== 'branch_manager') {
    throw new HttpError(403, 'Insufficient permissions')
  }

  const branchId = resolveBranchScope(actor, input.branchId)
  if (!branchId) throw new HttpError(400, 'branchId is required')
  assertObjectId(branchId, 'branchId')

  const branch = await Branch.findById(branchId)
  if (!branch || branch.status !== 'active') {
    throw new HttpError(400, 'Branch not found or inactive')
  }

  const classId = assertObjectId(input.classId ?? null, 'classId')
  await assertClassInBranch(classId, branchId)

  const father = normalizeParent(input.father)
  const mother = normalizeParent(input.mother)
  const pickup = normalizePickup(input.pickup)
  const health = normalizeHealth(input.health)
  const guardian = resolveGuardian({
    guardianName: input.guardianName,
    guardianPhone: input.guardianPhone,
    guardianRelation: input.guardianRelation,
    father,
    mother,
  })

  const student = await Student.create({
    name: input.name,
    dob: input.dob,
    gender: input.gender ?? '',
    address: input.address ?? '',
    photoUrl: input.photoUrl ?? '',
    branchId,
    classId,
    father,
    mother,
    pickup,
    health,
    guardianName: guardian.guardianName,
    guardianPhone: guardian.guardianPhone,
    guardianRelation: guardian.guardianRelation,
    medicalNotes: composeMedicalNotes(health, input.medicalNotes ?? ''),
    enrollmentDate: input.enrollmentDate ?? new Date(),
    applicationConsentAt: input.applicationConsent ? new Date() : null,
    feeCycle: input.feeCycle ?? '',
    nurseryShift: input.nurseryShift ?? '',
    monthlyFee: input.monthlyFee ?? 0,
    annualFee: input.annualFee ?? 0,
    birthCertificateReceived: input.birthCertificateReceived ?? false,
    birthCertificateUrl: input.birthCertificateUrl ?? '',
    receivedUniform: input.receivedUniform ?? false,
    receivedBooks: input.receivedBooks ?? false,
    enrollmentPaymentMethod: input.enrollmentPaymentMethod ?? '',
    paymentReceiptUrl: input.paymentReceiptUrl ?? '',
    status: input.status ?? 'active',
  })

  return toStudentDto(student)
}

export async function updateStudent(
  actor: AuthUser,
  id: string,
  input: z.infer<typeof updateStudentSchema>,
) {
  if (actor.role !== 'super_admin' && actor.role !== 'branch_manager') {
    throw new HttpError(403, 'Insufficient permissions')
  }

  assertObjectId(id, 'id')
  const student = await Student.findById(id)
  if (!student) throw new HttpError(404, 'Student not found')

  resolveBranchScope(actor, student.branchId.toString())

  let nextBranchId = student.branchId.toString()
  if (input.branchId !== undefined && input.branchId !== nextBranchId) {
    if (actor.role !== 'super_admin') {
      throw new HttpError(403, 'Cannot move student to another branch')
    }
    const branchId = assertObjectId(input.branchId, 'branchId')
    if (!branchId) throw new HttpError(400, 'branchId is required')
    const branch = await Branch.findById(branchId)
    if (!branch) throw new HttpError(400, 'Branch not found')
    student.branchId = new mongoose.Types.ObjectId(branchId) as typeof student.branchId
    nextBranchId = branchId
    // Clear class when moving branches unless a new class is provided
    if (input.classId === undefined) {
      student.classId = null
    }
  }

  if (input.classId !== undefined) {
    const classId = assertObjectId(input.classId, 'classId')
    await assertClassInBranch(classId, nextBranchId)
    student.classId = classId as typeof student.classId
  }

  if (input.name !== undefined) student.name = input.name
  if (input.dob !== undefined) student.dob = input.dob
  if (input.gender !== undefined) student.gender = input.gender
  if (input.address !== undefined) student.address = input.address
  if (input.photoUrl !== undefined) student.photoUrl = input.photoUrl
  if (input.father !== undefined) student.set('father', normalizeParent(input.father))
  if (input.mother !== undefined) student.set('mother', normalizeParent(input.mother))
  if (input.pickup !== undefined) student.set('pickup', normalizePickup(input.pickup))
  if (input.health !== undefined) {
    const health = normalizeHealth(input.health)
    student.set('health', health)
    student.medicalNotes = composeMedicalNotes(
      health,
      input.medicalNotes ?? student.medicalNotes ?? '',
    )
  } else if (input.medicalNotes !== undefined) {
    student.medicalNotes = input.medicalNotes
  }
  if (input.applicationConsent) {
    student.applicationConsentAt = student.applicationConsentAt ?? new Date()
  }
  if (input.feeCycle !== undefined) student.feeCycle = input.feeCycle
  if (input.nurseryShift !== undefined) student.nurseryShift = input.nurseryShift
  if (input.monthlyFee !== undefined) student.monthlyFee = input.monthlyFee
  if (input.annualFee !== undefined) student.annualFee = input.annualFee
  if (input.birthCertificateReceived !== undefined) {
    student.birthCertificateReceived = input.birthCertificateReceived
  }
  if (input.birthCertificateUrl !== undefined) {
    student.birthCertificateUrl = input.birthCertificateUrl
  }
  if (input.receivedUniform !== undefined) student.receivedUniform = input.receivedUniform
  if (input.receivedBooks !== undefined) student.receivedBooks = input.receivedBooks
  if (input.enrollmentPaymentMethod !== undefined) {
    student.enrollmentPaymentMethod = input.enrollmentPaymentMethod
  }
  if (input.paymentReceiptUrl !== undefined) {
    student.paymentReceiptUrl = input.paymentReceiptUrl
  }

  const nextFather = normalizeParent(student.father)
  const nextMother = normalizeParent(student.mother)
  if (
    input.guardianName !== undefined ||
    input.guardianPhone !== undefined ||
    input.guardianRelation !== undefined ||
    input.father !== undefined ||
    input.mother !== undefined
  ) {
    const guardian = resolveGuardian({
      guardianName: input.guardianName,
      guardianPhone: input.guardianPhone,
      guardianRelation: input.guardianRelation,
      father: nextFather,
      mother: nextMother,
    })
    student.guardianName = guardian.guardianName
    student.guardianPhone = guardian.guardianPhone
    student.guardianRelation = guardian.guardianRelation
  }

  if (input.enrollmentDate !== undefined) {
    student.enrollmentDate = input.enrollmentDate
  }
  if (input.status !== undefined) student.status = input.status

  await student.save()
  return toStudentDto(student)
}

export async function setStudentStatus(
  actor: AuthUser,
  id: string,
  status: (typeof STUDENT_STATUSES)[number],
) {
  return updateStudent(actor, id, { status })
}
