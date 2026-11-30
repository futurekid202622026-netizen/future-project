# Financial commands, encryption rotation and scan recovery

Changes in migrations 0134–0137 are additive. Deploy the migrations before the API and worker that consume them. Do not edit an applied migration or infer historical invoice provenance by rewriting ledger rows.

## Financial command retry contract

Send an `Idempotency-Key` of 16–100 letters, digits, `_` or `-` when creating a payment, expense, or payroll payout. A UUID works. Keep that key for every retry of the same command, including a network timeout after commit. Use a new key for a deliberately new entry. The server scopes it to organization, authenticated actor, and operation; payroll operations also include the record ID. A different validated payload under the same key returns 409. The response, audit and ledger entry commit in one transaction. Existing clients without the header remain supported during rollout and must be upgraded before enabling automatic financial retries.

Student statement totals query the entire permitted ledger. History uses `limit` (default 50, maximum 100), `invoiceCursor`, and `paymentCursor`; the arrays retain their existing names. `invoiceNextCursor` and `paymentNextCursor` traverse each independently. Counts are returned in `totals.invoiceCount` and `totals.paymentCount`. Never derive financial totals from a history page.

Monthly generated invoices carry `source=monthly` and an explicit billing period with a database unique key. Existing invoices carry `source=legacy`, preserving every original amount and entry. Recognizable legacy monthly descriptions prevent accidental regeneration of the historical period. New manual invoices carry `source=manual` and remain independent. Review existing duplicate/ambiguous legacy invoices through normal audit and reversing-entry workflows; the migration never silently deletes or merges them.

## Encryption rotation

`DATA_ENCRYPTION_KEY` continues to represent v1 for existing installations. For rotation, give API and worker the same `DATA_ENCRYPTION_KEYS` JSON object mapping versions to base64 keys, and set `DATA_ENCRYPTION_CURRENT_VERSION`. Every key must decode to 32 bytes. Version 2 must be a new version number and key; retain v1 in the ring. Never replace the bytes of an already used version.

First deploy the ring containing old and new keys while the current version remains 1. Verify API and worker can read existing health notes, guardian identity, TOTP and queued notification payloads. Then deploy both services with current version 2; writes now use v2 while old ciphertext remains readable.

The operator CLI processes one resumable batch per field under the supplied organization context:

```sh
pnpm --filter @fk/db db:rotate-encryption --organization-id=<uuid> --dry-run
pnpm --filter @fk/db db:rotate-encryption --organization-id=<uuid>
```

It uses `MIGRATION_DATABASE_URL`, emits only rotated/remaining counts, locks rows, preserves their AAD, and skips already converted values. Repeat the batch until remaining is zero for every organization, then verify decryption and sign-in. If an old key is missing or a ciphertext is damaged, that field's transaction fails and the operator must correct the key configuration before retrying; no plaintext is printed. Earlier completed field batches remain valid.

Do not retire an old key solely because current rows are converted. Keep it until old encrypted notification jobs have drained or expired, retry/failed-job retention has expired, and every retained backup that needs the key has expired or been re-encrypted according to the approved backup policy. Keep key backups separately from database backups under restricted recovery access; exercise a restore with the applicable versioned ring. The CLI intentionally does not rewrite Redis notification payloads or backups.

## File dispatch and memory bounds

Upload admission happens before multipart buffering. Defaults are 4 in-flight uploads per API process and 2 per actor (`UPLOAD_MAX_INFLIGHT`, `UPLOAD_PER_ACTOR_INFLIGHT`). At 15 MiB maximum per upload, 4 reserves at most 60 MiB of source buffers; storage, inspection and runtime overhead must still be included in capacity measurement. Saturation returns 503 and `Retry-After: 2`. Password hashing allows 32 queued requests beyond its running concurrency; further work returns 503.

Every new upload commits `files.scan_dispatch_pending=true` before contacting Redis. HTTP enqueue fails within 4 seconds; on failure the response includes the saved file ID in `error.details`, the file stays quarantined and the scan intent remains recoverable. Check that file's status before repeating the upload. A deterministic scan job ID prevents duplicate jobs if the timed-out enqueue had already succeeded.

Configure the worker with `PUBLIC_ORGANIZATION_ID` for a single-organization deployment or comma-separated `FILE_SCAN_ORGANIZATION_IDS` for every organization it serves. It polls durable pending dispatches every 10 seconds, at most 50 per organization per pass, using an organization-scoped system transaction. Redis failure leaves intent set; recovery enqueues the same deterministic job then acknowledges dispatch. Scan completion/final failure clears intent. An unconfigured organization is not reconciled automatically: add its ID when provisioning it and verify that a synthetic pending fixture reaches a terminal scan state.

The deployed configuration must list every active organization; operators should alert on the count and age of pending dispatches. Existing pre-migration pending uploads retain their existing queue state; inventory them before deployment and reconcile explicitly if any job is missing. Existing file retention and orphan storage policy remains a separate operational requirement.

## Session and telemetry authority

Redis revocation markers reject quickly, but every protected request also verifies a live, unrevoked family in PostgreSQL while loading current user permissions. Missing markers after a restart cannot restore a revoked family. Redis outages still fail closed; marker write failures are logged safely while committed logout or reset returns its successful result. Inspect transaction command results as well as Redis connection errors.

The same URL sanitizer masks share tokens in request logs and Sentry events, breadcrumbs, transactions and spans. Request IDs remain available. Disable body, query, queue, user and stack-variable collection as already configured. Tests use synthetic tokens and local fixtures only.
