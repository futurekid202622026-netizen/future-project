# Phase 2 Report — PostgreSQL schema, row-level security, tenant access layer

Branch: `phase-2-database` (from `phase-1-platform`). Date: 3 Oct 2026.

Scope changed by your decision (ADR-020, ADR-021): the old system is abandoned and the new platform starts empty, so there is **no data migration** (no ETL, no validation report). Phase 2 is the schema, the security model, the access layer and the development seed.

## 1. What was built

| Area               | Delivered                                                                                                                                                                                                                                                                                                                                                           |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Design             | `docs/ERD.md`: conventions, roles, four Mermaid diagrams, and a role × table access matrix. Written before the migrations                                                                                                                                                                                                                                           |
| Schema             | 36 tables, 34 forward-only SQL migrations (`packages/db/migrations`): organizations, branches, users, staff, classes; students, guardians (with link history), health and identity (encrypted), enrollment, files; attendance, evaluations, behavior, curriculum, meetings, transport; invoices, payments, allocations, expenses, payroll; audit log, notifications |
| Tenancy            | `organization_id` on every table; **every foreign key is composite with it**, so a row cannot reference another organization's row                                                                                                                                                                                                                                  |
| Row-level security | Enabled **and forced** on all 36 tables (binds the owner too), 174 policies: a restrictive organization boundary plus per-role policies for super_admin, branch_manager, accountant, teacher, parent. One policy file per table (`0100`–`0127`)                                                                                                                     |
| Roles              | `app_owner` (migrations), `app_user` (runtime; no `BYPASSRLS`; no `UPDATE`/`DELETE` on append-only tables), `app_readonly` (reporting; never sees password hashes, storage keys, health or identity)                                                                                                                                                                |
| Money              | Append-only ledger (invoices, payments, allocations, expenses, payroll payouts): no grant **and** triggers that also stop the owner. Corrections are reversing entries; balances and overdue state are derived; amounts are `bigint` minor units                                                                                                                    |
| Time series        | `student_attendance`, `staff_attendance`, `audit_logs`, `notifications` are monthly range partitions (two years ahead + a default partition, maintenance function and `pnpm db:partitions`)                                                                                                                                                                         |
| Search             | Generated `name_normalized` (Arabic-aware), identical SQL and TypeScript implementations; phone E.164 normalisation                                                                                                                                                                                                                                                 |
| Encryption         | AES-256-GCM field cipher with authenticated context and versioned keys; `CHECK` constraints reject plaintext in those columns                                                                                                                                                                                                                                       |
| `@fk/db`           | `withTenant(db, context, fn)` (the only way to query; context set with `set_config` in one transaction, PgBouncer-safe), `loadTenantContext` (role, branches, classes, children resolved from the database), `findLoginCandidates`, provisioning, migration runner and CLI, typed Drizzle schema, seed                                                              |
| Lint               | `no-restricted-imports` bans raw `pg`/`postgres` outside `@fk/db`; new rule bans string-built SQL (`.query()` with interpolation or `+`, `sql.raw`); both tested                                                                                                                                                                                                    |
| Infra              | `migrate` one-shot image and compose service (API and worker wait for it); CI asserts the schema was applied and RLS is on for every table                                                                                                                                                                                                                          |

## 2. Results (Windows 11, Laragon PostgreSQL 18.2)

| Check                                                             | Result                                 |
| ----------------------------------------------------------------- | -------------------------------------- |
| `@fk/db` tests (against a freshly reset and migrated database)    | **188 passed** in 10 files             |
| `@fk/shared`                                                      | 16 passed                              |
| `@fk/api`, `@fk/worker`                                           | 17 and 5 passed                        |
| Legacy backend                                                    | 45 passed (unchanged)                  |
| Typecheck, lint, Prettier, `pnpm audit --prod --audit-level high` | clean (see §6 for the clean-clone run) |

**RLS test suite — the Phase 2 acceptance gate.** Every statement is raw SQL through `withTenant` with no application check in between, so a pass means the database itself refuses:

- **Organizations:** each admin sees only their own rows; cannot read, write or reference another organization (policy and composite foreign key each proven separately); with no context every table is empty; a malformed context is rejected.
- **Branches:** a manager cannot read, create, change or move another branch's students, classes or money.
- **Roles:** teacher (own classes only), parent (own children only, never the co-parent), accountant (billing data of their branch only), reporting role (read-only, no credentials).
- **Findings re-tested at the database:** C2 (a manager cannot touch admins, other managers or other branches' staff, cannot promote or "adopt" users, nobody changes their own role), H4 (an accountant cannot move or edit a payment; the owner cannot either), M1 (a teacher sees only guardian contacts of their own classes), M2 (sign-in identifiers unique per organization; ambiguous identifiers are surfaced), M5 (ending a guardian link ends the parent's access at once, history kept), N2 (transport routes accept only their own branch's children).
- **Ledger:** reversals, partial credit notes, over-allocation, refunds, payroll draft → finalized → payouts.
- **Structure guard rails** (they fail when someone adds a table that skips the model): RLS enabled and forced on every table, organization boundary on every table, no superuser/`BYPASSRLS` role, no `UPDATE`/`DELETE` grant on append-only tables, no float money columns, every foreign key composite, `SECURITY DEFINER` only for partition maintenance.

## 3. Things found while building (all fixed or documented)

- **Search indexes cannot be used under RLS** (ADR-025). PostgreSQL only pushes leakproof operators into index scans, and `LIKE`/`similarity()` are not leakproof (only a superuser can change that). The trigram indexes the prompt asked for would never be used, so they were not created. Measured: ~44 ms per search at 30,000 students in one organization (worst case: administrator, whole organization); the target is 10,000. Revisit in Phase 6 with the large seed.
- `INSERT … RETURNING` needs the new row to pass the caller's SELECT policy: write-only tables (audit log, notifications for someone else) must be inserted without it (ADR-030, documented in the runbook).
- A parent's own children could not be loaded at sign-in because the link policy depended on the very ids being resolved. Fixed with an "is my guardian" check; the same circularity caught in the teacher's class list.
- Money columns in the derived views came out as `numeric`; cast to `bigint` (caught by the structure test).
- Policy graphs must be acyclic: cross-table checks go through invoker-rights helper functions (ADR-023).

## 4. Decisions taken (defaults, all reversible)

ADR-021 … ADR-030 in `docs/DECISIONS.md`. The two questions deferred from Phase 0 are answered there:

1. **Attendance:** one row per child per day (ADR-024).
2. **Payments:** invoice + payment ledger, append-only; "edit a payment" becomes "reverse and re-enter"; "mark as paid" becomes "record a payment" (ADR-026). This is the biggest behavioural change for accountants.

## 5. Open risks and notes

- **Search at scale** relies on filtered scans (ADR-025); measured, acceptable for the target, to be re-measured in Phase 6.
- **Two siblings in different branches** sharing a guardian need a super admin to link them (ADR-030).
- **Partitions** are created two years ahead; a scheduled maintenance job is still to be added (Phase 6/7). `*_default` must stay empty.
- **Sign-in and sessions** (argon2id, refresh tokens, 2FA, one-time activation links) are Phase 3: the seed creates accounts **without passwords**.
- **File storage** (private bucket, signed URLs) is Phase 3; the `files` table, its policies and scan-status hook are ready.
- Policy semantics are tested per role, but the **application's permission keys** (`can()` layer) are Phase 3.
- The Compose migrate step and the CI schema assertions are verified in CI only (no Docker on this machine); the compiled migration CLI was run locally.

## 6. Verification on a clean clone

See the commit status and the GitHub Actions run for `phase-2-database`; the clean-clone result is recorded in the pull request / chat summary.

## 7. Next

Phase 3 (API on PostgreSQL and the security architecture): authentication and sessions, policy layer, validation, file storage, share links, audit writing, 2FA, and porting every API module. It needs no input from you except approval to start; two product questions will come up there and I will ask them in plain language when they do.
