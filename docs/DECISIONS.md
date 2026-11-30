# Architecture Decision Records

Format: context → decision → consequence. Status is **Accepted** unless marked **Proposed**
(proposed items need your confirmation at the phase gate where they take effect).

---

## ADR-001 — Phase 0 hotfixes land on the current MongoDB code, on a branch

- **Context:** The current API may stay in production until cut-over (Phase 7). Critical findings must be closed now.
- **Decision:** Fix C1, C2, C3, C4, H4, M1 plus low-cost items touching the same code (H2, H3, M2, M4, M6, F1, F2) in the existing structure, on branch `phase-0-hotfixes`. No schema migration of Mongo data; one additive field (`users.mustChangePassword`, default `false`).
- **Consequence:** Small, reviewable diff that can be deployed independently of the rebuild. Remaining findings are scheduled in later phases (see `phase-0-report.md`).

## ADR-002 — `APP_ENV` is explicit and fails closed

- **Context:** Dev behaviour (demo seed, verbose errors, relaxed limits) was enabled for any `NODE_ENV` other than `production` (C1).
- **Decision:** New variable `APP_ENV ∈ {local, test, staging, production}`. Missing or unknown ⇒ `production`. Only `local` enables dev behaviour. `NODE_ENV` no longer controls security behaviour. At boot, the API refuses to start if `MONGODB_URI` or any of `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `SHARE_LINK_SECRET` is missing, shorter than 32 bytes, looks like a placeholder, or is reused; outside local/test `CORS_ORIGIN` and `PUBLIC_BASE_URL` are also required.
- **Consequence:** Deployments must set `APP_ENV` and the new secrets (see `SECRET_ROTATION.md`); local `.env` files need `APP_ENV=local`.

## ADR-003 — Refresh tokens: SHA-256 hash, unique `jti`, reuse ⇒ revoke

- **Context:** bcrypt reads only 72 bytes; all refresh JWTs of one user share that prefix, so any old token matched (C4).
- **Decision:** Store `sha256:<hex>` of the token, compare in constant time, add a random 128-bit `jti` to each token. Presenting a valid-but-superseded token revokes the current session. The existing single-session-per-user model is kept for now; the session table with token families and httpOnly cookies comes in Phase 3/4.
- **Consequence:** Existing refresh tokens (bcrypt-hashed) stop working at deploy — every user signs in once.

## ADR-004 — Uploads hotfix: authenticated, type-checked, unguessable

- **Context:** `/uploads/:file` was public, names were guessable, the client MIME was trusted, and HTML could be stored and served as a page (C3).
- **Decision:** `GET /uploads/:file` requires a valid access token. Uploads are staff-only, limited to JPG/PNG/WEBP/PDF detected by **magic bytes** (client MIME and file name ignored), stored under 128-bit random names with the extension of the detected type. Serving requires an allow-listed name _and_ stored bytes matching that extension (so legacy HTML-as-image files are never served), with a server-set `Content-Type`, `nosniff`, `CSP: default-src 'none'; sandbox`, `no-store`, and `attachment` for PDFs. The dashboard fetches files with the bearer token and displays them via object URLs (`useMediaUrl`, `SecureImg`, `SecureMediaLink`). Magic-byte sniffing is implemented in ~30 lines instead of adding a dependency.
- **Consequence:** Anonymous access and stored XSS are closed. **Residual risk (until Phase 3):** any signed-in user, including a parent, can fetch any file whose name they know. New names are 128-bit random; legacy names are `timestamp-8 base36 chars` (~41 bits of randomness). Phase 3 replaces this with a private bucket, a `files` table under RLS and short-lived signed URLs.

## ADR-005 — Contract share links: dedicated secret, 7-day expiry, withdrawn ⇒ invalid

- **Context:** Links were `HMAC(studentId)` with the access-token secret, never expired, survived withdrawal, and used `X-Forwarded-Host` for the base URL (H2).
- **Decision:** Token = `studentId.expiresAt.HMAC(SHARE_LINK_SECRET)`, TTL 7 days; rejected for withdrawn students; base URL only from `PUBLIC_BASE_URL`. Per-link revocation and scopes come with the `share_links` table in Phase 3; until then rotating `SHARE_LINK_SECRET` revokes all links.
- **Consequence:** All previously shared links stop working at deploy.

## ADR-006 — CORS: exact origin allow-list

- **Decision:** Only origins listed in `CORS_ORIGIN` are allowed; the `*.vercel.app` wildcard is removed (H3).
- **Consequence:** Vercel preview deployments of the dashboard cannot call the production API unless listed. In Phase 4 the app becomes same-origin and CORS is no longer needed for the browser app.

## ADR-007 — First super admin via CLI with a forced password change

- **Context:** A super admin with `Admin123!` was auto-created on any empty database, including production (C1).
- **Decision:** No automatic admin outside `APP_ENV=local` (and locally only from explicit env values, no default). `npm run create-super-admin -- <email> [name]` creates the account with a random one-time password printed once and `mustChangePassword = true`; the API then allows only `me`, `change-password` and `logout` for that account. The dashboard shows a forced change-password screen. The master prompt's one-time _setup link_ and mandatory 2FA are delivered in Phase 3 with the new auth model.
- **Consequence:** New deployments need one CLI run with database access.

## ADR-008 — Login returns one answer for every failure

- **Decision:** Unknown account, wrong password and inactive account all return `401 Invalid credentials` and all pay one bcrypt comparison (dummy hash for unknown accounts). If a phone number matches more than one account the login is refused (M2).
- **Consequence:** Inactive users no longer see "Account is inactive". Accounts that share a phone must log in by email until duplicates are cleaned up (the Postgres schema makes phone unique per organization).

## ADR-009 — Own-password changes only through `/auth/change-password`

- **Decision:** `PATCH /users/:id` on one's own account accepts profile fields only (and for super admins not role/status/branch); password changes require the current password via `/auth/change-password` (M4). Staff get a "change password" link in the dashboard (previously only parents had one).

## ADR-010 — Phase 0 test harness: Vitest + Supertest + mongodb-memory-server

- **Context:** The backend had no tests; this machine has no Docker.
- **Decision:** Integration tests run the real Express app against an in-memory `mongod` (binary cached once under `node_modules/.cache`). Rate limiters are skipped only when `APP_ENV=test`.
- **Consequence:** `npm test --workspace=@future-kid/backend` needs no services. Phase 1+ moves integration tests to a real Postgres service container in CI.

## ADR-011 — Deferred findings (accepted temporary risk until the named phase)

| Finding                                                                                                                                     | Deferred to                            | Temporary risk / mitigation                          |
| ------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- | ---------------------------------------------------- |
| H5 in-memory, IP-keyed rate limits; no lockout                                                                                              | Phase 6 (Redis, per-account)           | Current limits still apply per instance.             |
| M3 refresh token in `localStorage`                                                                                                          | Phase 4 (httpOnly cookie, same origin) | Access tokens still 15 min.                          |
| M5 guardian phone change / temporary password in API response                                                                               | Phase 3                                | Staff-only endpoint.                                 |
| M7 incomplete audit log                                                                                                                     | Phase 3                                | —                                                    |
| F3 uploads lost on Vercel `/tmp`                                                                                                            | Phase 3 (object storage)               | Unchanged.                                           |
| Load-test failures (bcryptjs, N+1, unbounded reports)                                                                                       | Phase 6                                | —                                                    |
| N1 (new) `.partial()` of schemas with `.default()` resets omitted fields on PATCH in branches, transport, meetings, LMS textbooks, expenses | Phase 3 (explicit DTOs)                | Fixed for payments in Phase 0 because it touched H4. |
| N2 (new) transport routes accept students from other branches                                                                               | Phase 2/3 (RLS + FK checks)            | Manager-only endpoint.                               |

## ADR-012 — Local machine has no Docker — **Superseded by ADR-014**

- **Context:** Phase 1 acceptance is "`docker compose up` runs the whole stack locally". Docker is not installed on the machine I am working on (Windows 11).
- **Proposal:** Either install Docker Desktop (or Podman) before Phase 1, or accept that I verify the Compose stack in CI (GitHub Actions has Docker) and verify locally with native Postgres/Redis installs. I recommend installing Docker Desktop so the acceptance gate can be demonstrated on your machine.

## ADR-013 — H1 fixed in Phase 0: `xlsx` → `exceljs` (decided by you, 28 Sep 2026)

- **Context:** `xlsx@0.18.5` (CVE-2023-30533, CVE-2024-22363) parsed teacher-uploaded files. You asked to fix it now rather than in Phase 3.
- **Decision:** All spreadsheet I/O goes through `backend/src/lib/excel.ts` (exceljs 4.4). Hardening: zip-bomb check (≤ 50 MB uncompressed) before parsing, ≤ 20,000 rows, header keys on null-prototype objects, formula-injection neutralised on export (cells starting with `= + - @` are prefixed with `'`), sheets written right-to-left. CSV import kept via a small RFC 4180 parser with delimiter auto-detection (`,` `;` tab) and UTF-8/BOM handling.
- **Consequence:** Legacy binary **`.xls` (Excel 97–2003) is no longer accepted** — exceljs cannot read it; users get a message to save as `.xlsx` or CSV, and the upload picker no longer offers `.xls`. Non-UTF-8 CSV (e.g. Windows-1256) is rejected with a message to save as "CSV UTF-8".
- **Dependencies:** exceljs pulls `uuid@8` (GHSA-w5hq-g745-h8pq); overridden to `uuid@11.1.1` (root `package.json` `overrides`; since Phase 1 in `pnpm-workspace.yaml`). `npm audit fix` (non-breaking) also updated `multer` (high: DoS/limit bypass), `qs`, `body-parser`, `express`, `morgan`. Backend production audit: **0 vulnerabilities**.

## ADR-014 — Local development on Laragon, Docker verified in CI (decided by you, 28 Sep 2026)

- **Context:** No Docker/WSL on this machine; Laragon is installed. You added PostgreSQL (18.2) to Laragon; it already ships Redis (5.0.14).
- **Decision:** Local development runs natively: PostgreSQL and Redis from Laragon, apps via `pnpm dev`, roles/databases/env files via `pnpm setup:local`. The Docker Compose stack (Caddy, PgBouncer, PostgreSQL 18, Redis 8.6, API ×2, worker, web) is the deployment artefact and is built and smoke-tested in GitHub Actions on every push.
- **Consequence:** Local runs skip PgBouncer and Caddy (documented in `docs/runbooks/local-development.md`). Redis 5 works with BullMQ locally but prints a "6.2+ recommended" warning; production uses 8.6. The Phase 1 gate "`docker compose up` runs the whole stack" is demonstrated by the CI `compose` job rather than on this machine.

## ADR-015 — pnpm + Turborepo with the legacy apps inside the workspace

- **Decision:** One pnpm 12 workspace: `apps/*`, `packages/*`, `tools/*` plus the legacy `website`, `dashboard`, `backend` (kept in place so production hotfixes stay simple). `package-lock.json` is replaced by `pnpm-lock.yaml`. Dependency install scripts are allowed only for a named list (`allowBuilds`). pnpm's default **minimum release age (24 h)** is kept as a supply-chain control; when a just-published version is rejected we pin the previous one instead of disabling the policy.
- **Consequence:** pnpm's strict `node_modules` exposed that the legacy backend depended on one hoisted `@types/express`; it now pins Express 4 types via `tsconfig` `paths`. Legacy apps still build and all 42 Phase 0 tests pass under pnpm.

## ADR-016 — Branching and deployment until cut-over

- **Decision:** `main` stays deployable to the existing Vercel projects (npm, legacy apps). Phase 0 (`phase-0-hotfixes`) should be merged to `main` and deployed. The new platform continues on `phase-1-platform` → later phase branches and merges to `main` only at cut-over (Phase 7). Legacy hotfixes go to `main` and are merged forward.
- **Consequence:** Vercel preview builds of platform branches will fail (they use `npm install`); ignore them or disable previews for those branches.

## ADR-017 — Internal packages are TypeScript source; services are bundled

- **Decision:** `@fk/*` packages export `src/index.ts` directly ("just-in-time" internal packages). Next.js transpiles them (`transpilePackages`); the API and worker are bundled with tsup (`@fk/*` inlined, every npm library external). Each service therefore lists, as its own dependencies, the npm libraries used by the `@fk` packages it bundles (e.g. `pg`).
- **Consequence:** No per-package build step, fast dev loop. Caught in Phase 1: bundling `pg` into ESM output crashed at start-up ("Dynamic require of events"); keeping npm libraries external fixed it and the production build is now smoke-tested locally.

## ADR-018 — Error reporting must not carry personal data

- **Context:** Sentry SDK 11 collects user info, cookies, headers, request/response bodies, DB query parameters, queue payloads and stack-frame variables **by default**.
- **Decision:** `@fk/node` `initSentry` disables every one of those collectors, keeps only `user-agent` and `x-request-id` headers, and strips request data and `user` in `beforeSend`. Sentry stays off unless `SENTRY_DSN` is set. Logs (pino) redact authorization, cookies, passwords and tokens.

## ADR-019 — Managed PostgreSQL provider — **Proposed** (decide before Phase 7)

- **Options:** DigitalOcean Managed PostgreSQL (simple, PITR, read replicas, private networking, Frankfurt), AWS RDS (me-central-1 UAE or eu-central-1; most features, most complexity), Neon or Supabase (serverless/branching; less control over roles and extensions).
- **Proposal:** DigitalOcean Managed PostgreSQL in Frankfurt, with the Compose stack on DigitalOcean Droplets in the same VPC — lowest operational load for a small team while meeting every requirement in Section 2.3. The code stays provider-agnostic (plain `DATABASE_URL`, PgBouncer in front).
- **Open legal point:** Egypt's PDPL (Law 151/2020) restricts cross-border transfer of personal data; hosting children's data outside Egypt may need a licence from the Personal Data Protection Centre. This needs legal confirmation before choosing a region.

## ADR-020 — The legacy system is abandoned; the new platform starts empty (decided by you, 29 Sep 2026)

- **Context:** You decided that the new platform has no relationship with the old site: nothing is deployed to it and nothing is carried over from it.
- **Decision:**
  - The legacy apps (`website/`, `dashboard/`, `backend/` on MongoDB) receive no further work. The Phase 0 fixes are **not** deployed to production, and `docs/SECRET_ROTATION.md` no longer applies to the new platform.
  - There is **no MongoDB → PostgreSQL data migration.** The new platform starts with an empty database; data is entered fresh. MongoDB is not touched, so an import remains possible later if you change your mind.
  - The legacy code stays in the repository as a reference for features and business rules while they are rebuilt, and is removed once Phase 4 has replaced every screen.
- **Consequences for the plan:**
  - Phase 2 becomes schema + RLS + seed data (no ETL, no `tools/mongo-to-pg`, no migration validation report).
  - Phase 7 becomes a first launch instead of a cut-over (no write freeze, delta run or 30-day MongoDB fallback).
  - All security requirements for the new platform are unchanged.
- **Residual risk (outside this project):** if the old site is still online with real data, it still has the vulnerabilities found in Phase 0. Taking it offline is the safe option.

## ADR-021 — Phase 2 scope after ADR-020: schema, security and seed, no data migration

- **Context:** ADR-020 abandons the legacy system, so there is nothing to migrate.
- **Decision:** Phase 2 delivers the PostgreSQL schema, row-level security, the tenant access layer and development seed data. `tools/mongo-to-pg` is not built. `docs/MIGRATION_PLAN.md` is kept only as a reference of the legacy fields and is marked superseded.
- **Consequence:** The loosely typed legacy fields were replaced by proper columns (permission overrides become rows; `medicalNotes` becomes encrypted health data; `pickup` becomes a delivery method plus a list of authorised people).

## ADR-022 — Hand-written SQL migrations are the source of truth; Drizzle is a typed mirror

- **Decision:** Schema changes are forward-only SQL files in `packages/db/migrations` (`NNNN_name.sql`), applied by a small runner (`pnpm db:migrate`) as `app_owner`: one transaction per file, a database-wide advisory lock, and a checksum per applied file (editing or deleting an applied file is an error). Each file documents its manual rollback in its header; production never rolls back automatically (restore from point-in-time recovery instead). The typed Drizzle schema in `packages/db/src/schema` mirrors the columns; a test compares every table, column, nullability and type with the real database so they cannot drift.
- **Why not `drizzle-kit generate`:** it does not model partitioned tables, generated columns, composite foreign keys with a column-list `SET NULL`, triggers, functions or row-level-security policies, which are the core of this design. Everything it cannot express would have lived in hand-written SQL anyway.
- **Consequence:** A new table needs the `CREATE TABLE`, grants, a policy file and a Drizzle definition. `structure.test.ts` fails if a table lacks RLS or the organization boundary, or breaks the conventions.

## ADR-023 — Tenancy and row-level security model

- **Decision:**
  - Every tenant table has `organization_id`. A **RESTRICTIVE** policy `tenant_boundary` pins every row to `app.org_id`; **PERMISSIVE** policies then grant access per role (super_admin, branch_manager, accountant, teacher, parent). No policy means no access. RLS is **forced**, so it also binds the table owner.
  - Every foreign key is **composite with `organization_id`**, so a row cannot reference another organization's row even where a policy would allow the write.
  - Writing a row that points at a student, guardian or payment requires that the actor can _see_ that row (`app.student_visible(...)` in `WITH CHECK`): an accountant cannot book money against another branch's child.
  - The caller's identity is a set of settings (`app.org_id`, `user_id`, `role`, `branch_ids`, `class_ids`, `student_ids`) set with `set_config(..., true)` inside one transaction (`withTenant`), which is safe behind PgBouncer in transaction mode. The authentication layer resolves role, branches, classes taught and linked children **from the database** (`loadTenantContext`); a token only carries the user id.
  - Pre-context exceptions are narrow and explicit: reading your own user row, and the sign-in lookup by identifier (`app.login_identifier`), which exposes only the matching live account. Organizations can only be created by `app_owner` (provisioning), never by the runtime role.
  - Policies avoid cycles: cross-table checks run through invoker-rights helper functions (`app.student_visible` and friends), and read policies never reference a table whose own policies read them back.
- **Consequence:** More than 60 database tests prove the isolation with raw SQL and no application layer in between (organization, branch, teacher, parent, accountant, takeover, ledger). The application's `can()` layer in Phase 3 may be stricter but never looser.

## ADR-024 — Attendance: one row per child per day

- **Decision:** `student_attendance` is unique on `(organization_id, student_id, date)`, stricter than the prompt's `(class_id, student_id, date)` (a child is in one class per day), so it also satisfies it. Class and branch are pinned together by a composite key. Staff attendance is unique on `(organization_id, user_id, date)`.
- **Consequence:** Moving a child to another class mid-day means correcting that day's row, not adding a second one. (Answers the question deferred from Phase 0.)

## ADR-025 — Search under row-level security: a filtered scan, no trigram index

- **Finding:** With RLS enabled, PostgreSQL only pushes _leakproof_ operators into index scans. `LIKE`, `~~`, `%` and `similarity()` are not leakproof, and only a superuser can change that (managed providers give none). A `pg_trgm` GIN index on names is therefore never used for the application's queries (confirmed with `EXPLAIN`).
- **Decision:** No trigram indexes (they would only cost writes). Names are stored with a generated `name_normalized` column (alef forms, taa marbuta, alef maqsura, tashkeel, tatweel, Arabic-Indic digits) and searched with `LIKE '%' || app.normalize_arabic($1) || '%'`, or ranked with `similarity()`, inside the rows RLS already restricts to the caller's branch or class. The same normalisation exists in TypeScript (`@fk/shared`) and a test keeps both identical.
- **Measured:** 30,000 students in one organization, administrator context (the worst case): about 44 ms per search; a branch manager sees a third of the rows and is proportionally faster. The target dataset is 10,000 students.
- **Escape hatch:** If search becomes a bottleneck, add a keyset-paginated prefix search on the btree column (comparison operators are leakproof) or a separate search index that stores only ids and is authorised in the application. Revisit in Phase 6 with `EXPLAIN` on the large seed.

## ADR-026 — Money is an append-only ledger; balances are derived

- **Decision:** `invoices`, `payments`, `payment_allocations`, `expenses` and `payroll_payouts` accept INSERT only (no UPDATE, DELETE or TRUNCATE grant, plus a trigger that also stops the owner). A correction is a **reversing entry**: a negative amount pointing at the original (credit note, refund, expense or payout reversal). Triggers enforce that a reversal matches the original (student, branch, currency, type), cannot itself be reversed, and never exceeds the original, and that allocations never exceed the payment or the invoice. The old `due | paid | overdue` status is gone: balance and overdue state are derived (`invoice_balances`, `payroll_statements`, `security_invoker` views so RLS applies). Amounts are `bigint` minor units with a `char(3)` currency.
- **Payroll:** a monthly record is editable as a _draft_ and frozen when _finalized_ (trigger); only finalized months can be paid; payouts are an append-only ledger capped at the net salary.
- **Behaviour change for accountants:** "edit a payment" no longer exists; it becomes "reverse and re-enter". "Mark as paid" becomes "record a payment (and allocate it)". (Answers the question deferred from Phase 0.)

## ADR-027 — Audit stamps are set by triggers; append-only tables carry creation stamps only

- **Decision:** `created_by` and `updated_by` are set by a trigger from `app.user_id`, so a client cannot set or forge them, and they have no foreign key (cheap, and robust for system jobs). Append-only tables carry `created_at` and `created_by` only (they are never updated); `audit_logs` uses `at`. Mutable tables get `updated_at` from a trigger.

## ADR-028 — Column-level encryption in the application

- **Decision:** National ids and health notes are encrypted before they reach the database with AES-256-GCM (`@fk/db` field cipher): a random 96-bit IV per value, the column and row id as authenticated context (a ciphertext copied elsewhere cannot be decrypted), and versioned keys for rotation without downtime (`v1:iv:tag:ciphertext`). The key comes from `DATA_ENCRYPTION_KEY` (generated by `pnpm setup:local` locally; a KMS or secret manager in production). A `CHECK` makes plaintext in those columns impossible. Narrow tables (`guardian_identity`, `student_health`) with the tightest policies hold them.
- **Why not pgcrypto:** with pgcrypto the key and the plaintext pass through the database (statement logs, `pg_stat_statements`, replicas). Application-level encryption keeps them out.
- **Not encrypted:** names, phones and addresses (needed for search and contact, protected by RLS) and file contents (private bucket, Phase 3). There is no blind index yet: national ids cannot be searched; add an HMAC column when a feature needs it.

## ADR-029 — Parents are guardians with link history, not just users

- **Decision:** A `guardian` is a person with a phone number that is unique per organization; siblings share one row. A portal login is a `user` (role parent) linked from the guardian. `student_guardians` records who may act for which child, with start and end, a reason, and a single active primary guardian per child; links are never deleted. A parent's visible children (`app.student_ids`) are exactly their **active** links, so ending a link (custody change, finding M5) removes access immediately while the history stays. A changed phone number is a different person: a new guardian row and link. A parent sees only their own guardian row and link, never the other guardian's.

## ADR-030 — Known limits and conventions of this schema

- `INSERT ... RETURNING` requires the new row to pass the caller's SELECT policy. Write-only tables (`audit_logs`, notifications for someone else) must be inserted **without** RETURNING.
- Two siblings in different branches share one guardian only if a super admin links them (a branch manager cannot see the other branch's guardian row).
- Partitioned tables keep a DEFAULT partition as a safety net; `pnpm db:partitions` (and a scheduled job in Phase 6/7) creates months ahead. Migrations pre-create two years ahead.
- A user with no branch is invisible to branch managers (except the one who created them); only super admins see them.
- Teachers cannot list their colleagues' accounts.
- `LEAKPROOF` cannot be set without superuser; see ADR-025.

## ADR-031 — Files live in a private bucket; downloads are 60-second signed links after an authorization check

- **Context:** Findings C3 (public, guessable, MIME-trusting uploads) and F3 (uploads lost on serverless disks).
- **Decision:** Bytes go to private object storage (S3/R2 in staging and production — the API refuses to start otherwise; a private folder locally) under `<organization>/<random 128-bit key>`. The type is read from the bytes; the worker re-encodes images (dropping metadata and appended payloads), rejects PDFs with active content and calls ClamAV when configured, before a file becomes `clean`. A download link is issued only for a `clean` file the caller can see under row-level security, lives 60 seconds, forces `Content-Disposition: attachment` and a fixed content type, and opening identity documents, birth certificates or receipts is audited. Locally the API serves the bytes itself through an HMAC-signed, expiring link (`/api/files/raw`), with `nosniff` and a sandbox CSP.
- **Consequence:** No file is ever executable in the application's origin; scaling out the API or the worker needs no shared disk. Antivirus is optional infrastructure (runbook `files.md`).

## ADR-032 — Passwords: argon2id, policy by length and context; activation by one-time link

- **Decision:** argon2id with 32 MiB memory, 2 passes, parallelism 1 (about 50–100 ms on a small server; re-measured in Phase 6, hashes with older parameters are upgraded at the next sign-in). At most 4 hashes run at once per process so a burst of sign-ins cannot exhaust the CPU. Policy: 10–128 characters, not in the common list, not one repeated character, not containing the person's name, e-mail local part or phone number. Unknown accounts are verified against a dummy hash so timing does not reveal them. **Staff never choose or see someone else's password**: accounts are created without one and receive a 72-hour, single-use activation link (stored as SHA-256); resets work the same way with a 1-hour link. Setting a password ends every existing session.
- **Consequence:** Closes C1 (no default or demo credentials), C4, M4 and the temporary-password half of M5.

## ADR-033 — Sessions: short access tokens re-checked against the database; rotating refresh tokens in an httpOnly cookie

- **Decision:** A 10-minute HS256 access token carries only the user id and the session family; on **every request** the role, branches, classes, children and permission overrides are re-read from the database, so a role change, deactivation or ended guardian link applies to the next request. The refresh token (256 random bits, stored as SHA-256) lives in an `httpOnly`, `Secure`, `SameSite=Strict` cookie restricted to `/api/auth`, rotates on every use, and a family lasts at most 30 days. Presenting an already-rotated token ends the whole family (theft detection, audited). Ending a family also writes a Redis marker so its still-valid access tokens are refused at once.
- **Consequence:** Closes M3 at the API level (the web app adopts it in Phase 4) and N3.

## ADR-034 — Two-factor authentication: TOTP, mandatory for super admins and branch managers

- **Decision:** RFC 6238 TOTP (SHA-1, 6 digits, 30 s, ±1 step), secret encrypted with the data key and bound to the user id; a code is accepted once (the last used step is stored). Ten recovery codes (about 79 bits each, drawn without modulo bias, stored as SHA-256) are shown once at enrolment. Managers and super admins cannot get a session before enrolling. Only a super admin can reset someone else's second factor (never their own), which also ends that person's sessions.
- **Consequence:** A stolen manager password alone no longer opens the account. Operators should keep two super admins (runbook `accounts.md`).

## ADR-035 — Rate limits and revocation live in Redis and fail closed

- **Decision:** Sign-in limits are per account and address pair (5 / 15 min), per account (20 / 15 min) and per address (30 / 15 min); two-factor codes 5 / 10 min; reset requests 3 per account per hour; every API route 600 requests per address per minute (configurable). Counters are shared by all API instances. If Redis cannot be reached, authentication answers 503 rather than running without protection or without revocation checks.
- **Consequence:** Closes H5 earlier than planned (ADR-011 named Phase 6). Redis becomes a hard dependency of sign-in; it already is one for the queues.

## ADR-036 — Authorization is two layers, and "not yours" looks like "not there"

- **Decision:** The API first applies the shared policy table (`resolvePermissions`, `WRITE_ROLES`, `RESOURCE_PERMISSION` in `@fk/shared`) and answers **403** when a role or permission may not perform an action at all. Which rows exist for the caller is then decided only by PostgreSQL row-level security (ADR-023); a row outside the caller's scope answers **404**, exactly like a row that does not exist, so ids cannot be probed. The authorization-matrix test asserts both layers for every role, branch and organization, and that every 403 agrees with the policy table.
- **Consequence:** A missing check in a route can at worst widen what a role may _attempt_; the database still limits what it can touch.

## ADR-037 — Money is never edited: reversals, allocations and per-child serialization

- **Decision:** Invoices, payments, expenses and payroll payouts have no update or delete endpoints (and the database refuses them). Mistakes are corrected with credit notes (only up to what is still unpaid) and reversals (partial or full, never of a reversal); reversing a payment takes the money back from the invoices it settled, newest first. A payment is allocated to the oldest unpaid invoices of the same kind unless the caller specifies the split; any remainder is the child's credit. Payments for one child are serialized with an advisory lock so two cashiers cannot over-settle an invoice. Amounts are integers in piasters (`…Minor`), in the organization's currency. Payroll: one record per staff member and month, deducting one thirtieth of the base salary per absence (the legacy rule), editable while a draft, frozen once finalized, then paid in instalments up to the net amount.
- **Consequence:** Closes H4 and the money half of M7: every movement is a row with an author, a time and an audit entry.

## ADR-038 — Parents do not see fees (default)

- **Context:** The legacy portal showed parents curriculum only; the master prompt left fee visibility open.
- **Decision:** The parent portal shows children, class, pickups, attendance, evaluations, behavior notes, published lessons and meetings for parents. It does **not** show invoices, payments, health notes or identity data: the money tables have no parent policy at all. Enabling statements for parents later is one policy plus one endpoint.
- **Consequence:** No accidental disclosure of family finances between separated parents; to be confirmed with the school before launch.

## ADR-039 — Share links are database rows, not signed URLs

- **Decision:** A contract link is a 256-bit random token stored as SHA-256 in `share_links`, valid 1–14 days (default 7), revocable one by one, revoked automatically when the child withdraws, counted and audited on every use (with the address), and rate limited per address. Unknown, expired and revoked links all answer 404, and the token is masked in request logs. The legacy HMAC links (revocable only all at once by rotating a secret) are gone.
- **Consequence:** Closes H2 fully.

## ADR-040 — Exports: inline up to 20 000 rows, formula-safe, audited

- **Decision:** Students, attendance, finance and monthly attendance sheets are generated with ExcelJS (right-to-left sheets). Any cell starting with `=`, `+`, `-`, `@`, tab or CR is written as text, so a name like `=HYPERLINK(...)` cannot run in Excel (formula injection). Each export is audited. JSON reports return at most 5 000 rows and say when they were truncated; spreadsheet exports refuse more than 20 000 rows. Moving large exports to the worker is Phase 6.
- **Consequence:** F1 fixed by construction (fixed routes, no route shadowing); H1 stays closed (no SheetJS anywhere, enforced by a test).

## ADR-041 — CSRF defence for cookie-carrying endpoints; no CORS

- **Decision:** Only `/api/auth/*` receives the refresh cookie. Every non-GET request there must carry the header `x-fk-csrf: 1` (a cross-site form cannot set it), must not come with `Sec-Fetch-Site: cross-site`, and, if an `Origin` is present, it must be one of ours. Everything else authenticates with the `Authorization` header, which browsers never attach on their own. The API sends no CORS headers at all: the web app and the API share one origin (H3).

## ADR-042 — Background jobs act as the system within one organization

- **Decision:** A worker job carries an organization id written by the API after it authorized the request; the worker opens an organization-wide context for that organization only (`systemContext`). A job therefore cannot touch another organization, and a forged job for a foreign file id finds nothing (tested). Jobs are idempotent (`jobId` per file) and retried with back-off; after the last attempt the file is marked `failed`.

## ADR-043 — Phase 3 scope: the API is complete; the screens come in Phase 4

- **Context:** The master prompt's Phase 3 acceptance says the dashboard works against the new API. Since ADR-020 the legacy dashboard is abandoned and will not be pointed at the new API (its data model, sign-in and routes differ throughout).
- **Decision:** Phase 3 delivers every module of the legacy system on the new API (sign-in, users and permissions, branches, classes, students and guardians, attendance, evaluations, behavior, curriculum, meetings, transport, finance, payroll, files, contracts and share links, dashboard figures, reports and exports, audit log, parent portal), each with integration tests that exercise it as each role. "Works against the new API" is demonstrated by those tests, by the authorization matrix and by the end-to-end first-sign-in check; the new staff and parent screens are built on this API in Phase 4.

## ADR-044 — Staff and parent screens are Arabic only, right to left

- **Context:** Every current user (staff and parents) works in Arabic; the legacy dashboard mixed English labels into an Arabic layout.
- **Decision:** `/app` and `/portal` are Arabic, `dir="rtl"`, with Arabic number and date formatting (`ar-EG`, Cairo time) and Arabic validation messages. No translation layer is added now. English arrives with the public website in Phase 5, which is bilingual; if staff screens ever need English, the copy is already concentrated in the label maps of `lib/format.ts` and `lib/errors.ts`.
- **Consequence:** Simpler screens and tests now; adding a second language later means extracting strings, not redesigning layouts (all spacing uses logical properties).

## ADR-045 — One Next.js app; signed-in areas render in the browser; the access token lives only in memory

- **Decision:** The public site, `/login` and the activation pages, staff screens (`/app`) and the parent portal (`/portal`) are one Next.js app on the same origin as `/api`. Signed-in screens are client components using TanStack Query against the API. The 10-minute access token is kept in a JavaScript variable only (never `localStorage`/`sessionStorage`); on page load and before expiry it is renewed with the `httpOnly` refresh cookie (single request at a time). Area guards and hidden menu items are convenience only: every permission is enforced by the API and the database (ADR-036).
- **Consequence:** Closes M3 in the browser. A reload costs one refresh request. An XSS could still use the token while the page is open, which is why the CSP (ADR-046) matters.

## ADR-046 — Content-Security-Policy with a per-request nonce

- **Decision:** `src/proxy.ts` sets, on every page response, `script-src 'self' 'nonce-…' 'strict-dynamic'` (no `unsafe-inline`, no `unsafe-eval` in production), `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'none'`, `form-action 'self'`; images only from the site, `data:`/`blob:` and the file storage origin. Styles allow inline (UI libraries set style attributes; this cannot run code). Zod is configured `jitless` before any app code (`instrumentation-client.ts`) so it never probes `new Function()`.
- **Consequence:** Pages are rendered per request (no static HTML caching of signed-in pages, which is desirable anyway). A browser test checks the header on every run, and Lighthouse fails CI on any CSP violation.

## ADR-047 — Refreshing without a session cookie answers 204, not 401

- **Context:** Every page asks the API whether a session exists. For a signed-out visitor that was a 401, which browsers log as an error on every public page.
- **Decision:** `POST /api/auth/refresh` with no refresh cookie at all answers `204 No Content` (nothing set, nothing logged as a failure). A cookie that is invalid, expired, revoked or reused still answers 401 and is cleared, and reuse still ends the family.
- **Consequence:** Clean console on public pages; no information is revealed (the browser already knows whether it sent a cookie).

## ADR-048 — Browser tests and Lighthouse run against a production build on a separate database

- **Decision:** `futurekid_e2e` is created by `pnpm setup:local` and reset by `pnpm --filter @fk/api e2e:prepare` (refuses any database whose name does not end in `_e2e`). Test accounts get a random password per run, written to a git-ignored file. `apps/web/e2e/serve.mjs` starts the API (port 4300, its own Redis key prefix) and a production build of the web app (`.next-e2e`, port 3300), used by both Playwright and Lighthouse. Playwright covers the admin journey including mandatory two-step setup, registering a child and a payment, each role's limits, the parent portal, security headers and phone layouts. Lighthouse must score at least 95 for accessibility and best practices with no console errors on the public entry pages. CI runs both on every push.
- **Consequence:** Tests never touch demo data and never collide with `pnpm dev`. Colour tokens were changed to meet WCAG AA (navy text on orange buttons, darker orange for links, darker status colours for text).

## ADR-049 — Public content belongs to one configured organization

- **Decision:** `PUBLIC_ORGANIZATION_ID` selects the website organization explicitly in staging/production. Anonymous database access is never granted: the public API uses that organization's system context and exposes only published content/settings. Super admins edit plain Arabic/English text, local `/media/` assets and contact settings through the existing tenant/authentication boundary. Public contact, visit and newsletter requests require consent, validation, CSRF checks and Redis rate limiting; staff follow up through the enquiries screen. Newsletter requests record consent and do not imply an automatic marketing campaign.
- **Consequence:** A shared 30-second content cache reduces API requests; publication may take up to 30 seconds to appear. Language changes and entry into the Arabic account area reload the document so root language/direction stay accurate. Sitemap content resolves at runtime because the API is unavailable during an image build. The initial seed preserves edits and omits unsupported awards, statistics, testimonials and staff identities.

## ADR-050 — Account delivery is an encrypted, revocation-aware queue

- **Decision:** SMTP activation/reset jobs contain encrypted payloads, use opaque job IDs and retry with bounded backoff. Before each attempt, the worker checks the stored token's expiry, purpose and revocation. SMTP enforces certificate validation and configured TLS. Logs omit account links, tokens and recipients. Authorized operators receive a manual handover link when delivery is unavailable or an account has no deliverable email address.
- **Consequence:** Real SMTP credentials are deployment configuration. Queued delivery means accepted for processing, not proof of delivery; the interface distinguishes it from manual handover. Redis recovery needs the matching encryption key, and failed jobs require monitoring.

## ADR-051 — Security corrections preserve the existing trust boundaries

- **Decision:** Sign-in, sign-out and session loss cancel requests and clear the shared browser query cache. Failed transaction rollbacks discard the connection while preserving the original error. PostgreSQL serializes payout reversal limits. PDF uploads undergo structural object inspection in an isolated worker with time, heap, traversal, page and decompression limits, then are rewritten without active content or trailing junk.
- **Consequence:** Account changes cannot reuse the previous family's cached records. Database and scanner regression tests cover concurrent reversals, rollback failure, compressed/escaped PDF actions and decompression bombs. PDF parser limits reduce resource exhaustion risk; the worker is not an operating-system sandbox or a hard RSS cap. Interactive forms, external links and embedded PDF files are rejected under the nursery document policy.

## ADR-052 — Operational inbox and explicit billing-notification consent

- **Decision (30 October2026):** Source transactions capture reference-only events in a durable PostgreSQL outbox. An explicitly scoped worker distributes in-app receipts once per event, user and learner; feed, counts and read actions recheck current account, relationship, resource and preferences. Website contact/visit alerts currently target system administrators; published nursery homework targets current educational guardians. External delivery channels remain separate and disabled in this phase.
- **Billing exception to ADR-038:** The user approved one explicitly selected active guardian account per learner for billing notifications. Only a real system administrator can select or remove it. This narrow grant covers that learner's nursery and service invoice alerts across their financial accounts, including current remaining amount, currency and due date. It does not grant finance API/ledger access, full identity access, another family's data, or change the reserved nursery/service family `finance=false` capabilities. Selection does not automatically choose the primary/pickup guardian. Ending the current family relationship or removing the selection withdraws the projection.
- **Consequence:** Reminder schedules start disabled. Administrators choose before/due/overdue timing and homework lead time in the organization calendar; users may opt out of in-app categories. Read state is independent from enquiry processing, invoice settlement or homework completion. Course education resources, submissions, payment receipts and outbound channels remain later events. Transfer packaging is permanently cancelled by the user; implementation and verification stay in this repository.

## ADR-053 — Payment confirmations and bounded guardian receipts

- **Decision (31 October2026):** Extend the explicitly selected billing contact from ADR-052 to future committed payment confirmations and correction notices for the learner's nursery/service accounts. Capture the chosen guardian reference with the source transaction after account binding; no historical backfill or reassignment of old events to a newly selected recipient. One event per original payment or reversal remains idempotent under dispatcher retries.
- **Access:** A guardian receipt is addressed by the user's own inbox item and rechecks the active account, current billing selection, family relationship and billing preference. It exposes only organization/branch/learner display names, payment identifier/date/method/currency and original/reversed/net amounts. Notes, cashier references, reversal reasons, ledger/account records and family identity remain private. Existing finance endpoints and reserved family finance=false rights remain unchanged.
- **Consequence:** Both original and correction notices open the current original-payment receipt. Reversals remain visible as accounting corrections, without implying a cash refund; an unallocated payment does not imply invoice settlement. The page refreshes and rechecks before print/PDF; removing access hides its cached contents. The local upgrade must be rehearsed from0165 to0166 on a fresh clone before selection. External messaging and transfer packaging remain disabled.

## ADR-054 — Current branch meeting notifications and safe cancellation

- **Decision (1 November2026, implementation began31October):** Meetings emit in-app announcements for future meetings and material title/time/audience/room changes. Each new occurrence permanently supersedes older occurrences, including an A-to-B-to-A edit. Note-only or unchanged saves do not send another notice. Cancelling a future meeting emits an explicit cancellation without its joining URL or old notes. No historical backfill, automatic meeting reminder or outbound channel is enabled.
- **Audience:** Resolve actual current nursery meeting rights for active children in the branch; teachers and eligible custom branch roles require their current branch scope and meeting-read capabilities, including personal denials and dated assignment replacement. Administrators receive their responsible scope. One notification per account/meeting avoids duplicates across siblings. Course-family meeting rights remain separate and are not inferred.
- **Consequence:** The caller's own inbox item addresses a bounded meeting projection; counters, read state and detail reads recheck access and preferences, including cancellation. Current audience changes withdraw former access. Explicit cancellation is a narrow projection over the retained soft-deleted meeting and does not reopen a joining link. Read-only owner policies support private resolution, without adding a new definer entry point or changing raw runtime grants. New local0167 must be rehearsed from0166 and all earlier migrations stay frozen. Transfer packaging stays cancelled.

## ADR-055 — Course registration notices under explicit course education rights

- **Decision (1 November2026):** A committed registration or first group assignment creates a durable in-app event. A course education grant for the exact learner/service/branch authorizes only a bounded operational registration summary: names, actual assigned group/mode and subscription dates. Require the latest active date-bounded family relationship and an active parent account on every read/delivery; nursery grants, other services and the billing contact do not substitute. No account, nursery admission or broad course portal access is created.
- **Administrative ceiling:** Current registration/assignment operations remain system-administrator-only. Their notification summaries do not newly delegate learner or financial information to branch managers, teachers, accountants or custom roles.
- **Consequence:** A waiting registration carries no seat or pricing-source group as attendance. Assignment permanently supersedes its waiting notice; transaction failure/idempotent replay does not duplicate delivery. Existing first-installment/full-payment/first-month rules and saved before-payment exceptions stay enforced by the existing domain guards. Summaries exclude money, agreements, staff notes and IDs of financial accounts. A saved confirmation is not a statement of current paid balance after later reversals. Raw APIs/RLS, financial recipients and schedules stay unchanged. No historical backfill, outbound channel, transfer package or new definer entry point.

## ADR-056 — Reviewed targeted announcements with current scoped recipients

- **Decision (1 November2026):** An actual active system administrator saves a plain-text draft, reviews its stored title/body/audience/branch/class/group and explicitly publishes the expected revision. Publishing and withdrawal are retry-idempotent; published content is immutable. Withdrawal preserves the management record and immediately closes inbox/count/detail visibility. No scheduled publishing or historical backfill.
- **Audience:** Parents require current nursery education rights or exact canonical learner/service/branch education rights. Service group membership is the actual assigned/direct group, never the pricing-source group. Staff require actual current nursery work scope or independent dated service assignments plus service-read capabilities and no personal denial. No nursery-to-service scope inference.
- **Consequence:** Recipients use bounded own-inbox detail links. Current resource/account/rights/preferences are rechecked at dispatch/read/count; raw learner/finance/management APIs remain closed. Drafts/rolled-back publishes emit no event, and events contain references only. Audit records metadata without body copies. No new SECURITY DEFINER entry point, publishing delegation or external sending. Actual timetable changes remain later work. Local0168→0169 is rehearsed with baseline restore; previous migrations and credentials/MFA remain unchanged. No transfer package or new subagents.

## ADR-057 — Dated timetable sessions as actual reviewed resources

- **Decision (2 November2026):** Add individually dated class/service-group sessions with admin-only source writes and immutable scope. Save drafts, review the saved version, explicitly approve; reviewed edits require the current revision and preserve the previous time and append-only before/after history. Cancel future sessions explicitly; do not reopen a cancelled session or alter a session already begun. Serialize writes by organization and reject teacher/class/group overlaps; adjacent intervals are allowed. No recurring series, automatic reminders or attendance inference.
- **Scope:** The first scheduling instructor identity is an active builtin teacher, currently assigned and covered through the organization-local session dates. Nursery and service teaching assignments stay independent. Scoped staff/custom-role readers follow existing current work rights; delegated writers/custom instructor identity need later explicit design. Parents require current education rights and actual assigned course membership within the subscription date range; pricing-source groups never substitute.
- **Consequence:** Approved changes atomically capture reference-only events and permanently supersede old occurrences. Own notification links and weekly bounded resource projections recheck current rights; raw source/history and teacher lookup stay actual-admin-only. Notification preference is independent of calendar entitlement. No new SECURITY DEFINER entry point or outbound delivery. Times are absolute instants; UI is explicit about device time and server date scopes use organization time. Verified0169→0170 clone/restore, prior migrations frozen, credentials/MFA retained. No subagents or transfer package.

## ADR-058 — Reviewed weekly templates with durable occurrence/week exceptions

- **Decision (2 November2026):** A bounded weekly template materializes all future occurrences between inclusive dates, preserving organization wall-clock time across DST. Reject nonexistent/ambiguous clocks. Actual active administrators preview and approve the current revision with a server-computed proposal/state hash under the existing organization serialization lock. Conflicts and stale previews roll back the entire batch; exact retries are idempotent. Scope/timezone stay immutable. No cron-based generator.
- **Exceptions:** Keep stable slot IDs and nominal Saturday week keys. Template changes replace only changed future inherited occurrences. A single lesson edit/substitute/cancellation permanently protects that occurrence; a reviewed week batch protects the entire nominal week, including against newly added template slots. Started/past sessions remain unchanged. No automatic reset of exceptions. Current uniqueness includes cancelled manual exceptions. Previous replaced rows remain immutable and hidden from ordinary calendar/notification details.
- **Notifications and rights:** One summary per scoped recipient, using the existing timetable preference and current education/work rights plus actual course membership/date coverage. Summary counts/dates are clipped to eligible rows. Only the latest template-change summary may resolve just-superseded rows for a final removal notice; raw/ordinary calendar access stays closed. Week summary suppresses per-session events only in the same database transaction, retaining later independent notifications. No new definer entry point, external channels, credentials changes or transfer package. See [implementation](weekly-timetable-implementation.md) and [verification](weekly-timetable-verification.json).

## ADR-059 — Explicit scoped timetable preparation, approval and targeted instructor notices

On 2 November2026, migration0172 replaces the actual-administrator-only timetable write ceiling with explicit read/write/publish/cancel capabilities. Builtin staff gain no default writes; custom user overrides remain subtractive. A preparer saves drafts, an approver reviews the stored definition without editing it, live changes require write+publish, and actual removal requires cancellation authority. Current role grants, removals and dated class/service scopes are checked in API, RLS and transition guards.

Bounded owner projections and validation/locking bridges replace raw staff-directory dependencies; their stable search paths, tenant checks, EXECUTE grants and SECURITY DEFINER allowlist are tested. Conflict windows contain no lesson title or child data. Notification recipients are evaluated independently of the worker context: instructors receive their own assignments and reassignment removal notices, families retain current educational rights, and scoped coordinators receive only their targets. Weekly summaries exclude withdrawn teaching assignments from active counts. Reprocessing remains idempotent, preferences apply and revoked access closes details. No external delivery channel is added.

Acceptance and limits: [implementation](timetable-capabilities-implementation.md) and [verification](timetable-capabilities-verification.json). Prior migrations remain frozen; promotion uses a rehearsed full clone with original accounts preserved.

## ADR-060 — Actual child attendance facts and explicit reviewed absence notices

On 2 November 2026, migration0173 adds in-app arrival, departure, approved-absence and correction events from committed nursery attendance records. A repeated scan remains arrival-only. A separate staff action confirms departure with server time and the expected saved record. Direct departure and absence approval are limited to the organization's current day; no historical arrival backfill occurs and missing scans never imply absence.

Absence approval is an independent explicitly delegated capability, with no default staff grants. Review requires saved records for the entire active class roster and a server fingerprint; students then class are locked before rechecking the roster, state, live assignment and permission. Approval-only custom roles cannot change the underlying attendance. The database stamps actor/time and invalidates approval on material changes. Notes are excluded from events and family projections.

Only current entitled guardians with attendance rights effective both on the record date and today receive their own bounded details, subject to their attendance preference and current child/class/branch relationship. Corrections supersede invalid facts; retries do not duplicate delivery. Three narrowly scoped definer bridges have stable search paths, tenant checks and tested EXECUTE grants. Departure records do not verify the pickup recipient, and employee attendance/course attendance remain separate.

Acceptance: full DB598, targeted API70, worker20, shared159, web25 and nine unique browser cases passed; the main browser journey was rerun after fixing its attendance-details label. Clone/restore from0172 and complete baseline comparison preserve prior records and credentials/MFA; prior migrations stay frozen. See [implementation](attendance-notifications-implementation.md) and [verification](attendance-notifications-verification.json). Published evaluation/report notices are next. No external messaging, new subagents or transfer packaging.

## ADR-061 — Reviewed immutable monthly evaluation reports and targeted family notices

On 3 November 2026, migration0174 makes monthly nursery evaluations private drafts until an actual system administrator explicitly reviews and publishes the stored content. Immutable evaluation_reports rows preserve the last reviewed family version during draft editing. Republishing replaces current access and sends a single update; withdrawal/deletion closes old report and inbox links without erasing history. Existing evaluations are retained without automatic historical publication. Administrative/financial exports and course evaluations remain independent resources.

The publication bridge locks the active child then evaluation, checks the full content fingerprint, current publication pointer and a monotonic publication revision. This rejects stale content and the null-pointer ABA case after withdrawal. Ordinary scoped draft writers do not need child-profile UPDATE authority. Score writes serialize on the evaluation. Snapshot insertion, pointer update and reference-only event capture commit together; exact publish and worker retries do not duplicate delivery. Runtime cannot directly write publication metadata or alter history.

Parents read only bounded published snapshots under current active education rights, relationship, child and matching branch. Attendance/billing rights do not substitute. Notification preference gates inbox/count/details, independently of access to the report through the education tab. Staff identity, child profile, finance and other-child data are excluded. Printing rechecks current access before opening browser print/PDF. The two new SECURITY DEFINER bridges have tenant and actual-actor checks, stable search paths and restricted EXECUTE grants, covered by structural tests.

Acceptance: full DB604, targeted API48, worker20, shared161, web25, type/lint8 and build4 passed. Eight unique browser cases passed through seven initial successes plus the corrected extended main journey; initial navigation/category test locator failures are retained as diagnostics. Complete0173→0174 clone/restore and baseline comparison preserve all prior data and credentials/MFA; previous81 migrations stay frozen. See [implementation](evaluation-reports-implementation.md) and [verification](evaluation-reports-verification.json). Further publishing delegation, pickup verification, remaining notifications and0D lifecycle operations remain open. No new subagents, transfer packaging or external sending.

## ADR-062 — Keep subscription operations separate from financial settlement

Migration 0175 records an effective date and the reviewed change in append-only history. A move is limited to a compatible group in the same service and branch; the original agreement, price and installment schedule stay attached. Cancellation or termination stops future operations and monthly billing, while issued invoices and payments remain available for separate settlement. Capacity, duplicate membership, calendar and notification audiences use effective membership rather than the original assignment. Commit checks the preview, revision and current scope again under locks.

## ADR-063 — Record custody only after identity verification

Migration 0176 uses a revocable guardian card to look up eligible recipients. A guardian may request or revoke dated delegation; a reviewer with current scope must approve it before use. Staff confirm matching the physical ID before recording checkout and custody together. Independent permissions cover handover, card management and delegation review. The system keeps receipt history and the staff actor, without retaining the ID number, image or recoverable card token. Rights and delegation revisions are checked again at handover. See [operating guide and verification](subscription-pickup-implementation.md).
