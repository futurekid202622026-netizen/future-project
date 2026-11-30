import { Router } from 'express'
import { multer } from '../../lib/vendor.js'
import { authenticate, requirePermission } from '../auth/auth.middleware.js'
import { HttpError } from '../users/user.types.js'
import * as attendanceController from './attendance.controller.js'
import type { NextFunction, Response } from 'express'
import type { AuthedRequest } from '../users/user.types.js'

const excelUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 },
})

function receiveExcel(req: AuthedRequest, res: Response, next: NextFunction) {
  excelUpload.single('file')(req, res, (err: unknown) => {
    if (!err) {
      next()
      return
    }
    const code =
      typeof err === 'object' && err && 'code' in err
        ? String((err as { code?: string }).code)
        : ''
    if (code === 'LIMIT_FILE_SIZE') {
      next(new HttpError(400, 'حجم الملف أكبر من 2 ميجابايت'))
      return
    }
    next(new HttpError(400, err instanceof Error ? err.message : 'تعذر قراءة الملف'))
  })
}

export const attendanceRouter = Router()

attendanceRouter.use(authenticate)
attendanceRouter.use(requirePermission('attendance'))

attendanceRouter.get('/roster', attendanceController.getRoster)
attendanceRouter.get('/summary', attendanceController.getSummary)
attendanceRouter.get('/export.xlsx', attendanceController.exportExcel)
attendanceRouter.post('/import', receiveExcel, attendanceController.importExcel)
attendanceRouter.get('/', attendanceController.listAttendance)
attendanceRouter.post('/mark', attendanceController.markOne)
attendanceRouter.post('/mark-batch', attendanceController.markBatch)
