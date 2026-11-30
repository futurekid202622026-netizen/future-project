import type { NextFunction, Response } from 'express'
import type { AuthedRequest } from '../users/user.types.js'
import { HttpError } from '../users/user.types.js'
import * as lmsService from './lms.service.js'

export async function listLmsClasses(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const branchId =
      typeof req.query.branchId === 'string' ? req.query.branchId : null
    const classes = await lmsService.listLmsClasses(req.user, branchId)
    res.json({ classes })
  } catch (err) {
    next(err)
  }
}

export async function listSubjects(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const subjects = await lmsService.listSubjects(req.user, req.params.classId)
    res.json({ subjects })
  } catch (err) {
    next(err)
  }
}

export async function createSubject(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const parsed = lmsService.createSubjectSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Invalid input')
    }
    const subject = await lmsService.createSubject(
      req.user,
      req.params.classId,
      parsed.data,
    )
    res.status(201).json({ subject })
  } catch (err) {
    next(err)
  }
}

export async function getSubject(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const subject = await lmsService.getSubject(req.user, req.params.id)
    res.json({ subject })
  } catch (err) {
    next(err)
  }
}

export async function updateSubject(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const parsed = lmsService.updateSubjectSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Invalid input')
    }
    const subject = await lmsService.updateSubject(
      req.user,
      req.params.id,
      parsed.data,
    )
    res.json({ subject })
  } catch (err) {
    next(err)
  }
}

export async function deleteSubject(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const result = await lmsService.deleteSubject(req.user, req.params.id)
    res.json(result)
  } catch (err) {
    next(err)
  }
}

export async function listLessons(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const lessons = await lmsService.listLessons(req.user, req.params.subjectId)
    res.json({ lessons })
  } catch (err) {
    next(err)
  }
}

export async function createLesson(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const parsed = lmsService.createLessonSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Invalid input')
    }
    const lesson = await lmsService.createLesson(
      req.user,
      req.params.subjectId,
      parsed.data,
    )
    res.status(201).json({ lesson })
  } catch (err) {
    next(err)
  }
}

export async function getLesson(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const lesson = await lmsService.getLesson(req.user, req.params.id)
    res.json({ lesson })
  } catch (err) {
    next(err)
  }
}

export async function updateLesson(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const parsed = lmsService.updateLessonSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Invalid input')
    }
    const lesson = await lmsService.updateLesson(
      req.user,
      req.params.id,
      parsed.data,
    )
    res.json({ lesson })
  } catch (err) {
    next(err)
  }
}

export async function deleteLesson(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const result = await lmsService.deleteLesson(req.user, req.params.id)
    res.json(result)
  } catch (err) {
    next(err)
  }
}

export async function listTextbooks(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    res.json({ textbooks: await lmsService.listTextbooks(req.user, req.params.subjectId) })
  } catch (err) {
    next(err)
  }
}

export async function createTextbook(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const parsed = lmsService.createTextbookSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Invalid input')
    }
    const textbook = await lmsService.createTextbook(
      req.user,
      req.params.subjectId,
      parsed.data,
    )
    res.status(201).json({ textbook })
  } catch (err) {
    next(err)
  }
}

export async function updateTextbook(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const parsed = lmsService.updateTextbookSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Invalid input')
    }
    res.json({
      textbook: await lmsService.updateTextbook(req.user, req.params.id, parsed.data),
    })
  } catch (err) {
    next(err)
  }
}

export async function deleteTextbook(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    res.json(await lmsService.deleteTextbook(req.user, req.params.id))
  } catch (err) {
    next(err)
  }
}

export async function listParentChildren(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const children = await lmsService.listParentChildren(req.user)
    res.json({ children })
  } catch (err) {
    next(err)
  }
}

export async function getParentCurriculum(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const curriculum = await lmsService.getParentCurriculum(
      req.user,
      req.params.studentId,
    )
    res.json({ curriculum })
  } catch (err) {
    next(err)
  }
}

export async function getParentLesson(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const lesson = await lmsService.getParentLesson(req.user, req.params.id)
    res.json({ lesson })
  } catch (err) {
    next(err)
  }
}
