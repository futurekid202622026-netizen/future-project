import type { NextFunction, Response } from 'express'
import type { AuthedRequest } from '../users/user.types.js'
import { HttpError } from '../users/user.types.js'
import * as attendanceService from './attendance.service.js'

export async function markOne(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const parsed = attendanceService.markOneSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Invalid input')
    }
    const attendance = await attendanceService.markOne(req.user, parsed.data)
    res.status(201).json({ attendance })
  } catch (err) {
    next(err)
  }
}

export async function markBatch(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const parsed = attendanceService.markBatchSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Invalid input')
    }
    const attendances = await attendanceService.markBatch(req.user, parsed.data)
    res.status(201).json({ attendances })
  } catch (err) {
    next(err)
  }
}

export async function getRoster(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const classId = typeof req.query.classId === 'string' ? req.query.classId : ''
    const dateStr = typeof req.query.date === 'string' ? req.query.date : ''
    if (!classId || !dateStr) {
      throw new HttpError(400, 'classId and date are required')
    }
    const result = await attendanceService.getRoster(
      req.user,
      classId,
      new Date(dateStr),
    )
    res.json(result)
  } catch (err) {
    next(err)
  }
}

export async function listAttendance(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const q = (key: string) =>
      typeof req.query[key] === 'string' ? (req.query[key] as string) : null
    const attendances = await attendanceService.listAttendance(req.user, {
      branchId: q('branchId'),
      classId: q('classId'),
      studentId: q('studentId'),
      teacherId: q('teacherId'),
      personType: q('personType'),
      date: q('date'),
      dateFrom: q('dateFrom'),
      dateTo: q('dateTo'),
    })
    res.json({ attendances })
  } catch (err) {
    next(err)
  }
}

export async function exportExcel(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const q = (key: string) =>
      typeof req.query[key] === 'string' ? (req.query[key] as string) : null
    const { exportAttendanceExcel, exportAttendanceTemplate } = await import(
      './attendance.excel.js'
    )
    const isTemplate = q('template') === '1'
    const output = isTemplate
      ? await exportAttendanceTemplate(req.user, {
          classId: q('classId'),
          date: q('date'),
          month: q('month'),
        })
      : await exportAttendanceExcel(req.user, {
          branchId: q('branchId'),
          classId: q('classId'),
          date: q('date'),
          dateFrom: q('dateFrom'),
          dateTo: q('dateTo'),
          month: q('month'),
        })
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    )
    res.attachment(isTemplate ? 'attendance-template.xlsx' : 'attendance.xlsx')
    res.send(output)
  } catch (err) {
    next(err)
  }
}

export async function importExcel(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const file = req.file
    if (!file?.buffer?.length) {
      throw new HttpError(400, 'ارفع ملف Excel أو CSV')
    }
    const { importAttendanceExcel } = await import('./attendance.excel.js')
    const classId =
      typeof req.body?.classId === 'string' ? req.body.classId : null
    const result = await importAttendanceExcel(req.user, file.buffer, { classId })
    res.json(result)
  } catch (err) {
    next(err)
  }
}

export async function getSummary(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const month = typeof req.query.month === 'string' ? req.query.month : ''
    if (!month) throw new HttpError(400, 'month (YYYY-MM) is required')
    const q = (key: string) =>
      typeof req.query[key] === 'string' ? (req.query[key] as string) : null
    const personType = q('personType')
    const result = await attendanceService.getSummary(req.user, {
      month,
      studentId: q('studentId'),
      classId: q('classId'),
      branchId: q('branchId'),
      personType:
        personType === 'teacher' || personType === 'student'
          ? personType
          : 'student',
    })
    res.json(result)
  } catch (err) {
    next(err)
  }
}
