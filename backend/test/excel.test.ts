/**
 * H1 — spreadsheet handling no longer uses xlsx@0.18.5 (CVE-2023-30533,
 * CVE-2024-22363). Covers the replacement's features and its hardening.
 */
import { createRequire } from 'node:module'
import ExcelJS from 'exceljs'
import JSZip from 'jszip'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { bearer, login, seedTwoBranches, startApp, stopApp, type TestContext } from './helpers.js'

let ctx: TestContext
let seed: Awaited<ReturnType<typeof seedTwoBranches>>
let teacherToken: string

beforeAll(async () => {
  ctx = await startApp()
  seed = await seedTwoBranches()
  teacherToken = (await login(ctx.app, seed.a.teacher.email)).accessToken
})

afterAll(async () => {
  await stopApp(ctx)
})

function binary(res: NodeJS.ReadableStream, cb: (err: Error | null, body: Buffer) => void) {
  const chunks: Buffer[] = []
  res.on('data', (chunk: Buffer) => chunks.push(chunk))
  res.on('end', () => cb(null, Buffer.concat(chunks)))
}

async function upload(file: Buffer, filename: string) {
  return request(ctx.app)
    .post('/api/attendance/import')
    .set(bearer(teacherToken))
    .field('classId', seed.a.cls._id.toString())
    .attach('file', file, filename)
}

async function sheetRows(buffer: Buffer, name: string) {
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(buffer as unknown as ArrayBuffer)
  const ws = wb.getWorksheet(name)!
  const rows: unknown[][] = []
  ws.eachRow((row) => rows.push((row.values as unknown[]).slice(1)))
  return rows
}

describe('H1 — xlsx replaced by exceljs', () => {
  it('the vulnerable xlsx package is no longer installed', () => {
    const require = createRequire(import.meta.url)
    expect(() => require.resolve('xlsx')).toThrow()
  })

  it('template export → fill in → import round-trip still works', async () => {
    const template = await request(ctx.app)
      .get(`/api/attendance/export.xlsx?template=1&classId=${seed.a.cls._id}&date=2026-09-01`)
      .set(bearer(teacherToken))
      .buffer(true)
      .parse(binary)
    expect(template.status).toBe(200)

    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(template.body as ArrayBuffer)
    expect(wb.worksheets.map((ws) => ws.name)).toEqual(['الحضور', 'تعليمات'])
    const ws = wb.getWorksheet('الحضور')!
    expect(ws.getRow(1).getCell(5).value).toBe('الحالة')
    expect(ws.getRow(2).getCell(1).value).toBe(seed.a.student._id.toString())
    ws.getRow(2).getCell(5).value = 'حاضر'
    const filled = Buffer.from(await wb.xlsx.writeBuffer())

    const res = await upload(filled, 'attendance.xlsx')
    expect(res.status).toBe(200)
    expect(res.body.imported).toBe(1)

    const { Attendance } = await import('../src/modules/attendance/attendance.model.js')
    const saved = await Attendance.findOne({ studentId: seed.a.student._id })
    expect(saved?.status).toBe('present')
  })

  it('imports UTF-8 CSV with a BOM and ; delimiter (as saved by Arabic Excel)', async () => {
    const csv =
      '﻿معرف الطالب;اسم الطالب;التاريخ;الحالة;ملاحظة\n' +
      `${seed.a.student._id};Student A;02/09/2026;غائب;"مرض; حرارة"\n`
    const res = await upload(Buffer.from(csv, 'utf8'), 'attendance.csv')
    expect(res.status).toBe(200)
    expect(res.body.imported).toBe(1)
    const { Attendance } = await import('../src/modules/attendance/attendance.model.js')
    const saved = await Attendance.findOne({
      studentId: seed.a.student._id,
      date: new Date('2026-09-02'),
    })
    expect(saved?.status).toBe('absent')
    expect(saved?.note).toBe('مرض; حرارة')
  })

  it('rejects legacy binary .xls with a clear message', async () => {
    const ole = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(512)])
    const res = await upload(ole, 'old.xls')
    expect(res.status).toBe(400)
    expect(res.body.message).toContain('xlsx')
  })

  it('rejects a zip bomb before inflating it', async () => {
    const zip = new JSZip()
    zip.file('[Content_Types].xml', '<Types/>')
    zip.file('xl/huge.bin', Buffer.alloc(60 * 1024 * 1024))
    const bomb = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
    expect(bomb.length).toBeLessThan(2 * 1024 * 1024) // fits under the upload limit
    const res = await upload(bomb, 'bomb.xlsx')
    expect(res.status).toBe(400)
    expect(res.body.message).toContain('فك الضغط')
  })

  it('__proto__ / constructor headers cannot pollute prototypes', async () => {
    const wb = new ExcelJS.Workbook()
    const ws = wb.addWorksheet('الحضور')
    ws.addRow(['__proto__', 'constructor', 'الحالة', 'التاريخ', 'معرف الطالب'])
    ws.addRow(['{"polluted":true}', 'x', 'حاضر', '2026-09-03', seed.a.student._id.toString()])
    const res = await upload(Buffer.from(await wb.xlsx.writeBuffer()), 'proto.xlsx')
    expect(res.status).toBe(200)
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
    expect(Object.prototype.hasOwnProperty.call(Object.prototype, 'polluted')).toBe(false)
  })

  it('exports neutralise spreadsheet formulas in user-controlled text', async () => {
    const { Student } = await import('../src/modules/students/student.model.js')
    const evil = await Student.create({
      name: "=HYPERLINK(\"http://evil.test\",\"click\")",
      dob: new Date('2021-05-05'),
      branchId: seed.a.branch._id,
      classId: seed.a.cls._id,
      guardianName: 'Guardian',
      guardianPhone: '01000000009',
    })
    const res = await request(ctx.app)
      .get(`/api/attendance/export.xlsx?template=1&classId=${seed.a.cls._id}&date=2026-09-04`)
      .set(bearer(teacherToken))
      .buffer(true)
      .parse(binary)
    expect(res.status).toBe(200)
    const rows = await sheetRows(res.body as Buffer, 'الحضور')
    const row = rows.find((r) => r[0] === evil._id.toString())!
    expect(String(row[1]).startsWith("'=")).toBe(true)
  })

  it('report exports are real xlsx files readable by exceljs', async () => {
    const admin = (await login(ctx.app, seed.admin.email)).accessToken
    const res = await request(ctx.app)
      .get('/api/reports/financial/export.xlsx')
      .set(bearer(admin))
      .buffer(true)
      .parse(binary)
    expect(res.status).toBe(200)
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(res.body as ArrayBuffer)
    expect(wb.worksheets.map((ws) => ws.name)).toEqual(
      expect.arrayContaining(['payments', 'expenses', 'payroll']),
    )
  })
})
