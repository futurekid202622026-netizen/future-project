import { Router } from 'express'
import {
  authenticate,
  authorize,
  requirePermission,
} from '../auth/auth.middleware.js'
import * as controller from './meeting.controller.js'

export const meetingsRouter = Router()

meetingsRouter.use(authenticate)

meetingsRouter.get('/parent', authorize('parent'), controller.listParent)

meetingsRouter.get(
  '/',
  requirePermission('meetings'),
  controller.list,
)

meetingsRouter.post(
  '/',
  requirePermission('meetings'),
  authorize('super_admin', 'branch_manager'),
  controller.create,
)

meetingsRouter.patch(
  '/:id',
  requirePermission('meetings'),
  authorize('super_admin', 'branch_manager'),
  controller.update,
)

meetingsRouter.delete(
  '/:id',
  requirePermission('meetings'),
  authorize('super_admin', 'branch_manager'),
  controller.remove,
)
