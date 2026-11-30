import pg from 'pg'

/**
 * Provisioning runs as `app_owner` (a one-off CLI, never the API). The owner is
 * subject to row-level security like everyone else, so it also has to present a
 * context; the only extra power it has is the policy that lets it INSERT an
 * organization row (see migration 0101).
 */
async function withOwner<T>(ownerUrl: string, fn: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: ownerUrl, application_name: 'fk-provision' })
  await client.connect()
  try {
    await client.query('BEGIN')
    const result = await fn(client)
    await client.query('COMMIT')
    return result
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw err
  } finally {
    await client.end()
  }
}

export async function provisionOrganization(
  ownerUrl: string,
  input: { name: string; slug: string; currency?: string; timezone?: string },
): Promise<{ organizationId: string }> {
  return withOwner(ownerUrl, async (client) => {
    const generated = await client.query<{ id: string }>('SELECT app.uuid_v7() AS id')
    const organizationId = generated.rows[0]!.id
    await client.query(`SELECT set_config('app.org_id', $1, true)`, [organizationId])
    await client.query(
      'INSERT INTO organizations (id, name, slug, currency, timezone) VALUES ($1, $2, $3, $4, $5)',
      [
        organizationId,
        input.name,
        input.slug,
        input.currency ?? 'EGP',
        input.timezone ?? 'Africa/Cairo',
      ],
    )
    return { organizationId }
  })
}

/**
 * Creates the first super admin without a password: the account is marked
 * "must change password" and is activated through a one-time link (Phase 3).
 */
export async function provisionSuperAdmin(
  ownerUrl: string,
  input: { organizationId: string; name: string; email: string },
): Promise<{ userId: string }> {
  return withOwner(ownerUrl, async (client) => {
    await client.query(
      `SELECT set_config('app.org_id', $1, true), set_config('app.role', 'super_admin', true)`,
      [input.organizationId],
    )
    const result = await client.query<{ id: string }>(
      `INSERT INTO users (organization_id, role, name, email, must_change_password)
       VALUES ($1, 'super_admin', $2, $3, true) RETURNING id`,
      [input.organizationId, input.name, input.email.trim().toLowerCase()],
    )
    return { userId: result.rows[0]!.id }
  })
}
