import { randomUUID } from 'node:crypto'
import { randomBytes, createHash } from 'node:crypto'
import { loadTenantContext, withTenant } from '@fk/db'
import { CSRF_HEADER, CSRF_VALUE } from '@fk/shared'
import request from 'supertest'
import type { buildApp } from './helpers'

type TestApp = ReturnType<typeof buildApp>

/**
 * A signed-in caller for module tests. The token is signed with the test key for an
 * existing user; everything else (role, branches, permissions) is read from the
 * database by the API, exactly as in production. Skips the interactive sign-in and
 * two-factor steps, which have their own tests.
 */
export async function actor(app: TestApp, userId: string) {
  const familyId = randomUUID()
  const loaded = await loadTenantContext(app.db, userId)
  // Inactive/deleted identities are deliberately signable for401 regression tests.
  if (loaded)
    await withTenant(app.db, loaded.context, (tx) =>
      tx.query(
        `INSERT INTO sessions (organization_id, user_id, family_id, token_hash, expires_at, family_expires_at, mfa_verified)
     VALUES ($1, $2, $3, $4, now() + interval '1 day', now() + interval '1 day', true)`,
        [
          loaded.context.orgId,
          userId,
          familyId,
          createHash('sha256').update(randomBytes(32)).digest('hex'),
        ],
      ),
    )
  const token = await app.services.signer.sign('access', { userId, familyId }, 600)
  const auth = { Authorization: `Bearer ${token}` }
  const withBody = (method: 'post' | 'put' | 'patch') => (path: string, body?: unknown) => {
    const agent = request(app.app)
    const url = `/api${path}`
    const call =
      method === 'post' ? agent.post(url) : method === 'put' ? agent.put(url) : agent.patch(url)
    return call
      .set(auth)
      .set(CSRF_HEADER, CSRF_VALUE)
      .send((body ?? {}) as object)
  }
  return {
    token,
    get: (path: string) => request(app.app).get(`/api${path}`).set(auth),
    /** multipart/form-data upload with text fields and one file. */
    upload: (
      path: string,
      fields: Record<string, string>,
      file: { buffer: Buffer; filename: string; contentType: string },
    ) => {
      const call = request(app.app).post(`/api${path}`).set(auth).set(CSRF_HEADER, CSRF_VALUE)
      for (const [key, value] of Object.entries(fields)) call.field(key, value)
      return call.attach('file', file.buffer, {
        filename: file.filename,
        contentType: file.contentType,
      })
    },
    post: withBody('post'),
    put: withBody('put'),
    patch: withBody('patch'),
    delete: (path: string) =>
      request(app.app).delete(`/api${path}`).set(auth).set(CSRF_HEADER, CSRF_VALUE),
  }
}

export type Actor = Awaited<ReturnType<typeof actor>>
