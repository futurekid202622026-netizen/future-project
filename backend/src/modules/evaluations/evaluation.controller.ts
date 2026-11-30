import type { NextFunction, Response } from 'express'
import type { AuthedRequest } from '../users/user.types.js'
import { HttpError } from '../users/user.types.js'
import * as evaluationService from './evaluation.service.js'

export async function criteriaTemplate(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const ageGroup =
      typeof req.query.ageGroup === 'string' ? req.query.ageGroup : 'general'
    res.json(evaluationService.getCriteriaTemplate(ageGroup))
  } catch (err) {
    next(err)
  }
}

export async function listEvaluations(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const evaluations = await evaluationService.listEvaluations(req.user, {
      studentId:
        typeof req.query.studentId === 'string' ? req.query.studentId : null,
      branchId:
        typeof req.query.branchId === 'string' ? req.query.branchId : null,
    })
    res.json({ evaluations })
  } catch (err) {
    next(err)
  }
}

export async function getEvaluation(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const evaluation = await evaluationService.getEvaluation(
      req.user,
      req.params.id,
    )
    res.json({ evaluation })
  } catch (err) {
    next(err)
  }
}

export async function createEvaluation(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const parsed = evaluationService.createEvaluationSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Invalid input')
    }
    const evaluation = await evaluationService.createEvaluation(
      req.user,
      parsed.data,
    )
    res.status(201).json({ evaluation })
  } catch (err) {
    next(err)
  }
}

export async function updateEvaluation(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const parsed = evaluationService.updateEvaluationSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Invalid input')
    }
    const evaluation = await evaluationService.updateEvaluation(
      req.user,
      req.params.id,
      parsed.data,
    )
    res.json({ evaluation })
  } catch (err) {
    next(err)
  }
}

export async function deleteEvaluation(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const result = await evaluationService.deleteEvaluation(
      req.user,
      req.params.id,
    )
    res.json(result)
  } catch (err) {
    next(err)
  }
}
