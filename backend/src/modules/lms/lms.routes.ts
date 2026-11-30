import { Router } from 'express'
import {
  authenticate,
  authorize,
  requirePermission,
} from '../auth/auth.middleware.js'
import * as lmsController from './lms.controller.js'

export const lmsRouter = Router()

lmsRouter.use(authenticate)

const parentRouter = Router()
parentRouter.get('/children', authorize('parent'), lmsController.listParentChildren)
parentRouter.get(
  '/children/:studentId/curriculum',
  authorize('parent'),
  lmsController.getParentCurriculum,
)
parentRouter.get('/lessons/:id', authorize('parent'), lmsController.getParentLesson)
lmsRouter.use('/parent', parentRouter)

lmsRouter.get(
  '/classes',
  requirePermission('lms'),
  lmsController.listLmsClasses,
)

lmsRouter.get(
  '/classes/:classId/subjects',
  requirePermission('lms'),
  lmsController.listSubjects,
)

lmsRouter.post(
  '/classes/:classId/subjects',
  requirePermission('lms'),
  authorize('super_admin', 'branch_manager'),
  lmsController.createSubject,
)

lmsRouter.get(
  '/subjects/:id',
  requirePermission('lms'),
  lmsController.getSubject,
)

lmsRouter.patch(
  '/subjects/:id',
  requirePermission('lms'),
  authorize('super_admin', 'branch_manager'),
  lmsController.updateSubject,
)

lmsRouter.delete(
  '/subjects/:id',
  requirePermission('lms'),
  authorize('super_admin', 'branch_manager'),
  lmsController.deleteSubject,
)

lmsRouter.get(
  '/subjects/:subjectId/lessons',
  requirePermission('lms'),
  lmsController.listLessons,
)

lmsRouter.post(
  '/subjects/:subjectId/lessons',
  requirePermission('lms'),
  authorize('super_admin', 'branch_manager'),
  lmsController.createLesson,
)

lmsRouter.get(
  '/lessons/:id',
  requirePermission('lms'),
  lmsController.getLesson,
)

lmsRouter.patch(
  '/lessons/:id',
  requirePermission('lms'),
  authorize('super_admin', 'branch_manager'),
  lmsController.updateLesson,
)

lmsRouter.delete(
  '/lessons/:id',
  requirePermission('lms'),
  authorize('super_admin', 'branch_manager'),
  lmsController.deleteLesson,
)

lmsRouter.get(
  '/subjects/:subjectId/textbooks',
  requirePermission('lms'),
  lmsController.listTextbooks,
)

lmsRouter.post(
  '/subjects/:subjectId/textbooks',
  requirePermission('lms'),
  authorize('super_admin', 'branch_manager'),
  lmsController.createTextbook,
)

lmsRouter.patch(
  '/textbooks/:id',
  requirePermission('lms'),
  authorize('super_admin', 'branch_manager'),
  lmsController.updateTextbook,
)

lmsRouter.delete(
  '/textbooks/:id',
  requirePermission('lms'),
  authorize('super_admin', 'branch_manager'),
  lmsController.deleteTextbook,
)
