import {
  createDatabase,
  createFieldCipher,
  findAuthTokenByHash,
  fieldCipherOptionsFromEnv,
} from '@fk/db'
import { createClamAv, createFsStorage, createS3Storage } from '@fk/files'
import { createLogger, createRedis } from '@fk/node'
import { loadConfig } from './config'
import { startHealthServer } from './health'
import { startWorkers } from './worker'
import { createSmtpSender } from './notifications'

function main() {
  let config
  try {
    config = loadConfig()
  } catch (err) {
    process.stderr.write(`[worker] ${(err as Error).message}\n`)
    process.exit(1)
  }

  const logger = createLogger(config.LOG_LEVEL, 'worker')
  const db = createDatabase({
    connectionString: config.DATABASE_URL,
    max: config.DATABASE_POOL_MAX,
    applicationName: 'fk-worker',
  })
  const redis = createRedis(config.REDIS_URL, 'fk-worker-health')
  const sender = config.EMAIL_DELIVERY === 'smtp' ? createSmtpSender(config) : undefined
  const notifications = sender
    ? {
        sender,
        cipher: createFieldCipher(fieldCipherOptionsFromEnv(config)),
        isActive: async (hash: string, purpose: 'activation' | 'password_reset') => {
          const token = await findAuthTokenByHash(db, hash)
          return Boolean(
            token &&
            token.purpose === purpose &&
            !token.usedAt &&
            token.expiresAt.getTime() > Date.now(),
          )
        },
      }
    : undefined
  const storage =
    config.FILE_STORAGE === 's3'
      ? createS3Storage({
          bucket: config.S3_BUCKET ?? '',
          region: config.S3_REGION,
          accessKeyId: config.S3_ACCESS_KEY_ID ?? '',
          secretAccessKey: config.S3_SECRET_ACCESS_KEY ?? '',
          endpoint: config.S3_ENDPOINT,
        })
      : createFsStorage(config.FILE_STORAGE_DIR)
  const antivirus = config.CLAMAV_HOST
    ? createClamAv({ host: config.CLAMAV_HOST, port: config.CLAMAV_PORT })
    : undefined
  if (!antivirus)
    logger.warn(
      'no antivirus configured: uploaded files are validated and cleaned but not virus-scanned',
    )
  const runtime = startWorkers({
    redisUrl: config.REDIS_URL,
    concurrency: config.WORKER_CONCURRENCY,
    logger,
    prefix: `${config.REDIS_KEY_PREFIX}:bull`,
    files: { db, storage, antivirus },
    notifications,
    inAppNotifications: {
      db,
      orgIds: [
        ...new Set([
          ...config.NOTIFICATION_ORGANIZATION_IDS,
          ...(config.PUBLIC_ORGANIZATION_ID ? [config.PUBLIC_ORGANIZATION_ID] : []),
        ]),
      ],
    },
    scanOrganizationIds: [
      ...new Set([
        ...config.FILE_SCAN_ORGANIZATION_IDS,
        ...(config.PUBLIC_ORGANIZATION_ID ? [config.PUBLIC_ORGANIZATION_ID] : []),
      ]),
    ],
  })
  const health = startHealthServer(config.WORKER_HEALTH_PORT, { db, redis })
  logger.info({ concurrency: config.WORKER_CONCURRENCY, appEnv: config.APP_ENV }, 'worker started')

  let stopping = false
  const shutdown = (signal: string) => {
    if (stopping) return
    stopping = true
    logger.info({ signal }, 'shutting down; finishing active jobs')
    const force = setTimeout(() => process.exit(1), 30_000)
    force.unref()
    health.close()
    void runtime
      .close()
      .then(() => sender?.close())
      .then(() => Promise.allSettled([db.close(), redis.quit()]))
      .then(() => process.exit(0))
  }
  process.on('SIGTERM', () => shutdown('SIGTERM'))
  process.on('SIGINT', () => shutdown('SIGINT'))
}

main()
