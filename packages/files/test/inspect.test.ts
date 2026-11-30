import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { PDFDocument, PDFName } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { createFsStorage, detectMime, inspectFile, objectLocation } from '../src'

const png = () =>
  sharp({ create: { width: 10, height: 10, channels: 3, background: '#123456' } })
    .png()
    .toBuffer()

async function pdf(script = false, compressed = true) {
  const document = await PDFDocument.create()
  document.addPage().drawText('Nursery document')
  if (script) document.addJavaScript('hidden-script', 'app.alert("unsafe")')
  return Buffer.from(await document.save({ useObjectStreams: compressed }))
}

describe('detectMime', () => {
  it('trusts the bytes, never a name or a claimed type', async () => {
    expect(await detectMime(await png())).toBe('image/png')
    expect(await detectMime(Buffer.from('%PDF-1.7\n%%EOF'))).toBe('application/pdf')
    expect(await detectMime(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull()
    expect(await detectMime(Buffer.from('GIF89a......'))).toBeNull() // not an accepted type any more
    expect(await detectMime(Buffer.alloc(0))).toBeNull()
  })
})

describe('inspectFile', () => {
  it('re-encodes images and keeps their type', async () => {
    const verdict = await inspectFile({ body: await png(), mime: 'image/png' })
    expect(verdict).toMatchObject({ status: 'clean', changed: true })
  })

  it('refuses a file whose type differs from its record', async () => {
    expect(await inspectFile({ body: await png(), mime: 'application/pdf' })).toMatchObject({
      status: 'rejected',
      reason: 'type changed',
    })
  })

  it('refuses truncated PDFs and PDFs with scripts', async () => {
    expect(
      await inspectFile({ body: Buffer.from('%PDF-1.4\n1 0 obj'), mime: 'application/pdf' }),
    ).toMatchObject({ status: 'rejected' })
    expect(
      await inspectFile({ body: await pdf(true, false), mime: 'application/pdf' }),
    ).toMatchObject({ status: 'rejected', reason: 'active content' })
  })

  it('lets an antivirus engine have the last word, and fails loudly if it is unreachable', async () => {
    const document = await pdf()
    const infected = { scan: () => Promise.resolve({ infected: true, signature: 'Eicar-Test' }) }
    expect(
      await inspectFile({ body: document, mime: 'application/pdf', antivirus: infected }),
    ).toEqual({
      status: 'infected',
      reason: 'Eicar-Test',
    })
    const broken = { scan: () => Promise.reject(new Error('connection refused')) }
    await expect(
      inspectFile({ body: document, mime: 'application/pdf', antivirus: broken }),
    ).rejects.toThrow(/refused/)
  })

  it('accepts genuine compressed PDFs and removes trailing data when re-serializing', async () => {
    const original = await pdf()
    const verdict = await inspectFile({
      body: Buffer.concat([original, Buffer.from('\nextra-payload')]),
      mime: 'application/pdf',
    })
    expect(verdict.status).toBe('clean')
    if (verdict.status === 'clean') {
      expect(verdict.changed).toBe(true)
      expect(verdict.body.includes('extra-payload')).toBe(false)
      expect((await PDFDocument.load(verdict.body)).getPageCount()).toBe(1)
    }
  })

  it('rejects active objects hidden in compressed object streams', async () => {
    const hidden = await pdf(true)
    expect(hidden.includes('/JavaScript')).toBe(false)
    expect(await inspectFile({ body: hidden, mime: 'application/pdf' })).toMatchObject({
      status: 'rejected',
      reason: 'active content',
    })
  })

  it('rejects compressed object streams that expand beyond the allocation budget', async () => {
    const document = await PDFDocument.create()
    document.addPage()
    document.context.register(
      document.context.flateStream(Buffer.alloc(34 * 1024 * 1024, 32), {
        Type: 'ObjStm',
        N: 0,
        First: 0,
      }),
    )
    const compressed = Buffer.from(await document.save({ useObjectStreams: false }))
    expect(compressed.length).toBeLessThan(100_000)
    const verdict = await inspectFile({ body: compressed, mime: 'application/pdf' })
    expect(verdict).toMatchObject({ status: 'rejected' })
  })

  it('rejects escaped PDF names and interactive actions', async () => {
    const document = await PDFDocument.create()
    document.addPage()
    document.catalog.set(PDFName.of('JavaScript'), document.context.obj({ JS: 'payload' }))
    const plain = Buffer.from(await document.save({ useObjectStreams: false }))
    const escaped = Buffer.from(
      plain.toString('latin1').replace('/JavaScript', '/J#61vaScript'),
      'latin1',
    )
    expect(await inspectFile({ body: escaped, mime: 'application/pdf' })).toMatchObject({
      status: 'rejected',
      reason: 'active content',
    })
  })

  it('rejects documents with a header and EOF but no valid page tree', async () => {
    expect(
      await inspectFile({
        body: Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\n%%EOF'),
        mime: 'application/pdf',
      }),
    ).toMatchObject({ status: 'rejected' })
  })
})

describe('storage', () => {
  it('writes privately and refuses locations that could escape its directory', async () => {
    const root = await mkdtemp(join(tmpdir(), 'fk-storage-'))
    const storage = createFsStorage(root)
    const org = '01a10267-7498-791b-b64d-ef3112d9ff9d'
    const location = objectLocation(org, 'a'.repeat(32))
    await storage.put(location, Buffer.from('hello'), 'application/pdf')
    expect((await storage.get(location)).toString()).toBe('hello')
    expect(await readFile(join(root, org, 'a'.repeat(32)), 'utf8')).toBe('hello')
    await storage.remove(location)
    await expect(storage.get(location)).rejects.toThrow()
    await expect(storage.get('../../etc/passwd')).rejects.toThrow()
    expect(() => objectLocation('../x', 'a'.repeat(32))).toThrow()
    expect(() => objectLocation(org, '../../x')).toThrow()
    expect(
      await storage.presignGet(location, { contentType: 'x', filename: 'x', ttlSeconds: 1 }),
    ).toBeNull()
  })
})
