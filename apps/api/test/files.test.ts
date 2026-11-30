import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { withTenant } from '@fk/db'
import request from 'supertest'
import sharp from 'sharp'
import PDFDocument from 'pdfkit'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { adminCtx, seedFixture, type Fixture } from './fixture'
import { buildApp } from './helpers'
import { actor, type Actor } from './http'

let app: ReturnType<typeof buildApp>
let fx: Fixture
let other: Fixture
let admin: Actor
let manager: Actor
let manager2: Actor
let teacher: Actor
let accountant: Actor
let foreignAdmin: Actor

const png = (color = '#ff0000') =>
  sharp({ create: { width: 24, height: 24, channels: 3, background: color } })
    .png()
    .toBuffer()

async function documentPdf(): Promise<Buffer> {
  return new Promise((resolve) => {
    const document = new PDFDocument()
    const chunks: Buffer[] = []
    document.on('data', (chunk: Buffer) => chunks.push(chunk))
    document.on('end', () => resolve(Buffer.concat(chunks)))
    document.text('Nursery document')
    document.end()
  })
}

/** The raw bytes of a stored object, read straight from the private storage. */
async function stored(fileId: string): Promise<Buffer> {
  const row = await withTenant(app.db, adminCtx(fx.org), (tx) =>
    tx.query<{ storage_key: string }>('SELECT storage_key FROM files WHERE id = $1', [fileId]),
  )
  return app.storage.get(`${fx.org}/${row.rows[0]!.storage_key}`)
}

async function uploadPhoto(
  who: Actor,
  buffer: Buffer,
  branchId = fx.id.a1!,
  purpose = 'student_photo',
) {
  return who.upload(
    '/files',
    { purpose, branchId },
    { buffer, filename: 'photo.png', contentType: 'image/png' },
  )
}

beforeAll(async () => {
  app = buildApp()
  const owner = process.env.TEST_MIGRATION_DATABASE_URL!
  fx = await seedFixture(app.db, owner)
  other = await seedFixture(app.db, owner)
  admin = await actor(app, fx.id.admin!)
  manager = await actor(app, fx.id.m1!)
  manager2 = await actor(app, fx.id.m2!)
  teacher = await actor(app, fx.id.t1!)
  accountant = await actor(app, fx.id.acc1!)
  foreignAdmin = await actor(app, other.id.admin!)
})
afterAll(async () => {
  await app.close()
})

describe('uploading', () => {
  it('stores a photo privately, holds it until it is inspected, then releases it through a signed link', async () => {
    const res = await uploadPhoto(manager, await png())
    expect(res.status, JSON.stringify(res.body)).toBe(202)
    expect(res.body).toMatchObject({
      purpose: 'student_photo',
      mime: 'image/png',
      scanStatus: 'pending',
      branchId: fx.id.a1,
    })
    expect(JSON.stringify(res.body)).not.toMatch(/storage|key|sha256/i)
    const id = res.body.id

    const early = await manager.get(`/files/${id}/url`)
    expect(early.status).toBe(409)
    expect(early.body.error.message).toMatch(/pending/)

    await app.runScans()
    expect((await manager.get(`/files/${id}`)).body.scanStatus).toBe('clean')
    const link = await manager.get(`/files/${id}/url`)
    expect(link.status).toBe(200)
    expect(link.headers['cache-control']).toBe('no-store')
    expect(new Date(link.body.expiresAt).getTime() - Date.now()).toBeLessThanOrEqual(61_000)

    const download = await request(app.app).get(link.body.url)
    expect(download.status).toBe(200)
    expect(download.headers['content-type']).toBe('image/png')
    expect(download.headers['x-content-type-options']).toBe('nosniff')
    expect(download.headers['content-security-policy']).toContain('sandbox')
    expect(download.headers['cache-control']).toBe('private, no-store')
    expect(Buffer.from(download.body).subarray(1, 4).toString()).toBe('PNG')
  })

  it('refuses anything that is not really an image or PDF, whatever it claims to be (finding C3)', async () => {
    const cases: [string, Buffer, string][] = [
      ['html', Buffer.from('<html><script>alert(1)</script></html>'), 'image/png'],
      [
        'svg',
        Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
        'image/svg+xml',
      ],
      ['text', Buffer.from('just some text'), 'application/pdf'],
      ['exe', Buffer.concat([Buffer.from('MZ'), Buffer.alloc(200)]), 'image/jpeg'],
      ['empty', Buffer.alloc(0), 'image/png'],
    ]
    for (const [name, buffer, contentType] of cases) {
      const res = await manager.upload(
        '/files',
        { purpose: 'student_photo', branchId: fx.id.a1! },
        { buffer, filename: `${name}.png`, contentType },
      )
      expect(res.status, name).toBe(400)
    }
    // a PDF is not a photo
    const pdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF')
    const asPhoto = await manager.upload(
      '/files',
      { purpose: 'student_photo', branchId: fx.id.a1! },
      { buffer: pdf, filename: 'x.pdf', contentType: 'application/pdf' },
    )
    expect(asPhoto.status).toBe(400)
  })

  it('strips hidden data from images: metadata and bytes smuggled after the picture are gone', async () => {
    const withExif = await sharp({
      create: { width: 30, height: 30, channels: 3, background: '#00ff00' },
    })
      .withExif({ IFD0: { Copyright: 'SECRET-OWNER', ImageDescription: 'GPS 30.0,31.0' } })
      .jpeg()
      .toBuffer()
    const polyglot = Buffer.concat([
      withExif,
      Buffer.from('<?php system($_GET["c"]); ?> SMUGGLED-PAYLOAD'),
    ])
    const res = await manager.upload(
      '/files',
      { purpose: 'student_photo', branchId: fx.id.a1! },
      { buffer: polyglot, filename: 'p.jpg', contentType: 'image/jpeg' },
    )
    expect(res.status, JSON.stringify(res.body)).toBe(202)
    await app.runScans()
    const bytes = await stored(res.body.id)
    expect(bytes.includes(Buffer.from('SMUGGLED-PAYLOAD'))).toBe(false)
    expect(bytes.includes(Buffer.from('SECRET-OWNER'))).toBe(false)
    const meta = await sharp(bytes).metadata()
    expect(meta.exif).toBeUndefined()
    expect((await manager.get(`/files/${res.body.id}`)).body.scanStatus).toBe('clean')
  })

  it('rejects PDFs with active content after inspection, and removes them', async () => {
    const evil = Buffer.from(
      '%PDF-1.4\n1 0 obj<</OpenAction<</S/JavaScript/JS(app.alert(1))>>>>endobj\n%%EOF',
    )
    const res = await manager.upload(
      '/files',
      { purpose: 'guardian_id', branchId: fx.id.a1! },
      { buffer: evil, filename: 'id.pdf', contentType: 'application/pdf' },
    )
    expect(res.status).toBe(202)
    await app.runScans()
    expect((await manager.get(`/files/${res.body.id}`)).body.scanStatus).toBe('failed')
    expect((await manager.get(`/files/${res.body.id}/url`)).status).toBe(409)
    await expect(stored(res.body.id)).rejects.toThrow()
    const good = await documentPdf()
    const ok = await manager.upload(
      '/files',
      { purpose: 'guardian_id', branchId: fx.id.a1! },
      { buffer: good, filename: 'id.pdf', contentType: 'application/pdf' },
    )
    await app.runScans()
    expect((await manager.get(`/files/${ok.body.id}`)).body.scanStatus).toBe('clean')
  })

  it('has a size limit and needs a session', async () => {
    const big = Buffer.concat([await png(), Buffer.alloc(16 * 1024 * 1024)])
    expect((await uploadPhoto(manager, big)).status).toBe(413)
    const anonymous = await request(app.app)
      .post('/api/files')
      .set('x-fk-csrf', '1')
      .field('purpose', 'student_photo')
      .field('branchId', fx.id.a1!)
      .attach('file', await png(), 'x.png')
    expect(anonymous.status).toBe(401)
    expect((await manager.post('/files', { purpose: 'student_photo' })).status).toBe(400)
  })
})

describe('who may upload what, where', () => {
  it('follows role, purpose and branch', async () => {
    const lessonPdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\n%%EOF')
    const asLesson = (who: Actor, branch = fx.id.a1!) =>
      who.upload(
        '/files',
        { purpose: 'lms_lesson', branchId: branch },
        { buffer: lessonPdf, filename: 'l.pdf', contentType: 'application/pdf' },
      )
    expect((await asLesson(teacher)).status).toBe(202)
    expect((await asLesson(teacher, fx.id.a2!)).status).toBe(403) // not their branch
    expect((await uploadPhoto(teacher, await png())).status).toBe(403) // teachers do not upload children's photos
    expect((await uploadPhoto(accountant, await png(), fx.id.a1!, 'payment_receipt')).status).toBe(
      202,
    )
    expect((await uploadPhoto(accountant, await png(), fx.id.a1!, 'guardian_id')).status).toBe(403)
    expect((await uploadPhoto(manager, await png(), fx.id.a2!)).status).toBe(403)
    expect((await uploadPhoto(manager, await png(), fx.id.a1!, 'nonsense')).status).toBe(400)
    expect((await uploadPhoto(admin, await png(), fx.id.a2!)).status).toBe(202)
  })

  it('files are visible only to people who may see what they belong to', async () => {
    const res = await uploadPhoto(manager, await png())
    await app.runScans()
    const id = res.body.id
    expect((await manager.get(`/files/${id}`)).status).toBe(200)
    expect((await admin.get(`/files/${id}`)).status).toBe(200)
    for (const who of [manager2, foreignAdmin, teacher, accountant]) {
      expect((await who.get(`/files/${id}`)).status).toBe(404)
      expect((await who.get(`/files/${id}/url`)).status).toBe(404)
    }
    expect((await manager2.delete(`/files/${id}`)).status).toBe(404)
    expect((await teacher.delete(`/files/${id}`)).status).toBe(403)
  })

  it('the uploader sees their own upload; once attached to a child, the class teacher sees the photo', async () => {
    const cls = (
      await admin.post('/classes', { branchId: fx.id.a1, name: 'Photos', teacherIds: [fx.id.t1] })
    ).body.id
    const student = (
      await admin.post('/students', {
        branchId: fx.id.a1,
        classId: cls,
        name: 'Photo child',
        dob: '2022-01-01',
        guardians: [{ name: 'Mum', phone: '01022334455', relation: 'mother' }],
        enrollment: { consent: true },
      })
    ).body.id
    const photo = await uploadPhoto(manager, await png('#0000ff'))
    await app.runScans()
    expect((await teacher.get(`/files/${photo.body.id}`)).status).toBe(404)
    const attached = await manager.patch(`/students/${student}`, { photoFileId: photo.body.id })
    expect(attached.status, JSON.stringify(attached.body)).toBe(200)
    expect((await teacher.get(`/files/${photo.body.id}`)).status).toBe(200)
    // a photo of the wrong purpose or branch cannot be attached
    const receipt = await uploadPhoto(accountant, await png(), fx.id.a1!, 'payment_receipt')
    expect(
      (await manager.patch(`/students/${student}`, { photoFileId: receipt.body.id })).status,
    ).toBe(400)
    const mine = await uploadPhoto(
      teacher,
      Buffer.from('%PDF-1.4\n%%EOF'),
      fx.id.a1!,
      'lms_textbook',
    )
    expect((await teacher.get(`/files/${mine.body.id}`)).status).toBe(200)
  })
})

describe('download links', () => {
  it('cannot be forged, altered or reused after they expire', async () => {
    const res = await uploadPhoto(manager, await png())
    await app.runScans()
    const link = (await manager.get(`/files/${res.body.id}/url`)).body.url as string
    const token = new URL(link, 'http://x').searchParams.get('t')!
    expect((await request(app.app).get('/api/files/raw')).status).toBe(404)
    expect((await request(app.app).get('/api/files/raw?t=garbage')).status).toBe(404)
    const [body, signature] = token.split('.')
    expect(
      (
        await request(app.app).get(
          `/api/files/raw?t=${body}.${signature!.replace(/.$/, signature!.endsWith('A') ? 'B' : 'A')}`,
        )
      ).status,
    ).toBe(404)
    const tampered = Buffer.from(
      JSON.stringify({
        ...JSON.parse(Buffer.from(body!, 'base64url').toString()),
        l: `${fx.org}/${'0'.repeat(32)}`,
      }),
    ).toString('base64url')
    expect((await request(app.app).get(`/api/files/raw?t=${tampered}.${signature}`)).status).toBe(
      404,
    )
    const expired = app.services.fileSigner.sign(
      { location: `${fx.org}/${'a'.repeat(32)}`, mime: 'image/png', filename: 'x.png' },
      60,
      Date.now() - 120_000,
    )
    expect((await request(app.app).get(`/api/files/raw?t=${expired.token}`)).status).toBe(404)
  })

  it('opening an identity document or a receipt is written to the audit log', async () => {
    const good = await documentPdf()
    const res = await manager.upload(
      '/files',
      { purpose: 'guardian_id', branchId: fx.id.a1! },
      { buffer: good, filename: 'id.pdf', contentType: 'application/pdf' },
    )
    await app.runScans()
    expect((await manager.get(`/files/${res.body.id}/url`)).status).toBe(200)
    const logged = await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query("SELECT 1 FROM audit_logs WHERE action = 'file.access' AND entity_id = $1", [
        res.body.id,
      ]),
    )
    expect(logged.rowCount).toBe(1)
    const upload = await withTenant(app.db, adminCtx(fx.org), (tx) =>
      tx.query("SELECT 1 FROM audit_logs WHERE action = 'file.upload' AND entity_id = $1", [
        res.body.id,
      ]),
    )
    expect(upload.rowCount).toBe(1)
  })

  it('a deleted file can no longer be opened', async () => {
    const res = await uploadPhoto(manager, await png())
    await app.runScans()
    expect((await manager.delete(`/files/${res.body.id}`)).status).toBe(204)
    expect((await manager.get(`/files/${res.body.id}/url`)).status).toBe(404)
    expect((await manager.get(`/files/${res.body.id}`)).status).toBe(404)
  })

  it('keeps stored objects out of the application directory tree', async () => {
    const res = await uploadPhoto(manager, await png())
    const key = (
      await withTenant(app.db, adminCtx(fx.org), (tx) =>
        tx.query<{ storage_key: string }>('SELECT storage_key FROM files WHERE id = $1', [
          res.body.id,
        ]),
      )
    ).rows[0]!.storage_key
    expect(key).toMatch(/^[a-f0-9]{32}$/)
    await expect(readFile(join(process.cwd(), key))).rejects.toThrow()
  })

  it('failed dispatch keeps durable quarantined intent for teacher/accountant uploads without requiring their UPDATE privilege', async () => {
    for (const [who, purpose, body, contentType] of [
      [teacher, 'lms_lesson', await documentPdf(), 'application/pdf'],
      [accountant, 'expense_attachment', await png(), 'image/png'],
    ] as const) {
      const enqueue = vi
        .spyOn(app.services.fileQueue, 'enqueueScan')
        .mockRejectedValueOnce(new Error('Synthetic queue failure'))
      try {
        const response = await who.upload(
          '/files',
          { purpose, branchId: fx.id.a1! },
          { buffer: body, filename: 'fixture', contentType },
        )
        expect(response.status).toBe(503)
        const id = response.body.error.details.find(
          (detail: { path: string }) => detail.path === 'fileId',
        ).message
        const saved = await withTenant(app.db, adminCtx(fx.org), (tx) =>
          tx.query<{ scan_status: string; scan_dispatch_pending: boolean }>(
            'SELECT scan_status,scan_dispatch_pending FROM files WHERE id=$1',
            [id],
          ),
        )
        expect(saved.rows[0]).toEqual({ scan_status: 'pending', scan_dispatch_pending: true })
        expect((await who.get(`/files/${id}/url`)).status).toBe(409)
      } finally {
        enqueue.mockRestore()
      }
    }
  })
})
