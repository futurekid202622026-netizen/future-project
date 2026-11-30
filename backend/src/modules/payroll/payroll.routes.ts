import { Router } from 'express'
import { authenticate, requirePermission } from '../auth/auth.middleware.js'
import * as payrollController from './payroll.controller.js'

export const payrollRouter = Router()

payrollRouter.use(authenticate)
payrollRouter.use(requirePermission('payroll'))

payrollRouter.get('/', payrollController.listPayroll)
payrollRouter.post('/generate', payrollController.generatePayroll)
payrollRouter.post('/adjust', payrollController.applyAdjustment)
payrollRouter.patch('/:id', payrollController.updatePayroll)
payrollRouter.post('/:id/pay', payrollController.markPaid)
