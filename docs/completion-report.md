# Completion and verification report

5 October 2026. Starting revision: `39d3c47`. Changes remain in the working tree.

## 1. Project identification

Future Kid Academy is a nursery website, staff administration system and parent
portal. The existing pnpm/Turborepo platform uses Next.js 16/React 19, Express 5,
TypeScript/Zod, PostgreSQL with forced row-level security, and Redis/BullMQ workers.
Shared UI/contracts, private file storage and the append-only finance ledger were
preserved. The historical Vite/MongoDB apps remain available separately; ADR-020
requires a fresh platform launch rather than legacy data migration.

## 2. Initial state

Phase 4 staff/parent workflows were implemented. Estimated functional completion
was **about 80%**. The new public home was a placeholder; bilingual CMS and
enquiries were missing, newsletter submissions did not persist, account delivery
only logged, and deployment documentation/setup needed work. Discovery found
account-cache isolation, PDF inspection, rollback handling and payroll reversal
issues. See [the assessment and prioritized plan](project-assessment.md).

## 3. Work completed

- Completed Arabic/English public pages, programs, activities, article publishing,
  contact/visit/newsletter forms, SEO, runtime sitemap and accessible mobile
  navigation. Preserved the original logo; replaced an incorrect Vite hero asset
  with a nursery learning illustration and truthful alternative text.
- Added organization-scoped CMS/settings, draft/publish/delete workflows and
  paginated enquiries with persisted follow-up status. Mandatory pages and reserved
  routes are protected. CMS text renders without HTML execution; forms validate,
  require consent, limit requests and show meaningful failure/success states.
- Added optional SMTP delivery using encrypted, retryable jobs with expiry and
  revocation checks. Manual handover supports unavailable email and phone-only
  accounts. The interface distinguishes queued delivery from manual handover.
- Cleared/cancelled cached browser data on account changes and session loss, fixed
  session-renewal error handling and improved keyboard navigation and account-link
  feedback. Existing staff and parent screens remain Arabic/RTL.
- Added structural PDF inspection/rewrite with active-content, object, time, heap
  and decompression limits. Fixed failed rollback connection reuse and concurrent
  payout reversal limits. HTTP logs redact referrers and query values as well as
  cookies, credentials and bearer links; Next development logging omits token
  entry routes and API proxy requests.
- Preserved local encryption/signing keys across setup runs, corrected API/worker
  file-directory alignment and Redis authentication/config parsing, tracked public
  build configuration for cache correctness, and added deployment/recovery
  instructions and environment examples. Public content is cached for 30 seconds.
- Added a visible sign-in button to the public header in both languages and on
  mobile. Corrected the demo name generator, which repeated names every 24
  students, and repaired the 60 matching local demo records without deleting
  students or changing account credentials, attendance, phones or finance data.
- Fixed password visibility controls by aligning the toggle and reserved input
  padding to the password's LTR direction. Preserved custom input classes,
  prevented native reveal duplication and linked/disabled the toggle with its input.

## 4. Important changed modules

| Area                             | Paths                                                                                                                              |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Public website and admin screens | `apps/web/src/app`, `components/site-*`, `components/enquiry-form.tsx`, `lib/public-site.ts`, `public/media`                       |
| Session isolation and UI         | `apps/web/src/lib/api.ts`, `session.tsx`, `components/app-shell.tsx`, `packages/ui/src/table.tsx`                                  |
| CMS/enquiries contracts and API  | `packages/shared/src/site.ts`, `apps/api/src/modules/site.ts`                                                                      |
| Database                         | Additive migrations `0132`/`0133`, typed site schema, idempotent site seed/CLI, `packages/db/src/tenant.ts`                        |
| Delivery and logging             | `apps/api/src/notify.ts`, auth/user/student/CLI integration, `apps/worker/src/notifications.ts`, `packages/node/src/logger.ts`     |
| File inspection                  | `packages/files/src/inspect.ts`, `pdf.ts`, API/worker parser dependencies                                                          |
| Verification and operations      | API/DB/shared/files/worker tests, Playwright/Lighthouse, `tools/dev-setup`, CI, Compose, environment examples, README and runbooks |

Existing applied migrations were not edited. The new migrations and initial site
content were applied locally without replacing the existing organization or its
60 students; a separate administrator was added for the requested local demo.

## 5. Testing and runtime evidence

| Check                                   | Result                                                                                                                                                                                   |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit/integration suites                 | **555 passed**: API 243, DB 219, shared 21, worker 14, files 11, legacy backend 45, setup 2                                                                                              |
| Additional final log-privacy regression | Existing API findings suite: **25 passed**, including referrer/query secret checks                                                                                                       |
| Browser workflows                       | **22 passed** on an isolated production build/database, desktop and mobile                                                                                                               |
| Type checking / lint                    | All 8 typecheck and 11 lint tasks passed; two existing legacy website warnings remain                                                                                                    |
| Formatting / patch                      | Prettier check and `git diff --check` passed                                                                                                                                             |
| Builds                                  | New platform production builds passed; legacy website/dashboard/backend builds passed                                                                                                    |
| Dependency audit                        | `pnpm audit --prod --audit-level high`: no known vulnerabilities found                                                                                                                   |
| Public runtime                          | 13 routes returned 200 with one H1 and correct language; missing program returned 404; no page errors or mobile horizontal overflow                                                      |
| Dependency health                       | Web, API readiness and worker readiness answered successfully locally                                                                                                                    |
| Local backup/restore                    | Custom-format dump restored into a new disposable database in about 5 seconds; 41 migration checksums, counts, 44 protected table owners/forced RLS and runtime tenant isolation matched |

Browser coverage includes mandatory admin TOTP, registration, payment, search,
attendance, finance permissions, parent isolation, switching parent accounts in
one browser, logout, security headers, redirects, draft/private content,
publication, inert script-like CMS text, persisted enquiry status, bilingual
routes, contact/visit/newsletter submissions and API-failure feedback.

After the header/demo-name corrections, all 555 unit/integration checks and 22
browser workflows passed again. Additional header checks covered Arabic/English
at six widths from 320 to 1440 pixels, with immediate login visibility, no
horizontal overflow and Arabic direction restored when opening sign-in from the
English site. Demo identities are unique across all 5,000 supported seed records;
the live local audit confirms 60 distinct student IDs, names and guardian phones.

The subsequent password-control fix passed web type checking and changed-file
lint/format checks. Targeted Edge checks verified 20 password fields across login,
activation and reset at four desktop/mobile widths: mouse, touch and keyboard
show/hide, value preservation, no overlap/overflow, no form submission and no page
errors. Desktop and phone screenshots were inspected.

Lighthouse desktop results (one run per URL, installed Edge):

| Pages                                     | Performance | Accessibility | Best practices | SEO |
| ----------------------------------------- | ----------- | ------------- | -------------- | --- |
| `/`, `/en`, `/en/contact`, `/programs`    | 99–100      | 100           | 100            | 100 |
| `/login`, `/forgot-password`, `/activate` | 99–100      | 100           | 100            | 63  |

All seven pages passed the console-error assertion. Account pages are excluded
from indexing; their SEO score is not a launch target. Lighthouse's duplicate
headless flag and Windows Edge debugging-port discovery were corrected.

The first repeat test run failed while local Redis was stopped; the complete
suite passed after restoring that dependency. Browser verification exposed and
fixed a sitemap generated before the API was available, plus two test locator
issues; the final 22-test run passed. The local restore drill covers database
integrity/security, not a complete deployed bucket/account recovery exercise.

## 6. Current status

Estimated functional completion is **about 95%**, with the intended core workflows
implemented and verified locally. These percentages describe product scope, not
test coverage or a guarantee of production readiness. The application is running
locally for review; production rollout still needs the gates below.

## 7. Remaining items

**Critical code issues:** no known blocker in the verified local workflows.

**Required before production launch:** configure the real organization/domain,
HTTPS and protected secrets; provision private durable object storage; verify
delivery with the selected SMTP provider or adopt an operator manual-handover
procedure; exercise the deployment and full backup/restore process in staging;
review public copy/contact details and measure the expected production workload.
Docker/container integration could not be executed on this machine because
Docker is unavailable; the committed CI Compose smoke job remains the release
check. Real provider credentials, bucket durability, DNS/TLS and external SMTP
were not tested. Local SMTP/queue retry behavior is covered by automated tests.

**Optional improvements:** authorized academy/team photographs and published
articles; bulk newsletter campaigns beyond recording consented requests;
asynchronous exports above the existing 20,000-row limit; staff-screen English;
extended load/device/screen-reader testing. Existing legacy lint warnings and its
large dashboard bundle can be addressed if that installation is maintained.
The installed local Redis 5 passed these workflows but emits BullMQ's upgrade
recommendation; use Redis 6.2+ for a supported environment (Compose uses Redis 8).

## 8. Exact run instructions

Commands run from the actual repository directory, not its containing folder:

```powershell
cd E:\future-kid-main\future-kid-main
pnpm install --frozen-lockfile
pnpm setup:local
pnpm db:migrate
```

Requires Node.js 24, the pinned pnpm version, PostgreSQL 16+ and Redis. Setup
writes ignored service environment files and preserves keys. Set
`PG_SUPERUSER_URL` first if the local PostgreSQL instance needs authentication.
Do not run `db:reset` on data you intend to retain.

For a **fresh organization only**, bootstrap once, activate the account privately,
and put the printed UUID in `apps/api/.env.local` as `PUBLIC_ORGANIZATION_ID`:

```powershell
pnpm --filter @fk/api admin:bootstrap --org-name "Future Kid Academy" --slug futurekid --admin-name "Your Name" --admin-email you@example.com
pnpm site:seed
pnpm dev
```

On this already configured machine, start PostgreSQL/Redis and use `pnpm dev`.
Website: `http://localhost:3000`; sign-in: `/login`; staff dashboard: `/app`;
parent portal: `/portal`; CMS: `/app/cms`; enquiries: `/app/enquiries`. The private
local demo activation instructions are in ignored `.data/local-demo-access.md`;
the administrator chooses a password and enrolls TOTP through the normal UI.

```powershell
pnpm typecheck
pnpm lint
pnpm format:check
pnpm test
pnpm build
pnpm --filter @fk/api e2e:prepare
pnpm --filter @fk/web e2e
$env:CHROME_PATH = 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
pnpm --filter @fk/web lighthouse
pnpm audit --prod --audit-level high
```

Tests reset only their disposable `futurekid_test`/`futurekid_e2e` databases.
Lighthouse uses port 9333 for its isolated browser on Windows. To verify a
production build while `pnpm dev` is running, use a separate output directory:

```powershell
$env:NEXT_DIST_DIR = '.next-verify'
pnpm build
Remove-Item Env:NEXT_DIST_DIR
```

Normal production start commands after building, with deployment environment
variables supplied, are `pnpm --filter @fk/api start`,
`pnpm --filter @fk/worker start`, and `pnpm --filter @fk/web start` in separate
processes. Container installation, one-off bootstrap/seed, backups and release
steps are in [the deployment runbook](runbooks/deploy.md).
