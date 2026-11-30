# Phase 4 report — one web app: sign-in, staff screens, parent portal

Branch: `phase-4-web`. Status: **complete, waiting for your approval before Phase 5.**

## 1. What was built

One Next.js 16 app (`apps/web`) on the same origin as the API (`/api`), in
Arabic, right to left, built for phones first (bottom navigation and a "more"
sheet on phones, a sidebar on larger screens; tables turn into cards on small
screens). It follows the system light/dark setting.

**Sign-in** — `/login` (e-mail or phone + password), mandatory two-step setup
for super admins and branch managers (QR code or manual key, then 10 recovery
codes that must be saved), two-step code or recovery code at each sign-in,
`/activate` (one-time link → choose password, with live password rules),
`/forgot-password`, `/reset-password`, forced `/change-password`. The access
token is kept in memory only; the session is renewed silently from the
`httpOnly` cookie (closes **M3**, ADR-045).

**Staff screens (`/app`)**, each shown only to roles with the permission (the
API enforces it regardless):

| Screen              | What it does                                                                                                                                                                                                                                                                                 |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Home                | figures for the chosen branch: children, attendance today and the week (chart), money this month, outstanding fees, upcoming meetings                                                                                                                                                        |
| Students            | search (Arabic-aware), filters, registration form (child, guardians, health, fees, pickups, consent), the child's file: details and photo, guardians, health, fees and statement, attendance, evaluations (0–5 scoring), behavior, contract PDF, share links, parent account, status changes |
| Attendance          | one tap per child (present / late / absent), "the rest are present", notes; staff attendance for managers; monthly Excel sheet                                                                                                                                                               |
| Classes, Branches   | create, edit, capacity, teachers per class                                                                                                                                                                                                                                                   |
| Users               | create staff, permissions, branches, salary, send activation/reset links, reset two-step, deactivate                                                                                                                                                                                         |
| Finance             | summary, invoices and monthly generation, payments with receipts, reversals (never edits), expenses                                                                                                                                                                                          |
| Payroll             | monthly drafts, adjustments, finalization, payouts, reversals                                                                                                                                                                                                                                |
| Curriculum          | subjects, lessons, homework, PDF, video/quiz/meeting links, publishing                                                                                                                                                                                                                       |
| Meetings, Transport | meetings with links; buses, routes and children per route                                                                                                                                                                                                                                    |
| Reports             | students, attendance, finance (with ageing of what is owed), Excel exports (audited)                                                                                                                                                                                                         |
| Audit log           | who did what and when, filters                                                                                                                                                                                                                                                               |
| My account          | change password, own salary statements                                                                                                                                                                                                                                                       |

**Parent portal (`/portal`)** — the parent's own children only: attendance for
the last 30 days, evaluations, behavior notes, published lessons with homework
and files, upcoming meetings, people allowed to pick the child up, change
password. No fees (ADR-038). A parent who opens any staff address is sent back
to the portal; another family's child answers "not found".

## 2. Audit findings — what changed in this phase

| Finding                                 | Status    | Proof                                                                                                |
| --------------------------------------- | --------- | ---------------------------------------------------------------------------------------------------- |
| M3 refresh token readable by JavaScript | ✅ closed | token in memory only, refresh in `httpOnly` cookie (ADR-045); browser tests sign in and out per role |
| UX items (mobile, RTL, accessibility)   | ✅ closed | phone-layout browser tests (no sideways scrolling); Lighthouse 100 accessibility on public pages     |
| XSS hardening of the new app            | ✅ new    | per-request nonce CSP without `unsafe-inline`/`unsafe-eval` (ADR-046), checked by a browser test     |
| Website items                           | —         | **Phase 5**                                                                                          |

All Phase 3 findings stay closed (same API, same tests).

Fixes found while building the screens: starting two-step setup twice at the
same time (a phone double-tap) could show two different keys — now the same key
(test added); colours did not meet WCAG AA contrast — button text is now navy
on orange (6:1) and links/status text use darker shades; the validation library
tripped the CSP — now configured not to; signed-out pages logged a failed
request — the API now answers "no session" calmly (ADR-047).

## 3. Tests

| Suite                                                 |      Tests | What they cover                                                                                                                                                                                                                                                                                                                                           |
| ----------------------------------------------------- | ---------: | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@fk/api`                                             |        230 | every module as every role, findings checklist, authorization matrix (one test added this phase)                                                                                                                                                                                                                                                          |
| `@fk/db`                                              |        204 | row-level security, ledger rules, schema guard rails                                                                                                                                                                                                                                                                                                      |
| `@fk/shared` / `@fk/worker` / `@fk/files`             | 19 / 8 / 6 | password policy, permissions; queue jobs; file inspection                                                                                                                                                                                                                                                                                                 |
| legacy backend                                        |         45 | unchanged                                                                                                                                                                                                                                                                                                                                                 |
| **Browser (Playwright)**                              |         15 | admin: first sign-in with mandatory two-step setup and recovery codes, register a child, record a payment, search, sign out; teacher takes attendance and cannot open finance; accountant sees finance; parent sees only their child and no fees; wrong password; security headers and CSP; sign-in redirects and open-redirect guard; RTL; phone layouts |
| **Lighthouse** (sign-in, forgot password, activation) |          — | accessibility 100, best practices 100, performance 99 (CI fails below 95 or on any console error)                                                                                                                                                                                                                                                         |
| **Total**                                             |    **527** | all passing locally; CI runs the same, plus the browser job, on every push                                                                                                                                                                                                                                                                                |

Browser tests run against a production build on their own database
(`futurekid_e2e`) and ports, so they never touch demo data (ADR-048).

Also checked by hand in the browser: every screen with the seeded demo data,
creating and activating a parent account and using the portal, phone size,
dark mode.

## 4. Decisions taken (details in DECISIONS.md)

ADR-044 staff and parent screens in Arabic only (English comes with the public
website in Phase 5) · ADR-045 one app, token in memory · ADR-046 nonce CSP ·
ADR-047 "no session" is not an error · ADR-048 browser tests and Lighthouse on
a separate database.

## 5. What comes next / limits that remain

- **Phase 5** — the new public website (bilingual), CMS and enquiries (leads).
  The legacy apps (`website`, `dashboard`, `backend`, `shared`) are no longer
  needed by anything: I suggest deleting them at the start of Phase 5 (they stay
  in git history).
- Lighthouse audits the public entry pages; signed-in screens are covered by
  the browser tests, not scored by Lighthouse.
- One-time links (activation, password reset, parent accounts) are still not
  sent by SMS/e-mail/WhatsApp: locally they appear in the API log, in
  production an operator or staff member passes them on. Choosing the delivery
  channel is a decision for you before going live.
- There is no light/dark switch button; the app follows the phone or computer
  setting.

## 6. How to check it yourself

```bash
pnpm dev                                  # then open http://localhost:3000
pnpm test
pnpm --filter @fk/api e2e:prepare && pnpm --filter @fk/web e2e
```

Demo sign-in on this machine: see `apps/api/.data/demo-accounts.txt` (local
only, not in git) and [runbooks/local-development.md](runbooks/local-development.md).
