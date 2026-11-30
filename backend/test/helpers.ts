import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Express } from 'express'
import mongoose from 'mongoose'
import { MongoMemoryServer } from 'mongodb-memory-server'
import request from 'supertest'

export type TestContext = {
  app: Express
  uploadsDir: string
  mongo: MongoMemoryServer
}

/** Sets a complete, valid test configuration. Must run before importing src/. */
export function setTestEnv(overrides: Record<string, string> = {}) {
  process.env.APP_ENV = 'test'
  process.env.SKIP_DOTENV = '1'
  process.env.JWT_ACCESS_SECRET = crypto.randomBytes(48).toString('hex')
  process.env.JWT_REFRESH_SECRET = crypto.randomBytes(48).toString('hex')
  process.env.SHARE_LINK_SECRET = crypto.randomBytes(48).toString('hex')
  process.env.CORS_ORIGIN = 'https://dashboard.futurekid.test'
  process.env.PUBLIC_BASE_URL = 'https://api.futurekid.test'
  Object.assign(process.env, overrides)
}

export async function startApp(): Promise<TestContext> {
  // Reuse the binary cached at the workspace root instead of downloading per package.
  process.env.MONGOMS_DOWNLOAD_DIR ??= path.resolve(
    __dirname,
    '../../node_modules/.cache/mongodb-memory-server',
  )
  const mongo = await MongoMemoryServer.create()
  const uploadsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fk-uploads-'))
  setTestEnv({ MONGODB_URI: mongo.getUri('future-kid-test'), UPLOADS_DIR: uploadsDir })
  const { createApp } = await import('../src/app.js')
  const app = createApp()
  await request(app).get('/api/health') // triggers bootstrap + DB connection
  return { app, uploadsDir, mongo }
}

export async function stopApp(ctx: TestContext | undefined) {
  await mongoose.disconnect()
  await ctx?.mongo.stop()
  if (ctx) fs.rmSync(ctx.uploadsDir, { recursive: true, force: true })
}

export const PASSWORD = 'Correct-Horse-9'

type Role = 'super_admin' | 'branch_manager' | 'teacher' | 'accountant' | 'parent'

export async function makeUser(
  role: Role,
  branchId: mongoose.Types.ObjectId | null,
  extra: Record<string, unknown> = {},
) {
  const { User } = await import('../src/modules/users/user.model.js')
  const { hashPassword } = await import('../src/modules/auth/auth.tokens.js')
  const suffix = crypto.randomBytes(4).toString('hex')
  return User.create({
    name: `${role}-${suffix}`,
    email: `${role}-${suffix}@example.test`,
    phone: `010${Math.floor(10_000_000 + Math.random() * 89_999_999)}`,
    passwordHash: await hashPassword(PASSWORD),
    role,
    branchId,
    status: 'active',
    ...extra,
  })
}

export async function login(app: Express, identifier: string, password = PASSWORD) {
  const res = await request(app).post('/api/auth/login').send({ identifier, password })
  if (res.status !== 200) throw new Error(`login failed for ${identifier}: ${res.status}`)
  return res.body as { accessToken: string; refreshToken: string; user: { id: string } }
}

/** Two branches; each has a class, a student, a manager, a teacher and an accountant. */
export async function seedTwoBranches() {
  const { Branch } = await import('../src/modules/branches/branch.model.js')
  const { ClassRoom } = await import('../src/modules/classes/class.model.js')
  const { Student } = await import('../src/modules/students/student.model.js')

  async function branch(label: string) {
    const b = await Branch.create({ name: `Branch ${label}`, address: 'Cairo', capacity: 100 })
    const manager = await makeUser('branch_manager', b._id)
    const teacher = await makeUser('teacher', b._id)
    const accountant = await makeUser('accountant', b._id)
    const cls = await ClassRoom.create({
      name: `KG-${label}`,
      branchId: b._id,
      teacherIds: [teacher._id],
      capacity: 20,
      ageRange: { min: 3, max: 5 },
    })
    const student = await Student.create({
      name: `Student ${label}`,
      dob: new Date('2021-01-01'),
      branchId: b._id,
      classId: cls._id,
      guardianName: `Guardian ${label}`,
      guardianPhone: `0100000000${label === 'A' ? 1 : 2}`,
    })
    return { branch: b, manager, teacher, accountant, cls, student }
  }

  const admin = await makeUser('super_admin', null)
  return { admin, a: await branch('A'), b: await branch('B') }
}

export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` })

export const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)
