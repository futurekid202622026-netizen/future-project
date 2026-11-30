import { Router } from 'express'
import { publicShareRateLimit } from '../../middleware/rateLimit.js'
import * as studentController from './student.controller.js'

export const studentPublicRouter = Router()

studentPublicRouter.get(
  '/contracts/:token',
  publicShareRateLimit,
  studentController.downloadSharedApplicationPdf,
)
