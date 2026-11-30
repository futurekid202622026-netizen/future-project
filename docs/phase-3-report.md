# Phase 3 report — API on PostgreSQL and the security architecture

Branch: `phase-3-api`. Status: **complete, waiting for your approval before Phase 4.**

## 1. What was built

**Sign-in and sessions** (`apps/api/src/auth`, `/api/auth/*`) — argon2id
passwords with a context-aware policy; accounts activated by one-time links
(no staff-chosen or temporary passwords); sign-in by e-mail or phone; 10-minute
access tokens re-checked against the database on every request; rotating
refresh tokens in an `httpOnly` `SameSite=Strict` cookie with theft detection;
mandatory TOTP two-factor for super admins and branch managers, with recovery
codes; password change/reset ends every session; Redis-backed brute-force
limits shared by all API instances, failing closed; CSRF defence; an operator
CLI to create the organization and its first super admin
(ADR-032 … ADR-035, ADR-041; runbook [accounts.md](runbooks/accounts.md)).

**Every module of the legacy system, rebuilt on PostgreSQL** (`apps/api/src/modules`,
about 146 endpoints): users and permissions, branches, classes, students
(application form, guardians, encrypted health notes and identity numbers,
enrollment, pickups, parent accounts), attendance (children and staff, monthly
summaries), evaluations, behavior notes, curriculum, meetings, transport,
finance (invoices, monthly tuition generation, payments with allocation,
credit notes, reversals, expenses, summaries, statements), payroll (drafts,
adjustments, finalization, instalment payouts, reversals), files, enrollment
contract PDF in Arabic, share links, dashboard figures, teacher directory,
reports with Excel exports, the audit log viewer, and the parent portal.

Every request body and query is validated with strict Zod schemas from
`@fk/shared` (unknown fields are refused — no mass assignment), every database
access goes through `withTenant` (row-level security), database errors are
mapped to clean 400/409/422 answers, malformed ids are a uniform 400, lists use
keyset pagination with opaque cursors, and every sensitive action writes an
audit entry in the same transaction as the change.

**Files** (`packages/files`, worker queue `files`) — private object storage,
type detection from the bytes, image re-encoding, PDF checks, optional ClamAV,
60-second signed download links issued only after an authorization check
(ADR-031; runbook [files.md](runbooks/files.md)).

**Operations** — Docker Compose now carries the signing and encryption keys and
an S3 stand-in; the API image ships the Arabic fonts; request logs mask tokens
in URLs; CI smoke-tests sign-in wiring and the new queue prefix.

## 2. Audit findings — status on the new platform

Each line is proven by `apps/api/test/findings.test.ts` (one block per finding)
and by the module suites named.

| Finding                                    | Status    | Proof (tests)                                                                                                           |
| ------------------------------------------ | --------- | ----------------------------------------------------------------------------------------------------------------------- |
| C1 fallback secrets / default accounts     | ✅ closed | findings C1; `config.test.ts`; no demo users exist; first admin only via CLI + activation link                          |
| C2 branch-manager takeover                 | ✅ closed | findings C2; `users.test.ts` "who sees and changes whom"; database policies (`packages/db`)                             |
| C3 uploads (public, guessable, MIME, XSS)  | ✅ closed | findings C3; `files.test.ts` (type from bytes, re-encoding, active-PDF rejection, signed links, per-file authorization) |
| C4 refresh-token hashing                   | ✅ closed | findings C4; `auth.test.ts` rotation and reuse                                                                          |
| H1 xlsx                                    | ✅ closed | findings H1 (no SheetJS in any package); ExcelJS exports                                                                |
| H2 share links                             | ✅ closed | findings H2; `contracts.test.ts` (hashed, expiring, revocable, auto-revoked on withdrawal, audited, rate limited)       |
| H3 CORS                                    | ✅ closed | findings H3 (no CORS headers, foreign origins refused)                                                                  |
| H4 mass assignment on payments             | ✅ closed | findings H4; `finance.test.ts` (no edit/delete, reversals only)                                                         |
| H5 rate limiting                           | ✅ closed | findings H5 (lockout shared across two API instances); `auth.test.ts`                                                   |
| M1 teacher reads other classes             | ✅ closed | findings M1; `students.test.ts`, `care.test.ts`, matrix                                                                 |
| M2 account enumeration                     | ✅ closed | findings M2 (same answer for wrong password / unknown account / reset requests; ambiguous identifiers refused)          |
| M3 refresh token readable by JavaScript    | ✅ API    | findings M3. The web app moves to the cookie in **Phase 4**.                                                            |
| M4 own password without the current one    | ✅ closed | findings M4; `auth.test.ts` change password                                                                             |
| M5 guardian phone / temporary password     | ✅ closed | findings M5; `portal.test.ts` (link ended → access gone at once); `students.test.ts`                                    |
| M6 raw database errors                     | ✅ closed | findings M6; `app.test.ts`; every module's duplicate/invalid checks                                                     |
| M7 incomplete audit log                    | ✅ closed | findings M7; audit assertions in every module suite                                                                     |
| F1 exports                                 | ✅ closed | findings F1; `insights.test.ts`                                                                                         |
| F2 invalid ids                             | ✅ closed | findings F2 (13 resource types)                                                                                         |
| F3 uploads lost on serverless disk         | ✅ closed | findings F3 (production refuses local disk); `files.test.ts`                                                            |
| N1 partial update resets fields            | ✅ closed | findings N1 (explicit DTOs, field-by-field updates)                                                                     |
| N2 transport route across branches         | ✅ closed | findings N2; `operations.test.ts`                                                                                       |
| N3 old tokens valid after password change  | ✅ closed | findings N3; `auth.test.ts`                                                                                             |
| Logs leaking secrets (found in this phase) | ✅ closed | findings "Logs never contain…" (cookies, tokens, passwords, URL-borne link secrets)                                     |
| Load: hashing cost, N+1, unbounded reports | partly    | No N+1 (one query per list), reports capped. Measurement under load is **Phase 6**.                                     |
| UX items, website items                    | —         | **Phases 4 and 5**.                                                                                                     |
| `nodeDns.ts` DNS override                  | ✅ gone   | It belongs to the abandoned legacy backend; the new platform has nothing like it.                                       |

## 3. Tests

| Package        |   Tests | What they cover                                                                                     |
| -------------- | ------: | --------------------------------------------------------------------------------------------------- |
| `@fk/api`      |     229 | every module as every role; findings checklist; authorization matrix; sign-in flows; files; exports |
| `@fk/db`       |     204 | row-level security, ledger rules, schema guard rails (Phase 2, plus the new auth tables)            |
| `@fk/shared`   |      19 | password policy, permission resolution, Arabic normalisation                                        |
| `@fk/worker`   |       8 | queue jobs end to end, including file inspection and the cross-organization guard                   |
| `@fk/files`    |       6 | type detection, inspection, private storage paths                                                   |
| legacy backend |      45 | unchanged (kept green until it is deleted)                                                          |
| **Total**      | **511** | all passing locally (PostgreSQL 18 + Redis); CI runs the same on PostgreSQL 18 + Redis 8.6          |

The **authorization matrix** (`apps/api/test/matrix.test.ts`) writes out by hand,
for 25 read/write probes on 15 resources, what each of 8 callers must get
(super admin, manager of the branch, manager of another branch, the class
teacher, another teacher, accountant, parent, admin of another organization):
allowed, refused (403) or invisible (404). It also checks that every refusal is
exactly what the shared policy table says.

Also checked by hand: the production bundle boots and answers health and
sign-in; the first-installation flow (CLI → activation link → password policy →
sign-in → mandatory two-factor setup) works on a live server.

## 4. Decisions taken (details in DECISIONS.md)

ADR-031 private files · ADR-032 passwords and activation links · ADR-033
sessions · ADR-034 two-factor for admins and managers · ADR-035 Redis limits
fail closed · ADR-036 403 vs 404 · ADR-037 money is never edited · ADR-038
**parents do not see fees** · ADR-039 share links · ADR-040 exports · ADR-041
CSRF / no CORS · ADR-042 worker context · ADR-043 Phase 3 scope.

Two of these are product choices you may want to change later — both are small
to reverse:

1. **Parents do not see fees or payments** in the portal (ADR-038).
2. **Two-factor is mandatory for branch managers**, not only the super admin
   (ADR-034). It needs an authenticator app on their phone.

## 5. What comes next / limits that remain

- **Phase 4** builds the new staff and parent screens on this API (including
  the activation, two-factor and "forgot password" pages), adopts the cookie
  session in the browser (M3), and adds end-to-end browser tests.
- **Phase 6** measures the API under load (argon2 cost, reports, exports) and
  moves large exports to the worker.
- Notifications are a contract only: one-time links are logged locally and not
  yet delivered by e-mail/WhatsApp in production (the delivery channel comes
  with the notification work; until then links are issued from the CLI or
  read by an operator).
- Production needs a real private bucket and, ideally, a ClamAV container
  (runbook [files.md](runbooks/files.md)).

## 6. How to check it yourself

```bash
pnpm setup:local
pnpm db:migrate
pnpm test
```
