# Future Kid Academy

Nursery website, staff dashboard, parent portal and API, in one platform.
The public website is Arabic/English; staff and parent screens are Arabic and RTL.

The [engineering audit report](docs/audit-engineering-report.md) records
current implementation, measured tests and explicit remaining release gates.
See the [55-finding evidence matrix](docs/audit-matrix.md) for per-issue status;
historical completion reports are not a production-readiness claim.

The [development roadmap](docs/development-roadmap.md) orders all open audit
acceptance work, custom roles, dashboard and public-site redesign, and release gates.

## Architecture

| Path                                             | Responsibility                                                                         |
| ------------------------------------------------ | -------------------------------------------------------------------------------------- |
| `apps/web`                                       | Next.js public website, `/login`, staff `/app`, parent `/portal`                       |
| `apps/api`                                       | Express API at `/api`, authentication, authorization and business workflows            |
| `apps/worker`                                    | BullMQ file inspection and encrypted account email jobs                                |
| `packages/db`                                    | PostgreSQL schema, forward-only migrations, forced row-level security and ledger rules |
| `packages/shared`                                | TypeScript/Zod contracts, roles and permissions                                        |
| `packages/files`, `packages/node`, `packages/ui` | Private storage/inspection, server services and shared UI                              |
| `tools/dev-setup`                                | Non-destructive local configuration and database-role setup                            |
| `infra`                                          | Docker images, Caddy and PostgreSQL initialization                                     |

The existing MongoDB/Vite `website`, `dashboard`, `backend` and `shared` folders
are retained as historical reference. ADR-020 supersedes the old migration and
Vercel cut-over plan: the new platform starts fresh. The new platform never reads
or changes the legacy MongoDB database. `pnpm dev:legacy` remains available for
maintaining the old installation separately.

## Local setup

Requires Node.js 24, the pnpm version pinned in `package.json`, PostgreSQL 16+
and Redis. On Windows, enable PostgreSQL and Redis in Laragon and start them.
Docker is optional for local development.

```bash
pnpm install --frozen-lockfile
pnpm setup:local
pnpm db:migrate
```

`setup:local` writes ignored `.env.local` files and preserves generated secrets
on re-runs. If PostgreSQL needs a password, set `PG_SUPERUSER_URL` before running
setup. Committed `.env.example` files document the individual services.

For a fresh real installation, create the organization and first administrator:

```bash
pnpm --filter @fk/api admin:bootstrap --org-name "Future Kid Academy" --slug futurekid --admin-name "Your Name" --admin-email you@example.com
```

The command prints the organization UUID and a one-time activation link. Share
the link privately. Set `PUBLIC_ORGANIZATION_ID` in `apps/api/.env.local` to that
UUID, then load the initial academy content:

```bash
pnpm site:seed
pnpm dev
```

Open [the website](http://localhost:3000). Activate the admin account and sign in;
admins and managers must set up two-factor authentication. The administrator can
edit Arabic/English content and contact settings in `/app/cms`, and manage
contact, visit and newsletter requests in `/app/enquiries`. The content seed is
idempotent: re-running it does not overwrite edited content or settings.

For local demonstration data instead of a real organization, run `pnpm db:seed`
once on an empty local database. Set `PUBLIC_ORGANIZATION_ID` to the seed's
organization UUID before `pnpm site:seed`. Demo users need activation links; no
default password is committed. Never run `db:reset` on data you intend to keep.

Account email is optional locally. Set `EMAIL_DELIVERY=smtp` on the API and worker
and fill in the worker's `SMTP_*` settings to send real activation/reset emails.
In manual mode, authorized staff get a handover link; the operator CLI supports
phone-only accounts. Links and recipients are not logged. See
[accounts](docs/runbooks/accounts.md) and [notifications](docs/runbooks/notifications.md).

## Commands and verification

```bash
pnpm dev                               # web :3000, API :4000, worker health :4100
pnpm typecheck
pnpm lint
pnpm format:check
pnpm test                              # PostgreSQL + Redis required; disposable test databases
pnpm test:coverage                     # sequential integration suites and measured coverage baseline
pnpm build                             # production builds for the new platform
pnpm --filter @fk/api start             # API after build; supply environment variables
pnpm --filter @fk/worker start          # worker after build; supply environment variables
pnpm --filter @fk/web start             # web after build
```

Start commands expect deployment environment variables; local development uses
the ignored `.env.local` files through `pnpm dev`. Tests use `futurekid_test`;
database tests reset that disposable database before dependent suites run.

Browser verification uses its own disposable `futurekid_e2e` database and ports:

```bash
pnpm --filter @fk/api e2e:prepare
pnpm --filter @fk/web e2e
pnpm --filter @fk/web lighthouse
pnpm audit --prod
```

On Windows Playwright uses installed Edge; CI installs Chromium and WebKit.
Set `E2E_WEBKIT=1` after installing Playwright WebKit to run its audit regressions locally. For Lighthouse
on Windows, set `CHROME_PATH` to the Edge executable. Browser reports and test
credentials are generated into ignored folders.

## Deployment

```bash
cp infra/compose.env.example .env
# Fill generated secrets, PUBLIC_ORGANIZATION_ID and deployment settings.
docker compose up --build --detach
```

The Compose stack includes PostgreSQL, PgBouncer, Redis, an object-store stand-in,
two API replicas, worker, web and Caddy. The stand-in is for local/CI use; real
deployment requires private durable object storage, a real HTTPS domain,
protected secrets and an account-delivery procedure. Do not put private bucket
credentials or SMTP secrets in browser variables. Full installation, bootstrap,
backup, restore and release checks: [deployment runbook](docs/runbooks/deploy.md).

Useful references: [project assessment](docs/project-assessment.md),
[local development](docs/runbooks/local-development.md),
[database](docs/runbooks/database.md), [files](docs/runbooks/files.md),
[architecture decisions](docs/DECISIONS.md) and [current verification report](docs/completion-report.md).
