import mongoose from 'mongoose'
import { env } from './env.js'

mongoose.set('bufferCommands', false)

export type DbStatus = 'connected' | 'disconnected' | 'connecting' | 'error'

let lastError: string | null = null

export function getDbStatus(): DbStatus {
  const state = mongoose.connection.readyState
  // 0 = disconnected, 1 = connected, 2 = connecting, 3 = disconnecting
  if (state === 1) return 'connected'
  if (state === 2) return 'connecting'
  if (lastError) return 'error'
  return 'disconnected'
}

export function getDbError(): string | null {
  return lastError
}

export function isDbConnected(): boolean {
  return mongoose.connection.readyState === 1
}

let connecting: Promise<boolean> | null = null

export async function connectDb(): Promise<boolean> {
  if (!env.mongodbUri) {
    lastError = 'MONGODB_URI is not configured'
    console.error(`[db] ${lastError}`)
    return false
  }

  if (mongoose.connection.readyState === 1) return true
  if (connecting) return connecting

  connecting = mongoose
    .connect(env.mongodbUri, {
      serverSelectionTimeoutMS: 8_000,
      family: 4,
    })
    .then(() => {
      lastError = null
      console.log('[db] Connected to MongoDB')
      return true
    })
    .catch((err) => {
      lastError = err instanceof Error ? err.message : String(err)
      console.error('[db] Failed to connect to MongoDB:', lastError)
      connecting = null
      return false
    })

  return connecting
}
