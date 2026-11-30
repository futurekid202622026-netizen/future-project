import { Router } from 'express'
import { authenticate, authorize, requirePermission } from '../auth/auth.middleware.js'
import * as branchController from './branch.controller.js'

export const branchesRouter = Router()

branchesRouter.use(authenticate)

branchesRouter.get(
  '/',
  authorize('super_admin', 'branch_manager'),
  branchController.listBranches,
)

branchesRouter.get(
  '/:id',
  authorize('super_admin', 'branch_manager'),
  branchController.getBranch,
)

branchesRouter.post('/', requirePermission('branches'), branchController.createBranch)

branchesRouter.patch(
  '/:id',
  requirePermission('branches'),
  branchController.updateBranch,
)

branchesRouter.delete(
  '/:id',
  requirePermission('branches'),
  branchController.deactivateBranch,
)
