import { rateLimit } from 'express-rate-limit'
import { env } from '../config/env.js'

export const authRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: env.isDev ? 100 : 20,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => env.isTest,
  message: { message: 'Too many authentication attempts. Try again later.' },
})

export const apiRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: env.isDev ? 2000 : 400,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => env.isTest,
  message: { message: 'Too many requests. Try again later.' },
})

export const publicShareRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: env.isDev ? 200 : 60,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => env.isTest,
  message: { message: 'Too many requests. Try again later.' },
})
