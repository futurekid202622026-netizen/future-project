import { Router } from 'express'
import { authenticate, requirePermission } from '../auth/auth.middleware.js'
import * as evaluationController from './evaluation.controller.js'

export const evaluationsRouter = Router()

evaluationsRouter.use(authenticate)
evaluationsRouter.use(requirePermission('students'))

evaluationsRouter.get('/criteria-template', evaluationController.criteriaTemplate)
evaluationsRouter.get('/', evaluationController.listEvaluations)
evaluationsRouter.get('/:id', evaluationController.getEvaluation)
evaluationsRouter.post('/', evaluationController.createEvaluation)
evaluationsRouter.patch('/:id', evaluationController.updateEvaluation)
evaluationsRouter.delete('/:id', evaluationController.deleteEvaluation)
