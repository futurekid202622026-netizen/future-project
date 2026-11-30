import { Router } from 'express'
import { healthRouter } from './health.js'
import { authRouter } from '../modules/auth/auth.routes.js'
import { usersRouter } from '../modules/users/user.routes.js'
import { branchesRouter } from '../modules/branches/branch.routes.js'
import { classesRouter } from '../modules/classes/class.routes.js'
import { studentsRouter } from '../modules/students/student.routes.js'
import { attendanceRouter } from '../modules/attendance/attendance.routes.js'
import { evaluationsRouter } from '../modules/evaluations/evaluation.routes.js'
import { behaviorsRouter } from '../modules/behaviors/behavior.routes.js'
import { teachersRouter } from '../modules/teachers/teacher.routes.js'
import { payrollRouter } from '../modules/payroll/payroll.routes.js'
import { paymentsRouter } from '../modules/payments/payment.routes.js'
import { expensesRouter } from '../modules/expenses/expense.routes.js'
import { reportsRouter } from '../modules/reports/report.routes.js'
import { dashboardRouter } from '../modules/dashboard/dashboard.routes.js'
import { uploadsRouter } from '../modules/uploads/upload.routes.js'
import { lmsRouter } from '../modules/lms/lms.routes.js'
import { meetingsRouter } from '../modules/meetings/meeting.routes.js'
import { transportRouter } from '../modules/transport/transport.routes.js'
import { studentPublicRouter } from '../modules/students/student.public.routes.js'

export const apiRouter = Router()

apiRouter.use('/health', healthRouter)
apiRouter.use('/public', studentPublicRouter)
apiRouter.use('/auth', authRouter)
apiRouter.use('/dashboard', dashboardRouter)
apiRouter.use('/users', usersRouter)
apiRouter.use('/branches', branchesRouter)
apiRouter.use('/classes', classesRouter)
apiRouter.use('/students', studentsRouter)
apiRouter.use('/attendance', attendanceRouter)
apiRouter.use('/evaluations', evaluationsRouter)
apiRouter.use('/behaviors', behaviorsRouter)
apiRouter.use('/teachers', teachersRouter)
apiRouter.use('/payroll', payrollRouter)
apiRouter.use('/payments', paymentsRouter)
apiRouter.use('/expenses', expensesRouter)
apiRouter.use('/reports', reportsRouter)
apiRouter.use('/lms', lmsRouter)
apiRouter.use('/meetings', meetingsRouter)
apiRouter.use('/transport', transportRouter)
apiRouter.use('/uploads', uploadsRouter)
