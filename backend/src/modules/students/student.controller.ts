import type { NextFunction, Request, Response } from 'express'
import type { AuthedRequest } from '../users/user.types.js'
import { HttpError } from '../users/user.types.js'
import {
  contractShareUrl,
  verifyContractShareToken,
} from '../../lib/shareLinks.js'
import { STUDENT_STATUSES } from './student.model.js'
import * as studentService from './student.service.js'

async function sendApplicationPdf(
  student: Awaited<ReturnType<typeof studentService.getStudent>>,
  res: Response,
  disposition: 'inline' | 'attachment',
) {
  const { writeApplicationPdf } = await import('./student.applicationPdf.js')
  const filename = `عقد-التحاق-${student.name}.pdf`
  res.setHeader('Content-Type', 'application/pdf')
  res.setHeader(
    'Content-Disposition',
    `${disposition}; filename="enrollment-application.pdf"; filename*=UTF-8''${encodeURIComponent(filename)}`,
  )
  writeApplicationPdf(student, res)
}

export async function listStudents(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const result = await studentService.listStudents(req.user, {
      branchId:
        typeof req.query.branchId === 'string' ? req.query.branchId : null,
      classId: typeof req.query.classId === 'string' ? req.query.classId : null,
      status: typeof req.query.status === 'string' ? req.query.status : null,
      page: req.query.page,
      limit: req.query.limit,
      search: req.query.search,
    })
    res.json(result)
  } catch (err) {
    next(err)
  }
}

export async function getStudent(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const student = await studentService.getStudent(req.user, req.params.id)
    res.json({ student })
  } catch (err) {
    next(err)
  }
}

export async function createStudent(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const parsed = studentService.createStudentSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Invalid input')
    }
    const student = await studentService.createStudent(req.user, parsed.data)
    res.status(201).json({ student })
  } catch (err) {
    next(err)
  }
}

export async function updateStudent(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const parsed = studentService.updateStudentSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Invalid input')
    }
    const student = await studentService.updateStudent(
      req.user,
      req.params.id,
      parsed.data,
    )
    res.json({ student })
  } catch (err) {
    next(err)
  }
}

export async function withdrawStudent(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const statusRaw = req.body?.status
    const status =
      typeof statusRaw === 'string' &&
      (STUDENT_STATUSES as readonly string[]).includes(statusRaw)
        ? (statusRaw as (typeof STUDENT_STATUSES)[number])
        : 'withdrawn'
    const student = await studentService.setStudentStatus(
      req.user,
      req.params.id,
      status,
    )
    res.json({ student })
  } catch (err) {
    next(err)
  }
}

export async function downloadApplicationPdf(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const student = await studentService.getStudent(req.user, req.params.id)
    await sendApplicationPdf(student, res, 'attachment')
  } catch (err) {
    next(err)
  }
}

export async function createApplicationShareLink(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const student = await studentService.getStudent(req.user, req.params.id)
    if (student.status === 'withdrawn') {
      throw new HttpError(400, 'لا يمكن مشاركة عقد طالب منسحب')
    }
    res.json({ url: contractShareUrl(student.id) })
  } catch (err) {
    next(err)
  }
}

export async function downloadSharedApplicationPdf(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const studentId = verifyContractShareToken(req.params.token ?? '')
    if (!studentId) throw new HttpError(404, 'Not found')
    const student = await studentService.getStudentDtoById(studentId)
    if (student.status === 'withdrawn') throw new HttpError(404, 'Not found')
    await sendApplicationPdf(student, res, 'inline')
  } catch (err) {
    next(err)
  }
}

export async function getStudentReport(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const { getStudentReport: buildReport } = await import('./student.report.js')
    const report = await buildReport(req.user, req.params.id)
    res.json({ report })
  } catch (err) {
    next(err)
  }
}

export async function getParentAccount(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const { getParentAccountStatus } = await import('./student.parentAccount.js')
    const status = await getParentAccountStatus(req.user, req.params.id)
    res.json({ parentAccount: status })
  } catch (err) {
    next(err)
  }
}

export async function createOrLinkParentAccount(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new HttpError(401, 'Authentication required')
    const { createOrLinkParentAccount: link } = await import(
      './student.parentAccount.js'
    )
    const result = await link(req.user, req.params.id)
    res.status(result.created ? 201 : 200).json(result)
  } catch (err) {
    next(err)
  }
}
