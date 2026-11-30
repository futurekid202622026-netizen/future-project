import { Router } from 'express'
import { authenticate, requirePermission } from '../auth/auth.middleware.js'
import * as behaviorController from './behavior.controller.js'

export const behaviorsRouter = Router()

behaviorsRouter.use(authenticate)
behaviorsRouter.use(requirePermission('students'))

behaviorsRouter.get('/', behaviorController.listBehaviors)
behaviorsRouter.get('/:id', behaviorController.getBehavior)
behaviorsRouter.post('/', behaviorController.createBehavior)
behaviorsRouter.patch('/:id', behaviorController.updateBehavior)
behaviorsRouter.delete('/:id', behaviorController.deleteBehavior)
