import multerImport from 'multer'
import pdfkitImport from 'pdfkit'
import type { RequestHandler } from 'express'
import { unwrapModule } from './cjsCallable.js'

type MulterHandler = {
  single(field: string): RequestHandler
  array(field: string, maxCount?: number): RequestHandler
}

type Multer = ((options?: {
  storage?: unknown
  limits?: { fileSize?: number }
  fileFilter?: (
    req: unknown,
    file: Express.Multer.File,
    cb: (error: Error | null, accept?: boolean) => void,
  ) => void
}) => MulterHandler) & {
  diskStorage: (options: {
    destination: (
      req: unknown,
      file: Express.Multer.File,
      cb: (error: Error | null, destination: string) => void,
    ) => void
    filename: (
      req: unknown,
      file: Express.Multer.File,
      cb: (error: Error | null, filename: string) => void,
    ) => void
  }) => unknown
  memoryStorage: () => unknown
  MulterError: new (
    code: string,
    field?: string,
  ) => Error & { code: string }
}

type PdfCtor = new (options?: Record<string, unknown>) => InstanceType<
  typeof import('pdfkit')
>

export const multer = unwrapModule<Multer>(multerImport)
export const PDFDocument = unwrapModule<PdfCtor>(pdfkitImport)
