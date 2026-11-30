-- 0004 — attendance, evaluations, behavior, curriculum (LMS), meetings, transport.
--
-- Rollback (dev/test only): DROP TABLE transport_route_students, transport_routes, meetings,
--   lms_lessons, lms_textbooks, lms_subjects, behavior_notes, evaluation_scores, evaluations,
--   staff_attendance, student_attendance CASCADE;

-- ---------------------------------------------------------------------------
-- Attendance (range-partitioned by month; partitions are created by
-- app.ensure_month_partitions and kept ahead by the maintenance job).
-- One row per child per day (ADR-024): stricter than (class, student, date).
-- ---------------------------------------------------------------------------
CREATE TABLE student_attendance (
  id              uuid NOT NULL DEFAULT app.uuid_v7(),
  organization_id uuid NOT NULL,
  branch_id       uuid NOT NULL,
  class_id        uuid NOT NULL,
  student_id      uuid NOT NULL,
  date            date NOT NULL,
  status          text NOT NULL CHECK (status IN ('present', 'absent', 'late')),
  check_in        timestamptz,
  check_out       timestamptz,
  note            text NOT NULL DEFAULT '' CHECK (length(note) <= 1000),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  created_by      uuid,
  updated_by      uuid,
  PRIMARY KEY (id, date),
  UNIQUE (organization_id, student_id, date),
  CHECK (check_out IS NULL OR check_in IS NULL OR check_out >= check_in),
  FOREIGN KEY (organization_id, student_id) REFERENCES students (organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (class_id, organization_id, branch_id) REFERENCES classes (id, organization_id, branch_id) ON DELETE RESTRICT
) PARTITION BY RANGE (date);
CREATE INDEX student_attendance_class_day_idx ON student_attendance (organization_id, class_id, date);
CREATE INDEX student_attendance_branch_day_idx ON student_attendance (organization_id, branch_id, date);
SELECT app.attach_standard_triggers('student_attendance');

CREATE TABLE staff_attendance (
  id              uuid NOT NULL DEFAULT app.uuid_v7(),
  organization_id uuid NOT NULL,
  branch_id       uuid NOT NULL,
  user_id         uuid NOT NULL,
  date            date NOT NULL,
  status          text NOT NULL CHECK (status IN ('present', 'absent', 'late')),
  check_in        timestamptz,
  check_out       timestamptz,
  note            text NOT NULL DEFAULT '' CHECK (length(note) <= 1000),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  created_by      uuid,
  updated_by      uuid,
  PRIMARY KEY (id, date),
  UNIQUE (organization_id, user_id, date),
  CHECK (check_out IS NULL OR check_in IS NULL OR check_out >= check_in),
  FOREIGN KEY (organization_id, user_id) REFERENCES users (organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, branch_id) REFERENCES branches (organization_id, id) ON DELETE RESTRICT
) PARTITION BY RANGE (date);
CREATE INDEX staff_attendance_branch_day_idx ON staff_attendance (organization_id, branch_id, date);
SELECT app.attach_standard_triggers('staff_attendance');

-- Partitions: from the start of last year to two years ahead, plus a DEFAULT.
SELECT app.ensure_month_partitions('student_attendance', (date_trunc('year', current_date) - interval '1 year')::date, (current_date + interval '24 months')::date);
SELECT app.ensure_month_partitions('staff_attendance', (date_trunc('year', current_date) - interval '1 year')::date, (current_date + interval '24 months')::date);

-- ---------------------------------------------------------------------------
-- Evaluations and behavior
-- ---------------------------------------------------------------------------
CREATE TABLE evaluations (
  id              uuid PRIMARY KEY DEFAULT app.uuid_v7(),
  organization_id uuid NOT NULL,
  branch_id       uuid NOT NULL,
  student_id      uuid NOT NULL,
  period_month    date NOT NULL CHECK (extract(day FROM period_month) = 1),
  age_group       text NOT NULL DEFAULT 'general',
  overall_note    text NOT NULL DEFAULT '',
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  created_by      uuid,
  updated_by      uuid,
  deleted_at      timestamptz,
  FOREIGN KEY (organization_id, student_id) REFERENCES students (organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, branch_id) REFERENCES branches (organization_id, id) ON DELETE RESTRICT,
  UNIQUE (organization_id, id)
);
CREATE UNIQUE INDEX evaluations_student_month_uk ON evaluations (organization_id, student_id, period_month) WHERE deleted_at IS NULL;
CREATE INDEX evaluations_branch_idx ON evaluations (organization_id, branch_id, period_month);
SELECT app.attach_standard_triggers('evaluations');

CREATE TABLE evaluation_scores (
  organization_id uuid NOT NULL,
  evaluation_id   uuid NOT NULL,
  criterion       text NOT NULL CHECK (length(btrim(criterion)) > 0),
  score           smallint NOT NULL CHECK (score BETWEEN 0 AND 5),
  note            text NOT NULL DEFAULT '',
  PRIMARY KEY (evaluation_id, criterion),
  FOREIGN KEY (organization_id, evaluation_id) REFERENCES evaluations (organization_id, id) ON DELETE CASCADE
);

CREATE TABLE behavior_notes (
  id              uuid PRIMARY KEY DEFAULT app.uuid_v7(),
  organization_id uuid NOT NULL,
  branch_id       uuid NOT NULL,
  student_id      uuid NOT NULL,
  type            text NOT NULL CHECK (type IN ('positive', 'negative')),
  description     text NOT NULL CHECK (length(btrim(description)) > 0),
  occurred_on     date NOT NULL DEFAULT current_date,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  created_by      uuid,
  updated_by      uuid,
  deleted_at      timestamptz,
  FOREIGN KEY (organization_id, student_id) REFERENCES students (organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, branch_id) REFERENCES branches (organization_id, id) ON DELETE RESTRICT
);
CREATE INDEX behavior_notes_student_idx ON behavior_notes (organization_id, student_id, occurred_on DESC) WHERE deleted_at IS NULL;
SELECT app.attach_standard_triggers('behavior_notes');

-- ---------------------------------------------------------------------------
-- Curriculum
-- ---------------------------------------------------------------------------
CREATE TABLE lms_subjects (
  id              uuid PRIMARY KEY DEFAULT app.uuid_v7(),
  organization_id uuid NOT NULL,
  branch_id       uuid NOT NULL,
  class_id        uuid NOT NULL,
  name            text NOT NULL CHECK (length(btrim(name)) > 0),
  sort_order      integer NOT NULL DEFAULT 0,
  status          text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  created_by      uuid,
  updated_by      uuid,
  deleted_at      timestamptz,
  FOREIGN KEY (class_id, organization_id, branch_id) REFERENCES classes (id, organization_id, branch_id) ON DELETE RESTRICT,
  UNIQUE (organization_id, id)
);
CREATE UNIQUE INDEX lms_subjects_name_uk ON lms_subjects (organization_id, class_id, lower(name)) WHERE deleted_at IS NULL;
SELECT app.attach_standard_triggers('lms_subjects');

CREATE TABLE lms_textbooks (
  id              uuid PRIMARY KEY DEFAULT app.uuid_v7(),
  organization_id uuid NOT NULL,
  branch_id       uuid NOT NULL,
  class_id        uuid NOT NULL,
  subject_id      uuid NOT NULL,
  title           text NOT NULL CHECK (length(btrim(title)) > 0),
  file_id         uuid,
  notes           text NOT NULL DEFAULT '',
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  created_by      uuid,
  updated_by      uuid,
  deleted_at      timestamptz,
  FOREIGN KEY (class_id, organization_id, branch_id) REFERENCES classes (id, organization_id, branch_id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, subject_id) REFERENCES lms_subjects (organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, file_id) REFERENCES files (organization_id, id) ON DELETE SET NULL (file_id),
  UNIQUE (organization_id, id)
);
CREATE INDEX lms_textbooks_subject_idx ON lms_textbooks (organization_id, subject_id) WHERE deleted_at IS NULL;
SELECT app.attach_standard_triggers('lms_textbooks');

CREATE TABLE lms_lessons (
  id               uuid PRIMARY KEY DEFAULT app.uuid_v7(),
  organization_id  uuid NOT NULL,
  branch_id        uuid NOT NULL,
  class_id         uuid NOT NULL,
  subject_id       uuid NOT NULL,
  title            text NOT NULL CHECK (length(btrim(title)) > 0),
  sort_order       integer NOT NULL DEFAULT 0,
  published        boolean NOT NULL DEFAULT false,
  pdf_file_id      uuid,
  video_url        text CHECK (video_url ~ '^https://'),
  quiz_url         text CHECK (quiz_url ~ '^https://'),
  meeting_url      text CHECK (meeting_url ~ '^https://'),
  homework_text    text NOT NULL DEFAULT '',
  homework_due_at  timestamptz,
  textbook_id      uuid,
  page_from        integer CHECK (page_from >= 0),
  page_to          integer CHECK (page_to >= 0),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  created_by       uuid,
  updated_by       uuid,
  deleted_at       timestamptz,
  CHECK (page_to IS NULL OR page_from IS NULL OR page_to >= page_from),
  FOREIGN KEY (class_id, organization_id, branch_id) REFERENCES classes (id, organization_id, branch_id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, subject_id) REFERENCES lms_subjects (organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, textbook_id) REFERENCES lms_textbooks (organization_id, id) ON DELETE SET NULL (textbook_id),
  FOREIGN KEY (organization_id, pdf_file_id) REFERENCES files (organization_id, id) ON DELETE SET NULL (pdf_file_id)
);
CREATE INDEX lms_lessons_subject_idx ON lms_lessons (organization_id, subject_id, sort_order) WHERE deleted_at IS NULL;
CREATE INDEX lms_lessons_class_idx ON lms_lessons (organization_id, class_id) WHERE deleted_at IS NULL AND published;
SELECT app.attach_standard_triggers('lms_lessons');

-- ---------------------------------------------------------------------------
-- Meetings and transport
-- ---------------------------------------------------------------------------
CREATE TABLE meetings (
  id              uuid PRIMARY KEY DEFAULT app.uuid_v7(),
  organization_id uuid NOT NULL,
  branch_id       uuid NOT NULL,
  title           text NOT NULL CHECK (length(btrim(title)) > 0),
  audience        text NOT NULL DEFAULT 'both' CHECK (audience IN ('parents', 'teachers', 'both')),
  meeting_url     text CHECK (meeting_url ~ '^https://'),
  starts_at       timestamptz NOT NULL,
  notes           text NOT NULL DEFAULT '',
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  created_by      uuid,
  updated_by      uuid,
  deleted_at      timestamptz,
  FOREIGN KEY (organization_id, branch_id) REFERENCES branches (organization_id, id) ON DELETE RESTRICT
);
CREATE INDEX meetings_branch_idx ON meetings (organization_id, branch_id, starts_at DESC) WHERE deleted_at IS NULL;
SELECT app.attach_standard_triggers('meetings');

CREATE TABLE transport_routes (
  id               uuid PRIMARY KEY DEFAULT app.uuid_v7(),
  organization_id  uuid NOT NULL,
  branch_id        uuid NOT NULL,
  name             text NOT NULL CHECK (length(btrim(name)) > 0),
  bus_name         text NOT NULL DEFAULT '',
  driver_user_id   uuid,
  driver_name      text NOT NULL DEFAULT '',
  kind             text NOT NULL DEFAULT 'round_trip' CHECK (kind IN ('to_nursery', 'from_nursery', 'round_trip', 'trip')),
  fee_minor        bigint NOT NULL DEFAULT 0 CHECK (fee_minor >= 0),
  currency         char(3) NOT NULL DEFAULT 'EGP' CHECK (currency ~ '^[A-Z]{3}$'),
  duration_months  integer NOT NULL DEFAULT 1 CHECK (duration_months >= 0),
  notes            text NOT NULL DEFAULT '',
  status           text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  created_by       uuid,
  updated_by       uuid,
  deleted_at       timestamptz,
  FOREIGN KEY (organization_id, branch_id) REFERENCES branches (organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, driver_user_id) REFERENCES users (organization_id, id) ON DELETE SET NULL (driver_user_id),
  UNIQUE (organization_id, id)
);
SELECT app.attach_standard_triggers('transport_routes');

CREATE TABLE transport_route_students (
  organization_id uuid NOT NULL,
  route_id        uuid NOT NULL,
  student_id      uuid NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  created_by      uuid,
  PRIMARY KEY (route_id, student_id),
  FOREIGN KEY (organization_id, route_id) REFERENCES transport_routes (organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, student_id) REFERENCES students (organization_id, id) ON DELETE CASCADE
);
CREATE INDEX transport_route_students_student_idx ON transport_route_students (student_id);
CREATE TRIGGER trg_stamp_creator BEFORE INSERT ON transport_route_students FOR EACH ROW EXECUTE FUNCTION app.stamp_creator();

-- Finding N2: a route may only carry students of its own branch.
CREATE FUNCTION app.check_route_student_branch() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT branch_id FROM transport_routes WHERE id = NEW.route_id AND organization_id = NEW.organization_id)
     IS DISTINCT FROM
     (SELECT branch_id FROM students WHERE id = NEW.student_id AND organization_id = NEW.organization_id) THEN
    RAISE EXCEPTION 'student and transport route belong to different branches' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER trg_check_branch BEFORE INSERT ON transport_route_students
  FOR EACH ROW EXECUTE FUNCTION app.check_route_student_branch();

GRANT SELECT, INSERT, UPDATE, DELETE ON
  student_attendance, staff_attendance, evaluations, evaluation_scores, behavior_notes,
  lms_subjects, lms_textbooks, lms_lessons, meetings, transport_routes, transport_route_students
  TO app_user;
GRANT SELECT ON
  student_attendance, staff_attendance, evaluations, evaluation_scores, behavior_notes,
  lms_subjects, lms_textbooks, lms_lessons, meetings, transport_routes, transport_route_students
  TO app_readonly;
