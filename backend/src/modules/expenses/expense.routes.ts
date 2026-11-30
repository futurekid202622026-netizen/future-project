import { Router } from 'express'
import { authenticate, requirePermission } from '../auth/auth.middleware.js'
import * as controller from './expense.controller.js'

export const expensesRouter = Router()

expensesRouter.use(authenticate)
expensesRouter.use(requirePermission('finance'))

expensesRouter.get('/', controller.list)
expensesRouter.post('/', controller.create)
expensesRouter.patch('/:id', controller.update)
expensesRouter.delete('/:id', controller.remove)
