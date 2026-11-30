import { createHash } from 'node:crypto'
import type { FieldCipher } from '@fk/db'
import type { NotificationJob } from '@fk/shared'
import { UnrecoverableError } from 'bullmq'
import nodemailer from 'nodemailer'
import { z } from 'zod'
import type { WorkerConfig } from './config'

const messageSchema = z
  .object({
    kind: z.enum(['activation', 'password_reset']),
    to: z.email(),
    url: z.url({ protocol: /^https?$/ }),
    expiresAt: z.iso.datetime(),
  })
  .strict()

export type AccountEmail = { to: string; subject: string; text: string }
export type NotificationSender = { send: (email: AccountEmail) => Promise<void>; close: () => void }
export type NotificationDeps = {
  cipher: FieldCipher
  sender: NotificationSender
  /** Check revocation as well as expiry just before every attempt. */
  isActive: (hash: string, purpose: 'activation' | 'password_reset') => Promise<boolean>
}

export function createSmtpSender(config: WorkerConfig): NotificationSender {
  const transporter = nodemailer.createTransport({
    host: config.SMTP_HOST,
    port: config.SMTP_PORT,
    secure: config.SMTP_SECURE,
    requireTLS: config.SMTP_REQUIRE_TLS,
    auth: config.SMTP_USER ? { user: config.SMTP_USER, pass: config.SMTP_PASSWORD } : undefined,
    tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
    disableFileAccess: true,
    disableUrlAccess: true,
    logger: false,
    debug: false,
  })
  return {
    async send(email) {
      try {
        const result = await transporter.sendMail({
          from: config.SMTP_FROM,
          ...email,
        })
        if (
          !result.accepted.some(
            (address) => String(address).toLowerCase() === email.to.toLowerCase(),
          )
        )
          throw new Error('Recipient not accepted')
      } catch {
        // SMTP errors often echo recipient addresses and server responses. Never retain them in Redis/logs.
        throw new Error('Account email delivery failed')
      }
    },
    close: () => transporter.close(),
  }
}

export async function processNotification(data: NotificationJob, deps: NotificationDeps) {
  let message: z.infer<typeof messageSchema>
  try {
    if (!/^[a-f0-9]{64}$/.test(data.id)) throw new Error('Invalid id')
    message = messageSchema.parse(
      JSON.parse(deps.cipher.decrypt(data.payload, `notification:${data.id}`)),
    )
  } catch {
    throw new UnrecoverableError('Invalid encrypted account email')
  }
  const expiresAt = new Date(message.expiresAt)
  if (expiresAt.getTime() <= Date.now()) return { status: 'skipped', reason: 'expired' }
  const raw = new URL(message.url).searchParams.get('token')
  if (!raw) throw new UnrecoverableError('Invalid account link')
  let active: boolean
  try {
    active = await deps.isActive(createHash('sha256').update(raw).digest('hex'), message.kind)
  } catch {
    throw new Error('Could not verify account email')
  }
  if (!active) return { status: 'skipped', reason: 'revoked' }
  const activation = message.kind === 'activation'
  try {
    await deps.sender.send({
      to: message.to,
      subject: activation
        ? 'Future Kid Academy — تفعيل حسابك'
        : 'Future Kid Academy — إعادة تعيين كلمة المرور',
      text: [
        activation
          ? 'اختر كلمة مرور لحسابك عبر الرابط التالي:'
          : 'لتغيير كلمة المرور افتح الرابط التالي:',
        message.url,
        `الرابط صالح حتى ${expiresAt.toISOString()} ويعمل مرة واحدة فقط.`,
        'إذا لم تطلب هذا الرابط، تجاهل هذه الرسالة. لا تشارك الرابط مع أي شخص.',
      ].join('\n\n'),
    })
  } catch {
    throw new Error('Account email delivery failed')
  }
  return { status: 'accepted' }
}
