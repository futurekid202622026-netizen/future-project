# Project assessment and implementation plan

Assessment date: 5 October 2026. Starting commit: `39d3c47`; working tree was clean.

## Product and initial stage

Future Kid Academy combines a nursery website, staff administration and a parent
portal. The current platform is a pnpm/Turborepo monorepo: Next.js 16 and React,
Express 5, PostgreSQL with forced row-level security, and Redis/BullMQ workers.
Shared TypeScript/Zod contracts, an append-only money ledger and an existing RTL
design system are already in place. MongoDB/Vite legacy apps remain preserved as
reference; ADR-020 abandons the old system and requires a fresh launch rather than
a data migration. Earlier README cut-over instructions had become stale.

The new platform had finished Phase 4. Estimated initial functional completion:
**about 80%** of the documented product; this is an assessment, not a measured
test coverage figure. Phase 5 public/CMS/enquiries was missing; production launch
also required delivery and operations work.

| Area                                                 | Initial classification          | Evidence / gap                                                                                                       |
| ---------------------------------------------------- | ------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Accounts, TOTP, sessions and API permissions         | ⚠ Needs improvement             | Implemented and tested; browser query cache crossed account boundaries; delivery only logged                         |
| Branches, classes, pupils, guardians and files       | ⚠ Needs improvement             | Core workflows present; PDF byte matching missed hidden active content                                               |
| Attendance, evaluations, behaviour and parent portal | ✅ Complete                     | API and staff/parent screens with authorization tests                                                                |
| Curriculum, meetings and transport                   | ✅ Complete                     | Existing API and screens                                                                                             |
| Finance and payroll                                  | ⚠ Needs improvement             | Ledger and API present; payout reversal race needed a database guard                                                 |
| Reports and exports                                  | ✅ Complete for bounded reports | Audited, formula-safe exports with an explicit 20,000-row cap                                                        |
| Public website                                       | 🔴 Broken as a finished product | New home was an under-construction placeholder; legacy routes were placeholders                                      |
| Bilingual CMS and enquiries                          | ❌ Missing                      | Explicit next phase in the Phase 4 report                                                                            |
| Newsletter                                           | 🔴 Broken                       | Legacy form acknowledged without persistence                                                                         |
| Deployment and developer setup                       | 🟡 Partially complete           | Compose/CI existed; deploy runbook missing, setup regenerated JWT keys and worker used a different local file folder |
| Automated verification                               | ✅ Present                      | Vitest/Supertest, RLS/ledger tests, Playwright, Lighthouse and CI                                                    |

## Prioritized work

1. **P0:** isolate and cancel cached account data on session changes; surface
   renewal errors; discard failed rollback connections; structurally inspect PDF
   objects under memory/time limits; serialize payout reversals in PostgreSQL.
2. **P1:** replace the public placeholder with complete Arabic/English academy
   pages, programs, activities, articles and contact/visit forms. Add org-scoped
   CMS/settings and persisted consented enquiries/newsletter requests, with
   validation, rate limits and role restrictions.
3. **P2:** deliver account links through an encrypted retryable SMTP queue with
   explicit manual handover when unavailable; fix local configuration/key
   preservation; document setup, first launch, backups and restoration.
4. **P3:** correct SEO, canonical URLs, language/direction and responsive/keyboard
   behaviour; preserve the established brand without unsupported statistics,
   testimonials, fabricated email addresses or unnecessary redesigns.

## Module plan and verification

Changes are additive in `packages/db/migrations`, typed schema mirrors and
`packages/shared`; existing applied migrations stay untouched. CMS/public API
routers integrate with the existing authorization and tenant helpers. Website,
CMS and enquiries screens use `apps/web` and `packages/ui`; legacy apps are kept.
Account delivery extends the API notifier and worker queues. File inspection and
database transaction fixes stay in their current packages.

Tests cover anonymous published-only CMS reads, tenant/role isolation, consent,
validation, newsletter idempotency, payout reversal races, hidden PDF actions,
rollback failure and configuration key reuse. Browser tests verify bilingual
pages, enquiry persistence, CMS publishing, role workflows and account-cache
isolation. Final checks include lint, type checking, format, production builds,
dependency audit, HTTP runtime checks and Lighthouse where available.

Production readiness is conditional on real domain/TLS, a private durable object
store, SMTP or an approved manual account-delivery procedure, protected secrets,
and a successful deployment/restore drill. No external deployment or destructive
production data action is included in this work.
