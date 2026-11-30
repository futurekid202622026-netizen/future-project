import { Router } from 'express'
import { authenticate, authorize, requirePermission } from '../auth/auth.middleware.js'
import * as controller from './transport.controller.js'

export const transportRouter = Router()

transportRouter.use(authenticate)
transportRouter.use(requirePermission('transport'))

transportRouter.get('/', controller.list)
transportRouter.post('/', authorize('super_admin', 'branch_manager'), controller.create)
transportRouter.patch('/:id', authorize('super_admin', 'branch_manager'), controller.update)
transportRouter.delete('/:id', authorize('super_admin', 'branch_manager'), controller.remove)
