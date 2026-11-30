-- 0146 — isolated phase 0A legacy snapshots, not live learner records.
-- No automatic backfill, source trigger, runtime permission or public-table change.
-- The owner-only test backfill preserves student UUIDs and reports drift rather
-- than overwriting a captured fact. Unknown end dates and future family rights
-- remain unknown: raw legacy metadata is not a new authorization contract.
-- Rollback (isolated dev/test only): DROP SCHEMA app_foundation CASCADE;
-- public identities, attendance, invoices and payments are not changed.

CREATE SCHEMA app_foundation AUTHORIZATION app_owner;
REVOKE ALL ON SCHEMA app_foundation FROM PUBLIC, app_user, app_readonly;

CREATE TABLE app_foundation.learners (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL,
  legacy_student_id uuid NOT NULL,
  source text NOT NULL DEFAULT 'legacy_snapshot' CHECK (source = 'legacy_snapshot'),
  identity_snapshot jsonb NOT NULL CHECK (jsonb_typeof(identity_snapshot) = 'object'),
  source_fingerprint text NOT NULL CHECK (source_fingerprint ~ '^[0-9a-f]{64}$'),
  captured_at timestamptz NOT NULL DEFAULT now(),
  CHECK (id = legacy_student_id),
  UNIQUE (organization_id, id),
  UNIQUE (organization_id, legacy_student_id)
);

CREATE TABLE app_foundation.nursery_enrollments (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL,
  learner_id uuid NOT NULL,
  legacy_student_id uuid NOT NULL,
  source text NOT NULL DEFAULT 'legacy_snapshot' CHECK (source = 'legacy_snapshot'),
  legacy_snapshot jsonb NOT NULL CHECK (jsonb_typeof(legacy_snapshot) = 'object'),
  source_fingerprint text NOT NULL CHECK (source_fingerprint ~ '^[0-9a-f]{64}$'),
  captured_at timestamptz NOT NULL DEFAULT now(),
  CHECK (id = legacy_student_id AND learner_id = legacy_student_id),
  UNIQUE (organization_id, id),
  UNIQUE (organization_id, legacy_student_id),
  FOREIGN KEY (organization_id, learner_id)
    REFERENCES app_foundation.learners(organization_id, id) ON DELETE RESTRICT
);

CREATE TABLE app_foundation.guardian_links (
  organization_id uuid NOT NULL,
  learner_id uuid NOT NULL,
  legacy_guardian_id uuid NOT NULL,
  source text NOT NULL DEFAULT 'legacy_snapshot' CHECK (source = 'legacy_snapshot'),
  legacy_snapshot jsonb NOT NULL CHECK (jsonb_typeof(legacy_snapshot) = 'object'),
  source_fingerprint text NOT NULL CHECK (source_fingerprint ~ '^[0-9a-f]{64}$'),
  captured_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, learner_id, legacy_guardian_id),
  FOREIGN KEY (organization_id, learner_id)
    REFERENCES app_foundation.learners(organization_id, id) ON DELETE RESTRICT
);

-- FORCE RLS binds app_owner too. The restrictive organization policy must be
-- satisfied even by the owner-only permissive policy; unset context fails closed.
SELECT app.enable_rls('app_foundation.learners');
SELECT app.enable_rls('app_foundation.nursery_enrollments');
SELECT app.enable_rls('app_foundation.guardian_links');
CREATE POLICY snapshot_owner ON app_foundation.learners FOR ALL TO app_owner
  USING (true) WITH CHECK (true);
CREATE POLICY snapshot_owner ON app_foundation.nursery_enrollments FOR ALL TO app_owner
  USING (true) WITH CHECK (true);
CREATE POLICY snapshot_owner ON app_foundation.guardian_links FOR ALL TO app_owner
  USING (true) WITH CHECK (true);

REVOKE ALL ON ALL TABLES IN SCHEMA app_foundation FROM PUBLIC, app_user, app_readonly;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA app_foundation FROM PUBLIC, app_user, app_readonly;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app_foundation FROM PUBLIC, app_user, app_readonly;
ALTER DEFAULT PRIVILEGES FOR ROLE app_owner IN SCHEMA app_foundation
  REVOKE ALL ON TABLES FROM PUBLIC, app_user, app_readonly;
ALTER DEFAULT PRIVILEGES FOR ROLE app_owner IN SCHEMA app_foundation
  REVOKE ALL ON SEQUENCES FROM PUBLIC, app_user, app_readonly;
-- A schema-specific REVOKE does not subtract PostgreSQL's global PUBLIC EXECUTE
-- default for future functions. No function is installed here; denied schema
-- USAGE is the execution boundary. Future functions must explicitly revoke their
-- object grants before any reviewed runtime activation. Global defaults stay intact.
ALTER DEFAULT PRIVILEGES FOR ROLE app_owner IN SCHEMA app_foundation
  REVOKE ALL ON FUNCTIONS FROM PUBLIC, app_user, app_readonly;
