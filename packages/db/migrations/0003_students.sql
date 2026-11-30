-- 0003 — files, students, guardians and everything attached to a student.
--
-- Rollback (dev/test only): DROP TABLE pickup_authorizations, student_enrollment, student_health,
--   guardian_identity, student_guardians, guardians, students, files CASCADE;

-- File metadata only. The bytes live in a private object-storage bucket under
-- `storage_key` (random 128-bit, hex) and are handed out as short-lived signed
-- URLs after an authorization check (Phase 3). Who may see a file follows from
-- the rows that reference it (see the RLS policy for files).
CREATE TABLE files (
  id              uuid PRIMARY KEY DEFAULT app.uuid_v7(),
  organization_id uuid NOT NULL,
  branch_id       uuid NOT NULL,
  purpose         text NOT NULL CHECK (purpose IN (
    'student_photo', 'guardian_id', 'birth_certificate', 'payment_receipt',
    'expense_attachment', 'lms_lesson', 'lms_textbook')),
  storage_key     text NOT NULL UNIQUE CHECK (storage_key ~ '^[a-f0-9]{32}$'),
  mime            text NOT NULL CHECK (mime IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  size_bytes      bigint NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 15 * 1024 * 1024),
  sha256          text NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  -- Antivirus hook (worker): files are served only once `clean`.
  scan_status     text NOT NULL DEFAULT 'pending' CHECK (scan_status IN ('pending', 'clean', 'infected', 'failed')),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  created_by      uuid,
  updated_by      uuid,
  deleted_at      timestamptz,
  FOREIGN KEY (organization_id, branch_id) REFERENCES branches (organization_id, id) ON DELETE RESTRICT,
  UNIQUE (organization_id, id)
);
CREATE INDEX files_branch_idx ON files (organization_id, branch_id, purpose) WHERE deleted_at IS NULL;
CREATE INDEX files_creator_idx ON files (created_by, created_at DESC);
SELECT app.attach_standard_triggers('files');

CREATE TABLE students (
  id              uuid PRIMARY KEY DEFAULT app.uuid_v7(),
  organization_id uuid NOT NULL,
  branch_id       uuid NOT NULL,
  class_id        uuid,
  name            text NOT NULL CHECK (length(btrim(name)) > 0),
  name_normalized text GENERATED ALWAYS AS (app.normalize_arabic(name)) STORED,
  dob             date NOT NULL CHECK (dob >= DATE '2000-01-01'),
  gender          text CHECK (gender IN ('boy', 'girl')),
  address         text NOT NULL DEFAULT '',
  photo_file_id   uuid,
  status          text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'withdrawn')),
  enrollment_date date NOT NULL DEFAULT current_date,
  withdrawn_on    date,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  created_by      uuid,
  updated_by      uuid,
  deleted_at      timestamptz,
  CHECK ((status = 'withdrawn') = (withdrawn_on IS NOT NULL)),
  FOREIGN KEY (organization_id, branch_id) REFERENCES branches (organization_id, id) ON DELETE RESTRICT,
  -- The class must belong to the same branch as the student.
  FOREIGN KEY (class_id, organization_id, branch_id) REFERENCES classes (id, organization_id, branch_id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, photo_file_id) REFERENCES files (organization_id, id) ON DELETE SET NULL (photo_file_id),
  UNIQUE (organization_id, id)
);
CREATE INDEX students_branch_name_idx ON students (organization_id, branch_id, name_normalized) WHERE deleted_at IS NULL;
CREATE INDEX students_class_idx ON students (organization_id, class_id) WHERE deleted_at IS NULL;
CREATE INDEX students_status_idx ON students (organization_id, branch_id, status) WHERE deleted_at IS NULL;
SELECT app.attach_standard_triggers('students');

CREATE TABLE guardians (
  id              uuid PRIMARY KEY DEFAULT app.uuid_v7(),
  organization_id uuid NOT NULL,
  -- Set when this guardian has a parent-portal login.
  user_id         uuid,
  name            text NOT NULL CHECK (length(btrim(name)) > 0),
  name_normalized text GENERATED ALWAYS AS (app.normalize_arabic(name)) STORED,
  phone_e164      text NOT NULL CHECK (phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  email           text CHECK (email = lower(email) AND email ~ '^[^@[:space:]]+@[^@[:space:]]+$'),
  job             text NOT NULL DEFAULT '',
  qualification   text NOT NULL DEFAULT '',
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  created_by      uuid,
  updated_by      uuid,
  deleted_at      timestamptz,
  FOREIGN KEY (organization_id, user_id) REFERENCES users (organization_id, id) ON DELETE RESTRICT,
  UNIQUE (organization_id, id)
);
-- One person per phone number. Siblings share one guardian row; a changed phone
-- is a different person and gets a new row and link (finding M5).
CREATE UNIQUE INDEX guardians_phone_uk ON guardians (organization_id, phone_e164) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX guardians_user_uk ON guardians (organization_id, user_id) WHERE user_id IS NOT NULL AND deleted_at IS NULL;
SELECT app.attach_standard_triggers('guardians');

CREATE TABLE student_guardians (
  organization_id uuid NOT NULL,
  student_id      uuid NOT NULL,
  guardian_id     uuid NOT NULL,
  relation        text NOT NULL CHECK (relation IN ('father', 'mother', 'guardian', 'other')),
  is_primary      boolean NOT NULL DEFAULT false,
  can_pickup      boolean NOT NULL DEFAULT true,
  -- Never deleted: an ended link keeps the history (who had access until when).
  active          boolean NOT NULL DEFAULT true,
  started_at      timestamptz NOT NULL DEFAULT now(),
  ended_at        timestamptz,
  ended_reason    text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  created_by      uuid,
  updated_by      uuid,
  PRIMARY KEY (student_id, guardian_id),
  CHECK (active = (ended_at IS NULL)),
  CHECK (NOT is_primary OR active),
  FOREIGN KEY (organization_id, student_id) REFERENCES students (organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, guardian_id) REFERENCES guardians (organization_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX student_guardians_primary_uk ON student_guardians (student_id) WHERE is_primary AND active;
CREATE INDEX student_guardians_guardian_idx ON student_guardians (guardian_id) WHERE active;
SELECT app.attach_standard_triggers('student_guardians');

-- Sensitive: encrypted in the application (AES-256-GCM) before it reaches the database.
CREATE TABLE guardian_identity (
  organization_id        uuid NOT NULL,
  guardian_id            uuid PRIMARY KEY,
  national_id_encrypted  text CHECK (national_id_encrypted ~ '^v[0-9]+:'),
  id_front_file_id       uuid,
  id_back_file_id        uuid,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  created_by             uuid,
  updated_by             uuid,
  FOREIGN KEY (organization_id, guardian_id) REFERENCES guardians (organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, id_front_file_id) REFERENCES files (organization_id, id) ON DELETE SET NULL (id_front_file_id),
  FOREIGN KEY (organization_id, id_back_file_id) REFERENCES files (organization_id, id) ON DELETE SET NULL (id_back_file_id)
);
SELECT app.attach_standard_triggers('guardian_identity');

CREATE TABLE student_health (
  organization_id     uuid NOT NULL,
  student_id          uuid PRIMARY KEY,
  diseases_encrypted  text CHECK (diseases_encrypted ~ '^v[0-9]+:'),
  allergies_encrypted text CHECK (allergies_encrypted ~ '^v[0-9]+:'),
  notes_encrypted     text CHECK (notes_encrypted ~ '^v[0-9]+:'),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  created_by          uuid,
  updated_by          uuid,
  FOREIGN KEY (organization_id, student_id) REFERENCES students (organization_id, id) ON DELETE CASCADE
);
SELECT app.attach_standard_triggers('student_health');

CREATE TABLE student_enrollment (
  organization_id            uuid NOT NULL,
  student_id                 uuid PRIMARY KEY,
  consent_at                 timestamptz,
  fee_cycle                  text CHECK (fee_cycle IN ('monthly', 'annual')),
  shift                      text CHECK (shift IN ('morning', 'evening', 'both')),
  monthly_fee_minor          bigint NOT NULL DEFAULT 0 CHECK (monthly_fee_minor >= 0),
  annual_fee_minor           bigint NOT NULL DEFAULT 0 CHECK (annual_fee_minor >= 0),
  currency                   char(3) NOT NULL DEFAULT 'EGP' CHECK (currency ~ '^[A-Z]{3}$'),
  delivery_method            text CHECK (delivery_method IN ('nursery', 'guardian')),
  birth_certificate_received boolean NOT NULL DEFAULT false,
  birth_certificate_file_id  uuid,
  received_uniform           boolean NOT NULL DEFAULT false,
  received_books             boolean NOT NULL DEFAULT false,
  enrollment_payment_method  text CHECK (enrollment_payment_method IN ('cash', 'wallet')),
  payment_receipt_file_id    uuid,
  created_at                 timestamptz NOT NULL DEFAULT now(),
  updated_at                 timestamptz NOT NULL DEFAULT now(),
  created_by                 uuid,
  updated_by                 uuid,
  FOREIGN KEY (organization_id, student_id) REFERENCES students (organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, birth_certificate_file_id) REFERENCES files (organization_id, id) ON DELETE SET NULL (birth_certificate_file_id),
  FOREIGN KEY (organization_id, payment_receipt_file_id) REFERENCES files (organization_id, id) ON DELETE SET NULL (payment_receipt_file_id)
);
SELECT app.attach_standard_triggers('student_enrollment');

-- People (besides the guardians) allowed to collect the child.
CREATE TABLE pickup_authorizations (
  id              uuid PRIMARY KEY DEFAULT app.uuid_v7(),
  organization_id uuid NOT NULL,
  student_id      uuid NOT NULL,
  name            text NOT NULL CHECK (length(btrim(name)) > 0),
  relation        text NOT NULL DEFAULT '',
  phone_e164      text CHECK (phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  created_by      uuid,
  updated_by      uuid,
  deleted_at      timestamptz,
  FOREIGN KEY (organization_id, student_id) REFERENCES students (organization_id, id) ON DELETE CASCADE
);
CREATE INDEX pickup_authorizations_student_idx ON pickup_authorizations (student_id) WHERE deleted_at IS NULL;
SELECT app.attach_standard_triggers('pickup_authorizations');

GRANT SELECT, INSERT, UPDATE, DELETE ON
  files, students, guardians, student_guardians, guardian_identity, student_health,
  student_enrollment, pickup_authorizations
  TO app_user;
-- Reporting: no health data, no identity data, no storage keys.
GRANT SELECT ON students, guardians, student_guardians, student_enrollment, pickup_authorizations TO app_readonly;
GRANT SELECT (id, organization_id, branch_id, purpose, mime, size_bytes, scan_status, created_at, deleted_at)
  ON files TO app_readonly;
