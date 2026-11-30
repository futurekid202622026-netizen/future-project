# Account email delivery

<!-- WEEKLY-0171 -->

## Weekly templates and protected exceptions — accepted2 November2026

Current0171 adds /api/timetable/plans administration with server preview/hash approval, whole-period materialization, week batches and durable single/week exceptions. New session_plan_published/session_plan_changed/session_week_changed events share the timetable preference and emit one scoped summary per recipient. GET /api/notifications/:id/weekly-plan is own, current and clipped to actual work/education/enrollment coverage. GET /api/timetable?weekOf=...&planId=... filters an existing bounded calendar. No new definer entry point, generating cron or outbound send. Existing single lessons still emit normal events. Counts/date scope remain private; only latest plan-change summary can resolve just-superseded removal rows. [Implementation](../weekly-timetable-implementation.md), [verification](../weekly-timetable-verification.json), ADR-058. No transfer package.

ما يلي سجل تاريخي؛ النسخة الحالية0171.

## Dated timetable sessions — accepted2 November2026

Current0170 adds administrator-managed draft/review/approval and reviewed changes/cancellation of dated class or service-group sessions. Expected revisions, org-wide serialized conflict checks, append-only history and permanently superseded prior occurrences. GET /api/timetable returns a bounded7-day current-rights projection; /api/timetable/manage is actual-admin-only; GET /api/notifications/:id/session addresses the caller's own current notification. Course parents require actual assigned membership and a session within subscription dates. Teacher choices require builtin teacher identity and current/full-date teaching scope. The teacher lookup helper is an admin-guarded invoker, no new definer entry point. No recurring-series support, auto reminders or external sends. [Implementation](../timetable-sessions-implementation.md), [verification](../timetable-sessions-verification.json), ADR-057. Existing loopback Redis was restarted without data reset; schema resets and restore jobs stay sequential. No transfer package.

ما يلي سجل تاريخي؛ النسخة الحالية0170.

## Targeted announcements — accepted1 November2026

Current0169: actual active system administrators manage plain-text drafts, review the saved revision and explicitly publish branch/class/service-group notices to parents/staff/both. Published content is immutable; withdrawal removes inbox/count/detail access while retaining the admin record. Live education rights, actual group membership, dated staff scopes and preferences are rechecked. Group staff need explicit service capability and assignment, without nursery scope fallback. Own-reader endpoint GET /api/notifications/:id/announcement; admin CRUD/actions under /api/announcements. No scheduled publication, history backfill or outbound channel. [Implementation](../notification-announcements-implementation.md), [verification](../notification-announcements-verification.json), ADR-056. Reset/restore work runs sequentially. No transfer package.

ما يلي سجل تاريخي؛ النسخة الحالية0169.

## Service registrations — accepted1 November2026

Current0168 adds committed registration, waiting-group and first-assignment notices. Parent access requires an active account and the latest active date-bounded canonical family education grant for the exact learner/service/branch. Only a bounded summary is authorized; nursery rights/billing recipient selection never substitute, raw learner/finance/request APIs stay closed. The administrator ceiling is unchanged. Assignment supersedes waiting; no historical backfill or changes to payment/seat rules. Detail endpoint GET /api/notifications/:id/registration uses the caller's own notification ID. See [implementation](../notification-registrations-implementation.md), [verification](../notification-registrations-verification.json), ADR-055. PostgreSQL test schema resets and QA restores must run sequentially on this local server to avoid shared-lock exhaustion. No outbound channel or transfer package.

## Branch meetings — accepted1 November2026

Current local0167 adds upcoming meeting announcements, material changes and explicit cancellation. Detail links use the caller's inbox item at GET /api/notifications/:id/meeting and current nursery meeting rights, actual branch/dated staff assignments, active custom branch role permissions and personal preferences. Old occurrences never revive; cancellations expose no joining URL or old notes. Note-only/unchanged saves do not announce again. No historical backfill, course meeting grant, automatic meeting reminder or external channel. See [implementation](../notification-meetings-implementation.md), [verification](../notification-meetings-verification.json), ADR-054. Redis was restarted using the existing localhost-only Laragon configuration after an outage, without reset. Transfer packaging remains cancelled.

## Guardian payment receipts — accepted31 October2026

Current local version0166 extends the explicit billing contact to future committed nursery/service payments and accounting reversals. Guardian receipt links use the caller's own notification ID at GET /api/notifications/:id/receipt; finance APIs remain closed. Reference-only events pin the chosen guardian at capture. No backfill or reassignment of old receipts. Current relationships/preferences/recipient and reversal totals are rechecked when viewing and before print/PDF. No staff notes, cashier references, correction reasons or full ledger details are exposed. See [implementation](../notification-payment-receipts-implementation.md), [verification](../notification-payment-receipts-verification.json) and ADR-053. No external messaging or transfer package.

## Operational in-app centre — accepted31 October2026 (started30October)

The first NOTIFY-01 phase is accepted locally on0165: staff/parent bell and inbox, current-access counts/read state/preferences, contact/visit requests for administrators, published nursery homework for educational guardians, and nursery/service invoice projections for an explicitly selected billing guardian. See [implementation](../notification-center-implementation.md), [verification](../notification-center-verification.json) and ADR-052. Family finance=false and raw finance/identity APIs stay closed to parents; billing consent grants only the bounded notification projection.

Set worker NOTIFICATION_ORGANIZATION_IDS to an explicit comma-separated UUID list; PUBLIC_ORGANIZATION_ID is also included when configured. No tenant discovery. PostgreSQL captures reference-only events atomically and the worker reconciles every10 seconds. The UI polls every5 seconds/focus/reconnect. Five new tables separate this channel from the legacy notifications table and account-email queue. Do not log request bodies, contacts or tokens.

Reminder schedules begin disabled and are saved by a system administrator in the notification centre. Calendar dates/hour use the organization timezone; source balance, due version, family/account state and preferences are rechecked. Pending events retry after recovery; days without captured schedule events are not backfilled. Disabling a reminder category cancels visibility and pending distribution. Admin aggregate status is not proof of individual delivery or reading.

No business-event SMTP,Push,WhatsApp orSMS sends were enabled. External channels, quiet hours/digests and remaining event types are later work. Existing account-link delivery below is unchanged. Transfer packaging is permanently cancelled.

Activation and password-reset links use either explicit operator handover or a
background SMTP worker. Set `EMAIL_DELIVERY` to the same value in API and worker.
The default is `manual`; a link being issued does not mean an email was sent.

Staff can instead be created with an operator-chosen temporary password, or have
one assigned from their account security panel when they forget their password.
That path queues no email or activation link. The operator hands over the password
directly; changing it at first sign-in is mandatory. It preserves two-factor
enrollment. See [accounts.md](accounts.md).

## Enable SMTP

Set `EMAIL_DELIVERY=smtp` in both services. On the worker configure:

```dotenv
SMTP_HOST=smtp.your-provider.example
SMTP_PORT=587
SMTP_SECURE=false
SMTP_REQUIRE_TLS=true
SMTP_FROM=accounts@your-domain.example
SMTP_USER=<provider username>
SMTP_PASSWORD=<provider credential>
```

For port 465 use `SMTP_SECURE=true`. Staging/production require either implicit
TLS or STARTTLS; certificate verification always remains enabled. User and
password must both be set, or both absent for a trusted authenticated network
relay. Keep provider credentials in the deployment secret store. The API does
not need them. SMTP debug logging is disabled.

API and worker must use the same `DATA_ENCRYPTION_KEY`, `REDIS_URL`, and
`REDIS_KEY_PREFIX`. The worker validates its encryption key and SMTP settings
at boot. Configure `PUBLIC_BASE_URL` to the HTTPS site URL. Set your provider's
SPF/DKIM records and verify the sender domain before testing real deliveries.
Docker Compose passes the settings in `infra/compose.env.example` through.

## Delivery and failures

The API stores a single-use token hash, then queues an AES-GCM encrypted message
in the `notifications` queue. Addresses and link tokens are never stored in
plaintext in Redis or logged. The API reports `delivery: queued` only after
Redis accepts the job. This means queued, not delivered to an inbox. A missing
email or a local synthetic address reports `delivery: manual` instead. An enqueue
failure or a five-second Redis timeout also reports manual handover and writes a
safe error log; it does not claim an email was queued or undo an existing account.
If Redis recovers after a timeout, the late job may still be accepted. Issuing a
fresh manual link invalidates that older token; the worker skips revoked links.

The worker checks expiry and revocation before every send. It attempts delivery
up to five times with exponential delays starting at five seconds. Connection
and SMTP timeouts prevent indefinite sends. Completed jobs are removed;
encrypted failures are retained for at most a day or 1,000 jobs. Logs contain
only queue/job IDs, attempt counts and status, never recipient or provider
responses. SMTP acceptance cannot guarantee inbox delivery: monitor provider
bounces and spam reports. A transport failure after acceptance can cause a
duplicate email on retry; both copies contain the same single-use link.

Alert on `account email attempt failed` with `exhausted: true`, and on increasing
waiting/failed counts in `fk:bull:notifications`. Correct the provider settings,
then issue a fresh link; it invalidates older links and restarts delivery. Do
not dump Redis job payloads into support tickets. Ensure Redis persistence,
access controls and backups are configured along with the platform services.

## Manual handover

With `EMAIL_DELIVERY=manual`, or a phone-only parent, no automatic email is
attempted. An authorized operator issues a link using the CLI and passes it
through an agreed private channel:

```bash
pnpm --filter @fk/api admin:activation-link --email person@example.com
pnpm --filter @fk/api admin:activation-link --phone +201000000000
pnpm --filter @fk/api admin:password-reset-link --user-id <account UUID>
```

The CLI intentionally displays the secret once for the operator. Do not save it
in logs, tickets or chat. For an already activated account, staff can request a
password reset link through the CLI; automatic delivery requires SMTP.
Phone-only parents use `--phone`, or `--user-id` if a shared family phone matches
more than one account. Confirm the identity before private handover. A public reset request always gives the
same response whether an account exists, preserving account privacy.

## Verification

Tests cover encrypted queue data, manual fallback, retries, expiry/revocation,
SMTP protocol delivery to a local test server, sanitized failures and config
validation. The local SMTP test never contacts an external provider. Before
going live, activate a test staff account and reset its password through your
configured provider, verify the received domain/link/expiry, then check provider
bounce alerts. Real provider verification requires your SMTP credentials.
