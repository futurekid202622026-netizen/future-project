import { Router } from 'express'
import { authenticate, requirePermission } from '../auth/auth.middleware.js'
import * as controller from './report.controller.js'

export const reportsRouter = Router()
reportsRouter.use(authenticate)

// Export routes are registered first: previously '/students/:id' captured
// '/students/export.xlsx' (id = "export.xlsx") and exports failed with 400 (F1).
reportsRouter.get(
  '/:kind(students|attendance|financial)/export.xlsx',
  requirePermission('reports', 'students', 'attendance', 'finance'),
  controller.excel,
)
reportsRouter.get(
  '/:kind(students|attendance|financial)/export.pdf',
  requirePermission('reports', 'students', 'attendance', 'finance'),
  controller.pdf,
)

function kind(kindName: string) {
  return (
    req: Parameters<typeof controller.json>[0],
    res: Parameters<typeof controller.json>[1],
    next: Parameters<typeof controller.json>[2],
  ) => {
    req.params.kind = kindName
    controller.json(req, res, next)
  }
}

reportsRouter.get(
  '/students',
  requirePermission('reports', 'students'),
  kind('students'),
)
reportsRouter.get(
  '/attendance',
  requirePermission('reports', 'attendance'),
  kind('attendance'),
)
reportsRouter.get(
  '/students/:id',
  requirePermission('reports', 'students'),
  (req, res, next) => {
    req.params.kind = 'student'
    controller.json(req, res, next)
  },
)
reportsRouter.get('/financial', requirePermission('reports', 'finance'), kind('financial'))
