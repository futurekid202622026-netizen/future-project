# Phase 0 Report — Audit confirmation and emergency fixes

Branch: `phase-0-hotfixes` (from `main` @ `343c56d`). Date: 28 Sep 2026.

## 1. What changed

**Backend (`backend/`)**

- `config/env.ts` — no fallback secrets; explicit `APP_ENV` (missing ⇒ production); boot fails on missing/short/placeholder/reused secrets; new `SHARE_LINK_SECRET`; production also requires `CORS_ORIGIN`, `PUBLIC_BASE_URL`. (C1)
- `lib/bootstrap.ts`, `auth/auth.service.ts` — no default super admin outside local; local admin only from explicit env; `createSuperAdmin()` + `npm run create-super-admin` CLI with one-time password and forced change. (C1)
- `seed/demoSeed.ts` — demo accounts get a random password (local only); `seed/writeDemoAccountsPdf.ts` deleted; the credentials PDF deleted from the working copy. (C1)
- `auth/auth.tokens.ts`, `auth/auth.service.ts` — refresh tokens hashed with SHA-256, random `jti`, reuse revokes the session; uniform login failures with dummy hash; ambiguous phone logins refused. (C4, M2)
- `auth/auth.middleware.ts`, `users/user.model.ts`, `users/user.types.ts` — `mustChangePassword` enforced server-side; `HttpError` carries an optional `code`.
- `users/user.service.ts` — branch managers can only manage teachers/accountants of their own branch and cannot change anyone's branch (incl. `branchId: null`); self-updates cannot change the password; malformed ids ⇒ 400. (C2, M4, F2)
- `uploads/upload.routes.ts`, `app.ts` — authenticated file serving, magic-byte validation, 128-bit names, strict serving headers, staff-only upload, `UPLOADS_DIR` option; CORS exact allow-list. (C3, H3)
- `payments/payment.service.ts` — explicit create/update allow-lists, `branchId`/`studentId` rejected on update, and PATCH no longer resets omitted fields. (H4 + new N1 for payments)
- `reports/report.service.ts`, `reports/report.routes.ts` — teachers limited to their own classes; export routes registered before `/students/:id`. (M1, F1)
- `lib/shareLinks.ts`, `students/student.controller.ts` — share links: dedicated secret, 7-day expiry, invalid for withdrawn students, base URL from config only. (H2)
- `middleware/errorHandler.ts` — generic 5xx messages with a correlation id; Mongo cast errors ⇒ `400 Invalid id`. (M6, F2)
- Tests: `vitest.config.ts`, `test/helpers.ts`, `test/security.regression.test.ts`, `test/config.test.ts`, `test/bootstrap.test.ts`; `npm test` script.

**Dashboard (`dashboard/`)**

- `lib/api.ts` — `authorizedFetch` (bearer + one refresh retry) for binary downloads; report/attendance/contract downloads use it; object URLs no longer revoked before the download starts.
- `hooks/useMediaUrl.ts`, `components/ui/secure-img.tsx`, `components/ui/secure-media-link.tsx` — private files shown via authenticated fetch; 8 pages/components switched over.
- `pages/ChangePasswordPage.tsx`, `App.tsx`, `layouts/AppShell.tsx` — forced change-password screen for one-time passwords; staff "change password" link (desktop and mobile).
- `pages/LoginPage.tsx` — no account hint.

**Docs / repo**: `README.md` and `backend/.env.example` cleaned of credentials and of the `0.0.0.0/0` advice; `docs/MIGRATION_PLAN.md`, `docs/SECRET_ROTATION.md`, `docs/DECISIONS.md`, this report.

## 2. Audit findings — confirmation against the code

"Line refs" are in the **original** code (`343c56d`). ✅ fixed in Phase 0 · ⏭ scheduled later.

| ID                                                                                | Confirmed?                                                                                                                                                                                                                                                                       | Line refs (corrections in bold)                                                                                        | Status                                              |
| --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| C1 fallback secrets / dev mode / seed admin / demo creds                          | Yes. Also: the default admin was created on **any** empty DB including production (`bootstrap.ts:29` ran the seed outside the `isDev` check).                                                                                                                                    | env.ts:19-31; auth.service.ts:111-112; README.md:127-128; LoginPage.tsx:92; `.env.example`; demoSeed.ts:14,249,259,271 | ✅                                                  |
| C2 branch-manager takeover                                                        | Yes, two paths: `branchId: null` bypass, **and** no check of the target's role — a manager could reset another branch manager's password in the same branch.                                                                                                                     | user.service.ts:174-184                                                                                                | ✅                                                  |
| C3 public uploads / guessable names / MIME trust / stored XSS                     | Yes.                                                                                                                                                                                                                                                                             | upload.routes.ts:21-50; app.ts:103-112                                                                                 | ✅ (per-file authorization ⏭ Phase 3, see ADR-004)  |
| C4 bcrypt 72-byte refresh-token hashing                                           | Yes; reproduced (old token accepted after re-login).                                                                                                                                                                                                                             | auth.tokens.ts:36-46                                                                                                   | ✅                                                  |
| H1 `xlsx@0.18.5`                                                                  | Yes (installed 0.18.5).                                                                                                                                                                                                                                                          | attendance.excel.ts:290; also report.controller.ts:4 (export only)                                                     | ✅ (addendum, ADR-013)                              |
| H2 share links                                                                    | Yes.                                                                                                                                                                                                                                                                             | shareLinks.ts:7-48                                                                                                     | ✅ (per-link revocation ⏭ Phase 3)                  |
| H3 CORS `*.vercel.app` + credentials                                              | Yes. Practical impact today is limited because auth uses bearer tokens, not cookies.                                                                                                                                                                                             | app.ts:41-49, 84-95                                                                                                    | ✅                                                  |
| H4 mass assignment on payments                                                    | Yes (accountant/manager could move a payment to any branch).                                                                                                                                                                                                                     | payment.service.ts:183                                                                                                 | ✅                                                  |
| H5 rate limiting / Atlas open                                                     | Yes (in-memory, IP-keyed; README told users to open `0.0.0.0/0`).                                                                                                                                                                                                                | rateLimit.ts; README.md:62                                                                                             | ⏭ Phase 6 / your action (SECRET_ROTATION §3)        |
| M1 teacher reads other classes                                                    | Yes for the **students** report. **Correction:** location is report.service.ts:**55-60**, not :523 (file has 142 lines). The attendance report was not exploitable (its `$or` intersected with the teacher's classes) but is now also rejected explicitly.                       | report.service.ts:55-60                                                                                                | ✅                                                  |
| M2 account enumeration                                                            | Yes (403 vs 401, no hash for unknown user, arbitrary account on shared phone).                                                                                                                                                                                                   | auth.service.ts:24-39; user.model.ts:49                                                                                | ✅                                                  |
| M3 refresh token in localStorage                                                  | Yes.                                                                                                                                                                                                                                                                             | token-storage.ts                                                                                                       | ⏭ Phase 4                                           |
| M4 own password without current password                                          | Yes.                                                                                                                                                                                                                                                                             | user.service.ts:186-190                                                                                                | ✅                                                  |
| M5 guardian phone change / temp password in response                              | Yes. **Correction:** student.parentAccount.ts has 170 lines; temp password returned at :**135-160**; linking by `linkedStudentIds` at :**91-98** keeps the old parent linked.                                                                                                    | student.parentAccount.ts                                                                                               | ⏭ Phase 3                                           |
| M6 raw DB errors to client                                                        | Partly: 5xx were generic, but **503/bootstrap messages included the raw DB error** and cast errors became 500.                                                                                                                                                                   | errorHandler.ts:27-31; bootstrap.ts:43-44                                                                              | ✅                                                  |
| M7 audit gaps                                                                     | Yes.                                                                                                                                                                                                                                                                             | lib/audit.ts                                                                                                           | ⏭ Phase 3                                           |
| F1 PDF/Excel export buttons                                                       | Yes. **Root cause:** `/students/:id` was registered before `/:kind/export.xlsx`, so `/students/export.xlsx` was treated as student id `export.xlsx` → 400; attendance/financial exports worked.                                                                                  | report.routes.ts:29-48                                                                                                 | ✅                                                  |
| F2 invalid ids                                                                    | Yes: `/users/:id` → 500 (no id check); students already returned 400.                                                                                                                                                                                                            | user.service.ts:110-112                                                                                                | ✅ (uniform UUID 400 in the new platform ⏭ Phase 3) |
| F3 uploads lost on Vercel                                                         | Yes.                                                                                                                                                                                                                                                                             | upload.routes.ts:13-19                                                                                                 | ⏭ Phase 3                                           |
| Load: bcryptjs / N+1 / unbounded reports                                          | Causes confirmed in code: `bcryptjs` cost 12; N+1 at student.service.ts:471 (2 queries/student) and also payment.service.ts:148, expense and transport lists; reports return all rows (report.service.ts:61, 97, 118-120). The 500-user numbers themselves were not re-measured. | —                                                                                                                      | ⏭ Phase 6                                           |
| UX: list-first, mobile nav strip, empty chart state, login hint                   | Confirmed (StudentsPage opens with the form; AppShell.tsx nav `overflow-x-auto`). Login hint removed now.                                                                                                                                                                        | —                                                                                                                      | Login hint ✅; rest ⏭ Phase 4                       |
| Website: "Coming soon" pages, fake newsletter, no portal link, hard-coded content | Confirmed. **Correction:** 10 placeholder routes (8 pages + `programs/:slug`, `blog/:slug`). Newsletter.tsx:15-22 only sets local state.                                                                                                                                         | AppRoutes.tsx:25-40                                                                                                    | ⏭ Phase 5                                           |
| `config/nodeDns.ts` global DNS override                                           | Exists; only activates when Node sees loopback-only resolvers (Windows dev).                                                                                                                                                                                                     | nodeDns.ts:17-27                                                                                                       | ⏭ Phase 3 (remove or justify)                       |

**New findings during Phase 0**

- **N1** — `schema.partial()` on schemas with `.default()` makes a PATCH that omits a field reset it to the default (e.g. editing a payment's amount silently changed its method to `cash` and cleared its note). Fixed for payments; still present in branches, transport, meetings, LMS textbooks, expenses (⏭ Phase 3).
- **N2** — Transport routes accept `studentIds` from other branches (⏭ Phase 2/3).
- **N3** — After a password change, existing access tokens stay valid until they expire (≤ 15 min) (⏭ Phase 3 session model).

## 3. MongoDB inventory

16 collections — full field/index inventory and the Postgres mapping are in [`MIGRATION_PLAN.md`](MIGRATION_PLAN.md). The inventory is derived from the Mongoose models; a read-only scan of the production data (counts, unknown fields, duplicates, orphan references) is the first step of Phase 2 and needs a read-only connection string from you.

## 4. Test results

Command: `npm test --workspace=@future-kid/backend` (Vitest 3.2.7, in-memory MongoDB 8.2.6).

- **Fixed code: 3 files, 34 tests, 34 passed.**
- **Proof the tests reproduce the exploits:** the same test files run against the original `src/` (`git archive 343c56d`): **29 failed / 5 passed.** The 5 that pass on the old code are expected:
  - 3 are guards that were already true in the old code (cross-branch user edits were blocked; a teacher can read their own class; a valid configuration is accepted);
  - H2 base-URL test: the old code honoured `PUBLIC_BASE_URL` when set; the exploit needs it unset, which is now a boot error (covered by `config.test.ts`);
  - C3 legacy-file test: the old code ignores `UPLOADS_DIR`, so it could not see the planted file (environmental).
- Type checks: backend `tsc --noEmit` ✅; dashboard `tsc -p tsconfig.app.json` ✅; dashboard `vite build` ✅ (existing warning: main chunk > 500 kB).
- Not run: the website (unchanged), manual browser testing of the dashboard against a running API (no local MongoDB data set up with the new secrets yet), load tests (Phase 6).

## 5. Deploying Phase 0 — required steps

1. Complete `docs/SECRET_ROTATION.md` §1–§3 (**§1 is urgent** — check production for `admin@futurekid.local` / `Admin123!`).
2. Set `APP_ENV=production`, `SHARE_LINK_SECRET`, `PUBLIC_BASE_URL`, exact `CORS_ORIGIN` on the API project, then deploy API and dashboard together (the dashboard must be the new build, or images/files will not load because `/uploads` now needs auth).
3. Expect: all users signed out once; old contract share links invalid.

## 6. Open risks

- **Any signed-in user can read any upload whose name they know** (parents included). Mitigated by 128-bit names for new files; legacy names have ~41 bits. Closed in Phase 3.
- Uploads on Vercel are still ephemeral (F3).
- Production data was not inspected; the migration mapping may need adjustment after the inventory scan.
- No Docker on this machine — affects how the Phase 1 acceptance gate is demonstrated (ADR-012, needs your decision).

## 7. Addendum (after your decisions)

- H1 fixed now: `xlsx` replaced by `exceljs` with zip-bomb, row-limit, prototype-pollution and formula-injection protections; CSV import kept; legacy `.xls` no longer accepted (ADR-013). Non-breaking `npm audit fix` applied (multer high, qs, body-parser, express, morgan); backend production dependencies: 0 known vulnerabilities.
- Tests: 4 files, **42 passed** (8 new in `test/excel.test.ts`).
- Migration questions (§5 of the plan) deferred to Phase 2, as you asked.
- Docker: not available; local-server plan proposed (ADR-014).

## 8. Decisions requested before Phase 1 (original list)

1. Docker Desktop on this machine, or CI-only verification of the Compose stack (ADR-012).
2. Confirm the two proposals in `MIGRATION_PLAN.md` §5 (attendance uniqueness, invoice/payment split) — can also wait until Phase 2.
3. Whether to pull H1 (`xlsx` → `exceljs`) forward into the current code.
