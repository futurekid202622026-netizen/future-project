# Audit release gates — 7 October 2026

These checks apply to the PostgreSQL platform in `apps` and `packages`. Passing
local tests does not establish production readiness. Keep a release record with
the reviewed commit, image digests, named operator, environment and evidence for
each gate. The historical MongoDB deployment is a separate system (ADR-020).

## Existing-data migration

Migrations 0134–0138 are additive and were exercised in disposable test databases.
They have not been applied to the primary local database by this audit task.
0134 marks existing invoices as `legacy`; it does not rewrite their amounts or
payment history. New monthly invoices carry a period with a unique constraint.
The local preview clone futurekid_preview_20261007 also has these migrations; the primary database remains unchanged.
0135 changes financial calendar calculations to organization time zones. 0136
removes runtime partition privileges. 0137 adds durable scan-dispatch intent.
0138 adds exact revision tokens to health and staff salary rows. Updated clients must read the current dedicated health/profile snapshot and supply expectedRevision on PUT; missing tokens are rejected, and stale tokens return409 without a write or audit record.

Before applying them to an existing installation:

1. Back up the database, object versions, versioned encryption keys and settings;
   restore them in an isolated staging environment using the recovery runbook.
2. Inventory monthly invoice duplicates and historical descriptions, credit and
   allocation balances, pending scans and non-empty default partitions. Preserve
   historical ledger entries; investigate anomalies instead of deleting them.
3. Provision `app_maintenance` as a NOLOGIN group and grant only its bounded
   partition function to the approved operator role. Apply forward migrations
   using a direct owner connection, without giving owner credentials to runtime.
4. Inventory pending files created before 0137. Confirm their queue jobs; reconcile
   missing jobs explicitly. New uploads carry durable intent automatically.
5. Verify invoice generation/retry, statement totals, all role boundaries,
   session revocation after Redis restart, TOTP sign-in and file quarantine.
   Confirm every organization's worker scan-recovery configuration.
6. Verify fresh Edit, stale-draft409, explicit reload and retry for both health and salary. Deploy the API and web contracts together; retire clients that omit the required expectedRevision token.

Keep the previous compatible images. Roll back application code only if it
supports the new schema. Correct schema problems with a forward migration.
Never run `db:reset` as a release step. Encryption rotation is a separate,
resumable operator procedure in [security-and-finance-hardening.md](security-and-finance-hardening.md).

## Finance collection rollout — 8 October 2026

Apply 0139_finance_operation_capabilities before 0140_finance_file_privacy,
with the compatible API and web contracts. Review each user's operation
overrides: default accountants may collect, record expenses, read receipts and
export finance; issuing invoices, credits and reversing payments or expenses
require explicit grants. Confirm current permissions are loaded on every
request and copied into transaction-local app.permissions. Managers must not
grant capabilities they lack or remove/rename a denial to restore defaults.

Exercise selected-invoice collection, balance conflicts and identical retries
in an isolated staging restore. Confirm the older invoice remains unchanged,
the payment/allocation/audit/idempotency response commit together, and printing
does not create another payment. Deny accountant student/attendance report
exports and child documents, including known file IDs and previously uploaded
nonfinancial files. Recheck teacher and parent file access and quarantine.

Revoking financial file access prevents issuing new URLs. Already issued
signed bearer URLs remain valid until their existing 60-second expiry; immediate
revocation of issued links needs an authenticated download design. This local
MVP does not implement custom role creation or refund/discount approval flows.
See [finance-collection-implementation.md](../finance-collection-implementation.md)
for the current implementation and coordinated validation record.

## Maintenance without deletion

The following command returns organization-scoped counts only:

```bash
pnpm --filter @fk/db db:maintenance --organization-id=<organization-uuid>
```

Supply `MAINTENANCE_DATABASE_URL` or `MIGRATION_DATABASE_URL` through the operator
environment. Container equivalent: `node dist/maintenance-cli.js` with the same
organization argument. The output includes four default-partition counts,
retained deleted files, pending/failed scans and expired sessions/account links.
`deletionEnabled` remains false. No health notes, recipient names, URLs or tokens
are printed. Run separately for every active organization.

Configure a daily count inspection and monthly partition creation in the hosting
platform's scheduler. An operator must investigate non-empty default partitions
before creating overlapping partitions. Alert on any default rows and on pending
or failed scans that persist across inspections; correlate counts with worker
health and job failures. The count command does not measure scan age or inspect
object-store inventory, so provider metrics or a scoped investigation are still
required. Record job execution and failures outside product user screens.

The institution must approve retention periods, legal holds, object-version
expiry and session/token cleanup before a destructive cleanup job is introduced.
Determine orphaned objects by reconciling database references with a restricted
bucket inventory, including queued scans and recent uploads. Do not infer an
orphan from a soft-deletion flag alone. Dry-run inventories, an agreed grace
period, a recoverable backup and explicit operator review precede deletion.

## Provider and recovery acceptance

| Gate             | Required evidence                                                                                                     | Local audit status                                                                   |
| ---------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| HTTPS and origin | Real hostname, trusted TLS, origin/CSRF checks and proxy trust configuration                                          | Not exercised against a real provider                                                |
| Private storage  | Block public access; restricted credentials; encryption/versioning; signed expiry; private upload/download            | Local storage tested; provider bucket pending                                        |
| Account delivery | SMTP with certificate verification and delivered activation/reset, or documented manual handover and recovery         | Synthetic/manual paths tested; real delivery pending                                 |
| Encryption       | Key ring shared by API/worker; old fields read; new version writes; resumable rotation; retained queue/backup keys    | Automated rotation tests pass; deployment secret-manager and backup exercise pending |
| Recovery         | Isolated restore of DB, roles, object versions, keys, TOTP and queued notifications; measured recovery time/data loss | Local synthetic DB/files/key and durable event replay passed on 0181. Provider recovery pending. |
| Capacity         | Agreed concurrent users/uploads; p95/5xx/resource/queue metrics; sustained soak and fault recovery                    | Concurrency correctness tested; production capacity pending                          |
| Docker           | Private-context canaries absent; images build; stack smoke and two API replicas pass                                  | CI checks added; Docker unavailable on this machine                                  |
| Accessibility    | Keyboard and screen-reader journeys in both themes and widths, alongside automated checks                             | Browser results in engineering report; full manual certification pending             |

Name the owners and approve SLO, RPO, RTO and retention values before production
release. This file provides acceptance criteria, not fabricated provider results
or invented institutional policy. See [deploy.md](deploy.md) for the actual
deployment and restore commands.
