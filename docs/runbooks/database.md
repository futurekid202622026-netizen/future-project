# Database runbook

PostgreSQL 16+ (developed on 18). Design: [`docs/ERD.md`](../ERD.md). Decisions: ADR-021 … ADR-030.

## Commands (repo root)

| Command                                      | What it does                                                                                                               |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `pnpm db:migrate`                            | Applies pending migrations to `futurekid` (as `app_owner`)                                                                 |
| `pnpm db:status`                             | Lists applied/pending migrations; exit code 1 if any are pending                                                           |
| `pnpm db:seed`                               | Local demo data: 3 branches, staff, classes, 60 children (`SEED_STUDENTS=300 pnpm db:seed` for more). `APP_ENV=local` only |
| `pnpm db:reset --confirm-database=futurekid` | **Drops everything** in that explicitly confirmed local database (`APP_ENV=local` only), then run `db:migrate`             |
| `pnpm db:partitions [months]`                | Creates missing monthly partitions up to N months ahead (default 24)                                                       |
| `pnpm test`                                  | The database tests run against `futurekid_test`, which they reset and re-migrate on every run                              |

`pnpm setup:local` (see [local-development.md](local-development.md)) creates the roles, all three development/test databases and the connection strings.
A first local run is: `pnpm setup:local && pnpm db:migrate && pnpm db:seed`.

Test connections are validated before a PostgreSQL client is constructed: only
`futurekid_test` or `futurekid_e2e`, the expected runtime/owner/readonly roles,
and matching host, port and database are allowed. There is no `DATABASE_URL`
fallback. Remote disposable CI hosts require an explicit comma-separated
`TEST_DATABASE_HOSTS` allowlist. Query-string connection overrides are rejected.
`pnpm --filter @fk/db test:safety` tests the refusal barrier without a database.
Test and E2E resets require an explicit purpose and these same validated targets;
manual resets use the separate local confirmation mechanism above.

## Roles

| Role              | Used by                                 | Notes                                                                                                                        |
| ----------------- | --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `app_owner`       | migrations, one-off provisioning        | Owns the schema. **Subject to RLS too** (`FORCE`). Needs `CREATE` on the database to install trusted extensions              |
| `app_user`        | API and worker                          | No `BYPASSRLS`, no DDL, no `UPDATE`/`DELETE` on append-only tables; 15 s statement timeout, 30 s idle-in-transaction timeout |
| `app_readonly`    | reporting / BI                          | `SELECT` only (never `password_hash`, storage keys, health or identity tables), read-only transactions, still subject to RLS |
| `app_maintenance` | owner or dedicated scheduler membership | NOLOGIN group; bounded monthly partition maintenance only. Never grant to `app_user` or `app_readonly`.                      |

Application code never opens a raw connection: everything goes through `withTenant(db, context, fn)` from `@fk/db` (the lint rule bans importing `pg` elsewhere, and bans building SQL from strings).

## Adding or changing the schema

1. Create `packages/db/migrations/NNNN_description.sql` (next free number; policies live in the `01xx` series, one file per table).
2. In it: `CREATE TABLE` (with `organization_id`, composite foreign keys, CHECK constraints, audit columns), `SELECT app.attach_standard_triggers('t')` (or `app.make_append_only('t')` for ledger tables), grants, and a header comment with the manual **Rollback** statements.
3. Add a policy file: `SELECT app.enable_rls('t')`, then one `CREATE POLICY` per role. Think about who must **not** see the rows, and about `INSERT … RETURNING` (needs SELECT visibility).
4. Add the table to the Drizzle schema in `packages/db/src/schema/`.
5. Run `pnpm test`. `structure.test.ts` fails if RLS, the organization boundary, grants or conventions are missing; `schema-drift.test.ts` fails if the Drizzle definition differs.
6. **Never edit a migration that has been applied anywhere** — the runner refuses (checksums). Add a new one.

Production is forward-only. A bad migration is fixed by a new migration, or by restoring from point-in-time recovery (Phase 7); the `Rollback` notes in each file are for development and for planning a restore.

## Operations

- **Partitions.** `student_attendance`, `staff_attendance`, `audit_logs` and `notifications` are partitioned by month. Migrations create two years ahead and a `DEFAULT` partition catches strays. Run `pnpm db:partitions` monthly with owner credentials through the deployment scheduler; see [deploy.md](deploy.md). Check for rows in `*_default` after any import: they must be moved before a partition for that month can be created.
- **Provisioning a new organization** (no API for it by design): `provisionOrganization()` and `provisionSuperAdmin()` in `@fk/db`, run with the owner connection. The super admin starts with no password and `must_change_password = true`; activation by one-time link comes in Phase 3.
- **Encryption key.** `DATA_ENCRYPTION_KEY` (base64, 32 bytes) encrypts national ids and health notes. `pnpm setup:local` generates one for development. In production it comes from the secret manager and must be backed up **separately from the database**: without it those columns are unrecoverable. Rotation: add the new key as version 2, switch `currentVersion`, re-encrypt in the background (`needsRotation()`), then retire v1.
- **Timeouts.** A slow query is cancelled after 15 s; a transaction left idle is cancelled after 30 s. Both are role settings, so they also hold behind PgBouncer.
- **Backups and restore drills:** use [deploy.md](deploy.md). Restore to a separate disposable environment and verify encrypted data and private files; never test a restore over live data.

## Troubleshooting

| Symptom                                         | Cause                                                                                                                                                                                           |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `new row violates row-level security policy`    | The caller's role/branch/class does not allow that row — or an `INSERT … RETURNING` on a table the caller cannot read back (audit log, someone else's notification): insert without `RETURNING` |
| Query returns no rows for a valid id            | The row is outside the caller's context (other branch/class/child). That is the design                                                                                                          |
| `permission denied for table …` (`42501`)       | No grant for that statement (e.g. `UPDATE payments`) — append-only tables only accept `INSERT`                                                                                                  |
| `payments is append-only` (`23001`)             | Someone tried to rewrite the ledger: record a reversing entry instead                                                                                                                           |
| `Migration … was modified after it was applied` | An applied migration file was edited; restore it and add a new migration                                                                                                                        |
| `infinite recursion detected in policy`         | A new policy reads a table whose policy reads the first one back; route the check through a helper function or restructure (see ADR-023)                                                        |
