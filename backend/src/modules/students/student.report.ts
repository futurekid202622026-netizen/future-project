import type { AuthUser } from '../users/user.types.js'
import { getStudent } from './student.service.js'
import { listEvaluations } from '../evaluations/evaluation.service.js'
import { listBehaviors } from '../behaviors/behavior.service.js'
import { listAttendance, getSummary } from '../attendance/attendance.service.js'

export async function getStudentReport(actor: AuthUser, studentId: string) {
  const student = await getStudent(actor, studentId)

  const now = new Date()
  const month = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`

  const [evaluations, behaviors, attendanceSummary, recentAttendance] =
    await Promise.all([
      listEvaluations(actor, { studentId }),
      listBehaviors(actor, { studentId }),
      getSummary(actor, { studentId, month, personType: 'student' }),
      listAttendance(actor, {
        studentId,
        personType: 'student',
        dateFrom: new Date(
          Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 2, 1),
        ).toISOString(),
        dateTo: now.toISOString(),
      }),
    ])

  const positiveCount = behaviors.filter((b) => b.type === 'positive').length
  const negativeCount = behaviors.filter((b) => b.type === 'negative').length

  return {
    generatedAt: new Date().toISOString(),
    student,
    attendance: {
      currentMonth: month,
      summary: attendanceSummary.summary,
      recent: recentAttendance.slice(0, 60),
    },
    evaluations,
    behaviors: {
      positiveCount,
      negativeCount,
      items: behaviors,
    },
  }
}
