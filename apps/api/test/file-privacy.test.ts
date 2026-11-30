import { randomBytes } from 'node:crypto'
import { withTenant } from '@fk/db'
import { type FilePurpose } from '@fk/shared'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { adminCtx, seedFixture, type Fixture } from './fixture'
import { buildApp } from './helpers'
import { actor, type Actor } from './http'

let app: ReturnType<typeof buildApp>
let fx: Fixture
let accountant: Actor
let manager: Actor
let manager2: Actor
let teacher: Actor
let parent: Actor
const files: Record<string, string> = {}
const privatePurposes: FilePurpose[] = [
  'student_photo',
  'birth_certificate',
  'guardian_id',
  'lms_lesson',
  'lms_textbook',
]

beforeAll(async () => {
  app = buildApp()
  fx = await seedFixture(app.db, process.env.TEST_MIGRATION_DATABASE_URL!)
  await withTenant(app.db, { ...adminCtx(fx.org), userId: fx.id.acc1! }, async (tx) => {
    // Historic bad-purpose uploads deliberately carry the accountant's creator
    // stamp. Referenced rows cannot turn that stamp into private-file authority.
    for (const purpose of [...privatePurposes, 'payment_receipt', 'expense_attachment'] as const) {
      files[purpose] = (
        await tx.query<{ id: string }>(
          `INSERT INTO files (organization_id,branch_id,purpose,storage_key,mime,size_bytes,sha256,scan_status)
           VALUES ($1,$2,$3,$4,'application/pdf',10,$5,'clean') RETURNING id`,
          [fx.org, fx.id.a1, purpose, randomBytes(16).toString('hex'), 'a'.repeat(64)],
        )
      ).rows[0]!.id
    }
    for (const purpose of ['student_photo', 'payment_receipt', 'expense_attachment'] as const) {
      files[`other_${purpose}`] = (
        await tx.query<{ id: string }>(
          `INSERT INTO files (organization_id,branch_id,purpose,storage_key,mime,size_bytes,sha256,scan_status)
           VALUES ($1,$2,$3,$4,'application/pdf',10,$5,'clean') RETURNING id`,
          [fx.org, fx.id.a2, purpose, randomBytes(16).toString('hex'), 'a'.repeat(64)],
        )
      ).rows[0]!.id
    }
    fx.id.parent = (
      await tx.query<{ id: string }>(
        "INSERT INTO users (organization_id,role,name,phone_e164) VALUES ($1,'parent','File parent','+201012345678') RETURNING id",
        [fx.org],
      )
    ).rows[0]!.id
    fx.id.class = (
      await tx.query<{ id: string }>(
        "INSERT INTO classes (organization_id,branch_id,name) VALUES ($1,$2,'File class') RETURNING id",
        [fx.org, fx.id.a1],
      )
    ).rows[0]!.id
    await tx.query(
      'INSERT INTO class_teachers (organization_id,class_id,user_id) VALUES ($1,$2,$3)',
      [fx.org, fx.id.class, fx.id.t1],
    )
    fx.id.student = (
      await tx.query<{ id: string }>(
        "INSERT INTO students (organization_id,branch_id,class_id,name,dob,photo_file_id) VALUES ($1,$2,$3,'File child','2022-01-01',$4) RETURNING id",
        [fx.org, fx.id.a1, fx.id.class, files.student_photo],
      )
    ).rows[0]!.id
    const guardian = (
      await tx.query<{ id: string }>(
        "INSERT INTO guardians (organization_id,user_id,name,phone_e164) VALUES ($1,$2,'File guardian','+201012345678') RETURNING id",
        [fx.org, fx.id.parent],
      )
    ).rows[0]!.id
    await tx.query(
      "INSERT INTO student_guardians (organization_id,student_id,guardian_id,relation,is_primary) VALUES ($1,$2,$3,'mother',true)",
      [fx.org, fx.id.student, guardian],
    )
    await tx.query(
      'INSERT INTO guardian_identity (organization_id,guardian_id,id_front_file_id) VALUES ($1,$2,$3)',
      [fx.org, guardian, files.guardian_id],
    )
    await tx.query(
      'INSERT INTO student_enrollment (organization_id,student_id,birth_certificate_file_id,payment_receipt_file_id) VALUES ($1,$2,$3,$4)',
      [fx.org, fx.id.student, files.birth_certificate, files.payment_receipt],
    )
    const subject = (
      await tx.query<{ id: string }>(
        "INSERT INTO lms_subjects (organization_id,branch_id,class_id,name) VALUES ($1,$2,$3,'File subject') RETURNING id",
        [fx.org, fx.id.a1, fx.id.class],
      )
    ).rows[0]!.id
    await tx.query(
      "INSERT INTO lms_lessons (organization_id,branch_id,class_id,subject_id,title,published,pdf_file_id) VALUES ($1,$2,$3,$4,'Published file',true,$5)",
      [fx.org, fx.id.a1, fx.id.class, subject, files.lms_lesson],
    )
    await tx.query(
      "INSERT INTO lms_textbooks (organization_id,branch_id,class_id,subject_id,title,file_id) VALUES ($1,$2,$3,$4,'File textbook',$5)",
      [fx.org, fx.id.a1, fx.id.class, subject, files.lms_textbook],
    )
    await tx.query(
      "INSERT INTO expenses (organization_id,branch_id,category,amount_minor,attachment_file_id) VALUES ($1,$2,'supplies',100,$3)",
      [fx.org, fx.id.a1, files.expense_attachment],
    )
  })
  accountant = await actor(app, fx.id.acc1!)
  manager = await actor(app, fx.id.m1!)
  manager2 = await actor(app, fx.id.m2!)
  teacher = await actor(app, fx.id.t1!)
  parent = await actor(app, fx.id.parent!)
})

afterAll(async () => {
  await app.close()
})

async function withOverrides(
  userId: string,
  overrides: Record<string, boolean>,
  run: () => Promise<void>,
): Promise<void> {
  const set = async (value: Record<string, boolean>) => {
    await withTenant(app.db, adminCtx(fx.org), async (tx) => {
      await tx.query('DELETE FROM user_permission_overrides WHERE user_id=$1', [userId])
      for (const [permission, enabled] of Object.entries(value))
        await tx.query(
          'INSERT INTO user_permission_overrides (organization_id,user_id,permission,granted) VALUES ($1,$2,$3,$4)',
          [fx.org, userId, permission, enabled],
        )
    })
  }
  await set(overrides)
  try {
    await run()
  } finally {
    await set({})
  }
}

async function upload(who: Actor, purpose: FilePurpose) {
  const bytes = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#123456' } })
    .png()
    .toBuffer()
  return who.upload(
    '/files',
    { purpose, branchId: fx.id.a1! },
    { buffer: bytes, filename: 'fixture.png', contentType: 'image/png' },
  )
}

describe('financial attachment privacy', () => {
  it('denies known photo, birth certificate, identity, lesson and textbook IDs even to their original accountant uploader', async () => {
    for (const purpose of privatePurposes) {
      expect((await accountant.get(`/files/${files[purpose]}`)).status, purpose).toBe(404)
      expect((await accountant.get(`/files/${files[purpose]}/url`)).status, purpose).toBe(404)
    }
    const put = vi.spyOn(app.storage, 'put')
    try {
      for (const purpose of privatePurposes)
        expect((await upload(accountant, purpose)).status, purpose).toBe(403)
      expect(put).not.toHaveBeenCalled()
    } finally {
      put.mockRestore()
    }
  })

  it('allows financial files in the accountant branch and denies even own uploads outside it', async () => {
    for (const purpose of ['payment_receipt', 'expense_attachment'] as const) {
      expect((await accountant.get(`/files/${files[purpose]}`)).status).toBe(200)
      expect((await accountant.get(`/files/${files[purpose]}/url`)).status).toBe(200)
      expect((await accountant.get(`/files/${files[`other_${purpose}`]}`)).status).toBe(404)
      expect((await accountant.get(`/files/${files[`other_${purpose}`]}/url`)).status).toBe(404)
      expect((await manager2.get(`/files/${files[purpose]}/url`)).status).toBe(404)
    }
  })

  it('revoked finance or receipt authority immediately denies fresh receipt metadata, URLs and uploads', async () => {
    const cases: Record<string, boolean>[] = [{ finance: false }, { 'finance.receipts': false }]
    for (const overrides of cases) {
      await withOverrides(fx.id.acc1!, overrides, async () => {
        expect((await accountant.get(`/files/${files.payment_receipt}`)).status).toBe(404)
        expect((await accountant.get(`/files/${files.payment_receipt}/url`)).status).toBe(404)
        expect((await upload(accountant, 'payment_receipt')).status).toBe(403)
      })
    }
  })

  it('receipt and expense capabilities do not grant one another; collect is required only for receipt upload', async () => {
    await withOverrides(fx.id.acc1!, { 'finance.receipts': false }, async () => {
      expect((await accountant.get(`/files/${files.expense_attachment}/url`)).status).toBe(200)
      expect((await upload(accountant, 'expense_attachment')).status).toBe(202)
    })
    await withOverrides(fx.id.acc1!, { 'finance.expenses': false }, async () => {
      expect((await accountant.get(`/files/${files.payment_receipt}/url`)).status).toBe(200)
      expect((await upload(accountant, 'payment_receipt')).status).toBe(202)
      expect((await accountant.get(`/files/${files.expense_attachment}`)).status).toBe(404)
      expect((await accountant.get(`/files/${files.expense_attachment}/url`)).status).toBe(404)
      expect((await upload(accountant, 'expense_attachment')).status).toBe(403)
    })
    await withOverrides(fx.id.acc1!, { 'finance.collect': false }, async () => {
      expect((await accountant.get(`/files/${files.payment_receipt}/url`)).status).toBe(200)
      expect((await upload(accountant, 'payment_receipt')).status).toBe(403)
    })
  })

  it('manager role cannot bypass revoked finance permissions, while private child files remain in scope', async () => {
    await withOverrides(fx.id.m1!, { finance: false }, async () => {
      for (const purpose of ['payment_receipt', 'expense_attachment'] as const) {
        expect((await manager.get(`/files/${files[purpose]}`)).status).toBe(404)
        expect((await manager.get(`/files/${files[purpose]}/url`)).status).toBe(404)
        expect((await upload(manager, purpose)).status).toBe(403)
      }
      expect((await manager.get(`/files/${files.student_photo}/url`)).status).toBe(200)
      expect((await manager.get(`/files/${files.birth_certificate}/url`)).status).toBe(200)
    })
  })

  it('preserves teacher class files and parent own-child photo/published lesson access', async () => {
    for (const purpose of ['student_photo', 'lms_lesson', 'lms_textbook'] as const) {
      expect((await teacher.get(`/files/${files[purpose]}`)).status, purpose).toBe(200)
      expect((await teacher.get(`/files/${files[purpose]}/url`)).status, purpose).toBe(200)
    }
    for (const purpose of ['student_photo', 'lms_lesson'] as const)
      expect((await parent.get(`/files/${files[purpose]}/url`)).status, purpose).toBe(200)
    for (const who of [teacher, parent])
      for (const purpose of [
        'birth_certificate',
        'guardian_id',
        'payment_receipt',
        'expense_attachment',
      ] as const)
        expect((await who.get(`/files/${files[purpose]}/url`)).status, purpose).toBe(404)
    expect((await parent.get(`/files/${files.other_student_photo}/url`)).status).toBe(404)
  })
})
