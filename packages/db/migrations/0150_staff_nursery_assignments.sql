-- Dated nursery staff scopes. A latest explicit snapshot replaces legacy scope
-- immediately, including an empty snapshot and a future/expired date window.
-- These grants never replace a role's capability or class/branch scope ceiling.
-- Forward-only on shared databases. Rollback on a disposable clone means a full
-- restored0149 baseline, retaining and reconciling the later immutable history.

CREATE TABLE staff_nursery_assignment_versions (
  organization_id uuid NOT NULL,
  user_id uuid NOT NULL,
  revision bigint NOT NULL CHECK (revision > 0),
  role text NOT NULL CHECK (role IN ('branch_manager','teacher','accountant','custom_staff')),
  custom_role_id uuid,
  scope_mode text NOT NULL CHECK (scope_mode IN ('branches','classes')),
  entry_count integer NOT NULL CHECK (entry_count BETWEEN 0 AND 100),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  PRIMARY KEY (organization_id,user_id,revision),
  FOREIGN KEY (organization_id,user_id) REFERENCES users(organization_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id,custom_role_id) REFERENCES organization_roles(organization_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id,created_by) REFERENCES users(organization_id,id) ON DELETE RESTRICT,
  CHECK ((role='custom_staff') = (custom_role_id IS NOT NULL)),
  CHECK (role='custom_staff' OR scope_mode=CASE WHEN role='teacher' THEN 'classes' ELSE 'branches' END)
);
CREATE TABLE staff_nursery_assignment_entries (
  organization_id uuid NOT NULL,
  user_id uuid NOT NULL,
  revision bigint NOT NULL,
  entry_index integer NOT NULL CHECK (entry_index BETWEEN 0 AND 99),
  branch_id uuid NOT NULL,
  class_id uuid,
  valid_from date NOT NULL,
  valid_until date,
  role text NOT NULL CHECK (role IN ('branch_manager','teacher','accountant','custom_staff')),
  custom_role_id uuid,
  scope_mode text NOT NULL CHECK (scope_mode IN ('branches','classes')),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  PRIMARY KEY (organization_id,user_id,revision,entry_index),
  FOREIGN KEY (organization_id,user_id,revision)
    REFERENCES staff_nursery_assignment_versions(organization_id,user_id,revision) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id,branch_id) REFERENCES branches(organization_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (class_id,organization_id,branch_id) REFERENCES classes(id,organization_id,branch_id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id,created_by) REFERENCES users(organization_id,id) ON DELETE RESTRICT,
  CHECK (valid_until IS NULL OR valid_until>=valid_from)
);
-- Capability-free metadata lets database guards and scoped staff directories
-- identify configured accounts without granting the private revision notes.
CREATE TABLE staff_nursery_assignment_markers (
  organization_id uuid NOT NULL,
  user_id uuid NOT NULL,
  revision bigint NOT NULL,
  PRIMARY KEY (organization_id,user_id,revision),
  FOREIGN KEY (organization_id,user_id,revision)
    REFERENCES staff_nursery_assignment_versions(organization_id,user_id,revision) ON DELETE RESTRICT
);
CREATE INDEX staff_nursery_assignment_entries_branch_idx
  ON staff_nursery_assignment_entries(organization_id,branch_id,user_id,revision);
SELECT app.make_append_only('staff_nursery_assignment_versions');
SELECT app.make_append_only('staff_nursery_assignment_entries');
-- Markers carry only the immutable head identity; its audit fields stay private.
CREATE TRIGGER trg_append_only BEFORE UPDATE OR DELETE ON staff_nursery_assignment_markers
  FOR EACH ROW EXECUTE FUNCTION app.forbid_mutation();
CREATE TRIGGER trg_append_only_truncate BEFORE TRUNCATE ON staff_nursery_assignment_markers
  FOR EACH STATEMENT EXECUTE FUNCTION app.forbid_mutation();
SELECT app.enable_rls('staff_nursery_assignment_versions');
SELECT app.enable_rls('staff_nursery_assignment_entries');
SELECT app.enable_rls('staff_nursery_assignment_markers');
CREATE POLICY staff_assignment_versions_read ON staff_nursery_assignment_versions FOR SELECT
  USING (app.role()='super_admin' OR user_id=app.user_id());
CREATE POLICY staff_assignment_versions_insert ON staff_nursery_assignment_versions FOR INSERT
  WITH CHECK (app.role()='super_admin' AND created_by=app.user_id());
-- Early self/admin dispatch is essential: global branch/class helpers read the
-- caller's own entries and must not recursively evaluate dependent staff scope.
CREATE FUNCTION app.staff_assignment_entry_read(uid uuid,bid uuid,cid uuid) RETURNS boolean
LANGUAGE plpgsql STABLE PARALLEL SAFE SET search_path=pg_catalog,public AS $$
BEGIN
  IF app.role()='super_admin' OR uid=app.user_id() THEN RETURN true; END IF;
  IF app.role() IN ('branch_manager','accountant') THEN RETURN bid=ANY(app.branch_ids()); END IF;
  IF app.role()='teacher' THEN RETURN cid=ANY(app.class_ids()); END IF;
  IF app.role()='custom_staff' THEN
    RETURN app.custom_scope(bid,cid) AND (app.has_permission('classes.read') OR app.has_permission('teachers.read')
      OR app.custom_can('payroll','payroll.read') OR app.custom_can('transport','transport.read'));
  END IF;
  RETURN false;
END $$;
CREATE POLICY staff_assignment_entries_read ON staff_nursery_assignment_entries FOR SELECT
  USING (app.staff_assignment_entry_read(user_id,branch_id,class_id));
CREATE POLICY staff_assignment_entries_insert ON staff_nursery_assignment_entries FOR INSERT
  WITH CHECK (app.role()='super_admin' AND created_by=app.user_id());
CREATE POLICY staff_assignment_markers_read ON staff_nursery_assignment_markers FOR SELECT
  USING (app.role() IN ('super_admin','branch_manager','teacher','accountant','custom_staff'));
CREATE POLICY staff_assignment_markers_insert ON staff_nursery_assignment_markers FOR INSERT
  WITH CHECK (app.role()='super_admin');

CREATE FUNCTION app.guard_staff_assignment_marker() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF app.role() IS DISTINCT FROM 'super_admin' OR NEW.organization_id IS DISTINCT FROM app.org_id()
    OR app.user_id() IS NULL
    OR NOT EXISTS(SELECT 1 FROM staff_nursery_assignment_versions v WHERE v.organization_id=NEW.organization_id
      AND v.user_id=NEW.user_id AND v.revision=NEW.revision AND v.created_by=app.user_id()) THEN
    RAISE EXCEPTION 'staff markers require the new administrator snapshot' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_guard_staff_assignment_marker BEFORE INSERT ON staff_nursery_assignment_markers
  FOR EACH ROW EXECUTE FUNCTION app.guard_staff_assignment_marker();
CREATE FUNCTION app.insert_staff_assignment_marker() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  INSERT INTO staff_nursery_assignment_markers(organization_id,user_id,revision)
    VALUES(NEW.organization_id,NEW.user_id,NEW.revision);
  RETURN NEW;
END $$;
CREATE TRIGGER trg_insert_staff_assignment_marker AFTER INSERT ON staff_nursery_assignment_versions
  FOR EACH ROW EXECUTE FUNCTION app.insert_staff_assignment_marker();

CREATE FUNCTION app.guard_staff_nursery_assignment_version() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE target users%ROWTYPE; target_scope text; next_revision bigint;
BEGIN
  IF app.role() IS DISTINCT FROM 'super_admin' OR app.user_id() IS NULL
    OR NEW.organization_id IS DISTINCT FROM app.org_id()
    OR (NEW.created_by IS NOT NULL AND NEW.created_by IS DISTINCT FROM app.user_id()) THEN
    RAISE EXCEPTION 'staff assignments require the current administrator' USING ERRCODE='42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('staff-attendance:' || NEW.user_id::text,0));
  SELECT u.* INTO target FROM users u WHERE u.organization_id=NEW.organization_id
    AND u.id=NEW.user_id AND u.deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND OR target.role NOT IN ('branch_manager','teacher','accountant','custom_staff') THEN
    RAISE EXCEPTION 'staff assignments require a current staff account' USING ERRCODE='23514';
  END IF;
  IF target.role='custom_staff' THEN
    SELECT r.scope_mode INTO target_scope FROM organization_roles r
      WHERE r.organization_id=NEW.organization_id AND r.id=target.custom_role_id AND r.status='active' FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'staff assignments require an active custom role' USING ERRCODE='23514'; END IF;
  ELSE target_scope:=CASE WHEN target.role='teacher' THEN 'classes' ELSE 'branches' END;
  END IF;
  IF NEW.role IS DISTINCT FROM target.role OR NEW.custom_role_id IS DISTINCT FROM target.custom_role_id
    OR NEW.scope_mode IS DISTINCT FROM target_scope THEN
    RAISE EXCEPTION 'staff assignment role scope has changed' USING ERRCODE='23514';
  END IF;
  SELECT coalesce(max(v.revision),0)+1 INTO next_revision FROM staff_nursery_assignment_versions v
    WHERE v.organization_id=NEW.organization_id AND v.user_id=NEW.user_id;
  IF NEW.revision IS DISTINCT FROM next_revision THEN
    RAISE EXCEPTION 'staff assignment revision has changed' USING ERRCODE='23514';
  END IF;
  NEW.reason:=btrim(NEW.reason); NEW.created_at:=now(); NEW.created_by:=app.user_id();
  RETURN NEW;
END $$;
CREATE TRIGGER trg_guard_staff_assignment_version BEFORE INSERT ON staff_nursery_assignment_versions
  FOR EACH ROW EXECUTE FUNCTION app.guard_staff_nursery_assignment_version();

CREATE FUNCTION app.guard_staff_nursery_assignment_entry() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE version staff_nursery_assignment_versions%ROWTYPE;
BEGIN
  IF app.role() IS DISTINCT FROM 'super_admin' OR app.user_id() IS NULL
    OR NEW.organization_id IS DISTINCT FROM app.org_id()
    OR (NEW.created_by IS NOT NULL AND NEW.created_by IS DISTINCT FROM app.user_id()) THEN
    RAISE EXCEPTION 'staff assignments require the current administrator' USING ERRCODE='42501';
  END IF;
  SELECT v.* INTO version FROM staff_nursery_assignment_versions v WHERE v.organization_id=NEW.organization_id
    AND v.user_id=NEW.user_id AND v.revision=NEW.revision;
  -- At commit every declared index must exist. Together with the immutable
  -- header and primary key, this bounds all later inserts without relying on
  -- transaction-id wraparound, freezing or the dump/restore xmin value.
  IF version.revision IS NULL OR NEW.entry_index<0 OR NEW.entry_index>=version.entry_count THEN
    RAISE EXCEPTION 'staff entry index exceeds its complete snapshot' USING ERRCODE='23514';
  END IF;
  IF (NEW.role IS NOT NULL AND NEW.role IS DISTINCT FROM version.role)
    OR (NEW.custom_role_id IS NOT NULL AND NEW.custom_role_id IS DISTINCT FROM version.custom_role_id)
    OR (NEW.scope_mode IS NOT NULL AND NEW.scope_mode IS DISTINCT FROM version.scope_mode) THEN
    RAISE EXCEPTION 'staff entry fingerprint comes from its snapshot' USING ERRCODE='23514';
  END IF;
  NEW.role:=version.role; NEW.custom_role_id:=version.custom_role_id; NEW.scope_mode:=version.scope_mode;
  IF (version.role IN ('branch_manager','accountant') AND NEW.class_id IS NOT NULL)
    OR (version.role='custom_staff' AND ((version.scope_mode='branches' AND NEW.class_id IS NOT NULL)
      OR (version.scope_mode='classes' AND NEW.class_id IS NULL))) THEN
    RAISE EXCEPTION 'staff entry exceeds the role scope ceiling' USING ERRCODE='23514';
  END IF;
  PERFORM 1 FROM branches b WHERE b.organization_id=NEW.organization_id AND b.id=NEW.branch_id
    AND b.status='active' AND b.deleted_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'staff entry requires an active branch' USING ERRCODE='23514'; END IF;
  IF NEW.class_id IS NOT NULL THEN
    PERFORM 1 FROM classes c WHERE c.organization_id=NEW.organization_id AND c.id=NEW.class_id
      AND c.branch_id=NEW.branch_id AND c.status='active' AND c.deleted_at IS NULL FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'staff entry requires an active class in its branch' USING ERRCODE='23514'; END IF;
  END IF;
  IF EXISTS(SELECT 1 FROM staff_nursery_assignment_entries e WHERE e.organization_id=NEW.organization_id
    AND e.user_id=NEW.user_id AND e.revision=NEW.revision AND e.branch_id=NEW.branch_id
    AND e.class_id IS NOT DISTINCT FROM NEW.class_id AND e.valid_from=NEW.valid_from
    AND e.valid_until IS NOT DISTINCT FROM NEW.valid_until) THEN
    RAISE EXCEPTION 'staff snapshot repeats an identical dated entry' USING ERRCODE='23514';
  END IF;
  NEW.created_at:=now(); NEW.created_by:=app.user_id(); RETURN NEW;
END $$;
CREATE TRIGGER trg_guard_staff_assignment_entry BEFORE INSERT ON staff_nursery_assignment_entries
  FOR EACH ROW EXECUTE FUNCTION app.guard_staff_nursery_assignment_entry();

CREATE FUNCTION app.check_staff_assignment_complete() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE actual_count integer; first_index integer; last_index integer;
BEGIN
  SELECT count(*),min(e.entry_index),max(e.entry_index) INTO actual_count,first_index,last_index
    FROM staff_nursery_assignment_entries e WHERE e.organization_id=NEW.organization_id
      AND e.user_id=NEW.user_id AND e.revision=NEW.revision;
  IF actual_count<>NEW.entry_count OR (actual_count>0 AND (first_index<>0 OR last_index<>actual_count-1)) THEN
    RAISE EXCEPTION 'staff snapshot entries are incomplete' USING ERRCODE='23514';
  END IF;
  IF EXISTS(SELECT 1 FROM staff_nursery_assignment_versions v WHERE v.organization_id=NEW.organization_id
    AND v.user_id=NEW.user_id AND v.revision>NEW.revision) THEN RETURN NEW; END IF;
  -- Legacy link tables remain a compatibility directory projection of all
  -- declared entries. They never determine configured request authority.
  IF EXISTS((SELECT ub.branch_id FROM user_branches ub WHERE ub.organization_id=NEW.organization_id AND ub.user_id=NEW.user_id
      EXCEPT SELECT e.branch_id FROM staff_nursery_assignment_entries e WHERE e.organization_id=NEW.organization_id AND e.user_id=NEW.user_id AND e.revision=NEW.revision)
    UNION ALL (SELECT e.branch_id FROM staff_nursery_assignment_entries e WHERE e.organization_id=NEW.organization_id AND e.user_id=NEW.user_id AND e.revision=NEW.revision
      EXCEPT SELECT ub.branch_id FROM user_branches ub WHERE ub.organization_id=NEW.organization_id AND ub.user_id=NEW.user_id))
    OR EXISTS((SELECT ct.class_id FROM class_teachers ct WHERE ct.organization_id=NEW.organization_id AND ct.user_id=NEW.user_id
      EXCEPT SELECT e.class_id FROM staff_nursery_assignment_entries e WHERE e.organization_id=NEW.organization_id AND e.user_id=NEW.user_id AND e.revision=NEW.revision AND NEW.role='teacher' AND e.class_id IS NOT NULL)
    UNION ALL (SELECT e.class_id FROM staff_nursery_assignment_entries e WHERE e.organization_id=NEW.organization_id AND e.user_id=NEW.user_id AND e.revision=NEW.revision AND NEW.role='teacher' AND e.class_id IS NOT NULL
      EXCEPT SELECT ct.class_id FROM class_teachers ct WHERE ct.organization_id=NEW.organization_id AND ct.user_id=NEW.user_id))
    OR EXISTS((SELECT cs.class_id FROM user_class_scopes cs WHERE cs.organization_id=NEW.organization_id AND cs.user_id=NEW.user_id
      EXCEPT SELECT e.class_id FROM staff_nursery_assignment_entries e WHERE e.organization_id=NEW.organization_id AND e.user_id=NEW.user_id AND e.revision=NEW.revision AND NEW.role='custom_staff' AND e.class_id IS NOT NULL)
    UNION ALL (SELECT e.class_id FROM staff_nursery_assignment_entries e WHERE e.organization_id=NEW.organization_id AND e.user_id=NEW.user_id AND e.revision=NEW.revision AND NEW.role='custom_staff' AND e.class_id IS NOT NULL
      EXCEPT SELECT cs.class_id FROM user_class_scopes cs WHERE cs.organization_id=NEW.organization_id AND cs.user_id=NEW.user_id)) THEN
    RAISE EXCEPTION 'staff compatibility scopes must match the accepted snapshot' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER trg_staff_assignment_complete AFTER INSERT ON staff_nursery_assignment_versions
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION app.check_staff_assignment_complete();

-- Current role/custom-role/scope are loaded from the database for every API
-- request, rather than token claims. Helpers also recheck the latest snapshot
-- and its organization calendar inside every protected SQL statement. They
-- intersect, never expand, the already authenticated transaction's scope GUCs.
-- No users/classes subquery here: those tables' policies depend on these very
-- helpers. A fabricated/stale role GUC is not an independently authenticated actor.
CREATE FUNCTION app.staff_nursery_assignment_matches(version staff_nursery_assignment_versions) RETURNS boolean
LANGUAGE plpgsql STABLE PARALLEL SAFE SET search_path=pg_catalog,public AS $$
BEGIN
  IF version.role IS DISTINCT FROM app.role()
    OR version.custom_role_id IS DISTINCT FROM app.custom_role_id()
    OR version.scope_mode IS DISTINCT FROM (CASE WHEN app.role()='teacher' THEN 'classes'
      WHEN app.role()='custom_staff' THEN app.scope_mode() ELSE 'branches' END) THEN RETURN false; END IF;
  IF app.role()='custom_staff' THEN RETURN app.custom_staff(); END IF;
  RETURN true;
END $$;
CREATE OR REPLACE FUNCTION app.branch_ids() RETURNS uuid[]
LANGUAGE plpgsql STABLE PARALLEL SAFE SET search_path=pg_catalog,public AS $$
DECLARE version staff_nursery_assignment_versions%ROWTYPE; ids uuid[];
BEGIN
  IF app.user_id() IS NULL OR app.role() IS NULL OR app.role() IN ('super_admin','parent') THEN
    RETURN app.uuid_list('app.branch_ids');
  END IF;
  SELECT v.* INTO version FROM staff_nursery_assignment_versions v WHERE v.organization_id=app.org_id()
    AND v.user_id=app.user_id() ORDER BY v.revision DESC LIMIT 1;
  IF NOT FOUND THEN RETURN app.uuid_list('app.branch_ids'); END IF;
  IF NOT app.staff_nursery_assignment_matches(version) THEN RETURN '{}'::uuid[]; END IF;
  SELECT coalesce(array_agg(DISTINCT e.branch_id ORDER BY e.branch_id),'{}'::uuid[]) INTO ids
    FROM staff_nursery_assignment_entries e WHERE e.organization_id=version.organization_id AND e.user_id=version.user_id
      AND e.revision=version.revision AND e.valid_from<=app.organization_today()
      AND (e.valid_until IS NULL OR e.valid_until>=app.organization_today())
      AND e.branch_id=ANY(app.uuid_list('app.branch_ids'));
  RETURN ids;
END $$;
CREATE OR REPLACE FUNCTION app.class_ids() RETURNS uuid[]
LANGUAGE plpgsql STABLE PARALLEL SAFE SET search_path=pg_catalog,public AS $$
DECLARE version staff_nursery_assignment_versions%ROWTYPE; ids uuid[];
BEGIN
  IF app.user_id() IS NULL OR app.role() IS NULL OR app.role() IN ('super_admin','parent') THEN
    RETURN app.uuid_list('app.class_ids');
  END IF;
  SELECT v.* INTO version FROM staff_nursery_assignment_versions v WHERE v.organization_id=app.org_id()
    AND v.user_id=app.user_id() ORDER BY v.revision DESC LIMIT 1;
  IF NOT FOUND THEN RETURN app.uuid_list('app.class_ids'); END IF;
  IF NOT app.staff_nursery_assignment_matches(version) THEN RETURN '{}'::uuid[]; END IF;
  SELECT coalesce(array_agg(DISTINCT e.class_id ORDER BY e.class_id),'{}'::uuid[]) INTO ids
    FROM staff_nursery_assignment_entries e WHERE e.organization_id=version.organization_id AND e.user_id=version.user_id
      AND e.revision=version.revision AND e.class_id IS NOT NULL AND e.valid_from<=app.organization_today()
      AND (e.valid_until IS NULL OR e.valid_until>=app.organization_today())
      AND e.class_id=ANY(app.uuid_list('app.class_ids')) AND e.branch_id=ANY(app.uuid_list('app.branch_ids'));
  RETURN ids;
END $$;

-- Once configured, legacy links may only be synchronized by an administrator,
-- to exactly the latest canonical snapshot's declared membership.
-- The deferred completeness check verifies the final projection at commit.
CREATE FUNCTION app.guard_legacy_staff_scope() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE target_user uuid; target_org uuid; new_user uuid; locked_user uuid; version staff_nursery_assignment_versions%ROWTYPE;
  configured boolean; matching boolean;
BEGIN
  IF TG_OP='INSERT' THEN target_user:=NEW.user_id; target_org:=NEW.organization_id;
  ELSE target_user:=OLD.user_id; target_org:=OLD.organization_id; END IF;
  IF TG_OP='UPDATE' THEN new_user:=NEW.user_id; END IF;
  -- Reuse the employee lock shared with attendance and canonical writers.
  -- Unlike users FOR UPDATE, it also serializes a scoped class writer whose
  -- role may read another teacher but cannot update that teacher's account.
  FOR locked_user IN SELECT DISTINCT x FROM unnest(ARRAY[target_user,new_user]) x WHERE x IS NOT NULL ORDER BY x LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('staff-attendance:' || locked_user::text,0));
  END LOOP;
  SELECT EXISTS(SELECT 1 FROM staff_nursery_assignment_markers m
    WHERE m.organization_id=target_org AND m.user_id=target_user) INTO configured;
  IF TG_OP='UPDATE' AND (NEW.organization_id IS DISTINCT FROM OLD.organization_id OR NEW.user_id IS DISTINCT FROM OLD.user_id) THEN
    IF configured OR EXISTS(SELECT 1 FROM staff_nursery_assignment_markers m
      WHERE m.organization_id=NEW.organization_id AND m.user_id=NEW.user_id) THEN
      RAISE EXCEPTION 'dated staff scope identity cannot be reassigned' USING ERRCODE='23001';
    END IF;
  END IF;
  IF NOT configured THEN IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF; END IF;
  IF app.role() IS DISTINCT FROM 'super_admin' OR app.user_id() IS NULL THEN
    RAISE EXCEPTION 'dated staff assignments replace the legacy scope editor' USING ERRCODE='23001';
  END IF;
  SELECT v.* INTO version FROM staff_nursery_assignment_versions v WHERE v.organization_id=target_org
    AND v.user_id=target_user ORDER BY v.revision DESC LIMIT 1;
  IF TG_TABLE_NAME='user_branches' THEN
    SELECT EXISTS(SELECT 1 FROM staff_nursery_assignment_entries e WHERE e.organization_id=target_org
      AND e.user_id=target_user AND e.revision=version.revision
      AND e.branch_id=CASE WHEN TG_OP='DELETE' THEN OLD.branch_id ELSE NEW.branch_id END) INTO matching;
  ELSIF TG_TABLE_NAME='class_teachers' THEN
    SELECT EXISTS(SELECT 1 FROM staff_nursery_assignment_entries e WHERE e.organization_id=target_org
      AND e.user_id=target_user AND e.revision=version.revision AND version.role='teacher'
      AND e.class_id=CASE WHEN TG_OP='DELETE' THEN OLD.class_id ELSE NEW.class_id END) INTO matching;
  ELSE
    SELECT EXISTS(SELECT 1 FROM staff_nursery_assignment_entries e WHERE e.organization_id=target_org
      AND e.user_id=target_user AND e.revision=version.revision AND version.role='custom_staff'
      AND e.branch_id=CASE WHEN TG_OP='DELETE' THEN OLD.branch_id ELSE NEW.branch_id END
      AND e.class_id=CASE WHEN TG_OP='DELETE' THEN OLD.class_id ELSE NEW.class_id END) INTO matching;
  END IF;
  IF (TG_OP='DELETE' AND matching) OR (TG_OP<>'DELETE' AND NOT matching) THEN
    RAISE EXCEPTION 'staff projection differs from the new snapshot' USING ERRCODE='23001';
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $$;
CREATE TRIGGER trg_guard_legacy_staff_scope BEFORE INSERT OR UPDATE OR DELETE ON user_branches
  FOR EACH ROW EXECUTE FUNCTION app.guard_legacy_staff_scope();
CREATE TRIGGER trg_guard_legacy_staff_scope BEFORE INSERT OR UPDATE OR DELETE ON class_teachers
  FOR EACH ROW EXECUTE FUNCTION app.guard_legacy_staff_scope();
CREATE TRIGGER trg_guard_legacy_staff_scope BEFORE INSERT OR UPDATE OR DELETE ON user_class_scopes
  FOR EACH ROW EXECUTE FUNCTION app.guard_legacy_staff_scope();

-- Directory projections contain the union of scheduled rows, including future
-- ones. Apply the latest dated snapshot when displaying current membership.
-- These invoker helpers deliberately retain the caller's users/entries RLS.
CREATE FUNCTION app.staff_nursery_teacher_in_class(uid uuid,cid uuid) RETURNS boolean
LANGUAGE plpgsql STABLE PARALLEL SAFE SET search_path=pg_catalog,public AS $$
DECLARE latest_revision bigint;
BEGIN
  IF app.role() IS NULL OR app.role()='parent' THEN RETURN false; END IF;
  IF NOT EXISTS(SELECT 1 FROM users u WHERE u.organization_id=app.org_id() AND u.id=uid
    AND u.role='teacher' AND u.status='active' AND u.deleted_at IS NULL) THEN RETURN false; END IF;
  SELECT max(m.revision) INTO latest_revision FROM staff_nursery_assignment_markers m
    WHERE m.organization_id=app.org_id() AND m.user_id=uid;
  IF latest_revision IS NULL THEN
    RETURN EXISTS(SELECT 1 FROM class_teachers ct WHERE ct.organization_id=app.org_id()
      AND ct.user_id=uid AND ct.class_id=cid);
  END IF;
  RETURN EXISTS(SELECT 1 FROM staff_nursery_assignment_entries e WHERE e.organization_id=app.org_id()
    AND e.user_id=uid AND e.revision=latest_revision AND e.class_id=cid
    AND e.role='teacher' AND e.custom_role_id IS NULL AND e.scope_mode='classes'
    AND e.valid_from<=app.organization_today() AND (e.valid_until IS NULL OR e.valid_until>=app.organization_today()));
END $$;
CREATE FUNCTION app.staff_nursery_user_in_branch(uid uuid,bid uuid,p_on date DEFAULT app.organization_today()) RETURNS boolean
LANGUAGE plpgsql STABLE PARALLEL SAFE SET search_path=pg_catalog,public AS $$
DECLARE latest_revision bigint; target record; target_scope text;
BEGIN
  IF app.role() IS NULL OR app.role()='parent' THEN RETURN false; END IF;
  SELECT u.role,u.custom_role_id INTO target FROM users u WHERE u.organization_id=app.org_id() AND u.id=uid
    AND u.role IN ('branch_manager','teacher','accountant','custom_staff')
    AND u.status='active' AND u.deleted_at IS NULL;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT max(m.revision) INTO latest_revision FROM staff_nursery_assignment_markers m
    WHERE m.organization_id=app.org_id() AND m.user_id=uid;
  IF latest_revision IS NULL THEN
    RETURN EXISTS(SELECT 1 FROM user_branches ub WHERE ub.organization_id=app.org_id()
      AND ub.user_id=uid AND ub.branch_id=bid);
  END IF;
  IF target.role='custom_staff' THEN
    SELECT r.scope_mode INTO target_scope FROM organization_roles r WHERE r.organization_id=app.org_id()
      AND r.id=target.custom_role_id AND r.status='active';
    IF NOT FOUND THEN RETURN false; END IF;
  ELSE target_scope:=CASE WHEN target.role='teacher' THEN 'classes' ELSE 'branches' END;
  END IF;
  RETURN EXISTS(SELECT 1 FROM staff_nursery_assignment_entries e WHERE e.organization_id=app.org_id()
    AND e.user_id=uid AND e.revision=latest_revision AND e.branch_id=bid
    AND e.role=target.role AND e.custom_role_id IS NOT DISTINCT FROM target.custom_role_id AND e.scope_mode=target_scope
    AND e.valid_from<=p_on AND (e.valid_until IS NULL OR e.valid_until>=p_on));
END $$;

GRANT SELECT,INSERT ON staff_nursery_assignment_versions,staff_nursery_assignment_entries,staff_nursery_assignment_markers TO app_user;
GRANT SELECT ON staff_nursery_assignment_versions,staff_nursery_assignment_entries,staff_nursery_assignment_markers TO app_readonly;
