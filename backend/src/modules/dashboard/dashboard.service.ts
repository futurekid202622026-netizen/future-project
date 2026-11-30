import mongoose from 'mongoose'
import { Student } from '../students/student.model.js'
import { ClassRoom } from '../classes/class.model.js'
import { Branch } from '../branches/branch.model.js'
import { User } from '../users/user.model.js'
import { Attendance } from '../attendance/attendance.model.js'
import { Payment } from '../payments/payment.model.js'
import { Payroll } from '../payroll/payroll.model.js'
import type { AuthUser } from '../users/user.types.js'
import { HttpError } from '../users/user.types.js'
import { hasPermission } from '../users/permissions.js'
import { dayStart } from '../attendance/attendance.service.js'
import { financeSummary } from '../payments/payment.service.js'

function monthRange() {
  const now = new Date()
  const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
  const to = dayStart(now)
  return {
    dateFrom: from.toISOString().slice(0, 10),
    dateTo: to.toISOString().slice(0, 10),
  }
}

function lastSevenDays() {
  const today = dayStart(new Date())
  return Array.from({ length: 7 }, (_, index) => {
    const date = new Date(today.getTime() - (6 - index) * 24 * 60 * 60 * 1000)
    return dayStart(date)
  })
}

function scopeBranch(actor: AuthUser, requested?: string | null) {
  if (actor.role === 'super_admin') return requested ?? null
  if (!actor.branchId) throw new HttpError(403, 'No branch assigned')
  if (requested && requested !== actor.branchId) {
    throw new HttpError(403, 'Insufficient permissions')
  }
  return actor.branchId
}

async function teacherClassIds(teacherId: string) {
  return (
    await ClassRoom.find({ teacherIds: teacherId, status: 'active' }).select(
      '_id',
    )
  ).map((item) => item._id)
}

export async function getOverview(actor: AuthUser, branchId?: string | null) {
  const scopedBranchId = scopeBranch(actor, branchId ?? null)
  const canViewFinance = hasPermission(actor, 'finance')
  const branchFilter = scopedBranchId
    ? { branchId: new mongoose.Types.ObjectId(scopedBranchId) }
    : {}

  let classFilter: Record<string, unknown> = {}
  if (actor.role === 'teacher') {
    const classIds = await teacherClassIds(actor.id)
    classFilter = { classId: { $in: classIds } }
  }

  const studentFilter = {
    status: 'active',
    ...branchFilter,
    ...(actor.role === 'teacher' ? classFilter : {}),
  }

  const today = dayStart(new Date())
  const todayEnd = new Date(today.getTime() + 24 * 60 * 60 * 1000 - 1)
  const trendDays = lastSevenDays()
  const month = monthRange()

  const branchName = scopedBranchId
    ? ((await Branch.findById(scopedBranchId).select('name'))?.name ?? null)
    : actor.role === 'super_admin'
      ? 'كل الفروع'
      : null

  const [
    activeStudents,
    activeTeachers,
    activeClasses,
    todayAttendance,
    overdueCount,
    pendingPayroll,
    finance,
    trendRows,
    recentDocs,
  ] = await Promise.all([
    Student.countDocuments(studentFilter),
    actor.role === 'teacher'
      ? Promise.resolve(0)
      : User.countDocuments({
          role: 'teacher',
          status: 'active',
          ...branchFilter,
        }),
    ClassRoom.countDocuments({
      status: 'active',
      ...branchFilter,
      ...(actor.role === 'teacher' ? { teacherIds: actor.id } : {}),
    }),
    Attendance.find({
      personType: 'student',
      date: { $gte: today, $lte: todayEnd },
      ...branchFilter,
      ...(actor.role === 'teacher' ? classFilter : {}),
    }).select('status'),
    canViewFinance
      ? Payment.countDocuments({
          status: { $in: ['due', 'overdue'] },
          ...branchFilter,
        })
      : Promise.resolve(0),
    canViewFinance
      ? Payroll.countDocuments({
          status: 'pending',
          ...branchFilter,
        })
      : Promise.resolve(0),
    canViewFinance
      ? financeSummary(actor, {
          branchId: scopedBranchId,
          ...month,
        })
      : Promise.resolve(null),
    Attendance.aggregate([
      {
        $match: {
          personType: 'student',
          date: { $gte: trendDays[0], $lte: todayEnd },
          ...branchFilter,
          ...(actor.role === 'teacher' ? classFilter : {}),
        },
      },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$date' } },
          present: {
            $sum: { $cond: [{ $eq: ['$status', 'present'] }, 1, 0] },
          },
          absent: {
            $sum: { $cond: [{ $eq: ['$status', 'absent'] }, 1, 0] },
          },
          late: {
            $sum: { $cond: [{ $eq: ['$status', 'late'] }, 1, 0] },
          },
        },
      },
    ]),
    Student.find(studentFilter)
      .sort({ createdAt: -1 })
      .limit(6)
      .select('name classId createdAt status'),
  ])

  const present = todayAttendance.filter((row) => row.status === 'present').length
  const absent = todayAttendance.filter((row) => row.status === 'absent').length
  const late = todayAttendance.filter((row) => row.status === 'late').length
  const todayTotal = todayAttendance.length
  const todayUnmarked = Math.max(0, activeStudents - todayTotal)
  const todayRate = activeStudents
    ? Math.round(((present + late) / activeStudents) * 1000) / 10
    : 0

  const trendMap = new Map(
    trendRows.map((row) => [
      row._id as string,
      {
        present: row.present as number,
        absent: row.absent as number,
        late: row.late as number,
      },
    ]),
  )

  const classIds = [
    ...new Set(
      recentDocs
        .map((doc) => (doc.classId ? doc.classId.toString() : null))
        .filter((id): id is string => Boolean(id)),
    ),
  ]
  const classes = classIds.length
    ? await ClassRoom.find({ _id: { $in: classIds } }).select('name')
    : []
  const classNameById = new Map(
    classes.map((item) => [item._id.toString(), item.name]),
  )

  const alerts: {
    type: 'warning' | 'info' | 'danger'
    message: string
    href?: string
  }[] = []

  if (overdueCount > 0) {
    alerts.push({
      type: 'danger',
      message: `${overdueCount} رسوم مستحقة أو متأخرة تحتاج متابعة`,
      href: '/finance',
    })
  }
  if (pendingPayroll > 0) {
    alerts.push({
      type: 'warning',
      message: `${pendingPayroll} سجل مرتبات معلّق`,
      href: '/payroll',
    })
  }
  if (todayUnmarked > 0 && actor.role !== 'accountant') {
    alerts.push({
      type: 'info',
      message: `${todayUnmarked} طالب بدون تسجيل حضور اليوم`,
      href: '/attendance',
    })
  }
  if (absent > 0 && actor.role !== 'accountant') {
    alerts.push({
      type: 'warning',
      message: `${absent} طالب غائب اليوم`,
      href: '/attendance',
    })
  }

  return {
    generatedAt: new Date().toISOString(),
    canViewFinance,
    scope: { branchId: scopedBranchId, branchName },
    kpis: {
      activeStudents,
      activeTeachers,
      activeClasses,
      todayPresent: present,
      todayAbsent: absent,
      todayLate: late,
      todayUnmarked,
      todayRate,
      monthRevenue: finance?.revenue ?? 0,
      monthNet: finance?.net ?? 0,
      outstandingFees: finance?.outstanding ?? 0,
      pendingPayroll,
      overdueCount,
    },
    attendanceTrend: trendDays.map((date) => {
      const key = date.toISOString().slice(0, 10)
      const row = trendMap.get(key)
      return {
        date: key,
        present: row?.present ?? 0,
        absent: row?.absent ?? 0,
        late: row?.late ?? 0,
      }
    }),
    finance,
    recentStudents: recentDocs.map((doc) => ({
      id: doc._id.toString(),
      name: doc.name,
      className: doc.classId
        ? (classNameById.get(doc.classId.toString()) ?? null)
        : null,
      createdAt: (doc.createdAt ?? new Date()).toISOString(),
    })),
    alerts,
  }
}
