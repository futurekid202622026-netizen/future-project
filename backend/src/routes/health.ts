import { Router } from 'express'
import { env } from '../config/env.js'
import { getDbError, getDbStatus } from '../config/db.js'

export const healthRouter = Router()

healthRouter.get('/', (_req, res) => {
  const db = getDbStatus()
  const payload: {
    status: 'ok' | 'degraded'
    db: string
    error?: string
  } = {
    status: db === 'connected' ? 'ok' : 'degraded',
    db,
  }

  const err = getDbError()
  if (err && db !== 'connected' && env.isDev) {
    payload.error = err
  }

  res.status(200).json(payload)
})
