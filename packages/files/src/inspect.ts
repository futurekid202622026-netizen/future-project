import net from 'node:net'
import { fileTypeFromBuffer } from 'file-type'
import sharp from 'sharp'
import { inspectPdf } from './pdf'

export const ALLOWED_MIMES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'] as const
export type AllowedMime = (typeof ALLOWED_MIMES)[number]

export const MAX_FILE_BYTES = 15 * 1024 * 1024

export const EXTENSIONS: Record<AllowedMime, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
}

/**
 * The real type, from the leading bytes. The client's MIME type and file name are
 * never trusted (finding C3): this is the only source of a stored file's type.
 */
export async function detectMime(body: Buffer): Promise<AllowedMime | null> {
  const found = await fileTypeFromBuffer(body.subarray(0, 4100))
  return (ALLOWED_MIMES as readonly string[]).includes(found?.mime ?? '')
    ? (found!.mime as AllowedMime)
    : null
}

export type Antivirus = {
  scan: (body: Buffer) => Promise<{ infected: boolean; signature?: string }>
}

/** ClamAV over its INSTREAM protocol. Optional: used when a ClamAV daemon is configured. */
export function createClamAv(options: {
  host: string
  port: number
  timeoutMs?: number
}): Antivirus {
  return {
    scan: (body) =>
      new Promise((resolve, reject) => {
        const socket = net.connect({ host: options.host, port: options.port })
        socket.setTimeout(options.timeoutMs ?? 30_000, () => {
          socket.destroy()
          reject(new Error('antivirus timed out'))
        })
        let answer = ''
        socket.on('data', (chunk) => (answer += chunk.toString('utf8')))
        socket.on('error', reject)
        socket.on('close', () => {
          // "stream: OK" or "stream: Eicar-Test-Signature FOUND"
          const found = /stream:\s*(.+?)\s+FOUND/.exec(answer)
          if (found) resolve({ infected: true, signature: found[1] })
          else if (/stream:\s*OK/.test(answer)) resolve({ infected: false })
          else reject(new Error(`unexpected antivirus answer: ${answer.trim().slice(0, 100)}`))
        })
        socket.on('connect', () => {
          socket.write('zINSTREAM\0')
          for (let offset = 0; offset < body.length; offset += 64 * 1024) {
            const chunk = body.subarray(offset, offset + 64 * 1024)
            const size = Buffer.alloc(4)
            size.writeUInt32BE(chunk.length)
            socket.write(size)
            socket.write(chunk)
          }
          socket.write(Buffer.alloc(4))
        })
      }),
  }
}

export type Verdict =
  | { status: 'clean'; body: Buffer; changed: boolean }
  | { status: 'infected'; reason: string }
  | { status: 'rejected'; reason: string }

const MAX_PIXELS = 40_000_000
const MAX_EDGE = 4096

/**
 * Checks and cleans an uploaded file before it is ever served:
 *  - the bytes must be what the record says (no type swapping);
 *  - images are decoded and re-encoded, which drops metadata (GPS, camera) and any payload hidden after the image;
 *  - PDFs must be well-formed and free of active content;
 *  - an antivirus daemon, when configured, has the last word.
 */
export async function inspectFile(input: {
  body: Buffer
  mime: AllowedMime
  antivirus?: Antivirus
}): Promise<Verdict> {
  if (input.body.length === 0 || input.body.length > MAX_FILE_BYTES) {
    return { status: 'rejected', reason: 'size' }
  }
  if ((await detectMime(input.body)) !== input.mime)
    return { status: 'rejected', reason: 'type changed' }

  let body = input.body
  if (input.mime === 'application/pdf') {
    const inspected = await inspectPdf(body, MAX_FILE_BYTES)
    if (inspected.reason) return { status: 'rejected', reason: inspected.reason }
    body = inspected.body!
  } else {
    try {
      const pipeline = sharp(body, { limitInputPixels: MAX_PIXELS, failOn: 'error' })
        .rotate()
        .resize({ width: MAX_EDGE, height: MAX_EDGE, fit: 'inside', withoutEnlargement: true })
      body =
        input.mime === 'image/png'
          ? await pipeline.png().toBuffer()
          : input.mime === 'image/webp'
            ? await pipeline.webp({ quality: 85 }).toBuffer()
            : await pipeline.jpeg({ quality: 88, mozjpeg: true }).toBuffer()
    } catch {
      return { status: 'rejected', reason: 'undecodable image' }
    }
  }

  if (input.antivirus) {
    const result = await input.antivirus.scan(body)
    if (result.infected) return { status: 'infected', reason: result.signature ?? 'detected' }
  }
  return { status: 'clean', body, changed: true }
}
