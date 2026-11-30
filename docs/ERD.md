# Database design (ERD)

PostgreSQL 16+ (developed on 18). Written before the migrations, kept in sync with them.
Decisions behind it are in [`DECISIONS.md`](DECISIONS.md) (ADR-020 … ADR-030).

## Conventions (every table unless stated)

| Rule                                                                                                                                                                                                                 | Why                                                                       |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `id uuid` primary key, default `app.uuid_v7()` (time-ordered)                                                                                                                                                        | Index-friendly, unguessable ids, works on PostgreSQL 16 (no native v7)    |
| `organization_id uuid not null` on every tenant table; every other foreign key is **composite with `organization_id`** (`(organization_id, x_id) → x (organization_id, id)`)                                         | A row can never point at another organization's row, even by guessing ids |
| `created_at`, `updated_at` (trigger), `created_by`, `updated_by` (trigger from `app.user_id`; clients cannot set them)                                                                                               | Traceability                                                              |
| `deleted_at` on non-financial entities (soft delete)                                                                                                                                                                 | Recoverability; financial rows are never deleted                          |
| Money: `bigint` minor units (piasters) + `currency char(3)` (`EGP`); amounts `CHECK > 0` (or `<> 0` for reversals)                                                                                                   | No floats                                                                 |
| Text enums are `text` + `CHECK (… IN (…))`; values mirror `@fk/shared`                                                                                                                                               | Easy to evolve, no enum migrations                                        |
| Phones stored as E.164 (`CHECK ~ '^\+[1-9][0-9]{7,14}$'`)                                                                                                                                                            | One canonical form                                                        |
| Names get a generated `name_normalized` (Arabic letters unified, tashkeel and tatweel removed); search is a filtered scan inside the caller visible rows, because a trigram index cannot be used under RLS (ADR-025) | Forgiving Arabic search that stays correct under row-level security       |
| Sensitive values (national id, health notes) are encrypted in the application (AES-256-GCM, key from env/KMS) and stored as text; the database never sees the key                                                    | Column-level encryption without trusting database logs                    |
| **RLS enabled and forced** on every table. A `RESTRICTIVE` policy enforces `organization_id = app.org_id()`; `PERMISSIVE` policies grant per role. No policy ⇒ no access                                             | Defense in depth behind the application's own checks                      |
| Append-only tables (`invoices`, `payments`, `payment_allocations`, `expenses`, `payroll_payouts`, `audit_logs`): no `UPDATE`/`DELETE` grant **and** a trigger that raises (incl. `TRUNCATE`)                         | Corrections are reversing entries                                         |
| Time-series tables (`student_attendance`, `staff_attendance`, `audit_logs`, `notifications`) are range-partitioned by month                                                                                          | Fast pruning, cheap retention                                             |

## Roles in the database

| Role           | Used by         | Notes                                                                       |
| -------------- | --------------- | --------------------------------------------------------------------------- |
| `app_owner`    | migrations only | Owns the schema; subject to RLS too (`FORCE`); can provision organizations  |
| `app_user`     | API and worker  | `NOBYPASSRLS`; grants per table; no `UPDATE`/`DELETE` on append-only tables |
| `app_readonly` | reporting / BI  | `SELECT` only, read-only transactions, still subject to RLS                 |

Per-request context (set with `set_config(..., true)` inside one transaction, safe with PgBouncer transaction mode):
`app.org_id`, `app.user_id`, `app.role`, `app.branch_ids`, `app.class_ids`, `app.student_ids`.
For a **teacher** `class_ids` are the classes they teach; for a **parent** `student_ids` are their linked children
(active links only) and `class_ids` are those children's classes.

## Diagram — organisation, people, structure

```mermaid
erDiagram
  organizations ||--o{ branches : has
  organizations ||--o{ users : has
  branches ||--o{ classes : has
  users ||--o{ user_branches : "works in"
  branches ||--o{ user_branches : ""
  users ||--o{ user_permission_overrides : has
  users ||--o| staff_profiles : has
  classes ||--o{ class_teachers : ""
  users ||--o{ class_teachers : teaches
  branches ||--o{ students : enrolls
  classes ||--o{ students : contains
  students ||--o{ student_guardians : ""
  guardians ||--o{ student_guardians : ""
  users |o--o| guardians : "parent login"
  guardians ||--o| guardian_identity : "national id (encrypted)"
  students ||--o| student_health : "health (encrypted)"
  students ||--o| student_enrollment : "fees, flags"
  students ||--o{ pickup_authorizations : ""
  files }o--o| students : "photo / documents"

  organizations { uuid id PK
    text name
    text slug UK
    char3 currency
    text timezone }
  branches { uuid id PK
    uuid organization_id FK
    text name
    int capacity
    text status
    uuid manager_user_id FK }
  users { uuid id PK
    uuid organization_id FK
    text role
    text email "unique per org, lower-cased"
    text phone_e164 "unique per org"
    text password_hash
    text status
    bool must_change_password
    text name_normalized "generated" }
  classes { uuid id PK
    uuid branch_id FK
    text name "unique per branch"
    int capacity
    int age_min
    int age_max }
  students { uuid id PK
    uuid branch_id FK
    uuid class_id FK
    text name
    text name_normalized "generated"
    date dob
    text status }
  guardians { uuid id PK
    uuid user_id FK
    text name
    text phone_e164 }
```

## Diagram — academic activity

```mermaid
erDiagram
  students ||--o{ student_attendance : ""
  classes ||--o{ student_attendance : ""
  users ||--o{ staff_attendance : ""
  students ||--o{ evaluations : ""
  evaluations ||--o{ evaluation_scores : ""
  students ||--o{ behavior_notes : ""
  classes ||--o{ lms_subjects : ""
  lms_subjects ||--o{ lms_lessons : ""
  lms_subjects ||--o{ lms_textbooks : ""
  lms_textbooks |o--o{ lms_lessons : "pages"
  branches ||--o{ meetings : ""
  branches ||--o{ transport_routes : ""
  transport_routes ||--o{ transport_route_students : ""
  students ||--o{ transport_route_students : ""
  users ||--o{ notifications : receives

  student_attendance { uuid id PK
    date date "partition key"
    uuid student_id FK
    uuid class_id FK
    text status "present|absent|late"
    timestamptz check_in
    timestamptz check_out }
  evaluations { uuid id PK
    uuid student_id FK
    date period_month "first day of month"
    text age_group }
  evaluation_scores { uuid evaluation_id FK
    text criterion
    int score "0..5" }
```

`student_attendance` is unique on **(organization_id, student_id, date)** — stricter than the prompt's
`(class_id, student_id, date)` (a child is in one class per day), which it therefore also satisfies (ADR-024).

## Diagram — money (append-only ledger)

```mermaid
erDiagram
  students ||--o{ invoices : "is billed"
  invoices ||--o{ payment_allocations : "paid by"
  payments ||--o{ payment_allocations : "covers"
  students |o--o{ payments : "pays"
  invoices |o--o| invoices : "reverses"
  payments |o--o| payments : "reverses"
  branches ||--o{ expenses : ""
  expenses |o--o| expenses : "reverses"
  users ||--o{ payroll_records : "salary of"
  payroll_records ||--o{ payroll_adjustments : ""
  payroll_records ||--o{ payroll_payouts : "paid by"

  invoices { uuid id PK
    uuid student_id FK
    uuid branch_id FK
    text fee_type
    bigint amount_minor "negative = credit note"
    date due_date
    uuid reverses_invoice_id FK }
  payments { uuid id PK
    uuid student_id FK "null = canteen/other income"
    text income_type
    bigint amount_minor "negative = refund/reversal"
    text method
    timestamptz paid_at
    uuid reverses_payment_id FK }
  payment_allocations { uuid payment_id FK
    uuid invoice_id FK
    bigint amount_minor }
  expenses { uuid id PK
    text category
    bigint amount_minor
    date spent_on
    uuid reverses_expense_id FK }
```

Derived, not stored: an invoice's **balance** and **overdue** state (view `invoice_balances`, `security_invoker`
so RLS applies). The old `due | paid | overdue` status column is gone; "mark as paid" becomes "record a payment".

## Diagram — audit, files

```mermaid
erDiagram
  users ||--o{ audit_logs : acts
  branches |o--o{ audit_logs : ""
  files }o--|| users : uploaded_by

  audit_logs { uuid id PK
    timestamptz at "partition key"
    uuid actor_id
    text action
    text entity
    uuid entity_id
    jsonb before_data
    jsonb after_data
    inet ip
    text user_agent }
  files { uuid id PK
    text storage_key UK "random 128-bit"
    text purpose
    text mime
    bigint size_bytes
    text sha256 }
```

## Who can touch what (enforced by RLS)

`R` read, `W` write (insert/update), `A` append only, `—` nothing. "branch" = rows whose `branch_id` is in the actor's branches.
"own" = own classes (teacher) or own children (parent).

| Table                                     | super_admin | branch_manager                           | accountant               | teacher                    | parent                               |
| ----------------------------------------- | ----------- | ---------------------------------------- | ------------------------ | -------------------------- | ------------------------------------ |
| organizations                             | R           | R                                        | R                        | R                          | R                                    |
| branches                                  | RW          | R (own branch)                           | R (own branch)           | R (own branch)             | R (children's branch)                |
| users                                     | RW          | RW staff in branch (not managers/admins) | R staff in branch        | R self                     | R self                               |
| classes, class_teachers                   | RW          | RW branch                                | R branch                 | R own                      | R own                                |
| students, student_enrollment (fees)       | RW          | RW branch                                | R branch (enrollment: R) | R own (enrollment: —)      | R own children (enrollment: —)       |
| guardians, student_guardians              | RW          | RW branch                                | R branch                 | R guardians of own classes | R self                               |
| guardian_identity, student_health         | RW          | RW branch                                | —                        | health: R own; identity: — | —                                    |
| attendance, evaluations, behavior_notes   | RW          | RW branch                                | —                        | RW own                     | R own children                       |
| staff_attendance                          | RW          | RW branch                                | R branch                 | R self                     | —                                    |
| pickup_authorizations                     | RW          | RW branch                                | —                        | R own                      | R own children                       |
| invoices, payments, allocations, expenses | A           | A branch                                 | A branch                 | —                          | —                                    |
| payroll_*                                 | RW          | RW branch                                | RW branch                | R own payslip              | —                                    |
| lms_*                                     | RW          | RW branch                                | —                        | RW own classes             | R published, own classes             |
| meetings                                  | RW          | RW branch                                | —                        | R audience                 | R audience                           |
| transport_*                               | RW          | RW branch                                | —                        | —                          | —                                    |
| files                                     | RW          | RW branch                                | receipts only            | R own-class files          | R own children's photo / class files |
| audit_logs                                | R, A        | R branch, A                              | A                        | A                          | A                                    |
| notifications                             | RW          | own                                      | own                      | own                        | own                                  |

Anything not listed as allowed is denied. These defaults follow the legacy permission model plus the master prompt's
rules; the application's `can()` layer (Phase 3) adds finer permission keys on top, never beyond what RLS allows.
