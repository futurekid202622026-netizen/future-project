import { Router } from 'express'
import { authenticate, authorize, requirePermission } from '../auth/auth.middleware.js'
import * as userController from './user.controller.js'

export const usersRouter = Router()

usersRouter.use(authenticate)

usersRouter.get(
  '/',
  requirePermission('users', 'permissions'),
  userController.listUsers,
)

usersRouter.get('/:id', userController.getUser)

usersRouter.post('/', requirePermission('users'), userController.createUser)

usersRouter.patch(
  '/:id/permissions',
  requirePermission('permissions'),
  userController.updatePermissions,
)

usersRouter.patch(
  '/:id',
  authorize('super_admin', 'branch_manager', 'teacher', 'accountant'),
  userController.updateUser,
)

usersRouter.delete(
  '/:id/permanent',
  requirePermission('users'),
  userController.deleteUser,
)

usersRouter.delete(
  '/:id',
  requirePermission('users'),
  userController.deactivateUser,
)
