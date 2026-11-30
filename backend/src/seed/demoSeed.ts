import mongoose from 'mongoose'
import { Branch } from '../modules/branches/branch.model.js'
import { ClassRoom } from '../modules/classes/class.model.js'
import { Student } from '../modules/students/student.model.js'
import { User } from '../modules/users/user.model.js'
import { Payment } from '../modules/payments/payment.model.js'
import { Expense } from '../modules/expenses/expense.model.js'
import { Attendance } from '../modules/attendance/attendance.model.js'
import { Subject } from '../modules/lms/lms.subject.model.js'
import { Lesson } from '../modules/lms/lms.lesson.model.js'
import { env } from '../config/env.js'
import { hashPassword } from '../modules/auth/auth.tokens.js'

const PARENT_DEMO_PHONE = '0501111111'
/**
 * Demo accounts never use fixed, published passwords: the developer chooses one
 * in SEED_DEMO_PASSWORD (min 12 chars). It is never generated or printed.
 * Demo seeding runs only when APP_ENV=local.
 */
function demoPassword(): string {
  const value = process.env.SEED_DEMO_PASSWORD ?? ''
  if (value.length < 12) throw new Error('SEED_DEMO_PASSWORD (12+ characters) is required for SEED_DEMO')
  return value
}

function demoSeedConfigured(): boolean {
  if (!demoSeedConfigured()) return false
  if ((process.env.SEED_DEMO_PASSWORD ?? '').length >= 12) return true
  console.warn('[seed] SEED_DEMO=true but SEED_DEMO_PASSWORD (12+ chars) is not set; skipping demo data')
  return false
}

async function seedCurriculumForClass(
  classroom: {
    _id: mongoose.Types.ObjectId
    branchId: mongoose.Types.ObjectId
    name: string
  },
) {
  const existing = await Subject.countDocuments({ classId: classroom._id })
  if (existing > 0) return null

  const subjects = await Subject.insertMany([
    {
      classId: classroom._id,
      branchId: classroom.branchId,
      name: 'لغة عربية',
      order: 0,
      status: 'active',
    },
    {
      classId: classroom._id,
      branchId: classroom.branchId,
      name: 'حساب',
      order: 1,
      status: 'active',
    },
    {
      classId: classroom._id,
      branchId: classroom.branchId,
      name: 'إنجليزي',
      order: 2,
      status: 'active',
    },
  ])

  const dueSoon = new Date()
  dueSoon.setDate(dueSoon.getDate() + 7)
  dueSoon.setHours(23, 59, 0, 0)

  await Lesson.insertMany([
    {
      subjectId: subjects[0]._id,
      classId: classroom._id,
      branchId: classroom.branchId,
      title: 'الحروف الهجائية — أ ب ت',
      order: 0,
      published: true,
      pdfUrl: '',
      videoUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      homeworkText: 'راجع مع طفلك الحروف أ، ب، ت وردّدها معاً.',
      homeworkDueAt: dueSoon,
      quizUrl: 'https://forms.gle/example-arabic-quiz',
      meetingUrl: 'https://meet.google.com/lookup/futurekid-ar',
    },
    {
      subjectId: subjects[0]._id,
      classId: classroom._id,
      branchId: classroom.branchId,
      title: 'قصة قصيرة: الأرنب والسلحفاة',
      order: 1,
      published: true,
      pdfUrl: '',
      videoUrl: '',
      homeworkText: 'اسأل طفلك: من فاز في السباق؟ ولماذا؟',
      homeworkDueAt: null,
      quizUrl: '',
      meetingUrl: '',
    },
    {
      subjectId: subjects[0]._id,
      classId: classroom._id,
      branchId: classroom.branchId,
      title: 'مسودة — كلمات جديدة (غير منشورة)',
      order: 2,
      published: false,
      homeworkText: '',
      quizUrl: '',
      meetingUrl: '',
    },
    {
      subjectId: subjects[1]._id,
      classId: classroom._id,
      branchId: classroom.branchId,
      title: 'الأعداد من 1 إلى 10',
      order: 0,
      published: true,
      pdfUrl: '',
      videoUrl: 'https://www.youtube.com/watch?v=DR-cgDrc0Vw',
      homeworkText: 'عدّوا معاً من 1 إلى 10 بالأصابع.',
      homeworkDueAt: dueSoon,
      quizUrl: 'https://forms.gle/example-math-quiz',
      meetingUrl: '',
    },
    {
      subjectId: subjects[1]._id,
      classId: classroom._id,
      branchId: classroom.branchId,
      title: 'أشكال هندسية بسيطة',
      order: 1,
      published: true,
      homeworkText: 'ابحثوا في البيت عن دائرة ومربع ومثلث.',
      homeworkDueAt: null,
      quizUrl: '',
      meetingUrl: 'https://meet.google.com/lookup/futurekid-math',
    },
    {
      subjectId: subjects[2]._id,
      classId: classroom._id,
      branchId: classroom.branchId,
      title: 'Colors — الألوان',
      order: 0,
      published: true,
      videoUrl: 'https://www.youtube.com/watch?v=tkpgMohOt0U',
      homeworkText: 'قولوا أسماء الألوان بالإنجليزي: red, blue, yellow, green.',
      homeworkDueAt: dueSoon,
      quizUrl: '',
      meetingUrl: '',
    },
    {
      subjectId: subjects[2]._id,
      classId: classroom._id,
      branchId: classroom.branchId,
      title: 'Hello & Goodbye',
      order: 1,
      published: true,
      homeworkText: '',
      quizUrl: '',
      meetingUrl: 'https://meet.google.com/lookup/futurekid-en',
    },
  ])

  return subjects.length
}

async function seedDemoParentAccount(students: { _id: mongoose.Types.ObjectId; guardianName?: string; guardianPhone?: string; branchId: mongoose.Types.ObjectId }[]) {
  const existingParent = await User.findOne({ role: 'parent', phone: PARENT_DEMO_PHONE })
  if (existingParent) {
    const linked = new Set(
      (existingParent.linkedStudentIds ?? []).map((id) => id.toString()),
    )
    for (const s of students) {
      if (s.guardianPhone === PARENT_DEMO_PHONE) linked.add(s._id.toString())
    }
    existingParent.linkedStudentIds = [...linked].map(
      (id) => new mongoose.Types.ObjectId(id),
    )
    await existingParent.save()
    return existingParent
  }

  const primary =
    students.find((s) => s.guardianPhone === PARENT_DEMO_PHONE) ?? students[0]
  if (!primary) return null

  const siblingIds = students
    .filter((s) => s.guardianPhone === PARENT_DEMO_PHONE)
    .map((s) => s._id)

  return User.create({
    name: primary.guardianName || 'محمد العتيبي',
    email: 'parent.0501111111@parents.futurekid.local',
    phone: PARENT_DEMO_PHONE,
    passwordHash: await hashPassword(demoPassword()),
    role: 'parent',
    branchId: primary.branchId,
    status: 'active',
    linkedStudentIds: siblingIds.length > 0 ? siblingIds : [primary._id],
    permissionOverrides: {},
  })
}

/** Seeds LMS curriculum + parent when missing (idempotent). */
export async function ensureLmsDemoSeed() {
  if (!demoSeedConfigured()) return

  const classroom =
    (await ClassRoom.findOne({ status: 'active', name: 'KG1' })) ??
    (await ClassRoom.findOne({ status: 'active' }).sort({ createdAt: 1 }))

  if (!classroom) {
    console.log('[seed] LMS skipped — no active class found')
    return
  }

  const subjectCount = await seedCurriculumForClass(classroom)
  if (subjectCount != null) {
    console.log(
      `[seed] LMS: ${subjectCount} subjects + sample lessons for «${classroom.name}»`,
    )
  }

  const students = await Student.find({
    classId: classroom._id,
    status: 'active',
  }).limit(10)

  if (students.length === 0) {
    console.log('[seed] Parent account skipped — no students in class')
    return
  }

  const parent = await seedDemoParentAccount(
    students.map((s) => ({
      _id: s._id,
      guardianName: s.guardianName,
      guardianPhone: s.guardianPhone,
      branchId: s.branchId,
    })),
  )

  if (parent) {
    console.log(`[seed] Demo parent (local only): ${PARENT_DEMO_PHONE}. Password: SEED_DEMO_PASSWORD.`)
  }
}

export async function ensureDemoSeed() {
  if (!demoSeedConfigured()) return

  const branchCount = await Branch.countDocuments()
  if (branchCount > 0) return

  const branch = await Branch.create({
    name: 'فرع الرياض',
    nameEn: 'Riyadh Branch',
    address: 'حي النرجس، الرياض',
    phone: '0500000001',
    capacity: 120,
    status: 'active',
  })

  const manager = await User.create({
    name: 'مدير الفرع',
    email: 'manager@futurekid.local',
    phone: '0500000002',
    passwordHash: await hashPassword(demoPassword()),
    role: 'branch_manager',
    branchId: branch._id,
    status: 'active',
  })

  const teacher = await User.create({
    name: 'المعلمة سارة',
    email: 'teacher@futurekid.local',
    phone: '0500000003',
    passwordHash: await hashPassword(demoPassword()),
    role: 'teacher',
    branchId: branch._id,
    status: 'active',
    hireDate: new Date(),
    baseSalary: 6000,
  })

  await User.create({
    name: 'المحاسب أحمد',
    email: 'accountant@futurekid.local',
    phone: '0500000004',
    passwordHash: await hashPassword(demoPassword()),
    role: 'accountant',
    branchId: branch._id,
    status: 'active',
  })

  await Branch.findByIdAndUpdate(branch._id, { managerId: manager._id })

  const classroom = await ClassRoom.create({
    name: 'KG1',
    branchId: branch._id,
    teacherIds: [teacher._id],
    capacity: 20,
    ageRange: { min: 3, max: 4 },
    status: 'active',
  })

  await ClassRoom.create({
    name: 'فصل البراعم',
    branchId: branch._id,
    teacherIds: [teacher._id],
    capacity: 18,
    ageRange: { min: 2, max: 3 },
    status: 'active',
  })

  const students = await Student.insertMany([
    {
      name: 'ليان محمد',
      dob: new Date('2021-03-15'),
      gender: 'girl',
      branchId: branch._id,
      classId: classroom._id,
      guardianName: 'محمد العتيبي',
      guardianPhone: PARENT_DEMO_PHONE,
      guardianRelation: 'father',
      father: {
        name: 'محمد العتيبي',
        phone: PARENT_DEMO_PHONE,
        qualification: '',
        job: '',
      },
      enrollmentDate: new Date(),
      status: 'active',
    },
    {
      name: 'نورة محمد',
      dob: new Date('2022-01-10'),
      gender: 'girl',
      branchId: branch._id,
      classId: classroom._id,
      guardianName: 'محمد العتيبي',
      guardianPhone: PARENT_DEMO_PHONE,
      guardianRelation: 'father',
      father: {
        name: 'محمد العتيبي',
        phone: PARENT_DEMO_PHONE,
        qualification: '',
        job: '',
      },
      enrollmentDate: new Date(),
      status: 'active',
    },
    {
      name: 'ريم عبدالله',
      dob: new Date('2021-08-02'),
      gender: 'girl',
      branchId: branch._id,
      classId: classroom._id,
      guardianName: 'عبدالله القحطاني',
      guardianPhone: '0502222222',
      guardianRelation: 'father',
      enrollmentDate: new Date(),
      status: 'active',
    },
    {
      name: 'زيد أحمد',
      dob: new Date('2020-11-20'),
      gender: 'boy',
      branchId: branch._id,
      classId: classroom._id,
      guardianName: 'أحمد الشمري',
      guardianPhone: '0503333333',
      guardianRelation: 'father',
      enrollmentDate: new Date(),
      status: 'active',
    },
  ])

  const today = new Date()
  today.setHours(0, 0, 0, 0)

  await Attendance.insertMany(
    students.map((student, index) => ({
      personType: 'student',
      studentId: student._id,
      branchId: branch._id,
      classId: classroom._id,
      date: today,
      status: index === 3 ? 'absent' : 'present',
      markedBy: teacher._id,
    })),
  )

  await Payment.insertMany([
    {
      studentId: students[0]._id,
      branchId: branch._id,
      feeType: 'رسوم دراسية',
      amount: 1500,
      dueDate: today,
      paidDate: today,
      status: 'paid',
      method: 'transfer',
    },
    {
      studentId: students[1]._id,
      branchId: branch._id,
      feeType: 'رسوم دراسية',
      amount: 1500,
      dueDate: today,
      status: 'due',
      method: 'cash',
    },
  ])

  await Expense.create({
    branchId: branch._id,
    category: 'supplies',
    amount: 450,
    date: today,
    description: 'مستلزمات فصلية',
  })

  await seedCurriculumForClass(classroom)
  await seedDemoParentAccount(
    students.map((s) => ({
      _id: s._id,
      guardianName: s.guardianName,
      guardianPhone: s.guardianPhone,
      branchId: s.branchId,
    })),
  )

  console.log('[seed] Demo branch, users, students, LMS, attendance, and finance created')
  console.log(
    `[seed] Demo accounts created (local only): manager@futurekid.local, teacher@futurekid.local, accountant@futurekid.local, parent ${PARENT_DEMO_PHONE}. Password: SEED_DEMO_PASSWORD.`,
  )
}
