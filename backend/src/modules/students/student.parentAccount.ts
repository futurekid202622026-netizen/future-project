import crypto from 'node:crypto'
import mongoose from 'mongoose'
import { Student } from './student.model.js'
import { User } from '../users/user.model.js'
import type { AuthUser } from '../users/user.types.js'
import { HttpError } from '../users/user.types.js'
import { hashPassword } from '../auth/auth.tokens.js'
import { getStudent } from './student.service.js'

function normalizePhone(phone: string) {
  return phone.trim().replace(/[\s\-()]/g, '')
}

function parentEmailFromPhone(phone: string) {
  const digits = normalizePhone(phone).replace(/\D/g, '') || 'unknown'
  return `parent.${digits}@parents.futurekid.local`
}

function generateTempPassword() {
  return `Fk${crypto.randomBytes(4).toString('hex')}!`
}

export type ParentAccountStatus = {
  linked: boolean
  parentId: string | null
  parentName: string | null
  phone: string
  status: 'active' | 'inactive' | null
  linkedChildrenCount: number
}

export async function getParentAccountStatus(
  actor: AuthUser,
  studentId: string,
): Promise<ParentAccountStatus> {
  const student = await getStudent(actor, studentId)
  const phone = normalizePhone(student.guardianPhone)

  const parent = await User.findOne({
    role: 'parent',
    linkedStudentIds: new mongoose.Types.ObjectId(student.id),
  })

  if (!parent) {
    return {
      linked: false,
      parentId: null,
      parentName: null,
      phone: student.guardianPhone,
      status: null,
      linkedChildrenCount: 0,
    }
  }

  return {
    linked: true,
    parentId: parent._id.toString(),
    parentName: parent.name,
    phone: parent.phone || phone,
    status: parent.status,
    linkedChildrenCount: parent.linkedStudentIds?.length ?? 0,
  }
}

export async function createOrLinkParentAccount(
  actor: AuthUser,
  studentId: string,
): Promise<{
  status: ParentAccountStatus
  temporaryPassword: string | null
  created: boolean
}> {
  if (actor.role !== 'super_admin' && actor.role !== 'branch_manager') {
    throw new HttpError(403, 'Insufficient permissions')
  }

  const studentDoc = await Student.findById(studentId)
  if (!studentDoc) throw new HttpError(404, 'Student not found')

  // Reuse access check via getStudent
  await getStudent(actor, studentId)

  const phoneRaw = studentDoc.guardianPhone?.trim()
  if (!phoneRaw || phoneRaw.length < 5) {
    throw new HttpError(400, 'رقم هاتف ولي الأمر غير موجود على ملف الطالب')
  }

  const phone = normalizePhone(phoneRaw)
  const studentObjectId = studentDoc._id

  let parent = await User.findOne({
    role: 'parent',
    $or: [
      { phone },
      { phone: phoneRaw },
      { linkedStudentIds: studentObjectId },
    ],
  }).select('+passwordHash')

  // Prefer exact phone match for linking siblings
  if (!parent) {
    parent = await User.findOne({
      role: 'parent',
      phone: { $in: [phone, phoneRaw] },
    }).select('+passwordHash')
  }

  if (parent) {
    const already = (parent.linkedStudentIds ?? []).some(
      (id) => id.toString() === studentObjectId.toString(),
    )
    if (!already) {
      parent.linkedStudentIds = [...(parent.linkedStudentIds ?? []), studentObjectId]
    }
    if (!parent.phone) parent.phone = phone
    if (parent.name === 'ولي أمر' && studentDoc.guardianName) {
      parent.name = studentDoc.guardianName
    }
    await parent.save()

    return {
      created: false,
      temporaryPassword: null,
      status: {
        linked: true,
        parentId: parent._id.toString(),
        parentName: parent.name,
        phone: parent.phone,
        status: parent.status,
        linkedChildrenCount: parent.linkedStudentIds?.length ?? 0,
      },
    }
  }

  const temporaryPassword = generateTempPassword()
  const email = parentEmailFromPhone(phone)

  const existingEmail = await User.findOne({ email })
  if (existingEmail) {
    throw new HttpError(
      409,
      'يوجد حساب مرتبط بهذا الرقم بالفعل. راجع المستخدمين أو غيّر رقم ولي الأمر',
    )
  }

  parent = await User.create({
    name: studentDoc.guardianName || 'ولي أمر',
    email,
    phone,
    passwordHash: await hashPassword(temporaryPassword),
    role: 'parent',
    branchId: studentDoc.branchId,
    status: 'active',
    linkedStudentIds: [studentObjectId],
    permissionOverrides: {},
  })

  return {
    created: true,
    temporaryPassword,
    status: {
      linked: true,
      parentId: parent._id.toString(),
      parentName: parent.name,
      phone: parent.phone,
      status: parent.status,
      linkedChildrenCount: 1,
    },
  }
}
