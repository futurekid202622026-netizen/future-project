import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Router, type NextFunction, type Response } from 'express'
import { authenticate, authorize } from '../auth/auth.middleware.js'
import { multer } from '../../lib/vendor.js'
import type { AuthedRequest } from '../users/user.types.js'
import { HttpError } from '../users/user.types.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

let tempUploadsDir: string | null = null

export function getUploadsDir(): string {
  if (process.env.UPLOADS_DIR) return ensureOwnerOnlyDir(path.resolve(process.env.UPLOADS_DIR))
  if (process.env.VERCEL) {
    // /tmp is shared: never use a predictable directory name there (another
    // process could pre-create it). mkdtemp creates a fresh 0700 directory.
    // Vercel /tmp is per-instance and ephemeral anyway (finding F3).
    tempUploadsDir ??= fs.mkdtempSync(path.join(os.tmpdir(), 'future-kid-uploads-'))
    return tempUploadsDir
  }
  return ensureOwnerOnlyDir(path.resolve(__dirname, '../../../uploads'))
}

/** Owner-only: other users on the host must not read children's documents. */
function ensureOwnerOnlyDir(dir: string): string {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  return dir
}

/** Resolves a file name inside the uploads directory; anything escaping it is rejected. */
function resolveUploadPath(filename: string): string {
  const dir = getUploadsDir()
  const filePath = path.resolve(dir, filename)
  if (!filePath.startsWith(dir + path.sep)) throw new HttpError(404, 'File not found')
  return filePath
}

type SniffedType = { ext: 'jpg' | 'png' | 'webp' | 'gif' | 'pdf'; mime: string }

/**
 * Detects the real file type from its leading bytes. The client-supplied MIME
 * type and original file name are never trusted (audit finding C3).
 */
export function sniffFileType(head: Buffer): SniffedType | null {
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) {
    return { ext: 'jpg', mime: 'image/jpeg' }
  }
  if (
    head.length >= 8 &&
    head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return { ext: 'png', mime: 'image/png' }
  }
  if (
    head.length >= 12 &&
    head.subarray(0, 4).toString('latin1') === 'RIFF' &&
    head.subarray(8, 12).toString('latin1') === 'WEBP'
  ) {
    return { ext: 'webp', mime: 'image/webp' }
  }
  if (head.length >= 6 && /^GIF8[79]a$/.test(head.subarray(0, 6).toString('latin1'))) {
    return { ext: 'gif', mime: 'image/gif' }
  }
  if (head.length >= 5 && head.subarray(0, 5).toString('latin1') === '%PDF-') {
    return { ext: 'pdf', mime: 'application/pdf' }
  }
  return null
}

/** New uploads: jpg/png/webp/pdf only. GIF is still served for legacy files. */
const UPLOADABLE = new Set<SniffedType['ext']>(['jpg', 'png', 'webp', 'pdf'])
const SERVABLE_NAME = /^[A-Za-z0-9_-]{1,80}\.(jpg|jpeg|png|webp|gif|pdf)$/
const EXT_ALIASES: Record<string, SniffedType['ext']> = { jpeg: 'jpg' }

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
})

export const uploadsRouter = Router()

uploadsRouter.post(
  '/',
  authenticate,
  authorize('super_admin', 'branch_manager', 'teacher', 'accountant'),
  (req, res, next) => {
    upload.single('file')(req, res, (err) => {
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          next(new HttpError(400, 'حجم الملف أكبر من 15 ميجابايت'))
          return
        }
        next(new HttpError(400, 'تعذر رفع الملف'))
        return
      }
      next(err)
    })
  },
  async (req: AuthedRequest, res, next) => {
    try {
      if (!req.file) {
        throw new HttpError(400, 'الملف مطلوب')
      }
      const type = sniffFileType(req.file.buffer.subarray(0, 16))
      if (!type || !UPLOADABLE.has(type.ext)) {
        throw new HttpError(400, 'نوع الملف غير مدعوم. يُسمح بالصور (JPG/PNG/WEBP) وملفات PDF فقط')
      }
      // 128-bit random name; extension comes from the detected type only.
      const filename = `${crypto.randomBytes(16).toString('hex')}.${type.ext}`
      await fs.promises.writeFile(resolveUploadPath(filename), req.file.buffer, {
        flag: 'wx',
        mode: 0o600,
      })
      res.status(201).json({ url: `/uploads/${filename}` })
    } catch (err) {
      next(err)
    }
  },
)

async function readHead(filePath: string): Promise<Buffer> {
  const handle = await fs.promises.open(filePath, 'r')
  try {
    const buffer = Buffer.alloc(16)
    const { bytesRead } = await handle.read(buffer, 0, 16, 0)
    return buffer.subarray(0, bytesRead)
  } finally {
    await handle.close()
  }
}

/**
 * Serves an uploaded file to an authenticated user. The file name must match a
 * strict allow-list, and the stored bytes must match that extension, so legacy
 * files uploaded as HTML/SVG with a spoofed MIME type are never served. Content
 * type is fixed server-side, sniffing is disabled and the response is sandboxed.
 */
export async function serveUpload(req: AuthedRequest, res: Response, next: NextFunction) {
  try {
    const filename = req.params.filename ?? ''
    const match = SERVABLE_NAME.exec(filename)
    if (!match) throw new HttpError(404, 'File not found')
    const expected = EXT_ALIASES[match[1]!.toLowerCase()] ?? (match[1]!.toLowerCase() as SniffedType['ext'])

    const filePath = resolveUploadPath(filename)
    let head: Buffer
    try {
      head = await readHead(filePath)
    } catch {
      throw new HttpError(404, 'File not found')
    }
    const type = sniffFileType(head)
    if (!type || type.ext !== expected) throw new HttpError(404, 'File not found')

    res.setHeader('Content-Type', type.mime)
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox")
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader(
      'Content-Disposition',
      type.ext === 'pdf' ? `attachment; filename="${filename}"` : 'inline',
    )
    res.sendFile(filePath, (err) => {
      if (err && !res.headersSent) next(new HttpError(404, 'File not found'))
    })
  } catch (err) {
    next(err)
  }
}
