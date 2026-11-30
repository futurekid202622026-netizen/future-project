# Local development (Windows + Laragon, no Docker)

<!-- WEEKLY-0171 -->

## Current local preview —0171,2 November2026

Selected verified clone: `futurekid_platform_20261102_0c_20261102121509`. Source0170 `futurekid_platform_20261102_0c_20261102073817` retained unchanged; baseline restore `futurekid_restore_20261102_0c_20261102121509` verified. 95 baseline relations/1776 rows preserved, excluding only six new timetable_sessions metadata columns from shape comparison; all preferences retained. Credentials/MFA/settings unchanged. Web3000/API4000/worker4100 ready with explicit organization scope. Weekly patterns: /app/timetable/plans; calendars: /app/timetable and /portal/timetable. Use --weekly-timetable for the0170→0171 rehearsal/selector. Run DB/API/worker/E2E preparation and restores sequentially. [Verification](../weekly-timetable-verification.json). No transfer packaging.

ما يلي سجل تاريخي؛ النسخة الحالية0171.

## Current local preview —0170,2 November2026

Selected verified clone: `futurekid_platform_20261102_0c_20261102073817`. Source0169 `futurekid_platform_20261101_0c_20261101092031` retained unchanged; baseline restore `futurekid_restore_20261102_0c_20261102073817` verified. 93 baseline relations/1776rows preserved, excluding only the new timetable preference from shape comparison. Existing passwords/MFA/settings retained. Web3000/API4000/worker4100 ready, explicit notification organization scope. Redis uses its existing loopback-only configuration. Timetable routes: /app/timetable and /portal/timetable. Test resets/E2E preparation/restores run sequentially. [Verification](../timetable-sessions-verification.json). No transfer packaging.

ما يلي سجل تاريخي؛ النسخة الحالية0170.

## Current local preview —0169,1 November2026

Selected verified clone: `futurekid_platform_20261101_0c_20261101092031`. Previous0168 source `futurekid_platform_20261101_0c_20261101070654` retained unchanged; baseline restore `futurekid_restore_20261101_0c_20261101092031` verified. 92 baseline relations/1776rows preserved, excluding only the added announcements preference from shape comparison. Credentials/MFA, schedules and existing writes retained. Web3000/API4000/worker4100 ready; Redis/PostgreSQL retained. Announcements: /app/announcements. Run next DB test resets, E2E preparation and restores sequentially. No transfer packaging. [Verification](../notification-announcements-verification.json).

ما يلي سجل تاريخي؛ النسخة الحالية0169.

## Registration notifications —1 November2026

Selected0168 on futurekid_platform_20261101_0c_20261101070654. Exact --notification-registrations rehearsal/selector supports0167→0168; unchanged source futurekid_platform_20261101_0c_20261101054937, restored baseline futurekid_restore_20261101_0c_20261101070654;92relations/1776rows match. Compare previous preference fields excluding registrations only; typed schema/default tests validate the new column. Profiles/credentials/MFA/worker scopes/reminder schedules remain preserved; four readiness endpoints200, runtime on target only, migrations through0168 frozen. DB/API/worker/E2E preparation and restore jobs run sequentially to respect local PostgreSQL shared-lock limits. [Implementation](../notification-registrations-implementation.md), [verification](../notification-registrations-verification.json). No transfer package; earlier selections below are history.

## Meeting notifications —1 November2026

Selected0167 on futurekid_platform_20261101_0c_20261101054937. Exact --notification-meetings rehearsal/selector supports0166→0167 only; source futurekid_platform_20261031_0c_20261030223642 remains unchanged, full baseline restored to futurekid_restore_20261101_0c_20261101054937;92relations/1776rows match. Compare previous preference fields excluding new meetings column; typed schema/default tests validate that addition. Existing saved profiles/passwords/MFA/worker scopes/reminder settings are preserved. Four readiness endpoints200, runtime only on target; migrations through0167 frozen. [Implementation](../notification-meetings-implementation.md), [verification](../notification-meetings-verification.json). No outbound channel or transfer package. Historical selections follow.

## Payment notifications and guardian receipts —31 October2026

Selected0166 on futurekid_platform_20261031_0c_20261030223642. Exact rehearsal/selection mode --notification-payments supports0165→0166 only. Source futurekid_platform_20261030_0c_20261030214846 remains unchanged, restored baseline futurekid_restore_20261031_0c_20261030223642;92relations/1776rows match. Original profiles, credentials/MFA, explicit worker organization and existing reminder settings are preserved. Four readiness endpoints200; runtime connects to the target only. Migrations through0166 are frozen after the accepted fresh rehearsal. Test databases remain separate. [Implementation](../notification-payment-receipts-implementation.md) and [verification](../notification-payment-receipts-verification.json). No outbound channels or transfer package. Historical selections follow.

## Notification centre —31 October2026 (started30October)

Selected0165 on futurekid_platform_20261030_0c_20261030214846. The exact --notification-center rehearsal/selector upgrades only0164→0165. Source futurekid_platform_20261030_0c_20261030200739 remains unchanged and the full baseline is restored in futurekid_restore_20261030_0c_20261030214846;87relations/1775rows match. All new notification tables began empty, with no automatic recipient or historical alerts. Private profiles retain passwords/MFA and configure the worker's explicit notification organization. Four readiness endpoints200 and two app_user connections on the target, none on the source.0165 and prior migrations are frozen.

Acceptance: full DB546, shared140, worker20; targeted API65 across6files; web Node25; browser8unique (6real API,2explicit HTTP fixtures); typecheck/lint8each and build4 in.next-verify. Six screenshots reviewed. [Implementation](../notification-center-implementation.md), [verification](../notification-center-verification.json), and [operations](notifications.md). Account delivery unchanged; no business outbound channels or transfer package. Historical selections below are retained as history.

## Scoped learner registry —30 October2026

Accepted and selected0164 on futurekid_platform_20261030_0c_20261030200739. Rehearsal preserved 87 baseline relations/1775 rows and restored the complete0163 source. DB527, shared136, full API599, web Node25 and browser47 all passed; browser6 real API/41 explicit HTTP fixtures. Typecheck/lint8 each, build4. Four readiness endpoints200; original source and private profile backups retained. See [implementation](../learner-registry-scopes-implementation.md) and [verification](../learner-registry-scopes-verification.json). Use --learner-registry-scopes for the exact0163→0164 rehearsal/selector.0164 and prior migrations are frozen. Credentials/MFA unchanged, transfer packaging permanently cancelled by the user. Historical notes below describe prior selections.

متابعة واجهة لاحقة30 أكتوبر2026: بطلب المستخدم، اختفى قسم الأدوار المخصصة كله عندما تكون القائمة فارغة دون تصفية؛ العنوان والشرح والمربع الفارغ والبحث. يظهر بعد إنشاء دور، وتبقى التصفية الفارغة ومسحها وحالات التحميل والخطأ وإعادة المحاولة. نجحت3/3 حالات متصفحHTTP مستهدفة مع تسجيل دخول حقيقي، وlint والتنسيق وبناء الويب الخاص بالمتصفح، وراجعت صورة النتيجة. الحالات الثلاث معادة من القبول السابق وليست إضافة إلى44. نفذ /root التعديل والاختبار والتوثيق؛ راجع /root/roles_edit_and_search الشرط واستمرار معالجة الأخطاء قراءة فقط. [التحقق](../roles-empty-section-verification.json).

This machine runs the platform natively. Docker is only needed to run the
production-style stack (`docker compose up`); CI does that on every push.

## Roles, work places and compact classes —30 October2026

UI-only update on selected0163: authoritative role-permission viewing; fresh custom-role edit through existing impact/revision review; separate custom-role templates derived from valid subsets of three staff defaults, with no automatic member transfer; custom-only search hidden when unused. Nursery work places use single-place operations and explicit first setup with all legacy bindings and blank dates. Full-list preservation and exact-original conflict handling retain other branches. Classes have a branch filter synchronized with the header and smaller filters/cards, retaining occupancy privacy and44px controls.

Validation: web Node25/25 (8new),44 unique browser cases across two final runs:43 passed broadly, then the remaining real journey passed1/1 on fresh fixtures after a test-only heading selector correction. Six cases use real API;38 use explicit HTTP business fixtures with genuine sign-in and do not establish server authorization. Typecheck/lint8/8 each, build4/4 in .next-verify after removing only that verified generated cache following a Turbopack worker failure. Six screenshots reviewed. Eighteen retained backend hashes match accepted0163; DB/API suites were not rerun. See [implementation](../roles-classes-work-places-implementation.md) and [verification](../roles-classes-work-places-verification.json).

After the machine restart, PostgreSQL completed recovery without reset/reinitialization. Redis and preview services were restarted hidden using existing profiles, with four readiness endpointsHTTP200 and two runtime connections on the same0163 database. Process/evidence records: .data/qa/roles-classes-work-places-20261030/. Existing Windows standalone long-link and Redis5 warnings remain. No credentials/MFA, schema, profile-selection, ZIP or deployment changes. Catalog-refresh draft loss and inactive retained-resource revalidation limitations remain documented.

## Supervision usability update —29 October2026

The supervision page now uses one responsibility per operation, date filters, optional details, a plain preview, settings navigation and preserved history. Stop/cancel/archive creates a new existing snapshot containing all unaffected responsibilities. Conflict reload applies the same single intent to the complete fresh list, including hidden branches, and refuses changed targets. No database/API/shared or profile/migration changes; selected0163 remains in use.

Validation: full web Node tests17/17 (8new), real browser7/7 (2supervision+5roles) on isolated futurekid_e2e, typecheck/lint8/8 each and build4/4. Three320px screenshots reviewed;390px journey also exercised. Four local readiness endpoints returned200 with two runtime connections on the same0163 database. Backend hashes are checked against accepted0163. DB/API suites were not rerun; the browser exercised their existing real guards. See [implementation](../supervision-simplification-implementation.md) and [verification](../supervision-simplification-verification.json).

History snapshots remain immutable; permission links do not grant permissions. Visits/evaluations/publication remain future work. Existing resource-active revalidation and background-query draft-loss limitations are documented in implementation. No credentials/MFA changes, ZIP, commit, push or deployment. The next suggested usability pass is services/policies/registration.

## Selected preview — 29 October 2026

First group assignment migration0163 is **accepted locally and selected** on `futurekid_platform_20261028_0d_20261029162302`. Full DB passed510/510 in39 files and shared132/132 in29 files. Targeted API passed129/129 in14 files; focused12 cases are included, and the full API suite was not run. Real browser passed9/9 in three independently prepared E2E runs: first assignment1, monthly1, previous journeys7. Typecheck and lint each passed8/8; build4/4 using `.next-verify`. Three320px screenshots were reviewed. See [verification](../service-group-assignments-verification.json).

The `--service-group-assignments` rehearsal/selector supports only0162→0163. It cloned source `futurekid_platform_20261026_0d_20261026145837`, preserved all previous columns and rows across86 relations and1,746 rows, and fully restored the0162 baseline to `futurekid_restore_20261028_0d_20261029162302`. Source and target were rechecked unchanged with zero runtime connections before selection. Evidence is `.data/qa/service-group-assignments-20261028/`; the folder date is implementation start, while acceptance and runtime selection occurred29October. Private snapshots and profiles must remain private.

Saved `.data/local-preview/run.mjs` profiles select0163. Readiness passed29October16:25:18UTC: login and proxied API on3000, direct API4000, worker4100 allHTTP200; two app_user connections on the target and zero on the source. The source, restored baseline and previous profiles are retained. Migration0163 and prior migrations are frozen; protect subsequent writes before rollback or use a forward correction. Test suites use only futurekid_test (DB/API sequentially) and futurekid_e2e (separate browser database).

The feature permits saved staff_assignment rules to confirm a billed registration awaiting distribution without occupying a source group seat. First assignment checks current compatible group capacity and original required-invoice net cash, without repricing or another invoice. Exact retry creates one assignment/audit; direct confirmations and assignments share seat locks. Monthly renewals use actual assigned-group activity with immutable saved prices. Cancellation, transfer, suspension, release, family self-service and full0D/phase0 closure remain pending. See [implementation](../service-group-assignments-implementation.md).

PostgreSQL and Redis were restarted after interrupted sessions; no user database was reset. Approval review initially could not run E2E preparation because of a usage limit; the user requested retry and subsequent normal approvals succeeded. Existing Redis5 versus minimum6.2 and Windows standalone long-link warnings remain. Credentials/MFA are unchanged; no ZIP, commit, push or deployment.

## Historical preview — 0162, 28 October 2026

Monthly billing migration 0162 is **accepted locally and selected** on `futurekid_platform_20261026_0d_20261026145837`. The complete DB suite passed 496/496 in 38 files and shared passed 130/130 in 28 files. Targeted API passed 117/117 in 13 files; the focused 13 cases are included, and the full API suite was not run. Real browser checks passed 8/8: one monthly journey and seven regression journeys, run separately with fresh E2E database setup. Typecheck and lint each passed 8/8; build passed 4/4. See [verification](../service-monthly-billing-verification.json) for evidence and hashes.

The 26 October rehearsal cloned the selected 0161 source `futurekid_platform_20261026_0d_20261026064842` into the new 0162 target and restored `futurekid_restore_20261026_0d_20261026145837`. All previous columns matched across 84 relations and 1,744 rows; the source was unchanged and the full baseline restore passed. Source and target were rechecked on 28 October before selection and still matched the baseline. Evidence is `.data/qa/service-monthly-billing-20261026/clone-rehearsal.json` and `preselection-recheck.json`. Keep the source, restore, private dump and previous profiles; never edit an applied migration. Recover later writes before reverting code/profiles or restoring an older database, or use a forward correction.

The saved local profiles now select 0162. Readiness passed on 28 October at 04:09:40 UTC: login on 3000, proxied API readiness on 3000, direct API readiness on 4000 and worker readiness on 4100 all returned HTTP 200. `local-readiness.json` records two `app_user` connections on the 0162 target and zero on the previous source. Use `.data/local-preview/run.mjs` profiles; `setup:local` does not select this preview. Database tests use only `futurekid_test`; browser tests use the separate `futurekid_e2e` database.

The initial build failed in a Turbopack worker under `.next`; saved diagnostics remain in the evidence directory. All four builds passed with `NEXT_DIST_DIR=.next-verify` and no source changes after testing. The existing Windows standalone long-link warning remains. Runtime logs show no new errors, with the existing local Redis 5 versus minimum 6.2 warning recorded. Local acceptance does not represent a production deployment.

The monthly implementation explicitly previews and manually issues each canonical period, freezes the agreement price, and offers calendar or original subscription-date months with an explicit full/prorated rule for both first and final partial coverage. The request shows the latest 12 periods and whole-agreement totals; the financial ledger provides the complete history. Confirmation uses the fully paid first monthly invoice where payment is required, with an open-ended seat where the subscription end is absent. Later debt/refunds do not automatically cancel that seat. Cancellation, transfer and unassigned-group registration remain pending. No credentials or MFA changes, automatic billing scheduler, transfer ZIP, commit, push or deployment are included. See [implementation](../service-monthly-billing-implementation.md).

### Historical preview — 0161, 26 October 2026

This block records the previously accepted registration/seat step 0D4a; it is not the current preview. It ran on `futurekid_platform_20261026_0d_20261026064842` at 0161. Source 0160 `futurekid_platform_20261026_0d_20261026061720`, baseline restore `futurekid_restore_20261026_0d_20261026064842`, and prior profiles are retained. The `--service-enrollments` rehearsal/selector supports only 0160→0161. It compared 83 prior relations and 1,744 rows and restored the complete baseline; legacy and service financial contexts were both checked. Evidence is `.data/qa/service-enrollments-20261026`. Migration 0161 remains frozen. The readiness evidence for this historical step used 3000/4000/4100 and required runtime connections on 0161 only.

This step explicitly confirms an already invoiced fixed-total agreement and allocates its dated seat with group-wide concurrency protection. The approved payment trigger is installment number1, or the full original invoice for a single payment; credits do not substitute cash. Before-payment confirmation follows the saved rules. Refunds keep seat/history and flag financial follow-up. Monthly/unassigned-group registration and cancellation/transfer/release remain pending. No credentials or MFA changed, and no transfer ZIP is generated. See [implementation](../service-enrollments-implementation.md) and [verification](../service-enrollments-verification.json). The0160 paragraph below records the previous selected step.

### Historical preview — 0160, 26 October 2026

This block records service invoice step 0D3b1, which ran on `futurekid_platform_20261026_0d_20261026061720` at 0160. It is not the current preview. The previous 0159 database `futurekid_platform_20261025_0d_20261025122559`, a complete baseline restore, and previous runtime profiles are retained. Its saved readiness checks covered 3000, 4000 and 4100 with two runtime connections on 0160 and zero on 0159.

The supported rehearsal/selector flag is `--service-invoices`: it accepts only the selected0159 source and creates a fresh0160 target, verifies every old column and row, restores the entire baseline, and refuses an existing target. Evidence and private dumps are in `.data/qa/service-invoices-20261026`; do not overwrite earlier evidence. Invoice/payment comparisons omit only the newly added context columns.0160 is frozen after rehearsal; never edit an applied migration. Recover later writes before reverting code/profiles or restoring an earlier database; otherwise use a forward correction.

This step issues a positive fixed-total service agreement once, in full or all saved installments, and uses the existing collection and printable receipt. Monthly invoicing, enrollment confirmation and seat allocation remain pending. Test commands use only `futurekid_test` and `futurekid_e2e`. No user credentials or MFA setup changed, and transfer ZIP generation remains stopped. See [implementation](../service-invoices-implementation.md) and [verification](../service-invoices-verification.json).

## One-time setup

1. **Node.js 24** and **pnpm**: `npm install -g pnpm` (the repo pins the pnpm
   version in `package.json` → `packageManager`).
2. **Laragon**: enable **PostgreSQL** (16 or newer; this machine has 18.2) and
   **Redis** in Laragon → Menu → Preferences → Services, then **Start All**.
   Laragon's PostgreSQL accepts the `postgres` superuser locally without a
   password; that is what the setup script uses.
3. From the repo root:

   ```bash
   pnpm install
   pnpm setup:local
   ```

   `setup:local` is safe to re-run. It:
   - creates the roles `app_owner` (owns schema, runs migrations), `app_user`
     (runtime, no `BYPASSRLS`) and `app_readonly` (reporting), with random
     passwords stored in the git-ignored `.env.local` at the repo root;
   - sets 15 s statement / 30 s idle-in-transaction timeouts on the runtime roles;
   - creates the databases `futurekid` (development), `futurekid_test` (unit and
     integration tests) and `futurekid_e2e` (browser tests);
   - generates the access-token signing key (`JWT_ACCESS_SECRET`) and the data
     encryption key (`DATA_ENCRYPTION_KEY`) once and keeps them on re-runs;
   - writes `apps/api/.env.local`, `apps/worker/.env.local`, `apps/web/.env.local`.

   If your PostgreSQL superuser needs a password or another port, run
   `PG_SUPERUSER_URL=postgres://postgres:<password>@127.0.0.1:5432/postgres pnpm setup:local`.

## Database

```bash
pnpm db:migrate   # apply the SQL migrations to the local database
pnpm db:seed      # demo data (local only)
pnpm db:status    # what is applied / pending
pnpm db:reset     # wipe the local database (then db:migrate again)
```

Details, roles and how to add a table: [database.md](database.md).

## First sign-in on a fresh database

```bash
pnpm --filter @fk/api run admin:bootstrap --org-name "Future Kid Academy" --slug futurekid --admin-name "Your Name" --admin-email you@example.com
```

It prints a one-time activation link: open it in the browser, choose a password,
then sign in at http://localhost:3000/login (super admins set up two-step
verification on the first sign-in). Full procedure: [accounts.md](accounts.md).

With the demo seed (`pnpm db:seed`) the accounts have no password yet; issue a
link with `pnpm --filter @fk/api run admin:activation-link --email admin@futurekid.local`.
Account links are not printed in API logs. In manual delivery mode, authorized
staff see a handover link after creating an account. The operator can issue an
activation/reset link by email, phone or UUID; see [notifications.md](notifications.md).
Enable SMTP on the API and worker to deliver real emails.
Uploaded files go to `apps/api/.data/files` locally (git-ignored); setup points
the worker at this same folder — see [files.md](files.md).

For the bilingual public website, set `PUBLIC_ORGANIZATION_ID` in
`apps/api/.env.local` to your organization UUID and run `pnpm site:seed`.
The seed is idempotent and preserves content/settings edited through `/app/cms`.
Contact, visit and newsletter requests are saved and managed in `/app/enquiries`.
`PUBLIC_BASE_URL` in `apps/web/.env.local` controls canonical URLs and the sitemap.

## Daily use

```bash
pnpm dev
```

| Service                      | URL                                                                                                               |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Web (open this)              | http://localhost:3000 — also reachable from phones on the same Wi-Fi via the "Network" address printed by Next.js |
| API (through the web origin) | http://localhost:3000/api/health/ready                                                                            |
| API (direct)                 | http://localhost:4000/api/health/ready                                                                            |
| Worker health                | http://localhost:4100/health/ready                                                                                |

The web app proxies `/api/*` to the API, so the browser always talks to one
origin — the same as production behind Caddy.

## Checks

```bash
pnpm test        # needs PostgreSQL + Redis running
pnpm typecheck
pnpm lint
pnpm format      # Prettier (new code only; legacy apps are excluded)
```

## Browser tests and Lighthouse

```bash
pnpm --filter @fk/api e2e:prepare   # resets futurekid_e2e: migrate, seed, test passwords
pnpm --filter @fk/web e2e           # Playwright: builds, starts API :4300 + web :3300, runs
pnpm --filter @fk/web lighthouse    # after a build (e2e or e2e:build): accessibility, best practices
```

They run on their own database and ports, so `pnpm dev` can keep running and
your demo data is never touched. Test passwords are random per preparation and
written to the git-ignored `apps/web/e2e/.auth/accounts.json`. Locally the
tests use the Microsoft Edge installed with Windows; for Lighthouse set
`CHROME_PATH` to Edge (`C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`).
CI installs Playwright's Chromium and runs both on every push; reports are kept
as the `browser-reports` artifact.

## Learner identity preview, 13 October 2026

The original `futurekid` database remains at0133 and the earlier
`futurekid_preview_20261007` remains at0145. The learner preview uses a fresh
`futurekid_platform_20261013_0b_*` clone after a full restore rehearsal.
See [the identity implementation](../learner-identity-implementation.md) and
[acceptance evidence](../learner-identity-verification.json).

On this saved local workspace, `tools/qa/learner-identity-rehearsal.mts` creates
two new databases and retains both. It requires saved local owner/superuser
configuration and PostgreSQL tools; it does not reset existing databases.
`tools/dev-setup/select-learner-preview.mjs` selects only the successful clone
recorded in the private QA report, validates local profiles before writing,
and saves their original values. Stop preview processes before switching.

The saved launcher is `node .data/local-preview/run.mjs api` (and similarly
`worker` and `web`). Its private configuration belongs to the private backup.
Ordinary `pnpm dev` still reads the project's ordinary environment files;
it does not automatically select the learner clone. Generic setup, reset or
seed commands must not be used to repair an existing preview.

The0148 transition adds registration of an existing learner into nursery using
the same UUID. Rehearse it with
`node --import tsx tools/qa/learner-identity-rehearsal.mts --admission`, then
select only its accepted clone with
`node tools/dev-setup/select-learner-preview.mjs --admission` while preview
API/worker processes are stopped. This mode captures the selected0147 preview,
preserves its rows and private configuration, applies migrations capped at0148
to a new database and fully restores the preceding baseline separately.
It records its own evidence in `.data/qa/learner-nursery-admission-20261013`.
Do not use the historical0147 report to switch back after new admissions;
the new rows must be preserved and reconciled during any recovery.
See [admission acceptance](../learner-nursery-admission-verification.json).

The0149 nursery family-rights transition uses
`node --import tsx tools/qa/learner-identity-rehearsal.mts --family-rights`.
It requires the selected0148 clone as its exact source and creates fresh
`futurekid_platform_20261014_0c_*` and `futurekid_restore_20261014_0c_*` databases.
Evidence is separate in `.data/qa/family-nursery-rights-20261014`; migration files
are capped at0149. After acceptance, stop preview processes and select its
verified target with `node tools/dev-setup/select-learner-preview.mjs --family-rights`.
Existing databases and private profiles are retained. Do not switch to an older
preview without preserving later rights/admission records and reconciling them.
See [family rights implementation](../family-nursery-rights-implementation.md).

The0150 staff-assignment transition uses the same commands with
`--staff-assignments`. It requires the exact selected0149 source, creates fresh
`futurekid_platform_20261015_0c_*` and `futurekid_restore_20261015_0c_*` databases,
and records independent evidence in `.data/qa/staff-nursery-assignments-20261015`.
Only select its verified target after the snapshot, capped0150 migration and
baseline restore pass, with preview processes stopped. Preserve the transition
profile backup and all later writes when planning recovery. This is a nursery
scope transition, not payroll policy or course service authorization.
See [staff assignments](../staff-nursery-assignments-implementation.md).

The0151 independent service-scope transition uses the rehearsal and selector
commands with `--service-scopes`. Its exact source is the selected0150 clone.
It creates new `futurekid_platform_20261019_0c_*` and
`futurekid_restore_20261019_0c_*` databases with migrations capped at0151.
Evidence remains in `.data/qa/service-scopes-20261018` (implementation began18th,
accepted19th). Original and preceding previews are preserved; never reset/seed
them or replay a selector from an older accepted report over later writes.
The profiles selected for that0151 acceptance were private under `.data/local-preview`; launch using
`node .data/local-preview/run.mjs api` (replace api with worker or web) so the saved selection is used.
No transfer archive was regenerated. See [service scopes](../service-scopes-implementation.md).

The23 October policy-version transition uses `--service-policies` on the same
rehearsal and selector commands. Its exact source is the selected0151 clone.
It creates separate `futurekid_platform_20261023_0c_*` and
`futurekid_restore_20261023_0c_*` databases, applies0152 and the forward lock
correction0153, and checks the full baseline restore and legacy learner parity.
Evidence is under `.data/qa/service-policies-20261023`. The saved local runtime
profiles selected `futurekid_platform_20261023_0c_20261023130823` at0153 for that acceptance.
Keep the preceding database and profile backup; do not rerun an older selector
over this selection or use reset/seed on any preview. Recovery requires matching
code and pre-policy profiles, preserving later0153 writes for reconciliation.
These versioned documents do not activate enrollment, fees or family rights.
See [service policies](../service-policies-implementation.md).

The independent family configuration transition began23 October and was accepted
locally24 October. Use `--family-services` on the same rehearsal/selector commands;
the exact source is the selected0153 clone, and the target is capped at0154.
Evidence is under `.data/qa/learner-family-services-20261023` (the start date).
At0C5 acceptance, the saved runtime profiles selected
`futurekid_platform_20261023_0c_20261023183901` at0154. Launch through the saved
`.data/local-preview/run.mjs` helper as above. The preceding database and0154
transition profile backup are retained. Do not replay older selectors or reset/seed
a preview. Recovery requires code and profiles compatible with0153, preserving
later0154 writes. This configures family links and dated service/branch rights;
it creates no course enrollment or portal account and changes no nursery access.
See [family service configuration](../learner-family-services-implementation.md).

The supervision configuration transition was accepted locally24 October.
Use `--supervision` with the rehearsal and selector commands; the exact source
is the selected0154 clone and the target is capped at0155. Evidence is under
`.data/qa/supervision-20261024`. At0C6 acceptance, the saved profiles selected
`futurekid_platform_20261024_0c_20261024073104` at0155. Start through the saved
`.data/local-preview/run.mjs` helper; web3000, API4000 and worker4100 use this
verified clone. Previous databases and the0155 transition profile backup remain.
Never replay older selectors or reset/seed a preview. Recovery requires matching
0154 code/profiles and preservation of later0155 writes. Supervision snapshots
record responsibility and personal roster metadata only; they do not grant
student/staff profiles, evaluations, approvals, report publication or payroll.
See [supervision configuration](../supervision-implementation.md).

The registration-choice transition was accepted locally24 October. Use
`--registration-rules` with the rehearsal and selector commands; it requires
exactly the selected0155 source and caps the new target at0156. Evidence remains
under `.data/qa/registration-rules-20261024`. At0C7 acceptance, the saved profiles selected
`futurekid_platform_20261024_0c_20261024075805` at0156. Start via the saved
`.data/local-preview/run.mjs` helper; web3000, API4000 and worker4100 were verified
on this clone, with no runtime connections to the preceding0155 clone. Keep the
previous database and0156 transition profile backup. Do not replay old selectors
or reset/seed a preview. Recovery requires complete0155 data and matching code and
profiles, preserving later0156 writes. These are explicit versioned registration
choices only; prices, agreements, registrations, seat allocation and payment
operations have their own later validation. See [registration rules](../registration-rules-implementation.md).

The first0D service-request transition was accepted locally24 October. Use
`--service-requests` with the rehearsal/selector commands. It requires exactly
the selected0156 source and caps the new target at0157. Evidence is under
`.data/qa/service-requests-20261024`; current saved profiles select
`futurekid_platform_20261024_0d_20261024134957` at0157. Start via the saved
`.data/local-preview/run.mjs` helper. Web3000, API4000 and worker4100 were verified
on this clone, with zero runtime connections to the preceding0156 clone. Keep the
old database and0157 transition profile backup; never replay older selectors or
reset/seed a preview. Recovery requires complete0156 data and matching code and
profiles while retaining later0157 writes. These are administrative requests and
versioned agreement proposals only, without nursery admission, confirmed course
registration, capacity allocation, issued charge or collection. See
[service requests](../service-requests-implementation.md).

## Known local differences from production

The0D3a financial account-context transition was accepted locally25 October.
Use `--ledger-accounts` with the rehearsal/selector commands; it requires the
selected0158 source and caps the new clone at0159. Evidence is under
`.data/qa/finance-ledger-accounts-20261025`. Saved profiles select
`futurekid_platform_20261025_0d_20261025122559` at0159. Start using the saved
`.data/local-preview/run.mjs` helper. Web3000, API4000 and worker4100 were verified
on this clone with no app-user connections to0158. Keep the source database and
transition profile backup. Never reset/seed the preview or replay old selectors.
Recovery requires a complete0158 snapshot and matching code/profiles, retaining
later0159 writes. Legacy ledger rows and monetary values remain unchanged;
service account opening creates no invoice, confirmed registration or seat.
See [financial account contexts](../finance-ledger-accounts-implementation.md).

The0D2 commercial group-offer transition was accepted locally25 October.
Use `--service-offers` with the rehearsal/selector commands. It requires exactly
the selected0157 source and caps the new target at0158. Evidence is under
`.data/qa/service-offers-20261025`. Saved runtime profiles select
`futurekid_platform_20261025_0d_20261025043621` at0158. Start through the saved
`.data/local-preview/run.mjs` helper. Web3000, API4000 and worker4100 were verified
on this clone with zero runtime connections to the previous0157 clone. Keep the
old database and0158 transition profile backup. Do not replay old selectors or
reset/seed a preview. Recovery requires complete0157 data and matching code and
profiles, retaining later0158 writes. Approved price/age/capacity configuration
and request snapshots create no seat allocation, confirmed registration or invoice.
See [group commercial offers](../service-offers-implementation.md).

| Topic         | Local                                                            | Production / CI                            |
| ------------- | ---------------------------------------------------------------- | ------------------------------------------ |
| PgBouncer     | not used; apps connect to PostgreSQL directly                    | transaction pooling in front of PostgreSQL |
| Redis         | Laragon's Redis 5.0 (BullMQ prints a "6.2+ recommended" warning) | Redis 8.6                                  |
| Reverse proxy | Next.js rewrite for `/api/*`                                     | Caddy (TLS, headers, API load balancing)   |
| APP_ENV       | `local`                                                          | `production` / `staging`                   |
| File storage  | private folder `apps/api/.data/files`, local signed links        | private S3/R2 bucket, its own signed URLs  |
| Antivirus     | none (files are still type-checked and re-encoded)               | optional ClamAV daemon (`CLAMAV_HOST`)     |

If a feature ever needs Redis ≥ 6.2 locally, install Memurai (Redis-compatible
for Windows) and point `REDIS_URL` at it.

## Troubleshooting

- **`ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION`** — pnpm refuses package versions
  published less than 24 hours ago (supply-chain protection). Use an older
  version range or wait a day; do not disable the policy.
- **`/api/health/ready` returns 503** — check which entry in `checks` is `fail`
  and start that service in Laragon.
- **API/worker exits with "Invalid configuration"** — re-run `pnpm setup:local`.
