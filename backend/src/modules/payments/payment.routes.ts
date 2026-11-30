import { Router } from 'express'
import { authenticate, requirePermission } from '../auth/auth.middleware.js'
import * as controller from './payment.controller.js'

export const paymentsRouter = Router()

paymentsRouter.use(authenticate)
paymentsRouter.use(requirePermission('finance'))

paymentsRouter.get('/summary', controller.summary)
paymentsRouter.get('/', controller.list)
paymentsRouter.post('/', controller.create)
paymentsRouter.patch('/:id', controller.update)
paymentsRouter.post('/:id/pay', controller.markPaid)
paymentsRouter.delete('/:id', controller.remove)
