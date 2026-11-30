-- Independent learner/family configuration. No legacy nursery links, accounts,
-- enrollments, invoices or portal permissions are created or changed.
-- Recovery: preserve later writes; restore a verified complete0153 snapshot with
-- matching code/profiles, or apply a forward correction. Never delete history.
CREATE TABLE learner_family_versions (
  organization_id uuid NOT NULL,
  learner_id uuid NOT NULL,
  guardian_id uuid NOT NULL,
  revision bigint NOT NULL CHECK(revision>0),
  relation text NOT NULL CHECK(relation IN ('father','mother','guardian','other')),
  active boolean NOT NULL,
  valid_from date NOT NULL CHECK(valid_from>=DATE '0001-01-01'),
  valid_until date,
  entry_count integer NOT NULL CHECK(entry_count BETWEEN 0 AND 30),
  reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  PRIMARY KEY(organization_id,learner_id,guardian_id,revision),
  FOREIGN KEY(organization_id,learner_id) REFERENCES learners(organization_id,id) ON DELETE RESTRICT,
  FOREIGN KEY(organization_id,guardian_id) REFERENCES guardians(organization_id,id) ON DELETE RESTRICT,
  FOREIGN KEY(organization_id,created_by) REFERENCES users(organization_id,id) ON DELETE RESTRICT,
  CHECK(valid_until IS NULL OR valid_until>=valid_from),
  CHECK(active OR entry_count=0)
);
CREATE TABLE learner_family_service_entries (
  organization_id uuid NOT NULL,
  learner_id uuid NOT NULL,
  guardian_id uuid NOT NULL,
  revision bigint NOT NULL,
  entry_index integer NOT NULL CHECK(entry_index BETWEEN 1 AND 30),
  service_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  education boolean NOT NULL,
  attendance boolean NOT NULL,
  meetings boolean NOT NULL,
  finance boolean NOT NULL DEFAULT false CHECK(NOT finance),
  health boolean NOT NULL DEFAULT false CHECK(NOT health),
  submit_work boolean NOT NULL DEFAULT false CHECK(NOT submit_work),
  pickup boolean NOT NULL DEFAULT false CHECK(NOT pickup),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  PRIMARY KEY(organization_id,learner_id,guardian_id,revision,entry_index),
  UNIQUE(organization_id,learner_id,guardian_id,revision,service_id,branch_id),
  FOREIGN KEY(organization_id,learner_id,guardian_id,revision) REFERENCES learner_family_versions ON DELETE RESTRICT,
  FOREIGN KEY(organization_id,service_id) REFERENCES education_services(organization_id,id) ON DELETE RESTRICT,
  FOREIGN KEY(organization_id,branch_id) REFERENCES branches(organization_id,id) ON DELETE RESTRICT,
  FOREIGN KEY(organization_id,created_by) REFERENCES users(organization_id,id) ON DELETE RESTRICT
);
SELECT app.make_append_only('learner_family_versions');
SELECT app.make_append_only('learner_family_service_entries');
SELECT app.enable_rls('learner_family_versions');
SELECT app.enable_rls('learner_family_service_entries');
CREATE POLICY family_versions_admin ON learner_family_versions FOR ALL USING(app.role()='super_admin') WITH CHECK(app.role()='super_admin');
CREATE POLICY family_entries_admin ON learner_family_service_entries FOR ALL USING(app.role()='super_admin') WITH CHECK(app.role()='super_admin');

CREATE FUNCTION app.guard_learner_family_version() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE next_revision bigint;
BEGIN
  IF app.role() IS DISTINCT FROM 'super_admin' OR app.user_id() IS NULL OR NEW.organization_id IS DISTINCT FROM app.org_id() THEN
    RAISE EXCEPTION 'family configuration requires the current administrator' USING ERRCODE='42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('learner-family:'||NEW.learner_id::text||':'||NEW.guardian_id::text,0));
  SELECT coalesce(max(revision),0)+1 INTO next_revision FROM learner_family_versions WHERE organization_id=NEW.organization_id AND learner_id=NEW.learner_id AND guardian_id=NEW.guardian_id;
  IF NEW.revision IS DISTINCT FROM next_revision THEN RAISE EXCEPTION 'family configuration revision changed' USING ERRCODE='23514'; END IF;
  PERFORM 1 FROM learners WHERE organization_id=NEW.organization_id AND id=NEW.learner_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'learner not found' USING ERRCODE='23514'; END IF;
  PERFORM 1 FROM guardians WHERE organization_id=NEW.organization_id AND id=NEW.guardian_id AND deleted_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'guardian is not active' USING ERRCODE='23514'; END IF;
  NEW.created_by:=app.user_id(); NEW.created_at:=now(); NEW.reason:=btrim(NEW.reason);
  RETURN NEW;
END $$;
CREATE TRIGGER trg_guard_learner_family BEFORE INSERT ON learner_family_versions FOR EACH ROW EXECUTE FUNCTION app.guard_learner_family_version();

CREATE FUNCTION app.guard_learner_family_entry() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE header learner_family_versions%ROWTYPE;
BEGIN
  IF app.role() IS DISTINCT FROM 'super_admin' OR app.user_id() IS NULL OR NEW.organization_id IS DISTINCT FROM app.org_id() THEN
    RAISE EXCEPTION 'family configuration requires the current administrator' USING ERRCODE='42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('learner-family:'||NEW.learner_id::text||':'||NEW.guardian_id::text,0));
  SELECT * INTO header FROM learner_family_versions WHERE organization_id=NEW.organization_id AND learner_id=NEW.learner_id AND guardian_id=NEW.guardian_id ORDER BY revision DESC LIMIT 1;
  IF NOT FOUND OR header.revision IS DISTINCT FROM NEW.revision OR NOT header.active OR NEW.entry_index>header.entry_count THEN
    RAISE EXCEPTION 'invalid family snapshot entry' USING ERRCODE='23514';
  END IF;
  PERFORM 1 FROM education_services WHERE organization_id=NEW.organization_id AND id=NEW.service_id AND status='active' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'family scope requires an active service' USING ERRCODE='23514'; END IF;
  PERFORM 1 FROM branches WHERE organization_id=NEW.organization_id AND id=NEW.branch_id AND status='active' AND deleted_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'family scope requires an active branch' USING ERRCODE='23514'; END IF;
  NEW.created_by:=app.user_id(); NEW.created_at:=now(); RETURN NEW;
END $$;
CREATE TRIGGER trg_guard_learner_family_entry BEFORE INSERT ON learner_family_service_entries FOR EACH ROW EXECUTE FUNCTION app.guard_learner_family_entry();
CREATE FUNCTION app.check_learner_family_complete() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE actual_count integer;
BEGIN
  SELECT count(*) INTO actual_count FROM learner_family_service_entries WHERE organization_id=NEW.organization_id AND learner_id=NEW.learner_id AND guardian_id=NEW.guardian_id AND revision=NEW.revision;
  IF actual_count<>NEW.entry_count THEN RAISE EXCEPTION 'family snapshot entries are incomplete' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER trg_complete_learner_family AFTER INSERT ON learner_family_versions DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION app.check_learner_family_complete();
GRANT SELECT,INSERT ON learner_family_versions,learner_family_service_entries TO app_user;
GRANT SELECT ON learner_family_versions,learner_family_service_entries TO app_readonly;
