/** BullMQ queue names shared by the API (producer) and the worker (consumer). */
export const QUEUES = {
  system: 'system',
  files: 'files',
  notifications: 'notifications',
} as const
export type QueueName = (typeof QUEUES)[keyof typeof QUEUES]

export const SYSTEM_JOBS = {
  ping: 'ping',
} as const

/** Uploaded files are inspected (type, content, antivirus) before anyone can download them. */
export const FILE_JOBS = {
  scan: 'scan',
} as const

export const NOTIFICATION_JOBS = {
  oneTimeLink: 'one-time-link',
} as const

/** Recipient and link are AES-GCM encrypted before they enter Redis. */
export type NotificationJob = { id: string; payload: string }
