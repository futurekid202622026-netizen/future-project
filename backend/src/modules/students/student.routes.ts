import { Router } from 'express'
import { authenticate, authorize, requirePermission } from '../auth/auth.middleware.js'
import * as studentController from './student.controller.js'

export const studentsRouter = Router()

studentsRouter.use(authenticate)

studentsRouter.get('/', requirePermission('students'), studentController.listStudents)

studentsRouter.get(
  '/:id/report',
  requirePermission('students'),
  studentController.getStudentReport,
)

studentsRouter.get(
  '/:id/application.pdf',
  requirePermission('students'),
  studentController.downloadApplicationPdf,
)

studentsRouter.get(
  '/:id/application-share',
  requirePermission('students'),
  studentController.createApplicationShareLink,
)

studentsRouter.get('/:id', requirePermission('students'), studentController.getStudent)

studentsRouter.get(
  '/:id/parent-account',
  requirePermission('students'),
  authorize('super_admin', 'branch_manager'),
  studentController.getParentAccount,
)

studentsRouter.post(
  '/:id/parent-account',
  requirePermission('students'),
  authorize('super_admin', 'branch_manager'),
  studentController.createOrLinkParentAccount,
)

studentsRouter.post(
  '/',
  requirePermission('students'),
  authorize('super_admin', 'branch_manager'),
  studentController.createStudent,
)

studentsRouter.patch(
  '/:id',
  requirePermission('students'),
  authorize('super_admin', 'branch_manager'),
  studentController.updateStudent,
)

studentsRouter.delete(
  '/:id',
  requirePermission('students'),
  authorize('super_admin', 'branch_manager'),
  studentController.withdrawStudent,
)
