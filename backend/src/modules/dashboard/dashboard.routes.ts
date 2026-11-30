import { Router } from 'express'
import { authenticate, requirePermission } from '../auth/auth.middleware.js'
import * as controller from './dashboard.controller.js'

export const dashboardRouter = Router()

dashboardRouter.use(authenticate)
dashboardRouter.get('/overview', requirePermission('dashboard'), controller.overview)
