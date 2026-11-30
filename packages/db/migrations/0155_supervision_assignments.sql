-- Dated supervision responsibility and a permission for reading one's own
-- assignment metadata. This grants no student/employee profile, evaluation,
-- publication, finance or payroll authority. There is no inferred supervisor.
-- Recovery: restore the verified0154 full snapshot with matching code/profiles,
-- retaining this database and later writes for reconciliation; prefer a forward fix.
CREATE OR REPLACE FUNCTION app.known_permission(permission_key text) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
 SELECT coalesce(permission_key IN (
 'dashboard','users','permissions','branches','classes','students','attendance',
 'teachers','payroll','finance','reports','lms','meetings','transport',
 'finance.collect','finance.issue','finance.credit','finance.reverse','finance.expenses','finance.expenses.reverse','finance.receipts','finance.export',
 'classes.read','classes.write','students.read','students.write','students.guardians.read','students.guardians.write','students.enrollment.read','students.enrollment.write','students.health.read','students.health.write','students.identity.read','students.identity.write','students.pickup.read','students.pickup.write','students.documents.read','students.documents.write','students.export',
 'attendance.read','attendance.write','attendance.export','attendance.scan','attendance.staff.scan','teachers.read','payroll.read','payroll.write','finance.read','reports.read','lms.read','lms.write','meetings.read','meetings.write','transport.read','transport.write','files.read','files.write','roles.manage','learners','learners.read','learners.write','services','services.read','supervision','supervision.read'
 ),false)
$$;
CREATE POLICY supervision_override_admin_boundary ON user_permission_overrides AS RESTRICTIVE FOR ALL
 USING(permission NOT IN('supervision','supervision.read') OR app.role()='super_admin' OR user_id=app.user_id())
 WITH CHECK(permission NOT IN('supervision','supervision.read') OR app.role()='super_admin');
CREATE POLICY supervision_override_update_boundary ON user_permission_overrides AS RESTRICTIVE FOR UPDATE
 USING(permission NOT IN('supervision','supervision.read') OR app.role()='super_admin');
CREATE POLICY supervision_override_delete_boundary ON user_permission_overrides AS RESTRICTIVE FOR DELETE
 USING(permission NOT IN('supervision','supervision.read') OR app.role()='super_admin');

CREATE FUNCTION app.supervision_self_read() RETURNS boolean LANGUAGE plpgsql STABLE PARALLEL SAFE SET search_path=pg_catalog,public AS $$
DECLARE target users%ROWTYPE;
BEGIN
 IF app.user_id() IS NULL OR app.role() IS NULL OR app.role()='parent'
   OR NOT app.has_permission('supervision') OR NOT app.has_permission('supervision.read') THEN RETURN false; END IF;
 SELECT * INTO target FROM users WHERE organization_id=app.org_id() AND id=app.user_id() AND status='active' AND deleted_at IS NULL;
 IF NOT FOUND OR target.role IS DISTINCT FROM app.role() OR target.custom_role_id IS DISTINCT FROM app.custom_role_id() THEN RETURN false; END IF;
 IF EXISTS(SELECT 1 FROM user_permission_overrides WHERE user_id=target.id AND permission IN('supervision','supervision.read') AND NOT granted) THEN RETURN false; END IF;
 IF target.role NOT IN('super_admin','custom_staff') AND (SELECT count(*) FROM user_permission_overrides WHERE user_id=target.id AND permission IN('supervision','supervision.read') AND granted)<>2 THEN RETURN false; END IF;
 RETURN true;
END $$;
CREATE TABLE supervision_assignment_versions(
 organization_id uuid NOT NULL,user_id uuid NOT NULL,revision bigint NOT NULL CHECK(revision>0),
 role text NOT NULL CHECK(role IN('super_admin','branch_manager','teacher','accountant','custom_staff')),custom_role_id uuid,scope_mode text NOT NULL CHECK(scope_mode IN('branches','classes')),
 entry_count integer NOT NULL CHECK(entry_count BETWEEN 0 AND 100),reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 1000),created_at timestamptz NOT NULL DEFAULT now(),created_by uuid NOT NULL,
 PRIMARY KEY(organization_id,user_id,revision),
 FOREIGN KEY(organization_id,user_id) REFERENCES users(organization_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(organization_id,custom_role_id) REFERENCES organization_roles(organization_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(organization_id,created_by) REFERENCES users(organization_id,id) ON DELETE RESTRICT,
 CHECK((role='custom_staff')=(custom_role_id IS NOT NULL))
);
CREATE TABLE supervision_assignment_entries(
 organization_id uuid NOT NULL,user_id uuid NOT NULL,revision bigint NOT NULL,entry_index integer NOT NULL CHECK(entry_index BETWEEN 1 AND 100),
 domain text NOT NULL CHECK(domain IN('nursery','service')),branch_id uuid NOT NULL,class_id uuid,service_id uuid,group_id uuid,teacher_id uuid,
 valid_from date NOT NULL CHECK(valid_from>=DATE '0001-01-01'),valid_until date,
 branch_name text NOT NULL,scope_name text NOT NULL,teacher_name text,
 created_at timestamptz NOT NULL DEFAULT now(),created_by uuid NOT NULL,
 PRIMARY KEY(organization_id,user_id,revision,entry_index),
 FOREIGN KEY(organization_id,user_id,revision) REFERENCES supervision_assignment_versions ON DELETE RESTRICT,
 FOREIGN KEY(organization_id,branch_id) REFERENCES branches(organization_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(organization_id,class_id) REFERENCES classes(organization_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(organization_id,service_id) REFERENCES education_services(organization_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(organization_id,service_id,branch_id,group_id) REFERENCES service_groups(organization_id,service_id,branch_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(organization_id,teacher_id) REFERENCES users(organization_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(organization_id,created_by) REFERENCES users(organization_id,id) ON DELETE RESTRICT,
 CHECK(valid_until IS NULL OR valid_until>=valid_from),
 CHECK((domain='nursery' AND class_id IS NOT NULL AND service_id IS NULL AND group_id IS NULL) OR(domain='service' AND class_id IS NULL AND service_id IS NOT NULL AND group_id IS NOT NULL)),
 CHECK((teacher_id IS NULL)=(teacher_name IS NULL)),CHECK(teacher_id IS DISTINCT FROM user_id)
);
SELECT app.make_append_only('supervision_assignment_versions');SELECT app.make_append_only('supervision_assignment_entries');
CREATE UNIQUE INDEX supervision_scope_key ON supervision_assignment_entries(organization_id,user_id,revision,domain,branch_id,class_id,service_id,group_id,teacher_id,valid_from,valid_until) NULLS NOT DISTINCT;
SELECT app.enable_rls('supervision_assignment_versions');SELECT app.enable_rls('supervision_assignment_entries');
CREATE POLICY supervision_versions_read ON supervision_assignment_versions FOR SELECT USING(app.role()='super_admin' OR(user_id=app.user_id() AND app.supervision_self_read()));
CREATE POLICY supervision_versions_write ON supervision_assignment_versions FOR INSERT WITH CHECK(app.role()='super_admin');
CREATE POLICY supervision_entries_read ON supervision_assignment_entries FOR SELECT USING(app.role()='super_admin' OR(user_id=app.user_id() AND app.supervision_self_read()));
CREATE POLICY supervision_entries_write ON supervision_assignment_entries FOR INSERT WITH CHECK(app.role()='super_admin');

CREATE FUNCTION app.guard_supervision_version() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE target record;next_revision bigint;
BEGIN
 IF app.role() IS DISTINCT FROM 'super_admin' OR app.user_id() IS NULL OR NEW.organization_id IS DISTINCT FROM app.org_id() THEN RAISE EXCEPTION 'supervision changes require the administrator' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('supervision:'||NEW.user_id::text,0));
 SELECT u.role,u.custom_role_id,u.status,r.status AS custom_status,CASE WHEN u.role='teacher' THEN 'classes' ELSE coalesce(r.scope_mode,'branches') END AS scope_mode INTO target FROM users u LEFT JOIN organization_roles r ON r.id=u.custom_role_id WHERE u.organization_id=NEW.organization_id AND u.id=NEW.user_id AND u.deleted_at IS NULL FOR SHARE OF u;
 IF NOT FOUND OR target.role='parent' OR target.status<>'active' OR(target.role='custom_staff' AND target.custom_status<>'active') THEN RAISE EXCEPTION 'supervision requires active staff' USING ERRCODE='23514'; END IF;
 IF(NEW.role,NEW.custom_role_id,NEW.scope_mode) IS DISTINCT FROM(target.role,target.custom_role_id,target.scope_mode) THEN RAISE EXCEPTION 'supervision staff role changed' USING ERRCODE='23514'; END IF;
 SELECT coalesce(max(revision),0)+1 INTO next_revision FROM supervision_assignment_versions WHERE organization_id=NEW.organization_id AND user_id=NEW.user_id;
 IF NEW.revision IS DISTINCT FROM next_revision THEN RAISE EXCEPTION 'supervision revision changed' USING ERRCODE='23514'; END IF;
 NEW.created_by:=app.user_id();NEW.created_at:=now();NEW.reason:=btrim(NEW.reason);RETURN NEW;
END $$;
CREATE TRIGGER trg_guard_supervision_version BEFORE INSERT ON supervision_assignment_versions FOR EACH ROW EXECUTE FUNCTION app.guard_supervision_version();
CREATE FUNCTION app.guard_supervision_entry() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE header supervision_assignment_versions%ROWTYPE;
BEGIN
 IF app.role() IS DISTINCT FROM 'super_admin' OR app.user_id() IS NULL OR NEW.organization_id IS DISTINCT FROM app.org_id() THEN RAISE EXCEPTION 'supervision changes require the administrator' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('supervision:'||NEW.user_id::text,0));
 SELECT * INTO header FROM supervision_assignment_versions WHERE organization_id=NEW.organization_id AND user_id=NEW.user_id ORDER BY revision DESC LIMIT 1;
 IF NOT FOUND OR header.revision IS DISTINCT FROM NEW.revision OR NEW.entry_index>header.entry_count THEN RAISE EXCEPTION 'invalid supervision snapshot entry' USING ERRCODE='23514'; END IF;
 SELECT name INTO NEW.branch_name FROM branches WHERE organization_id=NEW.organization_id AND id=NEW.branch_id AND status='active' AND deleted_at IS NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'supervision requires an active branch' USING ERRCODE='23514'; END IF;
 IF NEW.domain='nursery' THEN
  SELECT name INTO NEW.scope_name FROM classes WHERE organization_id=NEW.organization_id AND id=NEW.class_id AND branch_id=NEW.branch_id AND status='active' AND deleted_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'supervision requires an active class in its branch' USING ERRCODE='23514'; END IF;
 ELSE
  PERFORM 1 FROM education_services WHERE organization_id=NEW.organization_id AND id=NEW.service_id AND status='active' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'supervision requires an active service' USING ERRCODE='23514'; END IF;
  SELECT name INTO NEW.scope_name FROM service_groups WHERE organization_id=NEW.organization_id AND id=NEW.group_id AND service_id=NEW.service_id AND branch_id=NEW.branch_id AND status='active' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'supervision requires an active group in its branch' USING ERRCODE='23514'; END IF;
 END IF;
 NEW.teacher_name:=NULL;
 IF NEW.teacher_id IS NOT NULL THEN
  IF NEW.teacher_id=NEW.user_id THEN RAISE EXCEPTION 'a teacher cannot supervise themselves' USING ERRCODE='23514'; END IF;
  SELECT name INTO NEW.teacher_name FROM users WHERE organization_id=NEW.organization_id AND id=NEW.teacher_id AND role='teacher' AND status='active' AND deleted_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'supervision requires an active teacher' USING ERRCODE='23514'; END IF;
 END IF;
 NEW.created_at:=now();NEW.created_by:=app.user_id();RETURN NEW;
END $$;
CREATE TRIGGER trg_guard_supervision_entry BEFORE INSERT ON supervision_assignment_entries FOR EACH ROW EXECUTE FUNCTION app.guard_supervision_entry();
CREATE FUNCTION app.check_supervision_complete() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE actual_count integer;
BEGIN
 SELECT count(*) INTO actual_count FROM supervision_assignment_entries WHERE organization_id=NEW.organization_id AND user_id=NEW.user_id AND revision=NEW.revision;
 IF actual_count<>NEW.entry_count THEN RAISE EXCEPTION 'supervision snapshot is incomplete' USING ERRCODE='23514'; END IF;RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER trg_supervision_complete AFTER INSERT ON supervision_assignment_versions DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION app.check_supervision_complete();
GRANT SELECT,INSERT ON supervision_assignment_versions,supervision_assignment_entries TO app_user;
GRANT SELECT ON supervision_assignment_versions,supervision_assignment_entries TO app_readonly;
