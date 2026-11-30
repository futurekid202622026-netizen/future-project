import { Router } from 'express'
import { authenticate, authorize, requirePermission } from '../auth/auth.middleware.js'
import * as classController from './class.controller.js'

export const classesRouter = Router()

classesRouter.use(authenticate)

classesRouter.get(
  '/',
  requirePermission('classes', 'students', 'attendance', 'reports'),
  classController.listClasses,
)

classesRouter.get('/:id', requirePermission('classes'), classController.getClass)

classesRouter.post(
  '/',
  requirePermission('classes'),
  authorize('super_admin', 'branch_manager'),
  classController.createClass,
)

classesRouter.patch(
  '/:id',
  requirePermission('classes'),
  authorize('super_admin', 'branch_manager'),
  classController.updateClass,
)

classesRouter.delete(
  '/:id',
  requirePermission('classes'),
  authorize('super_admin', 'branch_manager'),
  classController.deactivateClass,
)
