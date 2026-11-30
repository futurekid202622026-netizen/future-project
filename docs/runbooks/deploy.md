# Deployment and recovery

This runbook covers the new PostgreSQL platform. The old MongoDB/Vercel
installation is independent and is not migrated or modified (ADR-020).

## Prepare configuration

Use Node.js 24 and the pinned pnpm release, or the committed Dockerfiles. The
included Compose stack is a self-hosted PostgreSQL deployment. Copy
`infra/compose.env.example` to an ignored `.env`; generate each credential
separately and keep it in the deployment secret manager:

```bash
node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

Use independent 24-byte values for database passwords, the 48-byte value for
`JWT_ACCESS_SECRET`, and exactly 32 bytes base64 for `DATA_ENCRYPTION_KEY`.
Back up the encryption key separately from the database. Changing it without
re-encrypting existing data makes health notes, identity data and TOTP secrets
unreadable.

Set `SITE_ADDRESS` to the real hostname and `PUBLIC_BASE_URL` to its HTTPS
origin. Caddy obtains TLS certificates when DNS and ports 80/443 are correct.
Set `APP_ENV=production`, `PUBLIC_ORGANIZATION_ID` to the organization to publish,
and the same `REDIS_KEY_PREFIX`/encryption key on API and worker. For a fresh
installation, bootstrap below before starting the full stack.

Supply a private S3-compatible bucket with public access blocked, server-side
encryption and versioning. Configure all `S3_*` values on API and worker. Use a
real HTTPS S3 endpoint; the default internal `s3` container is a development/CI
stand-in. Set `FILES_ORIGIN` on web to the origin used in signed bucket image
URLs. A credential must be scoped to the bucket. Nothing private belongs under
`apps/web/public`.

Set `EMAIL_DELIVERY=smtp` on both API and worker, and configure the worker's
SMTP host, sender and credentials. Port 587 normally uses STARTTLS
(`SMTP_REQUIRE_TLS=true`); port 465 normally uses `SMTP_SECURE=true`. Certificate
validation stays enabled. See [notifications.md](notifications.md) for delivery
tests and recovery. Manual delivery is supported if the organization has an
operator procedure for activation and reset requests.

## Fresh installation

```bash
docker compose build
docker compose up --detach postgres pgbouncer redis s3
docker compose run --rm migrate
```

Bootstrap is an operator command. Supply the owner connection only to this
one-off container; runtime services use the least-privilege `app_user` connection:

```bash
docker compose run --rm --no-deps -e MIGRATION_DATABASE_URL api node dist/cli.js bootstrap --org-name "Future Kid Academy" --slug futurekid --admin-name "Your Name" --admin-email you@example.com
```

Set `MIGRATION_DATABASE_URL` in the operator's environment to the direct
`app_owner` PostgreSQL connection before that command. The owner URL is never
passed through PgBouncer. The CLI prints the organization UUID and the one-time
admin activation link: do not copy this command's output to logs or public
tickets. Put the UUID in `.env` as `PUBLIC_ORGANIZATION_ID`.

Seed public content using the migration image and the runtime database connection:

```bash
docker compose run --rm --no-deps -e DATABASE_URL -e PUBLIC_ORGANIZATION_ID migrate node dist/site-cli.js
docker compose up --detach
```

For that command `DATABASE_URL` is the `app_user` connection, reachable on the
Compose network. Existing content/settings are preserved by the seed. The admin
can edit the public content and enquiries after activation. Never run the demo
seed on production.

## Existing installation / release

1. Take a verified backup and keep the previous image revision.
2. Run checks in a disposable environment: `pnpm typecheck`, `pnpm lint`,
   `pnpm format:check`, `pnpm test`, `pnpm build`, browser tests and `pnpm audit --prod`.
3. Build immutable images from the reviewed commit, apply forward-only migrations
   (`docker compose run --rm migrate`), then recreate API, worker and web.
4. Confirm health, published content, activation/reset delivery, one staff money
   workflow and parent access boundaries in staging before production release.

All SQL migrations run under an advisory lock and are checksummed. Never edit an
applied migration. Revert application code only when it remains compatible with
the newer schema; use a forward migration for a schema correction. Do not use
`db:reset` as a release or rollback step.

Health endpoints:

| Probe                                          | Expected                       |
| ---------------------------------------------- | ------------------------------ |
| `/api/health/live`                             | API process alive              |
| `/api/health/ready`                            | PostgreSQL and Redis reachable |
| `/healthz`                                     | Web process alive              |
| worker `:4100/health/ready` on private network | Worker dependencies ready      |

HTTP readiness probes do not prove SMTP delivery, bucket durability, restore
success or correct public organization configuration. Verify those explicitly.
Alert on repeated 5xx, worker failures, unavailable dependencies and failed
notification jobs. Logs carry request IDs and omit tokens and recipients.

## First staging profile

The initial staging profile uses the self-hosted Compose database on a dedicated
staging host, an independent Compose project named `futurekid-staging`, and a
private, staging-only S3-compatible bucket. Use synthetic records and manual
account delivery for this first pass. Keep the staging database passwords,
signing secret, encryption keys and bucket credential separate from any local
preview or production values.

1. Copy [the staging template](../../infra/staging/compose.env.example) to
   `.data/staging/compose.env`. Set the real staging hostname, HTTPS origin and
   private bucket endpoint. The web file origin must match the origin used by
   the signed object URLs. Keep the profile on the staging host or inject it
   from the staging secret manager. Use a clean deployment shell with no
   Compose interpolation overrides. The profile checker rejects conflicting
   values from the current shell, including settings for another Compose project.
2. From the repository root on the staging host, validate the profile before
   starting services. The command below supports an empty
   `PUBLIC_ORGANIZATION_ID` for the first database bootstrap. It checks the
   resolved Compose model without printing secrets or starting containers.

   ```bash
   node infra/staging/preflight.mjs .data/staging/compose.env --bootstrap --compose
   ```

3. Confirm the Docker context is the dedicated staging host. Use the prefix
   below for the build, database start and migration commands from
   [fresh installation](#fresh-installation). Bootstrap an organization with
   a staging-only administrator. Inject the direct staging owner connection
   for that one-off command and keep the activation link private.

   ```bash
   docker compose --project-name futurekid-staging --env-file .data/staging/compose.env --file docker-compose.yml
   ```

4. Save the new staging organization ID in the profile, then run the check
   again without `--bootstrap`. Start the stack only after confirming the
   staging bucket and credential scope. The project name separates Compose
   volumes and networks, and the same `fk-staging` prefix reaches both the API
   and worker.
5. Verify trusted HTTPS and application readiness, the staging organization,
   private upload and signed download, one staging-only account activation
   with TOTP, one financial workflow, and delivery of one in-app notification.
   Repeat backup and restore into a separate staging restore target with the
   real bucket and key-management setup. Record each result in
   [the release gates](audit-release-gates.md#provider-and-recovery-acceptance).

The profile checker validates settings and, when Docker is present, the
Compose model. DNS, TLS, bucket privacy, service startup and provider recovery
are verified on the staging host.

## Database maintenance

Schedule the owner-only partition command monthly in the deployment platform:

```bash
docker compose run --rm migrate node dist/cli.js partitions 24
```

Keep runtime services free of owner credentials. Investigate non-empty
`student_attendance_default`, `staff_attendance_default`, `audit_logs_default`
and `notifications_default` before adding partitions for those months. Check
database capacity, queue retention and object-store version retention regularly.

For managed PostgreSQL, provision the same least-privilege roles, grants and role
timeouts as `infra/postgres/init/10-roles.sh`; point migrations directly at the
provider and PgBouncer at its TLS endpoint. The base Compose file depends on its
local PostgreSQL service, so replacing it requires a reviewed provider-specific
Compose configuration. Do not simply remove the service from the base file.

## Backup and restoration

Keep daily encrypted database backups outside the host, plus provider PITR when
available. For self-hosted PostgreSQL an operator can create a custom-format dump:

```bash
mkdir -p backups
docker compose exec -T postgres pg_dump -U postgres --format=custom futurekid > backups/futurekid.dump
```

Use Bash or PowerShell 7.4+ for binary redirection; older PowerShell can corrupt
binary output. Backup files contain personal data and must stay outside Git,
with access restricted and a retention policy. Preserve the database roles,
encryption key, bucket versions and deployment settings as separate protected
backups. Redis uses AOF and a persistent volume; encrypted queued jobs still need
the matching encryption key after recovery.

At least quarterly, restore the dump into a **new disposable database** on a
separate restore environment with the required roles already provisioned:

```bash
pg_restore --exit-on-error --dbname=futurekid_restore backups/futurekid.dump
```

Use the restore environment's connection configuration, never a production URL.
Verify migrations/checksums, forced RLS and ownership, account/TOTP sign-in,
encrypted fields, a student statement, sample bucket files and public content.
Record the restore time and acceptable data-loss window. A backup is not
verified until that drill succeeds. Restoring over live data requires a separate
approved incident procedure; this runbook does not authorize it.

### Local recovery rehearsal

With local PostgreSQL and Redis running, the local test connection profiles
configured, and `pg_dump` and `pg_restore` on PATH, run from the repository root:

```bash
pnpm --filter @fk/api exec tsx test/local-recovery-drill.mts
```

The command creates two uniquely named databases on loopback PostgreSQL and
generates synthetic data using the application. It snapshots database rows,
ownership, RLS policies and private filesystem objects, then restores to a
fresh database and directory. The synthetic encryption key is backed up in a
separate encrypted capsule. Its wrapping key is held only during the run, so
the capsule is rehearsal evidence rather than a reusable operational backup.
The exercise keeps the existing preview and test databases out of its writes.

The 10 November 2026 run on 0181 matched 178 rows across 105 relations, 596
policies and two private files. The backup took 0.73 seconds. Restore and
application verification took 6.28 seconds on this small, frozen fixture. The
restored application verified password and TOTP sign-in, encrypted health
data, public content, a statement and receipt, branch and role isolation, and
private file download. With a fresh Redis namespace it recovered a pending
file scan and an in-app notification from durable PostgreSQL records. Repeating
dispatch did not duplicate either action. The synthetic source stayed intact.

The summary and private synthetic artifacts are under
`.data/qa/local-recovery-20261110164558/`. This local drill uses a shared
PostgreSQL instance, filesystem objects and Redis 5.0.14.1. Provider restore,
independent role provisioning, live S3 versions, key-manager recovery and
Redis AOF or SMTP queue recovery remain separate staging checks. The timings
are measurements for the fixture, not production recovery targets.
