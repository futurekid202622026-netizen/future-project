import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'

/**
 * Private object storage. Nothing here is ever public: the bucket (or directory)
 * has no public access, keys are random, and bytes only leave through a short-lived
 * signed URL issued after the API has checked who may see the file (ADR-031).
 */
export type ObjectStorage = {
  put: (location: string, body: Buffer, contentType: string) => Promise<void>
  get: (location: string) => Promise<Buffer>
  remove: (location: string) => Promise<void>
  /** A URL that lets its holder download the object for `ttlSeconds`; null if the backend cannot sign (local disk). */
  presignGet: (
    location: string,
    options: { contentType: string; filename: string; ttlSeconds: number },
  ) => Promise<string | null>
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const KEY = /^[a-f0-9]{32}$/

/** Where an object lives: `<organization>/<random key>`. Both parts are validated, so no path can escape. */
export function objectLocation(orgId: string, key: string): string {
  if (!UUID.test(orgId) || !KEY.test(key)) throw new Error('Invalid object location')
  return `${orgId}/${key}`
}

export function createFsStorage(rootDir: string): ObjectStorage {
  const root = path.resolve(rootDir)
  const resolve = (location: string) => {
    const full = path.resolve(root, location)
    if (!full.startsWith(root + path.sep)) throw new Error('Invalid object location')
    return full
  }
  return {
    async put(location, body) {
      const full = resolve(location)
      // Owner-only: other users on the host must not read children's documents.
      await mkdir(path.dirname(full), { recursive: true, mode: 0o700 })
      await writeFile(full, body, { mode: 0o600 })
    },
    get: async (location) => readFile(resolve(location)),
    async remove(location) {
      await rm(resolve(location), { force: true })
    },
    presignGet: () => Promise.resolve(null),
  }
}

export type S3Options = {
  bucket: string
  region: string
  accessKeyId: string
  secretAccessKey: string
  /** Set for S3-compatible providers (R2, Spaces, MinIO). */
  endpoint?: string
}

export function createS3Storage(options: S3Options): ObjectStorage {
  const client = new S3Client({
    region: options.region,
    ...(options.endpoint ? { endpoint: options.endpoint, forcePathStyle: true } : {}),
    credentials: { accessKeyId: options.accessKeyId, secretAccessKey: options.secretAccessKey },
  })
  const Bucket = options.bucket
  return {
    async put(location, body, contentType) {
      await client.send(
        new PutObjectCommand({
          Bucket,
          Key: location,
          Body: body,
          ContentType: contentType,
          ServerSideEncryption: options.endpoint ? undefined : 'AES256',
        }),
      )
    },
    async get(location) {
      const result = await client.send(new GetObjectCommand({ Bucket, Key: location }))
      if (!result.Body) throw new Error('Object has no body')
      return Buffer.from(await result.Body.transformToByteArray())
    },
    async remove(location) {
      await client.send(new DeleteObjectCommand({ Bucket, Key: location }))
    },
    presignGet(location, { contentType, filename, ttlSeconds }) {
      return getSignedUrl(
        client,
        new GetObjectCommand({
          Bucket,
          Key: location,
          // Fixed by us, never by the object's own metadata.
          ResponseContentType: contentType,
          ResponseContentDisposition: `attachment; filename="${filename.replace(/[^A-Za-z0-9._-]/g, '_')}"`,
        }),
        { expiresIn: ttlSeconds },
      )
    },
  }
}
