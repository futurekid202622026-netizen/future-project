-- 0002 — organization, branches, users, staff, classes.
--
-- Rollback (dev/test only): DROP TABLE class_teachers, classes, staff_profiles,
--   user_permission_overrides, user_branches, users, branches, organizations CASCADE;

CREATE TABLE organizations (
  id          uuid PRIMARY KEY DEFAULT app.uuid_v7(),
  name        text NOT NULL CHECK (length(btrim(name)) > 0),
  slug        text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,62}$'),
  currency    char(3) NOT NULL DEFAULT 'EGP' CHECK (currency ~ '^[A-Z]{3}$'),
  timezone    text NOT NULL DEFAULT 'Africa/Cairo',
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  created_by  uuid,
  updated_by  uuid
);
SELECT app.attach_standard_triggers('organizations');

CREATE TABLE branches (
  id              uuid PRIMARY KEY DEFAULT app.uuid_v7(),
  organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE RESTRICT,
  name            text NOT NULL CHECK (length(btrim(name)) > 0),
  name_en         text,
  address         text NOT NULL DEFAULT '',
  phone_e164      text CHECK (phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  capacity        integer NOT NULL DEFAULT 50 CHECK (capacity > 0),
  status          text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  manager_user_id uuid, -- FK added below (users does not exist yet)
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  created_by      uuid,
  updated_by      uuid,
  deleted_at      timestamptz,
  UNIQUE (organization_id, id)
);
CREATE UNIQUE INDEX branches_name_uk ON branches (organization_id, lower(name)) WHERE deleted_at IS NULL;
SELECT app.attach_standard_triggers('branches');

CREATE TABLE users (
  id                   uuid PRIMARY KEY DEFAULT app.uuid_v7(),
  organization_id      uuid NOT NULL REFERENCES organizations (id) ON DELETE RESTRICT,
  role                 text NOT NULL CHECK (role IN ('super_admin', 'branch_manager', 'teacher', 'accountant', 'parent')),
  name                 text NOT NULL CHECK (length(btrim(name)) > 0),
  name_normalized      text GENERATED ALWAYS AS (app.normalize_arabic(name)) STORED,
  email                text CHECK (email = lower(email) AND email ~ '^[^@[:space:]]+@[^@[:space:]]+$'),
  phone_e164           text CHECK (phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  -- Hash only; the algorithm is part of the encoded string (argon2id). NULL = not activated yet.
  password_hash        text,
  must_change_password boolean NOT NULL DEFAULT false,
  status               text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  created_by           uuid,
  updated_by           uuid,
  deleted_at           timestamptz,
  CHECK (email IS NOT NULL OR phone_e164 IS NOT NULL),
  UNIQUE (organization_id, id)
);
-- Sign-in identifiers are unique per organization (finding M2: no ambiguous accounts).
CREATE UNIQUE INDEX users_email_uk ON users (organization_id, email) WHERE email IS NOT NULL AND deleted_at IS NULL;
CREATE UNIQUE INDEX users_phone_uk ON users (organization_id, phone_e164) WHERE phone_e164 IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX users_role_idx ON users (organization_id, role) WHERE deleted_at IS NULL;
-- No trigram index on name_normalized: under row-level security the planner cannot use it (ADR-025).
SELECT app.attach_standard_triggers('users');

ALTER TABLE branches
  ADD CONSTRAINT branches_manager_fk FOREIGN KEY (organization_id, manager_user_id)
  REFERENCES users (organization_id, id) ON DELETE RESTRICT;

-- A user can work in several branches; super_admin has none (organization-wide).
CREATE TABLE user_branches (
  organization_id uuid NOT NULL,
  user_id         uuid NOT NULL,
  branch_id       uuid NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  created_by      uuid,
  PRIMARY KEY (user_id, branch_id),
  FOREIGN KEY (organization_id, user_id) REFERENCES users (organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, branch_id) REFERENCES branches (organization_id, id) ON DELETE RESTRICT
);
CREATE INDEX user_branches_branch_idx ON user_branches (organization_id, branch_id);
CREATE TRIGGER trg_stamp_creator BEFORE INSERT ON user_branches FOR EACH ROW EXECUTE FUNCTION app.stamp_creator();

CREATE TABLE user_permission_overrides (
  organization_id uuid NOT NULL,
  user_id         uuid NOT NULL,
  permission      text NOT NULL CHECK (permission IN (
    'dashboard', 'users', 'permissions', 'branches', 'classes', 'students', 'attendance',
    'teachers', 'payroll', 'finance', 'reports', 'lms', 'meetings', 'transport')),
  granted         boolean NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  created_by      uuid,
  updated_by      uuid,
  PRIMARY KEY (user_id, permission),
  FOREIGN KEY (organization_id, user_id) REFERENCES users (organization_id, id) ON DELETE CASCADE
);
SELECT app.attach_standard_triggers('user_permission_overrides');

CREATE TABLE staff_profiles (
  organization_id   uuid NOT NULL,
  user_id           uuid PRIMARY KEY,
  hire_date         date,
  base_salary_minor bigint NOT NULL DEFAULT 0 CHECK (base_salary_minor >= 0),
  currency          char(3) NOT NULL DEFAULT 'EGP' CHECK (currency ~ '^[A-Z]{3}$'),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  created_by        uuid,
  updated_by        uuid,
  FOREIGN KEY (organization_id, user_id) REFERENCES users (organization_id, id) ON DELETE CASCADE
);
SELECT app.attach_standard_triggers('staff_profiles');

CREATE TABLE classes (
  id              uuid PRIMARY KEY DEFAULT app.uuid_v7(),
  organization_id uuid NOT NULL,
  branch_id       uuid NOT NULL,
  name            text NOT NULL CHECK (length(btrim(name)) > 0),
  capacity        integer NOT NULL DEFAULT 20 CHECK (capacity > 0),
  age_min         integer NOT NULL DEFAULT 2 CHECK (age_min >= 0),
  age_max         integer NOT NULL DEFAULT 5,
  status          text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  created_by      uuid,
  updated_by      uuid,
  deleted_at      timestamptz,
  CHECK (age_min <= age_max),
  FOREIGN KEY (organization_id, branch_id) REFERENCES branches (organization_id, id) ON DELETE RESTRICT,
  UNIQUE (organization_id, id),
  -- Lets children pin both tenant and branch to the class with one composite key.
  UNIQUE (id, organization_id, branch_id)
);
CREATE UNIQUE INDEX classes_name_uk ON classes (organization_id, branch_id, lower(name)) WHERE deleted_at IS NULL;
SELECT app.attach_standard_triggers('classes');

CREATE TABLE class_teachers (
  organization_id uuid NOT NULL,
  class_id        uuid NOT NULL,
  user_id         uuid NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  created_by      uuid,
  PRIMARY KEY (class_id, user_id),
  FOREIGN KEY (organization_id, class_id) REFERENCES classes (organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, user_id) REFERENCES users (organization_id, id) ON DELETE CASCADE
);
CREATE INDEX class_teachers_user_idx ON class_teachers (organization_id, user_id);
CREATE TRIGGER trg_stamp_creator BEFORE INSERT ON class_teachers FOR EACH ROW EXECUTE FUNCTION app.stamp_creator();

-- Integrity beyond foreign keys: only teachers teach, and only in a branch they work in.
CREATE FUNCTION app.check_class_teacher() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_role text;
  v_branch uuid;
BEGIN
  SELECT role INTO v_role FROM users WHERE id = NEW.user_id AND organization_id = NEW.organization_id;
  IF v_role IS DISTINCT FROM 'teacher' THEN
    RAISE EXCEPTION 'only users with role teacher can be assigned to a class' USING ERRCODE = 'check_violation';
  END IF;
  SELECT branch_id INTO v_branch FROM classes WHERE id = NEW.class_id AND organization_id = NEW.organization_id;
  IF NOT EXISTS (SELECT 1 FROM user_branches ub WHERE ub.user_id = NEW.user_id AND ub.branch_id = v_branch) THEN
    RAISE EXCEPTION 'the teacher does not work in the class''s branch' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER trg_check_class_teacher BEFORE INSERT ON class_teachers
  FOR EACH ROW EXECUTE FUNCTION app.check_class_teacher();

-- ---------------------------------------------------------------------------
-- Grants. app_user: day-to-day access (RLS narrows it). organizations can be
-- read and renamed at runtime but only created by the owner (provisioning).
-- ---------------------------------------------------------------------------
GRANT SELECT, UPDATE ON organizations TO app_user;
GRANT SELECT ON organizations TO app_readonly;
GRANT SELECT, INSERT, UPDATE, DELETE ON
  branches, users, user_branches, user_permission_overrides, staff_profiles, classes, class_teachers
  TO app_user;
GRANT SELECT ON
  branches, user_branches, user_permission_overrides, staff_profiles, classes, class_teachers
  TO app_readonly;
-- The reporting role never sees credentials.
GRANT SELECT (id, organization_id, role, name, name_normalized, email, phone_e164, status,
              must_change_password, created_at, updated_at, created_by, updated_by, deleted_at)
  ON users TO app_readonly;
