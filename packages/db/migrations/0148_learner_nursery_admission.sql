-- 0148: attach an existing independent learner to the legacy nursery workflow.
-- Keep the learner UUID/provenance and all historical service/ledger links.
-- Rollback: restore the accepted pre-0148 backup on a separate database and
-- reconcile admissions created after it. Never delete nursery rows to undo an
-- accepted admission. Rehearse migration/restore on an isolated clone first.

CREATE FUNCTION app.learner_nursery_admission_write() RETURNS boolean
LANGUAGE sql STABLE PARALLEL SAFE AS $$
  SELECT coalesce(app.learner_identity_write()
    AND app.has_permission('students') AND app.has_permission('students.read')
    AND app.has_permission('students.write'), false)
$$;

CREATE TABLE learner_nursery_admission_commands (
  organization_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  operation_key uuid NOT NULL,
  payload_hash text NOT NULL CHECK (payload_hash ~ '^[0-9a-f]{64}$'),
  learner_id uuid NOT NULL,
  expected_revision bigint NOT NULL CHECK (expected_revision > 0),
  branch_id uuid NOT NULL,
  class_id uuid,
  enrollment_date date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid,
  PRIMARY KEY (organization_id, actor_id, operation_key),
  UNIQUE (organization_id, learner_id),
  FOREIGN KEY (organization_id, actor_id)
    REFERENCES users(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, learner_id)
    REFERENCES learners(organization_id, id) ON DELETE RESTRICT,
  -- The receipt authorizes the bridge before INSERT, but cannot persist alone.
  FOREIGN KEY (organization_id, learner_id)
    REFERENCES students(organization_id, id) ON DELETE RESTRICT
    DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY (organization_id, branch_id)
    REFERENCES branches(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (class_id, organization_id, branch_id)
    REFERENCES classes(id, organization_id, branch_id) ON DELETE RESTRICT
);
SELECT app.make_append_only('learner_nursery_admission_commands');
SELECT app.enable_rls('learner_nursery_admission_commands');
CREATE POLICY learner_admission_actor_read ON learner_nursery_admission_commands FOR SELECT
  USING (app.learner_nursery_admission_write() AND actor_id = app.user_id());
CREATE POLICY learner_admission_actor_insert ON learner_nursery_admission_commands FOR INSERT
  WITH CHECK (app.learner_nursery_admission_write() AND actor_id = app.user_id()
    AND EXISTS (SELECT 1 FROM learners l WHERE l.id = learner_id
      AND l.origin = 'independent' AND l.revision = expected_revision));
CREATE POLICY learner_admission_bridge_read ON learner_nursery_admission_commands FOR SELECT TO app_owner
  USING (pg_trigger_depth() > 0);
GRANT SELECT, INSERT ON learner_nursery_admission_commands TO app_user;
REVOKE ALL ON learner_nursery_admission_commands FROM PUBLIC, app_readonly;

-- A CHECK cannot query the backing service. Preserve the old denial for a
-- standalone independent photo and allow only the exact student mirror below.
ALTER TABLE learners DROP CONSTRAINT learners_check1;
CREATE OR REPLACE FUNCTION app.guard_learner_identity() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_RELID <> 'public.learners'::regclass OR TG_LEVEL <> 'ROW'
    OR TG_OP NOT IN ('INSERT', 'UPDATE') THEN
    RAISE EXCEPTION 'invalid learner identity trigger target' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.origin = 'legacy_nursery'
      AND NOT (current_user = 'app_owner' AND pg_trigger_depth() > 1) THEN
      RAISE EXCEPTION 'legacy identity is created only by the student bridge' USING ERRCODE = '42501';
    END IF;
    IF NEW.origin = 'independent' AND NEW.photo_file_id IS NOT NULL THEN
      RAISE EXCEPTION 'independent photo requires an actual nursery mirror' USING ERRCODE = '23514';
    END IF;
    NEW.revision := 1;
    RETURN NEW;
  END IF;
  IF ROW(NEW.id, NEW.organization_id, NEW.origin, NEW.registration_branch_id)
    IS DISTINCT FROM ROW(OLD.id, OLD.organization_id, OLD.origin, OLD.registration_branch_id) THEN
    RAISE EXCEPTION 'learner identity provenance is immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW.origin = 'independent' AND NEW.photo_file_id IS NOT NULL
    AND NEW.photo_file_id IS DISTINCT FROM OLD.photo_file_id THEN
    IF NOT (current_user = 'app_owner' AND pg_trigger_depth() > 1) THEN
      RAISE EXCEPTION 'independent photo requires the guarded student mirror' USING ERRCODE = '23514';
    END IF;
    PERFORM 1 FROM public.students s WHERE s.id = NEW.id
      AND s.organization_id = NEW.organization_id AND s.photo_file_id = NEW.photo_file_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'independent photo has no actual nursery backing' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF ROW(NEW.name, NEW.dob, NEW.gender, NEW.address, NEW.photo_file_id)
    IS DISTINCT FROM ROW(OLD.name, OLD.dob, OLD.gender, OLD.address, OLD.photo_file_id) THEN
    NEW.revision := OLD.revision + 1;
  ELSE
    NEW.revision := OLD.revision;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION app.sync_guarded_student_learner() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  prior public.learners%ROWTYPE;
  command public.learner_nursery_admission_commands%ROWTYPE;
  organization_today date;
BEGIN
  IF TG_RELID <> 'public.students'::regclass OR TG_LEVEL <> 'ROW' OR TG_WHEN <> 'AFTER'
    OR TG_OP NOT IN ('INSERT', 'UPDATE') OR NEW.organization_id IS DISTINCT FROM app.org_id() THEN
    RAISE EXCEPTION 'invalid student identity bridge context' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT l.* INTO prior FROM public.learners l
      WHERE l.id = NEW.id AND l.organization_id = NEW.organization_id FOR UPDATE;
    IF FOUND THEN
      IF prior.origin <> 'independent' OR NOT app.learner_nursery_admission_write() THEN
        RAISE EXCEPTION 'existing learner nursery admission is not authorized' USING ERRCODE = '42501';
      END IF;
      SELECT c.* INTO command FROM public.learner_nursery_admission_commands c
        WHERE c.organization_id = NEW.organization_id AND c.learner_id = NEW.id
          AND c.actor_id = app.user_id();
      IF NOT FOUND THEN
        RAISE EXCEPTION 'existing learner nursery admission requires its command receipt' USING ERRCODE = '42501';
      END IF;
      IF command.expected_revision <> prior.revision
        OR ROW(NEW.branch_id, NEW.class_id, NEW.enrollment_date)
          IS DISTINCT FROM ROW(command.branch_id, command.class_id, command.enrollment_date)
        OR ROW(NEW.name, NEW.dob, NEW.gender, NEW.address, NEW.photo_file_id)
          IS DISTINCT FROM ROW(prior.name, prior.dob, prior.gender, prior.address, prior.photo_file_id)
        OR NEW.status <> 'active' OR NEW.withdrawn_on IS NOT NULL OR NEW.deleted_at IS NOT NULL THEN
        RAISE EXCEPTION 'learner admission identity or service fields changed' USING ERRCODE = '23514';
      END IF;
      SELECT (now() AT TIME ZONE o.timezone)::date INTO organization_today
        FROM public.organizations o WHERE o.id = NEW.organization_id;
      IF organization_today IS NULL OR NEW.dob < DATE '2000-01-01'
        OR NEW.dob > organization_today OR NEW.enrollment_date < NEW.dob THEN
        RAISE EXCEPTION 'invalid nursery admission dates' USING ERRCODE = '23514';
      END IF;
      -- Active targets are locked by the API before this statement; retain a
      -- database check for direct SQL without creating a new seat/age policy.
      PERFORM 1 FROM public.branches b WHERE b.id = NEW.branch_id
        AND b.organization_id = NEW.organization_id AND b.status = 'active' AND b.deleted_at IS NULL
        FOR SHARE;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'nursery admission branch is unavailable' USING ERRCODE = '23514';
      END IF;
      IF NEW.class_id IS NOT NULL THEN
        PERFORM 1 FROM public.classes c WHERE c.id = NEW.class_id
          AND c.organization_id = NEW.organization_id AND c.branch_id = NEW.branch_id
          AND c.status = 'active' AND c.deleted_at IS NULL FOR SHARE;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'nursery admission class is unavailable' USING ERRCODE = '23514';
        END IF;
      END IF;
    ELSE
      INSERT INTO public.learners(id, organization_id, origin, name, dob, gender, address,
        photo_file_id, created_at, updated_at, created_by, updated_by)
      VALUES (NEW.id, NEW.organization_id, 'legacy_nursery', NEW.name, NEW.dob, NEW.gender,
        NEW.address, NEW.photo_file_id, NEW.created_at, NEW.updated_at, NEW.created_by, NEW.updated_by);
    END IF;
  ELSE
    IF ROW(OLD.id, OLD.organization_id) IS DISTINCT FROM ROW(NEW.id, NEW.organization_id) THEN
      RAISE EXCEPTION 'legacy learner identity links are immutable' USING ERRCODE = '23514';
    END IF;
    PERFORM 1 FROM public.learners l
      WHERE l.id = NEW.id AND l.organization_id = NEW.organization_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'canonical learner identity is missing' USING ERRCODE = '23503';
    END IF;
    UPDATE public.learners l SET
      name = CASE WHEN OLD.name IS DISTINCT FROM NEW.name THEN NEW.name ELSE l.name END,
      dob = CASE WHEN OLD.dob IS DISTINCT FROM NEW.dob THEN NEW.dob ELSE l.dob END,
      gender = CASE WHEN OLD.gender IS DISTINCT FROM NEW.gender THEN NEW.gender ELSE l.gender END,
      address = CASE WHEN OLD.address IS DISTINCT FROM NEW.address THEN NEW.address ELSE l.address END,
      photo_file_id = CASE WHEN OLD.photo_file_id IS DISTINCT FROM NEW.photo_file_id THEN NEW.photo_file_id ELSE l.photo_file_id END
    WHERE l.id = NEW.id AND l.organization_id = NEW.organization_id AND (
      (OLD.name IS DISTINCT FROM NEW.name AND l.name IS DISTINCT FROM NEW.name)
      OR (OLD.dob IS DISTINCT FROM NEW.dob AND l.dob IS DISTINCT FROM NEW.dob)
      OR (OLD.gender IS DISTINCT FROM NEW.gender AND l.gender IS DISTINCT FROM NEW.gender)
      OR (OLD.address IS DISTINCT FROM NEW.address AND l.address IS DISTINCT FROM NEW.address)
      OR (OLD.photo_file_id IS DISTINCT FROM NEW.photo_file_id AND l.photo_file_id IS DISTINCT FROM NEW.photo_file_id));
  END IF;
  INSERT INTO public.nursery_enrollments(id, organization_id, learner_id, legacy_student_id,
    branch_id, class_id, status, enrollment_date, withdrawn_on, deleted_at,
    created_at, updated_at, created_by, updated_by)
  VALUES (NEW.id, NEW.organization_id, NEW.id, NEW.id, NEW.branch_id, NEW.class_id,
    NEW.status, NEW.enrollment_date, NEW.withdrawn_on, NEW.deleted_at,
    NEW.created_at, NEW.updated_at, NEW.created_by, NEW.updated_by)
  ON CONFLICT (id) DO UPDATE SET
    branch_id = EXCLUDED.branch_id, class_id = EXCLUDED.class_id, status = EXCLUDED.status,
    enrollment_date = EXCLUDED.enrollment_date, withdrawn_on = EXCLUDED.withdrawn_on,
    deleted_at = EXCLUDED.deleted_at
  WHERE ROW(nursery_enrollments.branch_id, nursery_enrollments.class_id, nursery_enrollments.status,
    nursery_enrollments.enrollment_date, nursery_enrollments.withdrawn_on, nursery_enrollments.deleted_at)
    IS DISTINCT FROM ROW(EXCLUDED.branch_id, EXCLUDED.class_id, EXCLUDED.status,
      EXCLUDED.enrollment_date, EXCLUDED.withdrawn_on, EXCLUDED.deleted_at);
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION app.sync_guarded_student_learner() FROM PUBLIC, app_user, app_readonly;

CREATE OR REPLACE FUNCTION app.sync_guarded_learner_student() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_RELID <> 'public.learners'::regclass OR TG_LEVEL <> 'ROW' OR TG_WHEN <> 'AFTER'
    OR TG_OP <> 'UPDATE' OR NEW.organization_id IS DISTINCT FROM app.org_id() THEN
    RAISE EXCEPTION 'invalid canonical identity bridge context' USING ERRCODE = '42501';
  END IF;
  -- Provenance is immutable. An independent learner can acquire actual nursery
  -- backing, and its identity then mirrors exactly like a legacy learner.
  UPDATE public.students s SET
    name = CASE WHEN OLD.name IS DISTINCT FROM NEW.name THEN NEW.name ELSE s.name END,
    dob = CASE WHEN OLD.dob IS DISTINCT FROM NEW.dob THEN NEW.dob ELSE s.dob END,
    gender = CASE WHEN OLD.gender IS DISTINCT FROM NEW.gender THEN NEW.gender ELSE s.gender END,
    address = CASE WHEN OLD.address IS DISTINCT FROM NEW.address THEN NEW.address ELSE s.address END,
    photo_file_id = CASE WHEN OLD.photo_file_id IS DISTINCT FROM NEW.photo_file_id THEN NEW.photo_file_id ELSE s.photo_file_id END
  WHERE s.id = NEW.id AND s.organization_id = NEW.organization_id AND (
    (OLD.name IS DISTINCT FROM NEW.name AND s.name IS DISTINCT FROM NEW.name)
    OR (OLD.dob IS DISTINCT FROM NEW.dob AND s.dob IS DISTINCT FROM NEW.dob)
    OR (OLD.gender IS DISTINCT FROM NEW.gender AND s.gender IS DISTINCT FROM NEW.gender)
    OR (OLD.address IS DISTINCT FROM NEW.address AND s.address IS DISTINCT FROM NEW.address)
    OR (OLD.photo_file_id IS DISTINCT FROM NEW.photo_file_id AND s.photo_file_id IS DISTINCT FROM NEW.photo_file_id));
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION app.sync_guarded_learner_student() FROM PUBLIC, app_user, app_readonly;
