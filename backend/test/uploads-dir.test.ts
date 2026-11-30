/** Uploads directory selection — in particular the shared /tmp case on Vercel. */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { setTestEnv } from './helpers.js'

setTestEnv()
const saved = { UPLOADS_DIR: process.env.UPLOADS_DIR, VERCEL: process.env.VERCEL }

afterEach(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

describe('getUploadsDir', () => {
  it('on Vercel uses a fresh, unpredictable directory in /tmp and reuses it', async () => {
    delete process.env.UPLOADS_DIR
    process.env.VERCEL = '1'
    const { getUploadsDir } = await import('../src/modules/uploads/upload.routes.js')
    const first = getUploadsDir()
    expect(path.dirname(first)).toBe(os.tmpdir())
    expect(path.basename(first)).toMatch(/^future-kid-uploads-.{6,}$/)
    expect(fs.statSync(first).isDirectory()).toBe(true)
    expect(getUploadsDir()).toBe(first)
    if (process.platform !== 'win32') {
      expect(fs.statSync(first).mode & 0o777).toBe(0o700)
    }
    fs.rmSync(first, { recursive: true, force: true })
  })

  it('UPLOADS_DIR takes precedence', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fk-explicit-'))
    process.env.UPLOADS_DIR = dir
    process.env.VERCEL = '1'
    const { getUploadsDir } = await import('../src/modules/uploads/upload.routes.js')
    expect(getUploadsDir()).toBe(dir)
    fs.rmSync(dir, { recursive: true, force: true })
  })
})
