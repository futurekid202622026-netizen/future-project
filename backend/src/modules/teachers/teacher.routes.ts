import { Router } from 'express'
import { authenticate, authorize, requirePermission } from '../auth/auth.middleware.js'
import * as teacherController from './teacher.controller.js'

export const teachersRouter = Router()

teachersRouter.use(authenticate)

teachersRouter.get('/', requirePermission('teachers'), teacherController.listTeachers)

teachersRouter.get(
  '/:id',
  requirePermission('teachers'),
  teacherController.getTeacher,
)

teachersRouter.patch(
  '/:id',
  requirePermission('teachers'),
  authorize('super_admin', 'branch_manager'),
  teacherController.updateTeacher,
)
