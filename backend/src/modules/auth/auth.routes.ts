import { Router } from 'express'
import * as authController from './auth.controller.js'
import { authenticate } from './auth.middleware.js'
import { authRateLimit } from '../../middleware/rateLimit.js'

export const authRouter = Router()

authRouter.use(authRateLimit)
authRouter.post('/login', authController.login)
authRouter.post('/refresh', authController.refresh)
authRouter.get('/me', authenticate, authController.me)
authRouter.post('/logout', authenticate, authController.logout)
authRouter.post('/change-password', authenticate, authController.changePassword)
