import type { NextFunction, Response } from 'express'
import type { AuthedRequest } from '../users/user.types.js'
import { HttpError } from '../users/user.types.js'
import * as branchService from './branch.service.js'

export async function listBranches(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const branches = await branchService.listBranches(req.user)
    res.json({ branches })
  } catch (err) {
    next(err)
  }
}

export async function getBranch(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const branch = await branchService.getBranch(req.user, req.params.id)
    res.json({ branch })
  } catch (err) {
    next(err)
  }
}

export async function createBranch(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const parsed = branchService.createBranchSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Invalid input')
    }
    const branch = await branchService.createBranch(req.user, parsed.data)
    res.status(201).json({ branch })
  } catch (err) {
    next(err)
  }
}

export async function updateBranch(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const parsed = branchService.updateBranchSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Invalid input')
    }
    const branch = await branchService.updateBranch(
      req.user,
      req.params.id,
      parsed.data,
    )
    res.json({ branch })
  } catch (err) {
    next(err)
  }
}

export async function deactivateBranch(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const branch = await branchService.deactivateBranch(req.user, req.params.id)
    res.json({ branch })
  } catch (err) {
    next(err)
  }
}
