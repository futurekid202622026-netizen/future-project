-- GuardianID and verified pickup, independent from recording attendance alone.
-- Recovery: complete0174 baseline, compatible code and reconciled later writes, or forward repair.
CREATE OR REPLACE FUNCTION app.known_permission(permission_key text) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
 SELECT coalesce(permission_key IN (
 'timetable','timetable.read','timetable.write','timetable.publish','timetable.cancel','attendance.pickup','attendance.pickup.cards','attendance.pickup.approve','attendance.approve','dashboard','users','permissions','branches','classes','students','attendance',
 'teachers','payroll','finance','reports','lms','meetings','transport',
 'finance.collect','finance.issue','finance.credit','finance.reverse','finance.expenses','finance.expenses.reverse','finance.receipts','finance.export',
 'classes.read','classes.write','students.read','students.write','students.guardians.read','students.guardians.write','students.enrollment.read','students.enrollment.write','students.health.read','students.health.write','students.identity.read','students.identity.write','students.pickup.read','students.pickup.write','students.documents.read','students.documents.write','students.export',
 'attendance.read','attendance.write','attendance.export','attendance.scan','attendance.staff.scan','teachers.read','payroll.read','payroll.write','finance.read','reports.read','lms.read','lms.write','meetings.read','meetings.write','transport.read','transport.write','files.read','files.write','roles.manage','learners','learners.read','learners.create','learners.write','services','services.read','supervision','supervision.read'
 ),false)
$$;
CREATE OR REPLACE FUNCTION app.valid_custom_role_permissions(keys text[], scope_mode text) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
 SELECT coalesce(
  cardinality(keys)<=128 AND coalesce(array_ndims(keys),1)=1 AND array_position(keys,NULL) IS NULL
  AND cardinality(keys)=(SELECT count(DISTINCT key) FROM unnest(keys) key)
  AND NOT EXISTS(SELECT 1 FROM unnest(keys) key
    WHERE NOT app.known_permission(key) OR key IN('users','permissions','branches','roles.manage'))
  AND (NOT ('attendance.pickup'=ANY(keys)) OR ARRAY['attendance','attendance.read','attendance.write','classes','classes.read']<@keys)
  AND (NOT ('attendance.pickup.approve'=ANY(keys)) OR ARRAY['attendance','attendance.read','classes','classes.read']<@keys)
  AND (NOT ('attendance.pickup.cards'=ANY(keys)) OR ARRAY['attendance','attendance.read','classes','classes.read']<@keys)
  AND (NOT ('attendance.approve'=ANY(keys)) OR ARRAY['attendance','attendance.read','classes','classes.read']<@keys)
  AND (NOT (keys && ARRAY['timetable.read','timetable.write','timetable.publish','timetable.cancel']) OR 'timetable'=ANY(keys))
  AND (NOT (keys && ARRAY['timetable.write','timetable.publish','timetable.cancel']) OR 'timetable.read'=ANY(keys))
  AND (NOT ('learners.read'=ANY(keys)) OR 'learners'=ANY(keys))
  AND (NOT ('learners.create'=ANY(keys) OR 'learners.write'=ANY(keys)) OR ('learners'=ANY(keys) AND 'learners.read'=ANY(keys)))
  AND (scope_mode<>'classes' OR NOT EXISTS(SELECT 1 FROM unnest(keys) key
    WHERE key IN('finance','payroll','meetings','transport','attendance.staff.scan','learners.create','learners.write')
      OR key LIKE 'finance.%' OR key LIKE 'payroll.%' OR key LIKE 'meetings.%' OR key LIKE 'transport.%')),
 false)
$$;
CREATE FUNCTION app.pickup_staff_actor(operation text) RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE u users%ROWTYPE;r organization_roles%ROWTYPE;k text;
BEGIN
 IF operation IS NULL OR operation NOT IN('attendance.pickup','attendance.pickup.cards','attendance.pickup.approve') THEN RETURN false;END IF;
 SELECT * INTO u FROM users WHERE organization_id=app.org_id() AND id=app.user_id() AND status='active' AND deleted_at IS NULL;
 IF NOT FOUND OR u.role IS DISTINCT FROM app.role() OR u.custom_role_id IS DISTINCT FROM app.custom_role_id() OR u.role='parent' THEN RETURN false;END IF;
 IF u.role='super_admin' THEN RETURN true;END IF;
 IF u.role='custom_staff' THEN
  SELECT * INTO r FROM organization_roles WHERE organization_id=app.org_id() AND id=u.custom_role_id AND status='active';
  IF NOT FOUND OR r.scope_mode IS DISTINCT FROM app.scope_mode() THEN RETURN false;END IF;
 END IF;
 FOREACH k IN ARRAY ARRAY['attendance','attendance.read',operation,'classes','classes.read']||CASE WHEN operation='attendance.pickup' THEN ARRAY['attendance.write'] ELSE ARRAY[]::text[] END LOOP
  IF NOT app.has_permission(k) OR EXISTS(SELECT 1 FROM user_permission_overrides WHERE organization_id=app.org_id() AND user_id=u.id AND permission=k AND NOT granted) THEN RETURN false;END IF;
  IF u.role='custom_staff' AND NOT(k=ANY(r.permissions)) THEN RETURN false;END IF;
  IF u.role<>'custom_staff' AND NOT(u.role IN('branch_manager','teacher') AND k IN('attendance','attendance.read','attendance.write','classes','classes.read')) AND NOT EXISTS(SELECT 1 FROM user_permission_overrides WHERE organization_id=app.org_id() AND user_id=u.id AND permission=k AND granted) THEN RETURN false;END IF;
 END LOOP;
 RETURN u.role='custom_staff' OR EXISTS(SELECT 1 FROM user_permission_overrides WHERE organization_id=app.org_id() AND user_id=u.id AND permission=operation AND granted);
END $$;
REVOKE ALL ON FUNCTION app.pickup_staff_actor(text) FROM PUBLIC,app_readonly;GRANT EXECUTE ON FUNCTION app.pickup_staff_actor(text) TO app_user;
CREATE FUNCTION app.pickup_staff_scope(bid uuid,cid uuid,operation text) RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v staff_nursery_assignment_versions%ROWTYPE;mode text;
BEGIN
 IF NOT app.pickup_staff_actor(operation) THEN RETURN false;END IF;
 IF app.role()='super_admin' THEN RETURN true;END IF;
 mode:=CASE WHEN app.role()='custom_staff' THEN app.scope_mode() WHEN app.role()='teacher' THEN 'classes' ELSE 'branches' END;
 SELECT * INTO v FROM staff_nursery_assignment_versions WHERE organization_id=app.org_id() AND user_id=app.user_id() ORDER BY revision DESC LIMIT 1;
 IF FOUND THEN RETURN app.staff_nursery_assignment_matches(v) AND bid=ANY(app.branch_ids()) AND (mode<>'classes' OR cid=ANY(app.class_ids())) AND EXISTS(SELECT 1 FROM staff_nursery_assignment_entries e WHERE e.organization_id=app.org_id() AND e.user_id=app.user_id() AND e.revision=v.revision AND e.branch_id=bid AND (e.class_id=cid OR (mode='branches' AND e.class_id IS NULL)) AND e.valid_from<=app.organization_today() AND (e.valid_until IS NULL OR e.valid_until>=app.organization_today()));END IF;
 RETURN bid=ANY(app.branch_ids()) AND EXISTS(SELECT 1 FROM user_branches WHERE organization_id=app.org_id() AND user_id=app.user_id() AND branch_id=bid) AND (mode='branches' OR (cid=ANY(app.class_ids()) AND (EXISTS(SELECT 1 FROM class_teachers WHERE organization_id=app.org_id() AND user_id=app.user_id() AND class_id=cid) OR EXISTS(SELECT 1 FROM user_class_scopes WHERE organization_id=app.org_id() AND user_id=app.user_id() AND class_id=cid))));
END $$;
REVOKE ALL ON FUNCTION app.pickup_staff_scope(uuid,uuid,text) FROM PUBLIC,app_readonly;GRANT EXECUTE ON FUNCTION app.pickup_staff_scope(uuid,uuid,text) TO app_user;
CREATE POLICY pickup_override_boundary ON user_permission_overrides AS RESTRICTIVE FOR ALL USING(permission NOT IN('attendance.pickup','attendance.pickup.cards','attendance.pickup.approve') OR app.role()='super_admin' OR user_id=app.user_id()) WITH CHECK(permission NOT IN('attendance.pickup','attendance.pickup.cards','attendance.pickup.approve') OR app.role()='super_admin');
CREATE POLICY pickup_override_update_boundary ON user_permission_overrides AS RESTRICTIVE FOR UPDATE USING(permission NOT IN('attendance.pickup','attendance.pickup.cards','attendance.pickup.approve') OR app.role()='super_admin');
CREATE POLICY pickup_override_delete_boundary ON user_permission_overrides AS RESTRICTIVE FOR DELETE USING(permission NOT IN('attendance.pickup','attendance.pickup.cards','attendance.pickup.approve') OR app.role()='super_admin');
CREATE OR REPLACE FUNCTION app.manager_can_create_custom_role(role_id uuid) RETURNS boolean
LANGUAGE sql STABLE PARALLEL SAFE SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT app.role()='branch_manager' AND EXISTS(
   SELECT 1 FROM organization_roles r WHERE r.organization_id=app.org_id()
     AND r.id=role_id AND r.status='active'
     AND NOT EXISTS(SELECT 1 FROM unnest(r.permissions) key
       WHERE key IN('attendance.pickup','attendance.pickup.cards','attendance.pickup.approve','attendance.approve') OR key LIKE 'timetable%' OR key='learners' OR key LIKE 'learners.%' OR NOT app.has_permission(key))
 )
$$;
ALTER TABLE student_guardians ADD COLUMN pickup_authority_revision bigint NOT NULL DEFAULT 1 CHECK(pickup_authority_revision>0);
CREATE FUNCTION app.guard_pickup_authority_revision() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN IF TG_OP='INSERT' THEN NEW.pickup_authority_revision:=1;ELSE NEW.pickup_authority_revision:=OLD.pickup_authority_revision;IF(NEW.active,NEW.can_pickup,NEW.started_at,NEW.ended_at) IS DISTINCT FROM(OLD.active,OLD.can_pickup,OLD.started_at,OLD.ended_at) THEN NEW.pickup_authority_revision:=OLD.pickup_authority_revision+1;END IF;END IF;RETURN NEW;END $$;
CREATE TRIGGER trg_pickup_authority_revision BEFORE INSERT OR UPDATE ON student_guardians FOR EACH ROW EXECUTE FUNCTION app.guard_pickup_authority_revision();
-- Guardian credentials, dated revocable delegation and verified pickup facts.
CREATE TABLE guardian_pickup_cards(
 id uuid PRIMARY KEY DEFAULT app.uuid_v7(),organization_id uuid NOT NULL REFERENCES organizations(id),guardian_id uuid NOT NULL,token_hash text NOT NULL CHECK(token_hash ~ '^[a-f0-9]{64}$'),created_at timestamptz NOT NULL DEFAULT now(),created_by uuid NOT NULL,updated_at timestamptz NOT NULL DEFAULT now(),updated_by uuid,revoked_at timestamptz,revoked_by uuid,
 UNIQUE(organization_id,id),UNIQUE(organization_id,token_hash),FOREIGN KEY(organization_id,guardian_id) REFERENCES guardians(organization_id,id),CHECK((revoked_at IS NULL)=(revoked_by IS NULL))
);
CREATE UNIQUE INDEX guardian_pickup_card_current ON guardian_pickup_cards(organization_id,guardian_id) WHERE revoked_at IS NULL;
CREATE TABLE student_pickup_delegations(
 id uuid PRIMARY KEY DEFAULT app.uuid_v7(),organization_id uuid NOT NULL REFERENCES organizations(id),student_id uuid NOT NULL,guardian_id uuid NOT NULL,admission_revision bigint NOT NULL CHECK(admission_revision>0),authority_revision bigint NOT NULL CHECK(authority_revision>0),rights_revision bigint NOT NULL CHECK(rights_revision>=0),delegate_name text NOT NULL CHECK(length(btrim(delegate_name)) BETWEEN 3 AND 150),relation text NOT NULL DEFAULT '' CHECK(length(relation)<=100),valid_from date NOT NULL,valid_until date NOT NULL,command_id uuid NOT NULL,reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 1000),status text NOT NULL DEFAULT 'pending' CHECK(status IN('pending','approved','rejected')),revision bigint NOT NULL DEFAULT 1 CHECK(revision>0),decision_at timestamptz,decision_by uuid,decision_reason text,created_at timestamptz NOT NULL DEFAULT now(),created_by uuid NOT NULL,updated_at timestamptz NOT NULL DEFAULT now(),updated_by uuid,revoked_at timestamptz,revoked_by uuid,revoke_reason text,
 UNIQUE(organization_id,id),UNIQUE(organization_id,command_id),FOREIGN KEY(organization_id,student_id) REFERENCES students(organization_id,id),FOREIGN KEY(organization_id,guardian_id) REFERENCES guardians(organization_id,id),CHECK(valid_until>=valid_from),CHECK((revoked_at IS NULL AND revoked_by IS NULL AND revoke_reason IS NULL) OR(revoked_at IS NOT NULL AND revoked_by IS NOT NULL AND length(btrim(revoke_reason)) BETWEEN 1 AND 1000))
);
CREATE TABLE student_pickup_handover_versions(
 id uuid PRIMARY KEY DEFAULT app.uuid_v7(),organization_id uuid NOT NULL REFERENCES organizations(id),student_id uuid NOT NULL,attendance_id uuid NOT NULL,attendance_date date NOT NULL,branch_id uuid NOT NULL,class_id uuid NOT NULL,revision bigint NOT NULL CHECK(revision>0),command_id uuid NOT NULL,
 recipient_kind text NOT NULL CHECK(recipient_kind IN('guardian','delegation','authorization')),recipient_id uuid NOT NULL,recipient_name text NOT NULL,relation text NOT NULL,
 verified_method text NOT NULL CHECK(verified_method='official_document'),review_hash text NOT NULL CHECK(review_hash ~ '^[a-f0-9]{64}$'),handed_over_at timestamptz NOT NULL,reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 1000),created_at timestamptz NOT NULL DEFAULT now(),created_by uuid NOT NULL,
 UNIQUE(organization_id,id),UNIQUE(organization_id,student_id,attendance_date,revision),UNIQUE(organization_id,command_id),FOREIGN KEY(organization_id,student_id) REFERENCES students(organization_id,id),FOREIGN KEY(organization_id,branch_id) REFERENCES branches(organization_id,id),FOREIGN KEY(organization_id,class_id) REFERENCES classes(organization_id,id),FOREIGN KEY(attendance_id,attendance_date) REFERENCES student_attendance(id,date)
);
ALTER TABLE student_pickup_delegations ADD CONSTRAINT pickup_delegation_decision_consistent CHECK((status='pending' AND decision_at IS NULL AND decision_by IS NULL AND decision_reason IS NULL) OR(status IN('approved','rejected') AND decision_at IS NOT NULL AND decision_by IS NOT NULL AND length(btrim(decision_reason)) BETWEEN 1 AND 1000));
SELECT app.make_append_only('student_pickup_handover_versions');SELECT app.attach_standard_triggers('guardian_pickup_cards');SELECT app.attach_standard_triggers('student_pickup_delegations');
DO $$ DECLARE t text;BEGIN
 FOREACH t IN ARRAY ARRAY['guardian_pickup_cards','student_pickup_delegations','student_pickup_handover_versions'] LOOP
  PERFORM app.enable_rls(t);EXECUTE format('CREATE POLICY pickup_owner ON %I FOR ALL TO app_owner USING(organization_id=app.org_id()) WITH CHECK(organization_id=app.org_id())',t);EXECUTE format('REVOKE ALL ON %I FROM app_user,app_readonly',t);
 END LOOP;
 -- Owner bridges need only these rows for live authorization and row locking.
 FOREACH t IN ARRAY ARRAY['guardians','student_guardians','pickup_authorizations','attendance_student_identities','classes'] LOOP
  EXECUTE format('CREATE POLICY pickup_bridge_owner ON %I FOR ALL TO app_owner USING(organization_id=app.org_id()) WITH CHECK(organization_id=app.org_id())',t);
 END LOOP;
END $$;
CREATE POLICY pickup_attendance_owner ON student_attendance FOR UPDATE TO app_owner USING(organization_id=app.org_id()) WITH CHECK(organization_id=app.org_id());
CREATE FUNCTION app.pickup_guardian_allowed(sid uuid,gid uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM students s JOIN student_guardians sg ON sg.organization_id=s.organization_id AND sg.student_id=s.id JOIN guardians g ON g.organization_id=sg.organization_id AND g.id=sg.guardian_id
 LEFT JOIN LATERAL(SELECT * FROM guardian_nursery_rights_versions r WHERE r.organization_id=sg.organization_id AND r.student_id=sg.student_id AND r.guardian_id=sg.guardian_id ORDER BY revision DESC LIMIT 1) rights ON true
 WHERE s.organization_id=app.org_id() AND s.id=sid AND s.status='active' AND s.deleted_at IS NULL AND sg.guardian_id=gid AND sg.active AND sg.started_at<=now() AND sg.ended_at IS NULL AND sg.can_pickup AND g.deleted_at IS NULL AND(rights.revision IS NULL OR(rights.pickup AND rights.valid_from<=app.organization_today() AND(rights.valid_until IS NULL OR rights.valid_until>=app.organization_today()))))
$$;
CREATE FUNCTION app.pickup_delegation_authority_valid(d student_pickup_delegations) RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT d.organization_id=app.org_id() AND app.pickup_guardian_allowed(d.student_id,d.guardian_id) AND EXISTS(SELECT 1 FROM student_guardians sg WHERE sg.organization_id=d.organization_id AND sg.student_id=d.student_id AND sg.guardian_id=d.guardian_id AND sg.pickup_authority_revision=d.authority_revision) AND d.admission_revision=(SELECT revision FROM nursery_enrollments WHERE organization_id=d.organization_id AND legacy_student_id=d.student_id) AND d.rights_revision=(SELECT coalesce(max(revision),0) FROM guardian_nursery_rights_versions WHERE organization_id=d.organization_id AND student_id=d.student_id AND guardian_id=d.guardian_id)
$$;
CREATE FUNCTION app.pickup_delegation_allowed(d student_pickup_delegations) RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT d.status='approved' AND d.revoked_at IS NULL AND d.valid_from<=app.organization_today() AND d.valid_until>=app.organization_today() AND app.pickup_delegation_authority_valid(d)
$$;
CREATE FUNCTION app.pickup_recipient_projection(sid uuid) RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT coalesce(jsonb_agg(item ORDER BY item->>'kind',item->>'name',item->>'id'),'[]'::jsonb) FROM(
 SELECT jsonb_build_object('id',g.id,'kind','guardian','name',g.name,'relation',sg.relation) AS item FROM guardians g JOIN student_guardians sg ON sg.organization_id=g.organization_id AND sg.guardian_id=g.id WHERE sg.organization_id=app.org_id() AND sg.student_id=sid AND app.pickup_guardian_allowed(sid,g.id)
 UNION ALL SELECT jsonb_build_object('id',d.id,'kind','delegation','name',d.delegate_name,'relation',d.relation) FROM student_pickup_delegations d WHERE d.organization_id=app.org_id() AND d.student_id=sid AND app.pickup_delegation_allowed(d)
 UNION ALL SELECT jsonb_build_object('id',p.id,'kind','authorization','name',p.name,'relation',p.relation) FROM pickup_authorizations p WHERE p.organization_id=app.org_id() AND p.student_id=sid AND p.deleted_at IS NULL
 ) people
$$;
CREATE FUNCTION app.pickup_workflow(action text,sid uuid DEFAULT NULL,data jsonb DEFAULT '{}'::jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE u users%ROWTYPE;s students%ROWTYPE;g guardians%ROWTYPE;c guardian_pickup_cards%ROWTYPE;d student_pickup_delegations%ROWTYPE;a student_attendance%ROWTYPE;prev student_pickup_handover_versions%ROWTYPE;record student_pickup_handover_versions%ROWTYPE;result jsonb;people jsonb;person jsonb;review jsonb;today date:=app.organization_today();is_parent boolean;gid uuid;command uuid;handover_revision bigint;
BEGIN
 SELECT * INTO u FROM users WHERE organization_id=app.org_id() AND id=app.user_id() AND role=app.role() AND status='active' AND deleted_at IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'active account required' USING ERRCODE='42501';END IF;is_parent:=u.role='parent';
 IF sid IS NOT NULL THEN SELECT * INTO s FROM students WHERE organization_id=app.org_id() AND id=sid AND status='active' AND deleted_at IS NULL;IF NOT FOUND THEN RAISE EXCEPTION 'child unavailable' USING ERRCODE='P0002';END IF;END IF;
 IF action='pending_delegations' THEN
  IF NOT app.pickup_staff_actor('attendance.pickup.approve') THEN RAISE EXCEPTION 'delegation approval permission required' USING ERRCODE='42501';END IF;
  SELECT coalesce(jsonb_agg(item ORDER BY item->>'createdAt'),'[]'::jsonb) INTO result FROM(SELECT jsonb_build_object('id',deleg.id,'revision',deleg.revision::text,'studentId',child.id,'studentName',child.name,'guardianName',guardian.name,'revision',deleg.revision::text,'status',deleg.status,'decisionReason',deleg.decision_reason,'name',deleg.delegate_name,'relation',deleg.relation,'validFrom',deleg.valid_from::text,'validUntil',deleg.valid_until::text,'reason',deleg.reason,'authorityValid',app.pickup_delegation_authority_valid(deleg),'createdAt',deleg.created_at) AS item FROM student_pickup_delegations deleg JOIN students child ON child.organization_id=deleg.organization_id AND child.id=deleg.student_id JOIN guardians guardian ON guardian.organization_id=deleg.organization_id AND guardian.id=deleg.guardian_id WHERE deleg.organization_id=app.org_id() AND deleg.status='pending' AND deleg.revoked_at IS NULL AND child.deleted_at IS NULL AND child.status='active' AND app.pickup_staff_scope(child.branch_id,child.class_id,'attendance.pickup.approve') AND(child.name ILIKE '%'||coalesce(data->>'q','')||'%') ORDER BY deleg.created_at,deleg.id LIMIT 51) q;RETURN jsonb_build_object('items',result);
 END IF;
 IF action='card_resolve' THEN
  IF NOT app.pickup_staff_actor('attendance.pickup') THEN RAISE EXCEPTION 'pickup permission required' USING ERRCODE='42501';END IF;
  SELECT * INTO c FROM guardian_pickup_cards WHERE organization_id=app.org_id() AND token_hash=data->>'tokenHash' AND revoked_at IS NULL;
  IF FOUND THEN
   SELECT jsonb_build_object('guardianId',card_guardian.id,'guardianName',card_guardian.name,'children',jsonb_agg(jsonb_build_object('id',child.id,'name',child.name,'className',class.name,'branchName',b.name) ORDER BY child.name,child.id)) INTO result FROM guardians card_guardian JOIN student_guardians sg ON sg.organization_id=card_guardian.organization_id AND sg.guardian_id=card_guardian.id JOIN students child ON child.organization_id=sg.organization_id AND child.id=sg.student_id JOIN classes class ON class.organization_id=child.organization_id AND class.id=child.class_id JOIN branches b ON b.organization_id=child.organization_id AND b.id=child.branch_id WHERE card_guardian.organization_id=app.org_id() AND card_guardian.id=c.guardian_id AND app.pickup_guardian_allowed(child.id,card_guardian.id) AND app.pickup_staff_scope(child.branch_id,child.class_id,'attendance.pickup') AND class.status='active' AND class.deleted_at IS NULL AND b.status='active' AND b.deleted_at IS NULL GROUP BY card_guardian.id,card_guardian.name;
  END IF;
  IF result IS NULL THEN RAISE EXCEPTION 'card unavailable in your scope' USING ERRCODE='P0002';END IF;RETURN result;
 END IF;
 IF action='directory' THEN
  IF NOT app.pickup_staff_actor('attendance.pickup.cards') THEN RAISE EXCEPTION 'card management permission required' USING ERRCODE='42501';END IF;
  SELECT coalesce(jsonb_agg(item ORDER BY item->>'name'),'[]'::jsonb) INTO result FROM(SELECT jsonb_build_object('id',child.id,'name',child.name,'className',class.name,'branchName',b.name) AS item FROM students child JOIN classes class ON class.organization_id=child.organization_id AND class.id=child.class_id JOIN branches b ON b.organization_id=child.organization_id AND b.id=child.branch_id WHERE child.organization_id=app.org_id() AND child.status='active' AND child.deleted_at IS NULL AND app.pickup_staff_scope(child.branch_id,child.class_id,'attendance.pickup.cards') AND class.status='active' AND class.deleted_at IS NULL AND b.status='active' AND b.deleted_at IS NULL AND(child.name ILIKE '%'||coalesce(data->>'q','')||'%') ORDER BY child.name,child.id LIMIT 51) q;
  RETURN jsonb_build_object('items',result);
 END IF;
 IF action IN('card_status','card_issue','card_revoke') THEN
  gid:=(data->>'guardianId')::uuid;
  SELECT * INTO g FROM guardians WHERE organization_id=app.org_id() AND id=gid AND deleted_at IS NULL;
  IF NOT FOUND OR NOT app.pickup_guardian_allowed(sid,g.id) OR(is_parent AND g.user_id IS DISTINCT FROM u.id) OR(NOT is_parent AND NOT app.pickup_staff_scope(s.branch_id,s.class_id,'attendance.pickup.cards')) THEN RAISE EXCEPTION 'guardian credential access denied' USING ERRCODE='42501';END IF;
  IF NOT is_parent AND u.role<>'super_admin' AND EXISTS(SELECT 1 FROM student_guardians links JOIN students child ON child.organization_id=links.organization_id AND child.id=links.student_id WHERE links.organization_id=app.org_id() AND links.guardian_id=g.id AND app.pickup_guardian_allowed(child.id,g.id) AND NOT app.pickup_staff_scope(child.branch_id,child.class_id,'attendance.pickup.cards')) THEN RAISE EXCEPTION 'shared guardian card requires an administrator' USING ERRCODE='42501';END IF;
  IF action<>'card_status' THEN PERFORM 1 FROM guardians WHERE organization_id=app.org_id() AND id=g.id FOR UPDATE;END IF;
  SELECT * INTO c FROM guardian_pickup_cards WHERE organization_id=app.org_id() AND guardian_id=g.id AND revoked_at IS NULL;
  IF action IN('card_issue','card_revoke') THEN UPDATE guardian_pickup_cards SET revoked_at=now(),revoked_by=u.id WHERE organization_id=app.org_id() AND guardian_id=g.id AND revoked_at IS NULL;END IF;
  IF action='card_issue' THEN
   IF coalesce(data->>'tokenHash','') !~ '^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'invalid guardian credential' USING ERRCODE='23514';END IF;
   INSERT INTO guardian_pickup_cards(organization_id,guardian_id,token_hash,created_by) VALUES(app.org_id(),g.id,data->>'tokenHash',u.id) RETURNING * INTO c;
  ELSIF action='card_revoke' THEN c.id:=NULL;END IF;
  RETURN jsonb_build_object('id',c.id,'guardianId',g.id,'guardianName',g.name,'organizationName',(SELECT name FROM organizations WHERE id=app.org_id()),'createdAt',CASE WHEN c.id IS NOT NULL THEN c.created_at END,'active',c.id IS NOT NULL);
 END IF;
 IF action IN('guardians','delegations','delegate','revoke_delegation','receipt','approve_delegation','reject_delegation') THEN
  IF is_parent THEN
   IF action IN('approve_delegation','reject_delegation') THEN RAISE EXCEPTION 'administrative approval required' USING ERRCODE='42501';END IF;
   SELECT guardian.* INTO g FROM guardians guardian WHERE guardian.organization_id=app.org_id() AND guardian.user_id=u.id AND guardian.deleted_at IS NULL AND app.pickup_guardian_allowed(sid,guardian.id) ORDER BY guardian.id LIMIT 1;
   IF NOT FOUND AND action<>'revoke_delegation' THEN RAISE EXCEPTION 'current pickup right required' USING ERRCODE='42501';END IF;
  ELSIF NOT(app.pickup_staff_scope(s.branch_id,s.class_id,CASE WHEN action='receipt' THEN 'attendance.pickup' WHEN action='guardians' THEN 'attendance.pickup.cards' ELSE 'attendance.pickup.approve' END) OR(action='guardians' AND app.pickup_staff_scope(s.branch_id,s.class_id,'attendance.pickup.approve'))) THEN RAISE EXCEPTION 'pickup management denied' USING ERRCODE='42501';END IF;
  IF action='guardians' THEN
   SELECT coalesce(jsonb_agg(jsonb_build_object('id',guardian.id,'name',guardian.name) ORDER BY guardian.name,guardian.id),'[]'::jsonb) INTO result FROM guardians guardian WHERE guardian.organization_id=app.org_id() AND app.pickup_guardian_allowed(sid,guardian.id) AND(NOT is_parent OR guardian.user_id=u.id);RETURN jsonb_build_object('items',result);
  ELSIF action='delegations' THEN
   SELECT coalesce(jsonb_agg(item ORDER BY item->>'createdAt' DESC),'[]'::jsonb) INTO result FROM(SELECT jsonb_build_object('id',deleg.id,'guardianId',deleg.guardian_id,'revision',deleg.revision::text,'status',deleg.status,'decisionReason',deleg.decision_reason,'name',deleg.delegate_name,'relation',deleg.relation,'validFrom',deleg.valid_from::text,'validUntil',deleg.valid_until::text,'revoked',deleg.revoked_at IS NOT NULL,'active',app.pickup_delegation_allowed(deleg),'createdAt',deleg.created_at) AS item FROM student_pickup_delegations deleg WHERE deleg.organization_id=app.org_id() AND deleg.student_id=sid AND(NOT is_parent OR deleg.guardian_id=g.id) ORDER BY deleg.created_at DESC,deleg.id DESC LIMIT 50) q;RETURN jsonb_build_object('items',result);
  ELSIF action='revoke_delegation' THEN
   SELECT * INTO d FROM student_pickup_delegations WHERE organization_id=app.org_id() AND id=(data->>'delegationId')::uuid AND student_id=sid FOR UPDATE;
   IF NOT FOUND OR(is_parent AND NOT EXISTS(SELECT 1 FROM guardians WHERE organization_id=app.org_id() AND id=d.guardian_id AND user_id=u.id)) THEN RAISE EXCEPTION 'delegation unavailable' USING ERRCODE='P0002';END IF;
   IF length(btrim(coalesce(data->>'reason',''))) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'revocation reason required' USING ERRCODE='23514';END IF;
   UPDATE student_pickup_delegations SET revoked_at=now(),revoked_by=u.id,revoke_reason=btrim(data->>'reason'),revision=revision+1 WHERE organization_id=app.org_id() AND id=d.id AND revoked_at IS NULL;RETURN jsonb_build_object('id',d.id,'revoked',true);
  ELSIF action IN('approve_delegation','reject_delegation') THEN
   SELECT * INTO d FROM student_pickup_delegations WHERE organization_id=app.org_id() AND id=(data->>'delegationId')::uuid AND student_id=sid;IF NOT FOUND THEN RAISE EXCEPTION 'delegation unavailable' USING ERRCODE='P0002';END IF;
   PERFORM 1 FROM guardians WHERE organization_id=app.org_id() AND id=d.guardian_id FOR SHARE;PERFORM 1 FROM student_guardians WHERE organization_id=app.org_id() AND student_id=sid AND guardian_id=d.guardian_id FOR SHARE;
   SELECT * INTO d FROM student_pickup_delegations WHERE organization_id=app.org_id() AND id=d.id FOR UPDATE;
   IF d.revoked_at IS NULL AND d.status=(CASE WHEN action='approve_delegation' THEN 'approved' ELSE 'rejected' END) AND d.revision=(data->>'expectedRevision')::bigint+1 AND d.decision_by=u.id AND d.decision_reason=btrim(data->>'reason') THEN RETURN jsonb_build_object('id',d.id);END IF;
   IF d.revoked_at IS NOT NULL OR d.status<>'pending' OR d.revision IS DISTINCT FROM(data->>'expectedRevision')::bigint THEN RAISE EXCEPTION 'delegation review changed' USING ERRCODE='40001';END IF;
   IF length(btrim(coalesce(data->>'reason',''))) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'decision reason required' USING ERRCODE='23514';END IF;
   IF action='approve_delegation' AND((data->>'reviewed')::boolean IS DISTINCT FROM true OR NOT app.pickup_delegation_authority_valid(d) OR d.valid_until<today) THEN RAISE EXCEPTION 'review current guardian authority and delegation dates before approval' USING ERRCODE='23514';END IF;
   UPDATE student_pickup_delegations SET status=CASE WHEN action='approve_delegation' THEN 'approved' ELSE 'rejected' END,revision=revision+1,decision_at=now(),decision_by=u.id,decision_reason=btrim(data->>'reason') WHERE organization_id=app.org_id() AND id=d.id;RETURN jsonb_build_object('id',d.id);
  ELSIF action='delegate' THEN
   IF NOT is_parent THEN SELECT * INTO g FROM guardians WHERE organization_id=app.org_id() AND id=(data->>'guardianId')::uuid AND deleted_at IS NULL AND app.pickup_guardian_allowed(sid,id);END IF;
   IF g.id IS NULL THEN RAISE EXCEPTION 'authorizing guardian required' USING ERRCODE='42501';END IF;
   command:=(data->>'commandId')::uuid;SELECT * INTO d FROM student_pickup_delegations WHERE organization_id=app.org_id() AND command_id=command;
   IF FOUND THEN
    IF d.created_by<>u.id OR(d.student_id,d.guardian_id,d.delegate_name,d.relation,d.valid_from,d.valid_until,d.reason) IS DISTINCT FROM(sid,g.id,btrim(data->>'name'),btrim(data->>'relation'),(data->>'validFrom')::date,(data->>'validUntil')::date,btrim(data->>'reason')) THEN RAISE EXCEPTION 'delegation command reused' USING ERRCODE='40001';END IF;RETURN jsonb_build_object('id',d.id);
   END IF;
   PERFORM 1 FROM guardians WHERE organization_id=app.org_id() AND id=g.id FOR SHARE;PERFORM 1 FROM student_guardians WHERE organization_id=app.org_id() AND student_id=sid AND guardian_id=g.id AND active FOR SHARE;
   IF NOT app.pickup_guardian_allowed(sid,g.id) OR(data->>'validFrom')::date<today OR(data->>'validUntil')::date<(data->>'validFrom')::date THEN RAISE EXCEPTION 'current dated pickup authorization required' USING ERRCODE='23514';END IF;
   INSERT INTO student_pickup_delegations(organization_id,student_id,guardian_id,admission_revision,authority_revision,rights_revision,delegate_name,relation,valid_from,valid_until,command_id,reason,created_by) VALUES(app.org_id(),sid,g.id,(SELECT revision FROM nursery_enrollments WHERE organization_id=app.org_id() AND legacy_student_id=sid),(SELECT pickup_authority_revision FROM student_guardians WHERE organization_id=app.org_id() AND student_id=sid AND guardian_id=g.id),(SELECT coalesce(max(revision),0) FROM guardian_nursery_rights_versions WHERE organization_id=app.org_id() AND student_id=sid AND guardian_id=g.id),btrim(data->>'name'),btrim(data->>'relation'),(data->>'validFrom')::date,(data->>'validUntil')::date,command,btrim(data->>'reason'),u.id) RETURNING * INTO d;RETURN jsonb_build_object('id',d.id);
  ELSE
   SELECT * INTO record FROM student_pickup_handover_versions WHERE organization_id=app.org_id() AND student_id=sid AND attendance_date=coalesce((data->>'date')::date,today) ORDER BY revision DESC LIMIT 1;
   RETURN CASE WHEN record.id IS NULL THEN jsonb_build_object('receipt',NULL) ELSE jsonb_build_object('receipt',jsonb_build_object('id',record.id,'studentName',s.name,'recipientName',record.recipient_name,'relation',record.relation,'handedOverAt',record.handed_over_at,'corrected',record.revision>1,'recordedBy',(SELECT staff.name FROM student_pickup_handover_versions first JOIN users staff ON staff.organization_id=first.organization_id AND staff.id=first.created_by WHERE first.organization_id=app.org_id() AND first.student_id=sid AND first.attendance_date=record.attendance_date AND first.revision=1),'correctedBy',CASE WHEN record.revision>1 THEN(SELECT name FROM users WHERE organization_id=app.org_id() AND id=record.created_by) END)) END;
  END IF;
 END IF;
 IF action IN('review','handover','correct_handover') THEN
  IF NOT app.pickup_staff_scope(s.branch_id,s.class_id,'attendance.pickup') THEN RAISE EXCEPTION 'pickup operation denied' USING ERRCODE='42501';END IF;
  IF action<>'review' THEN
   IF action='correct_handover' AND u.role<>'super_admin' THEN RAISE EXCEPTION 'administrator required for pickup correction' USING ERRCODE='42501';END IF;
   PERFORM 1 FROM attendance_student_identities WHERE organization_id=app.org_id() AND id=sid FOR UPDATE;
   command:=(data->>'commandId')::uuid;SELECT * INTO record FROM student_pickup_handover_versions WHERE organization_id=app.org_id() AND command_id=command;
   IF FOUND THEN IF record.created_by<>u.id OR (action='handover' AND record.revision<>1) OR(action='correct_handover' AND record.revision=1) OR record.student_id<>sid OR record.recipient_kind<>data->>'recipientKind' OR record.recipient_id<>(data->>'recipientId')::uuid OR record.review_hash<>data->>'expectedFingerprint' OR record.reason<>btrim(data->>'reason') THEN RAISE EXCEPTION 'pickup command reused' USING ERRCODE='40001';END IF;RETURN jsonb_build_object('id',record.id,'handedOverAt',record.handed_over_at);END IF;
   PERFORM 1 FROM classes WHERE organization_id=app.org_id() AND id=s.class_id FOR UPDATE;
   -- Match guardian edits' lock order: guardian, link, then delegation.
   IF data->>'recipientKind'='guardian' THEN gid:=(data->>'recipientId')::uuid;
   ELSIF data->>'recipientKind'='delegation' THEN SELECT guardian_id INTO gid FROM student_pickup_delegations WHERE organization_id=app.org_id() AND id=(data->>'recipientId')::uuid AND student_id=sid;
   END IF;
   IF gid IS NOT NULL THEN PERFORM 1 FROM guardians WHERE organization_id=app.org_id() AND id=gid FOR SHARE;PERFORM 1 FROM student_guardians WHERE organization_id=app.org_id() AND student_id=sid AND guardian_id=gid FOR SHARE;END IF;
   IF data->>'recipientKind'='delegation' THEN PERFORM 1 FROM student_pickup_delegations WHERE organization_id=app.org_id() AND id=(data->>'recipientId')::uuid FOR SHARE;
   ELSIF data->>'recipientKind'='authorization' THEN PERFORM 1 FROM pickup_authorizations WHERE organization_id=app.org_id() AND id=(data->>'recipientId')::uuid AND student_id=sid FOR SHARE;END IF;
   SELECT * INTO s FROM students WHERE organization_id=app.org_id() AND id=sid AND status='active' AND deleted_at IS NULL;
   IF NOT FOUND OR NOT app.pickup_staff_scope(s.branch_id,s.class_id,'attendance.pickup') THEN RAISE EXCEPTION 'pickup scope changed' USING ERRCODE='42501';END IF;
  END IF;
  SELECT * INTO a FROM student_attendance WHERE organization_id=app.org_id() AND student_id=sid AND date=today;
  SELECT * INTO prev FROM student_pickup_handover_versions WHERE organization_id=app.org_id() AND student_id=sid AND attendance_date=today ORDER BY revision DESC LIMIT 1;
  people:=app.pickup_recipient_projection(sid);
  review:=jsonb_build_object('studentId',sid,'studentName',s.name,'classId',s.class_id,'date',today::text,'attendanceId',a.id,'status',a.status,'checkIn',a.check_in,'checkOut',a.check_out,'handoverId',prev.id,'recipients',people);
  review:=review||jsonb_build_object('fingerprint',encode(sha256(convert_to(jsonb_build_object('reviewedBy',u.id,'review',review-'checkIn'-'checkOut','checkInEpoch',extract(epoch FROM a.check_in),'checkOutEpoch',extract(epoch FROM a.check_out))::text,'UTF8')),'hex'));
  IF action='review' THEN RETURN review;END IF;
  IF data->>'expectedFingerprint' IS DISTINCT FROM review->>'fingerprint' THEN RAISE EXCEPTION 'pickup review changed' USING ERRCODE='40001';END IF;
  IF(data->>'identityVerified')::boolean IS DISTINCT FROM true THEN RAISE EXCEPTION 'match the recipient against their official identity document' USING ERRCODE='23514';END IF;
  IF a.id IS NULL OR a.status NOT IN('present','late') OR a.check_in IS NULL OR a.check_in>now() THEN RAISE EXCEPTION 'save actual child arrival before handover' USING ERRCODE='23514';END IF;
  IF action='handover' AND(prev.id IS NOT NULL OR a.check_out IS NOT NULL) THEN RAISE EXCEPTION 'departure already recorded; review the existing record' USING ERRCODE='23514';END IF;
  IF action='correct_handover' AND prev.id IS NULL THEN RAISE EXCEPTION 'original verified handover required' USING ERRCODE='23514';END IF;
  SELECT item INTO person FROM jsonb_array_elements(people) item WHERE item->>'kind'=data->>'recipientKind' AND item->>'id'=data->>'recipientId';IF person IS NULL THEN RAISE EXCEPTION 'recipient authorization ended' USING ERRCODE='42501';END IF;
  IF length(btrim(coalesce(data->>'reason',''))) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'handover reason required' USING ERRCODE='23514';END IF;
  handover_revision:=coalesce(prev.revision,0)+1;
  INSERT INTO student_pickup_handover_versions(organization_id,student_id,attendance_id,attendance_date,branch_id,class_id,revision,command_id,recipient_kind,recipient_id,recipient_name,relation,verified_method,review_hash,handed_over_at,reason,created_by)
  VALUES(app.org_id(),sid,a.id,today,s.branch_id,s.class_id,handover_revision,command,data->>'recipientKind',(data->>'recipientId')::uuid,person->>'name',coalesce(person->>'relation',''),'official_document',data->>'expectedFingerprint',CASE WHEN prev.id IS NULL THEN now() ELSE prev.handed_over_at END,btrim(data->>'reason'),u.id) RETURNING * INTO record;
  IF prev.id IS NULL THEN UPDATE student_attendance SET check_out=record.handed_over_at WHERE organization_id=app.org_id() AND student_id=sid AND date=today;END IF;
  RETURN jsonb_build_object('id',record.id,'handedOverAt',record.handed_over_at);
 END IF;
 RAISE EXCEPTION 'unknown pickup action' USING ERRCODE='23514';
END $$;
REVOKE ALL ON FUNCTION app.pickup_workflow(text,uuid,jsonb) FROM PUBLIC,app_readonly;GRANT EXECUTE ON FUNCTION app.pickup_workflow(text,uuid,jsonb) TO app_user;
CREATE FUNCTION app.guard_verified_pickup_attendance() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE actual timestamptz;
BEGIN
 SELECT handed_over_at INTO actual FROM student_pickup_handover_versions WHERE organization_id=OLD.organization_id AND student_id=OLD.student_id AND attendance_date=OLD.date ORDER BY revision DESC LIMIT 1;
 IF actual IS NOT NULL AND(TG_OP='DELETE' OR NEW.status NOT IN('present','late') OR NEW.check_in IS NULL OR NEW.check_in>actual OR(NEW.check_out,NEW.student_id,NEW.date,NEW.class_id,NEW.branch_id) IS DISTINCT FROM(actual,OLD.student_id,OLD.date,OLD.class_id,OLD.branch_id)) THEN RAISE EXCEPTION 'verified pickup facts require an explicit audited correction' USING ERRCODE='23514';END IF;
 IF TG_OP='DELETE' THEN RETURN OLD;END IF;RETURN NEW;
END $$;
-- The first check-out written by the bridge matches the new handover fact.
CREATE TRIGGER trg_verified_pickup_attendance BEFORE UPDATE OR DELETE ON student_attendance FOR EACH ROW EXECUTE FUNCTION app.guard_verified_pickup_attendance();

REVOKE ALL ON FUNCTION app.guard_verified_pickup_attendance() FROM PUBLIC,app_user,app_readonly;

CREATE POLICY pickup_nursery_owner ON nursery_enrollments FOR SELECT TO app_owner USING(organization_id=app.org_id());
-- Notice audience follows live approval/work scope or the requesting guardian's pickup right.
CREATE FUNCTION app.notification_pickup_delegation_access(uid uuid,d student_pickup_delegations,kind text) RETURNS boolean LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE u users%ROWTYPE;r organization_roles%ROWTYPE;s students%ROWTYPE;a announcements%ROWTYPE;k text;
BEGIN
 IF d.organization_id IS DISTINCT FROM app.org_id() THEN RETURN false;END IF;
 SELECT * INTO u FROM users WHERE organization_id=d.organization_id AND id=uid AND status='active' AND deleted_at IS NULL;IF NOT FOUND THEN RETURN false;END IF;
 SELECT * INTO s FROM students WHERE organization_id=d.organization_id AND id=d.student_id AND status='active' AND deleted_at IS NULL;IF NOT FOUND THEN RETURN false;END IF;
 IF u.role='parent' THEN
  IF kind='pickup_delegation_requested' OR NOT EXISTS(SELECT 1 FROM guardians WHERE organization_id=d.organization_id AND id=d.guardian_id AND user_id=uid AND deleted_at IS NULL) OR NOT app.pickup_guardian_allowed(s.id,d.guardian_id) THEN RETURN false;END IF;
  RETURN kind<>'pickup_delegation_approved' OR app.pickup_delegation_authority_valid(d);
 END IF;
 IF kind NOT IN('pickup_delegation_requested','pickup_delegation_revoked') THEN RETURN false;END IF;
 IF u.role='super_admin' THEN RETURN true;END IF;
 IF u.role='custom_staff' THEN SELECT * INTO r FROM organization_roles WHERE organization_id=d.organization_id AND id=u.custom_role_id AND status='active';IF NOT FOUND THEN RETURN false;END IF;END IF;
 FOREACH k IN ARRAY ARRAY['attendance','attendance.read','attendance.pickup.approve','classes','classes.read'] LOOP
  IF EXISTS(SELECT 1 FROM user_permission_overrides WHERE organization_id=d.organization_id AND user_id=uid AND permission=k AND NOT granted) THEN RETURN false;END IF;
  IF u.role='custom_staff' THEN IF NOT(k=ANY(r.permissions)) THEN RETURN false;END IF;
  ELSIF NOT(u.role IN('branch_manager','teacher') AND k IN('attendance','attendance.read','classes','classes.read')) AND NOT EXISTS(SELECT 1 FROM user_permission_overrides WHERE organization_id=d.organization_id AND user_id=uid AND permission=k AND granted) THEN RETURN false;END IF;
 END LOOP;
 a.organization_id:=d.organization_id;a.branch_id:=s.branch_id;a.target_kind:='class';a.class_id:=s.class_id;a.audience:='staff';a.status:='published';
 RETURN app.notification_announcement_access(uid,a);
END $$;

ALTER TABLE notification_preferences ADD COLUMN pickup boolean NOT NULL DEFAULT true;
ALTER TABLE notification_events DROP CONSTRAINT notification_events_kind_check;
ALTER TABLE notification_events ADD CONSTRAINT notification_events_kind_check CHECK(kind IN('site_request','homework_published','homework_changed','homework_reminder','invoice_issued','invoice_reminder','payment_received','payment_reversed','meeting_created','meeting_changed','meeting_cancelled','registration_confirmed','registration_waiting','registration_assigned','announcement_published','session_scheduled','session_changed','session_cancelled','session_plan_published','session_plan_changed','session_week_changed','attendance_arrived','attendance_departed','attendance_absent','attendance_corrected','evaluation_published','evaluation_changed','registration_transferred','registration_cancelled','registration_ended','pickup_delegation_requested','pickup_delegation_approved','pickup_delegation_rejected','pickup_delegation_revoked'));
CREATE OR REPLACE FUNCTION app.capture_notification_event() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE k text; v text:=''; occurrence text:=''; recipient uuid; learner uuid; original_payment uuid;
BEGIN
 IF NEW.organization_id IS DISTINCT FROM app.org_id() THEN RAISE EXCEPTION 'event organization mismatch' USING ERRCODE='42501'; END IF;
 IF TG_TABLE_NAME='site_enquiries' THEN
  IF NEW.kind NOT IN('contact','visit') THEN RETURN NEW; END IF; k:='site_request';
 ELSIF TG_TABLE_NAME='lms_lessons' THEN
  v:=app.notification_homework_version(NEW.homework_text,NEW.homework_due_at);
  IF TG_OP='UPDATE' THEN
   IF (OLD.published,OLD.deleted_at,app.notification_homework_version(OLD.homework_text,OLD.homework_due_at)) IS NOT DISTINCT FROM (NEW.published,NEW.deleted_at,v) THEN RETURN NEW; END IF;
  END IF;
  -- Permanently close old occurrences, including A→B→A edits and republishing.
  -- A receipt from an earlier occurrence must never become current again.
  UPDATE notification_events SET superseded_at=now() WHERE organization_id=NEW.organization_id AND entity_id=NEW.id AND kind LIKE 'homework_%' AND superseded_at IS NULL;
  IF NOT NEW.published OR NEW.deleted_at IS NOT NULL OR length(btrim(coalesce(NEW.homework_text,'')))=0 THEN RETURN NEW; END IF;
  k:='homework_published'; occurrence:=':'||app.uuid_v7()::text;
  IF TG_OP='UPDATE' THEN
   IF OLD.published AND OLD.deleted_at IS NULL AND length(btrim(coalesce(OLD.homework_text,'')))>0 THEN k:='homework_changed'; END IF;
  END IF;
 ELSIF TG_TABLE_NAME='timetable_plans' THEN
  INSERT INTO timetable_plan_history(organization_id,plan_id,revision,before_state,after_state) VALUES(NEW.organization_id,NEW.id,NEW.revision,CASE WHEN TG_OP='UPDATE' THEN to_jsonb(OLD)-ARRAY['created_by','updated_by'] END,to_jsonb(NEW)-ARRAY['created_by','updated_by']);
  IF NEW.status='draft' THEN RETURN NEW;END IF;
  UPDATE notification_events SET superseded_at=now() WHERE organization_id=NEW.organization_id AND entity_id=NEW.id AND kind IN('session_plan_published','session_plan_changed','session_week_changed') AND superseded_at IS NULL;
  k:=CASE WHEN OLD.status='draft' THEN 'session_plan_published' WHEN NEW.last_change_kind='week' THEN 'session_week_changed' ELSE 'session_plan_changed' END;
  INSERT INTO notification_events(organization_id,event_key,kind,entity_id,source_version,stage) VALUES(NEW.organization_id,k||':'||NEW.id||':'||NEW.revision,k,NEW.id,NEW.revision::text,coalesce(NEW.last_changed_week::text,'')) ON CONFLICT(organization_id,event_key) DO NOTHING;RETURN NEW;
 ELSIF TG_TABLE_NAME='timetable_sessions' THEN
  INSERT INTO timetable_session_history(organization_id,session_id,revision,before_state,after_state) VALUES(NEW.organization_id,NEW.id,NEW.revision,CASE WHEN TG_OP='UPDATE' THEN to_jsonb(OLD)-ARRAY['created_by','updated_by'] END,to_jsonb(NEW)-ARRAY['created_by','updated_by']);
  IF NEW.status='draft' THEN RETURN NEW;END IF;
  IF NEW.plan_id IS NOT NULL THEN
   IF NEW.superseded_by_plan_revision IS NOT NULL THEN UPDATE notification_events SET superseded_at=now() WHERE organization_id=NEW.organization_id AND entity_id=NEW.id AND kind LIKE 'session_%' AND superseded_at IS NULL;RETURN NEW;END IF;
   IF TG_OP='UPDATE' AND OLD.status='draft' AND NEW.status='scheduled' AND NOT NEW.plan_exception THEN RETURN NEW;END IF;
   IF EXISTS(SELECT 1 FROM timetable_plan_weeks w CROSS JOIN jsonb_array_elements(w.changes) x WHERE w.organization_id=NEW.organization_id AND w.plan_id=NEW.plan_id AND w.week_start=NEW.plan_week_start AND w.transaction_id=txid_current() AND x->>'id'=NEW.id::text) THEN
    UPDATE notification_events SET superseded_at=now() WHERE organization_id=NEW.organization_id AND entity_id=NEW.id AND kind LIKE 'session_%' AND superseded_at IS NULL;RETURN NEW;
   END IF;
  END IF;
  IF TG_OP='UPDATE' AND (NEW.title,NEW.teacher_id,NEW.starts_at,NEW.ends_at,NEW.status) IS NOT DISTINCT FROM (OLD.title,OLD.teacher_id,OLD.starts_at,OLD.ends_at,OLD.status) THEN RETURN NEW;END IF;
  UPDATE notification_events SET superseded_at=now() WHERE organization_id=NEW.organization_id AND entity_id=NEW.id AND kind LIKE 'session_%' AND superseded_at IS NULL;
  k:=CASE WHEN NEW.status='cancelled' THEN 'session_cancelled' WHEN OLD.status='scheduled' THEN 'session_changed' ELSE 'session_scheduled' END;
  INSERT INTO notification_events(organization_id,event_key,kind,entity_id,source_version) VALUES(NEW.organization_id,k||':'||NEW.id||':'||NEW.revision,k,NEW.id,NEW.revision::text) ON CONFLICT(organization_id,event_key) DO NOTHING;
  RETURN NEW;
 ELSIF TG_TABLE_NAME='announcements' THEN
  IF NEW.status='withdrawn' THEN UPDATE notification_events SET superseded_at=now() WHERE organization_id=NEW.organization_id AND entity_id=NEW.id AND kind='announcement_published' AND superseded_at IS NULL; RETURN NEW; END IF;
  IF TG_OP<>'UPDATE' OR NEW.status<>'published' OR OLD.status<>'draft' THEN RETURN NEW; END IF;
  INSERT INTO notification_events(organization_id,event_key,kind,entity_id,source_version) VALUES(NEW.organization_id,'announcement_published:'||NEW.id||':'||NEW.revision,'announcement_published',NEW.id,NEW.revision::text) ON CONFLICT(organization_id,event_key) DO NOTHING;
  RETURN NEW;
 ELSIF TG_TABLE_NAME='student_pickup_delegations' THEN
  IF TG_OP='INSERT' THEN k:='pickup_delegation_requested';
  ELSIF OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL THEN k:='pickup_delegation_revoked';
  ELSIF OLD.status IS DISTINCT FROM NEW.status THEN k:=CASE WHEN NEW.status='approved' THEN 'pickup_delegation_approved' ELSE 'pickup_delegation_rejected' END;
  ELSE RETURN NEW;END IF;
  UPDATE notification_events SET superseded_at=now() WHERE organization_id=NEW.organization_id AND entity_id=NEW.id AND kind LIKE 'pickup_delegation_%' AND superseded_at IS NULL;
  INSERT INTO notification_events(organization_id,event_key,kind,entity_id,source_version) VALUES(NEW.organization_id,k||':'||NEW.id||':'||NEW.revision,k,NEW.id,NEW.revision::text) ON CONFLICT(organization_id,event_key) DO NOTHING;RETURN NEW;
 ELSIF TG_TABLE_NAME='service_subscription_changes' THEN
  IF NEW.enrollment_id IS NULL THEN RETURN NEW;END IF;
  UPDATE notification_events SET superseded_at=now() WHERE organization_id=NEW.organization_id AND entity_id=NEW.enrollment_id AND kind LIKE 'registration_%' AND superseded_at IS NULL;
  k:=CASE NEW.action WHEN 'transfer' THEN 'registration_transferred' WHEN 'cancel' THEN 'registration_cancelled' ELSE 'registration_ended' END;
  INSERT INTO notification_events(organization_id,event_key,kind,entity_id,source_version) VALUES(NEW.organization_id,k||':'||NEW.id,k,NEW.enrollment_id,NEW.id::text) ON CONFLICT(organization_id,event_key) DO NOTHING;RETURN NEW;
 ELSIF TG_TABLE_NAME='service_enrollments' THEN
  k:=CASE WHEN NEW.group_id IS NULL THEN 'registration_waiting' ELSE 'registration_confirmed' END;
  INSERT INTO notification_events(organization_id,event_key,kind,entity_id,source_version)
   VALUES(NEW.organization_id,k||':'||NEW.id,k,NEW.id,'') ON CONFLICT(organization_id,event_key) DO NOTHING;
  RETURN NEW;
 ELSIF TG_TABLE_NAME='service_group_assignments' THEN
  UPDATE notification_events SET superseded_at=now() WHERE organization_id=NEW.organization_id AND entity_id=NEW.enrollment_id AND kind LIKE 'registration_%' AND superseded_at IS NULL;
  INSERT INTO notification_events(organization_id,event_key,kind,entity_id,source_version)
   VALUES(NEW.organization_id,'registration_assigned:'||NEW.id,'registration_assigned',NEW.enrollment_id,NEW.id::text) ON CONFLICT(organization_id,event_key) DO NOTHING;
  RETURN NEW;
 ELSIF TG_TABLE_NAME='meetings' THEN
  v:=app.notification_meeting_version(NEW);
  IF TG_OP='UPDATE' AND app.notification_meeting_version(OLD)=v THEN RETURN NEW; END IF;
  UPDATE notification_events SET superseded_at=now() WHERE organization_id=NEW.organization_id AND entity_id=NEW.id AND kind LIKE 'meeting_%' AND superseded_at IS NULL;
  IF NEW.deleted_at IS NOT NULL THEN
   IF TG_OP<>'UPDATE' OR OLD.deleted_at IS NOT NULL OR OLD.starts_at<=now() THEN RETURN NEW; END IF;
   k:='meeting_cancelled';
  ELSE
   IF NEW.starts_at<=now() THEN RETURN NEW; END IF;
   k:='meeting_created';
   IF TG_OP='UPDATE' AND OLD.deleted_at IS NULL THEN k:='meeting_changed'; END IF;
  END IF;
  occurrence:=':'||app.uuid_v7()::text;
 ELSIF TG_TABLE_NAME='payments' THEN
  original_payment:=coalesce(NEW.reverses_payment_id,NEW.id);
  SELECT a.learner_id,bc.guardian_id INTO learner,recipient FROM payment_ledger_accounts pl
   JOIN finance_ledger_accounts a ON a.organization_id=pl.organization_id AND a.id=pl.account_id
   JOIN learner_billing_contacts bc ON bc.organization_id=a.organization_id AND bc.learner_id=a.learner_id
   WHERE pl.organization_id=NEW.organization_id AND pl.payment_id=original_payment;
  -- Pin financial events to the explicitly chosen recipient at the successful write.
  -- Assigning a contact later never backfills or hands them another recipient's receipts.
  IF recipient IS NULL OR NOT app.notification_family_link(learner,recipient) THEN RETURN NEW; END IF;
  k:=CASE WHEN NEW.reverses_payment_id IS NULL THEN 'payment_received' ELSE 'payment_reversed' END;
  IF (NEW.reverses_payment_id IS NULL AND NEW.amount_minor<=0) OR (NEW.reverses_payment_id IS NOT NULL AND NEW.amount_minor>=0) THEN RETURN NEW; END IF;
  INSERT INTO notification_events(organization_id,event_key,kind,entity_id,source_version,stage)
   VALUES(NEW.organization_id,k||':'||NEW.id,k,original_payment,CASE WHEN NEW.reverses_payment_id IS NULL THEN '' ELSE NEW.id::text END,recipient::text)
   ON CONFLICT(organization_id,event_key) DO NOTHING;
  RETURN NEW;
 ELSE
  IF NEW.reverses_invoice_id IS NOT NULL OR NEW.amount_minor<=0 THEN RETURN NEW; END IF; k:='invoice_issued';
 END IF;
 INSERT INTO notification_events(organization_id,event_key,kind,entity_id,source_version)
 VALUES(NEW.organization_id,k||':'||NEW.id::text||':'||v||occurrence,k,NEW.id,v) ON CONFLICT(organization_id,event_key) DO NOTHING;
 RETURN NEW;
END $$;
CREATE TRIGGER trg_pickup_delegation_notice AFTER INSERT OR UPDATE ON student_pickup_delegations FOR EACH ROW EXECUTE FUNCTION app.capture_notification_event();
CREATE OR REPLACE FUNCTION app.notification_allowed(uid uuid,e notification_events,sid uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE u users%ROWTYPE; p notification_preferences%ROWTYPE; l lms_lessons%ROWTYPE; head notification_events%ROWTYPE; fingerprint text;
BEGIN
 SELECT * INTO u FROM users WHERE organization_id=app.org_id() AND id=uid AND status='active' AND deleted_at IS NULL;
 IF NOT FOUND OR e.organization_id IS DISTINCT FROM app.org_id() OR e.superseded_at IS NOT NULL THEN RETURN false; END IF;
 IF e.kind='homework_reminder' AND NOT EXISTS(SELECT 1 FROM organization_notification_settings WHERE organization_id=e.organization_id AND homework_reminders) THEN RETURN false; END IF;
 IF e.kind='invoice_reminder' AND NOT EXISTS(SELECT 1 FROM organization_notification_settings WHERE organization_id=e.organization_id AND billing_reminders) THEN RETURN false; END IF;
 SELECT * INTO p FROM notification_preferences WHERE organization_id=app.org_id() AND user_id=uid;
 IF e.kind LIKE 'pickup_delegation_%' THEN
  RETURN coalesce(p.pickup,true) AND EXISTS(SELECT 1 FROM student_pickup_delegations d WHERE d.organization_id=e.organization_id AND d.id=e.entity_id AND d.student_id=sid AND d.revision::text=e.source_version AND app.notification_pickup_delegation_access(uid,d,e.kind));
 END IF;
 IF e.kind LIKE 'evaluation_%' THEN
  RETURN coalesce(p.evaluations,true) AND EXISTS(SELECT 1 FROM evaluation_reports r WHERE r.organization_id=e.organization_id AND r.id=e.entity_id AND r.student_id=sid AND r.draft_fingerprint=e.source_version AND app.notification_evaluation_access(uid,r));
 END IF;
 IF e.kind LIKE 'attendance_%' THEN
  RETURN coalesce(p.attendance,true) AND EXISTS(SELECT 1 FROM student_attendance a WHERE a.organization_id=e.organization_id AND a.id=e.entity_id AND a.date::text=e.stage AND sid=a.student_id AND app.notification_attendance_access(uid,a) AND e.source_version=app.attendance_notice_version(a,e.kind) AND ((e.kind='attendance_arrived' AND a.status IN('present','late') AND a.check_in IS NOT NULL AND a.check_in<=now()) OR (e.kind='attendance_departed' AND a.status IN('present','late') AND a.check_in IS NOT NULL AND a.check_out IS NOT NULL AND a.check_out<=now() AND a.check_out>=a.check_in) OR (e.kind='attendance_absent' AND a.status='absent' AND a.absence_approved_revision=a.attendance_notification_revision) OR e.kind='attendance_corrected'));
 END IF;
 IF e.kind='site_request' THEN
  RETURN u.role='super_admin' AND coalesce(p.site_requests,true) AND EXISTS(SELECT 1 FROM site_enquiries WHERE organization_id=e.organization_id AND id=e.entity_id AND kind IN('contact','visit'));
 END IF;
 IF e.kind IN('session_plan_published','session_plan_changed','session_week_changed') THEN
  RETURN coalesce(p.timetable,true) AND EXISTS(SELECT 1 FROM timetable_plans plan WHERE plan.organization_id=e.organization_id AND plan.id=e.entity_id AND plan.revision::text=e.source_version AND app.notification_weekly_access(uid,plan,e.kind,e.stage));
 END IF;
 IF e.kind LIKE 'session_%' THEN
  RETURN coalesce(p.timetable,true) AND EXISTS(SELECT 1 FROM timetable_sessions s WHERE s.organization_id=e.organization_id AND s.id=e.entity_id AND s.revision::text=e.source_version AND app.timetable_notification_recipient(uid,s));
 END IF;
 IF e.kind='announcement_published' THEN
  RETURN coalesce(p.announcements,true) AND EXISTS(SELECT 1 FROM announcements a WHERE a.organization_id=e.organization_id AND a.id=e.entity_id AND a.revision::text=e.source_version AND app.notification_announcement_access(uid,a));
 END IF;
 IF e.kind IN('registration_transferred','registration_cancelled','registration_ended') THEN
  RETURN coalesce(p.registrations,true) AND EXISTS(SELECT 1 FROM service_subscription_changes c JOIN service_enrollments en ON en.organization_id=c.organization_id AND en.id=c.enrollment_id WHERE c.organization_id=e.organization_id AND c.id::text=e.source_version AND en.id=e.entity_id AND en.learner_id=sid AND c.revision=(SELECT max(revision) FROM service_subscription_changes WHERE organization_id=c.organization_id AND request_id=c.request_id) AND app.notification_registration_access(uid,en));
 END IF;
 IF e.kind LIKE 'registration_%' THEN
  IF NOT coalesce(p.registrations,true) THEN RETURN false; END IF;
  RETURN EXISTS(SELECT 1 FROM service_enrollments en JOIN education_services s ON s.organization_id=en.organization_id AND s.id=en.service_id
   JOIN branches b ON b.organization_id=en.organization_id AND b.id=en.branch_id
   LEFT JOIN service_group_assignments a ON a.organization_id=en.organization_id AND a.enrollment_id=en.id
   LEFT JOIN service_groups g ON g.organization_id=en.organization_id AND g.id=coalesce(a.group_id,en.group_id)
   WHERE en.organization_id=e.organization_id AND en.id=e.entity_id AND en.learner_id=sid AND s.status='active' AND b.status='active' AND b.deleted_at IS NULL
    AND (g.id IS NULL OR g.status='active') AND app.notification_registration_access(uid,en)
    AND ((e.kind='registration_waiting' AND en.group_id IS NULL AND a.id IS NULL) OR (e.kind='registration_confirmed' AND en.group_id IS NOT NULL AND a.id IS NULL)
      OR (e.kind='registration_assigned' AND a.id::text=e.source_version)));
 END IF;
 IF e.kind LIKE 'meeting_%' THEN
  IF NOT coalesce(p.meetings,true) THEN RETURN false; END IF;
  RETURN EXISTS(SELECT 1 FROM meetings m WHERE m.organization_id=e.organization_id AND m.id=e.entity_id
   AND app.notification_meeting_version(m)=e.source_version
   AND ((e.kind='meeting_cancelled' AND m.deleted_at IS NOT NULL) OR (e.kind<>'meeting_cancelled' AND m.deleted_at IS NULL))
   AND app.notification_meeting_access(uid,m.branch_id,m.audience));
 END IF;
 IF u.role<>'parent' THEN RETURN false; END IF;
 IF e.kind LIKE 'homework_%' THEN
  IF NOT coalesce(p.homework,true) THEN RETURN false; END IF;
  SELECT * INTO l FROM lms_lessons WHERE organization_id=e.organization_id AND id=e.entity_id AND published AND deleted_at IS NULL AND length(btrim(coalesce(homework_text,'')))>0;
  IF NOT FOUND THEN RETURN false; END IF;
  fingerprint:=app.notification_homework_version(l.homework_text,l.homework_due_at);
  IF e.kind='homework_reminder' THEN
   SELECT * INTO head FROM notification_events WHERE organization_id=e.organization_id AND entity_id=e.entity_id AND kind IN('homework_published','homework_changed') AND superseded_at IS NULL ORDER BY id DESC LIMIT 1;
   IF FOUND THEN
    IF e.source_version<>head.id::text OR head.source_version<>fingerprint THEN RETURN false; END IF;
   ELSIF e.source_version<>fingerprint THEN RETURN false;
   END IF;
  ELSIF fingerprint<>e.source_version THEN RETURN false;
  END IF;
  IF e.kind='homework_reminder' AND (l.homework_due_at IS NULL OR l.homework_due_at<=now()) THEN RETURN false; END IF;
  RETURN EXISTS(SELECT 1 FROM students s JOIN student_guardians sg ON sg.student_id=s.id AND sg.organization_id=s.organization_id
    JOIN guardians g ON g.id=sg.guardian_id AND g.organization_id=s.organization_id
    LEFT JOIN LATERAL(SELECT * FROM guardian_nursery_rights_versions v WHERE v.organization_id=s.organization_id AND v.student_id=s.id AND v.guardian_id=g.id ORDER BY revision DESC LIMIT 1) r ON true
    WHERE s.organization_id=e.organization_id AND s.id=sid AND s.class_id=l.class_id AND s.deleted_at IS NULL AND s.status='active'
     AND sg.active AND sg.started_at<=now() AND sg.ended_at IS NULL AND g.user_id=uid AND g.deleted_at IS NULL
     AND (r.revision IS NULL OR (r.education AND r.valid_from<=app.organization_today() AND (r.valid_until IS NULL OR r.valid_until>=app.organization_today())))
     AND EXISTS(SELECT 1 FROM lms_subjects sub WHERE sub.organization_id=e.organization_id AND sub.id=l.subject_id AND sub.status='active' AND sub.deleted_at IS NULL));
 END IF;
 IF e.kind IN('payment_received','payment_reversed') THEN
  RETURN coalesce(p.billing,true) AND EXISTS(SELECT 1 FROM payments pay
   JOIN payment_ledger_accounts pl ON pl.organization_id=pay.organization_id AND pl.payment_id=pay.id
   JOIN finance_ledger_accounts a ON a.organization_id=pl.organization_id AND a.id=pl.account_id
   JOIN learner_billing_contacts bc ON bc.organization_id=a.organization_id AND bc.learner_id=a.learner_id
   JOIN guardians g ON g.organization_id=bc.organization_id AND g.id=bc.guardian_id
   WHERE pay.organization_id=e.organization_id AND pay.id=e.entity_id AND pay.amount_minor>0 AND pay.reverses_payment_id IS NULL
    AND a.learner_id=sid AND g.user_id=uid AND bc.guardian_id::text=e.stage AND app.notification_family_link(a.learner_id,g.id)
    AND (e.kind='payment_received' OR EXISTS(SELECT 1 FROM payments rev WHERE rev.organization_id=pay.organization_id AND rev.reverses_payment_id=pay.id AND rev.id::text=e.source_version AND rev.amount_minor<0)));
 END IF;
 RETURN coalesce(p.billing,true) AND EXISTS(SELECT 1 FROM invoices i JOIN invoice_balances b ON b.invoice_id=i.id
  JOIN invoice_ledger_accounts il ON il.invoice_id=i.id AND il.organization_id=i.organization_id
  JOIN finance_ledger_accounts a ON a.id=il.account_id AND a.organization_id=i.organization_id
  JOIN learner_billing_contacts bc ON bc.organization_id=i.organization_id AND bc.learner_id=a.learner_id
  JOIN guardians g ON g.id=bc.guardian_id AND g.organization_id=i.organization_id
  WHERE i.organization_id=e.organization_id AND i.id=e.entity_id AND a.learner_id=sid AND g.user_id=uid AND b.outstanding_minor>0
   AND (e.kind='invoice_issued' OR e.source_version=i.due_on::text)
   AND app.notification_family_link(a.learner_id,g.id));
END $$;
CREATE OR REPLACE FUNCTION app.dispatch_notification_events(batch_size integer DEFAULT 50) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE e notification_events%ROWTYPE; candidate record; processed integer:=0; config organization_notification_settings%ROWTYPE; today date;
BEGIN
 IF app.role() IS DISTINCT FROM 'super_admin' OR app.user_id() IS NOT NULL OR app.org_id() IS NULL THEN RAISE EXCEPTION 'worker scope required' USING ERRCODE='42501'; END IF;
 IF batch_size NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'invalid batch' USING ERRCODE='23514'; END IF;
 SELECT * INTO config FROM organization_notification_settings WHERE organization_id=app.org_id(); today:=app.organization_today();
 IF FOUND AND extract(hour FROM now() AT TIME ZONE (SELECT timezone FROM organizations WHERE id=app.org_id()))>=config.send_hour THEN
  IF config.billing_reminders THEN
   INSERT INTO notification_events(organization_id,event_key,kind,entity_id,source_version,stage)
   SELECT i.organization_id,'invoice_reminder:'||i.id||':'||i.due_on||':'||x.stage,'invoice_reminder',i.id,i.due_on::text,x.stage
   FROM invoices i JOIN invoice_balances b ON b.invoice_id=i.id
   CROSS JOIN LATERAL(SELECT CASE WHEN i.due_on=today+config.days_before THEN 'before' WHEN i.due_on=today THEN 'due' WHEN i.due_on=today-config.overdue_days THEN 'overdue' END AS stage) x
   WHERE i.organization_id=app.org_id() AND b.outstanding_minor>0 AND x.stage IS NOT NULL
   ON CONFLICT(organization_id,event_key) DO NOTHING;
  END IF;
  IF config.homework_reminders THEN
   INSERT INTO notification_events(organization_id,event_key,kind,entity_id,source_version)
   SELECT l.organization_id,'homework_reminder:'||l.id||':'||coalesce(head.id::text,app.notification_homework_version(l.homework_text,l.homework_due_at)),'homework_reminder',l.id,coalesce(head.id::text,app.notification_homework_version(l.homework_text,l.homework_due_at))
   FROM lms_lessons l LEFT JOIN LATERAL(SELECT published_event.id FROM notification_events published_event WHERE published_event.organization_id=l.organization_id AND published_event.entity_id=l.id AND published_event.kind IN('homework_published','homework_changed') AND published_event.superseded_at IS NULL ORDER BY published_event.id DESC LIMIT 1) head ON true
   WHERE l.organization_id=app.org_id() AND l.published AND l.deleted_at IS NULL AND length(btrim(coalesce(l.homework_text,'')))>0
    AND l.homework_due_at>now() AND l.homework_due_at<=now()+make_interval(hours=>config.homework_hours)
   ON CONFLICT(organization_id,event_key) DO NOTHING;
  END IF;
 END IF;
 FOR e IN SELECT * FROM notification_events WHERE organization_id=app.org_id() AND dispatched_at IS NULL ORDER BY id FOR UPDATE SKIP LOCKED LIMIT batch_size LOOP
  FOR candidate IN
   SELECT u.id AS uid,d.student_id AS sid FROM student_pickup_delegations d JOIN users u ON u.organization_id=d.organization_id AND u.status='active' AND u.deleted_at IS NULL WHERE e.kind LIKE 'pickup_delegation_%' AND d.organization_id=e.organization_id AND d.id=e.entity_id
   UNION
   SELECT g.user_id AS uid,r.student_id AS sid FROM evaluation_reports r JOIN student_guardians sg ON sg.organization_id=r.organization_id AND sg.student_id=r.student_id JOIN guardians g ON g.organization_id=sg.organization_id AND g.id=sg.guardian_id WHERE e.kind LIKE 'evaluation_%' AND r.organization_id=e.organization_id AND r.id=e.entity_id AND g.user_id IS NOT NULL
   UNION
   SELECT g.user_id AS uid,a.student_id AS sid FROM student_attendance a JOIN student_guardians sg ON sg.organization_id=a.organization_id AND sg.student_id=a.student_id JOIN guardians g ON g.organization_id=sg.organization_id AND g.id=sg.guardian_id WHERE e.kind LIKE 'attendance_%' AND a.organization_id=e.organization_id AND a.id=e.entity_id AND a.date::text=e.stage AND g.user_id IS NOT NULL
   UNION
   SELECT u.id AS uid,NULL::uuid AS sid FROM users u WHERE e.kind='site_request' AND u.organization_id=e.organization_id AND u.role='super_admin' AND u.status='active' AND u.deleted_at IS NULL
   UNION
   SELECT g.user_id,s.id FROM students s JOIN student_guardians sg ON sg.student_id=s.id AND sg.organization_id=s.organization_id JOIN guardians g ON g.id=sg.guardian_id AND g.organization_id=s.organization_id
    JOIN lms_lessons l ON l.class_id=s.class_id AND l.organization_id=s.organization_id
    WHERE e.kind LIKE 'homework_%' AND s.organization_id=e.organization_id AND l.id=e.entity_id AND g.user_id IS NOT NULL
   UNION
   SELECT g.user_id,a.learner_id FROM invoice_ledger_accounts il JOIN finance_ledger_accounts a ON a.id=il.account_id AND a.organization_id=il.organization_id
    JOIN learner_billing_contacts bc ON bc.organization_id=a.organization_id AND bc.learner_id=a.learner_id JOIN guardians g ON g.id=bc.guardian_id AND g.organization_id=bc.organization_id
    WHERE e.kind LIKE 'invoice_%' AND il.organization_id=e.organization_id AND il.invoice_id=e.entity_id AND g.user_id IS NOT NULL
   UNION
   SELECT g.user_id,a.learner_id FROM payment_ledger_accounts pl JOIN finance_ledger_accounts a ON a.id=pl.account_id AND a.organization_id=pl.organization_id
    JOIN learner_billing_contacts bc ON bc.organization_id=a.organization_id AND bc.learner_id=a.learner_id JOIN guardians g ON g.id=bc.guardian_id AND g.organization_id=bc.organization_id
    WHERE e.kind IN('payment_received','payment_reversed') AND pl.organization_id=e.organization_id AND pl.payment_id=e.entity_id AND bc.guardian_id::text=e.stage AND g.user_id IS NOT NULL
   UNION
   SELECT u.id,NULL::uuid FROM users u WHERE e.kind LIKE 'meeting_%' AND u.organization_id=e.organization_id AND u.status='active' AND u.deleted_at IS NULL
   UNION
   SELECT u.id,en.learner_id FROM service_enrollments en JOIN users u ON u.organization_id=en.organization_id AND u.role IN('parent','super_admin') AND u.status='active' AND u.deleted_at IS NULL
    WHERE e.kind LIKE 'registration_%' AND en.organization_id=e.organization_id AND en.id=e.entity_id
   UNION
   SELECT u.id,NULL::uuid FROM users u WHERE (e.kind='announcement_published' OR e.kind LIKE 'session_%') AND u.organization_id=e.organization_id AND u.status='active' AND u.deleted_at IS NULL
  LOOP
   IF app.notification_allowed(candidate.uid,e,candidate.sid) THEN
    INSERT INTO notification_inbox(organization_id,event_id,user_id,student_id) VALUES(e.organization_id,e.id,candidate.uid,candidate.sid) ON CONFLICT DO NOTHING;
   END IF;
  END LOOP;
  UPDATE notification_events SET dispatched_at=now() WHERE id=e.id AND organization_id=e.organization_id; processed:=processed+1;
 END LOOP;
 RETURN processed;
END $$;
CREATE OR REPLACE FUNCTION app.notification_inbox(action text DEFAULT 'list',nid uuid DEFAULT NULL,filter_kind text DEFAULT NULL,only_unread boolean DEFAULT false,after_id uuid DEFAULT NULL,page_size integer DEFAULT 20) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE result jsonb; unread integer;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM users WHERE organization_id=app.org_id() AND id=app.user_id() AND role=app.role() AND status='active' AND deleted_at IS NULL) THEN RAISE EXCEPTION 'account unavailable' USING ERRCODE='42501'; END IF;
 IF action='status' THEN
  IF app.role()<>'super_admin' THEN RAISE EXCEPTION 'administrator required' USING ERRCODE='42501'; END IF;
  RETURN (SELECT jsonb_build_object('pendingEvents',count(*) FILTER(WHERE dispatched_at IS NULL),'oldestPendingAt',min(created_at) FILTER(WHERE dispatched_at IS NULL),'lastDispatchedAt',max(dispatched_at)) FROM notification_events WHERE organization_id=app.org_id());
 END IF;
 IF action='pickup_delegation' THEN
  SELECT jsonb_build_object('notificationId',n.id,'studentId',s.id,'studentName',s.name,'guardianName',g.name,'delegateName',d.delegate_name,'relation',d.relation,'validFrom',d.valid_from::text,'validUntil',d.valid_until::text,'status',d.status,'revoked',d.revoked_at IS NOT NULL,'decisionReason',d.decision_reason,'authorityValid',app.pickup_delegation_authority_valid(d)) INTO result FROM notification_inbox n JOIN notification_events e ON e.organization_id=n.organization_id AND e.id=n.event_id JOIN student_pickup_delegations d ON d.organization_id=e.organization_id AND d.id=e.entity_id JOIN students s ON s.organization_id=d.organization_id AND s.id=d.student_id JOIN guardians g ON g.organization_id=d.organization_id AND g.id=d.guardian_id WHERE n.organization_id=app.org_id() AND n.user_id=app.user_id() AND n.id=nid AND e.kind LIKE 'pickup_delegation_%' AND app.notification_allowed(n.user_id,e,n.student_id);
  IF result IS NULL THEN RAISE EXCEPTION 'pickup delegation unavailable' USING ERRCODE='P0002';END IF;RETURN result;
 END IF;
 IF action='subscription_change' THEN
  SELECT jsonb_build_object('notificationId',n.id,'learnerName',l.name,'serviceName',service.name,'branchName',b.name,'action',c.action,'effectiveOn',c.effective_on::text,'sourceGroupName',c.from_group_name,'groupName',c.group_name,'scheduled',c.effective_on>app.organization_today()) INTO result FROM notification_inbox n JOIN notification_events e ON e.organization_id=n.organization_id AND e.id=n.event_id JOIN service_subscription_changes c ON c.organization_id=e.organization_id AND c.id::text=e.source_version JOIN learners l ON l.organization_id=c.organization_id AND l.id=c.learner_id JOIN education_services service ON service.organization_id=c.organization_id AND service.id=c.service_id JOIN branches b ON b.organization_id=c.organization_id AND b.id=c.branch_id WHERE n.organization_id=app.org_id() AND n.user_id=app.user_id() AND n.id=nid AND e.kind IN('registration_transferred','registration_cancelled','registration_ended') AND app.notification_allowed(n.user_id,e,n.student_id);
  IF result IS NULL THEN RAISE EXCEPTION 'subscription change unavailable' USING ERRCODE='P0002';END IF;RETURN result;
 END IF;
 IF action='evaluation' THEN
  SELECT app.evaluation_report_projection(r)||jsonb_build_object('notificationId',n.id) INTO result FROM notification_inbox n JOIN notification_events e ON e.organization_id=n.organization_id AND e.id=n.event_id JOIN evaluation_reports r ON r.organization_id=e.organization_id AND r.id=e.entity_id WHERE n.organization_id=app.org_id() AND n.user_id=app.user_id() AND n.id=nid AND e.kind LIKE 'evaluation_%' AND app.notification_allowed(n.user_id,e,n.student_id);
  IF result IS NULL THEN RAISE EXCEPTION 'report unavailable' USING ERRCODE='P0002';END IF;RETURN result;
 END IF;
 IF action='attendance' THEN
  SELECT jsonb_build_object('notificationId',n.id,'studentName',s.name,'branchName',b.name,'className',c.name,'date',a.date::text,'status',a.status,'checkIn',a.check_in,'checkOut',a.check_out,'absenceApproved',coalesce(a.absence_approved_revision=a.attendance_notification_revision,false),'kind',e.kind) INTO result
  FROM notification_inbox n JOIN notification_events e ON e.organization_id=n.organization_id AND e.id=n.event_id JOIN student_attendance a ON a.organization_id=e.organization_id AND a.id=e.entity_id AND a.date::text=e.stage JOIN students s ON s.organization_id=a.organization_id AND s.id=a.student_id JOIN branches b ON b.organization_id=a.organization_id AND b.id=a.branch_id JOIN classes c ON c.organization_id=a.organization_id AND c.id=a.class_id
  WHERE n.organization_id=app.org_id() AND n.user_id=app.user_id() AND n.id=nid AND e.kind LIKE 'attendance_%' AND app.notification_allowed(n.user_id,e,n.student_id);
  IF result IS NULL THEN RAISE EXCEPTION 'attendance notice not found' USING ERRCODE='P0002';END IF;RETURN result;
 END IF;
 IF action='weekly_plan' THEN
  SELECT jsonb_build_object('notificationId',n.id,'planId',p.id,'title',p.title,'branchName',b.name,'targetName',coalesce(c.name,es.name||' — '||g.name),'timezone',p.timezone,'weekOf',min(s.plan_week_start)::text,'availableFrom',min((s.starts_at AT TIME ZONE p.timezone)::date)::text,'availableUntil',max((s.starts_at AT TIME ZONE p.timezone)::date)::text,'sessionCount',count(*) FILTER(WHERE s.superseded_by_plan_revision IS NULL AND s.status='scheduled' AND NOT EXISTS(SELECT 1 FROM users recipient WHERE recipient.id=n.user_id AND recipient.organization_id=n.organization_id AND recipient.role='teacher' AND s.teacher_id<>recipient.id))::int,'removedCount',count(*) FILTER(WHERE s.superseded_by_plan_revision IS NOT NULL OR s.status='cancelled' OR EXISTS(SELECT 1 FROM users recipient WHERE recipient.id=n.user_id AND recipient.organization_id=n.organization_id AND recipient.role='teacher' AND s.teacher_id<>recipient.id))::int) INTO result
   FROM notification_inbox n JOIN notification_events e ON e.organization_id=n.organization_id AND e.id=n.event_id JOIN timetable_plans p ON p.organization_id=e.organization_id AND p.id=e.entity_id JOIN branches b ON b.organization_id=p.organization_id AND b.id=p.branch_id
   LEFT JOIN classes c ON c.organization_id=p.organization_id AND c.id=p.class_id LEFT JOIN service_groups g ON g.organization_id=p.organization_id AND g.id=p.group_id LEFT JOIN education_services es ON es.organization_id=g.organization_id AND es.id=g.service_id
   JOIN timetable_sessions s ON s.organization_id=p.organization_id AND s.plan_id=p.id AND s.starts_at>now() AND s.status IN('scheduled','cancelled') AND (s.superseded_by_plan_revision IS NULL OR(e.kind='session_plan_changed' AND s.superseded_by_plan_revision=p.revision)) AND (e.kind<>'session_week_changed' OR s.plan_week_start::text=e.stage) AND app.notification_weekly_row_access(n.user_id,s)
   WHERE n.organization_id=app.org_id() AND n.user_id=app.user_id() AND n.id=nid AND e.kind IN('session_plan_published','session_plan_changed','session_week_changed') AND app.notification_allowed(n.user_id,e,n.student_id)
   GROUP BY n.id,p.id,b.name,c.name,es.name,g.name;
  IF result IS NULL THEN RAISE EXCEPTION 'weekly plan notification not found' USING ERRCODE='P0002';END IF;RETURN result;
 END IF;
 IF action='timetable' THEN
  IF filter_kind IS NOT NULL AND filter_kind !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN RAISE EXCEPTION 'invalid week' USING ERRCODE='23514';END IF;
  SELECT jsonb_build_object('weekOf',coalesce(filter_kind::date,app.organization_today())::text,'items',coalesce(jsonb_agg(app.timetable_projection(s) ORDER BY s.starts_at,s.id),'[]'::jsonb)) INTO result
   FROM timetable_sessions s WHERE s.organization_id=app.org_id() AND s.status IN('scheduled','cancelled') AND (nid IS NULL OR s.branch_id=nid) AND (after_id IS NULL OR s.plan_id=after_id)
    AND s.ends_at>coalesce(filter_kind::date,app.organization_today())::timestamp AT TIME ZONE (SELECT timezone FROM organizations WHERE id=app.org_id())
    AND s.starts_at<(coalesce(filter_kind::date,app.organization_today())+7)::timestamp AT TIME ZONE (SELECT timezone FROM organizations WHERE id=app.org_id()) AND app.notification_timetable_access(app.user_id(),s);
  RETURN result;
 END IF;
 IF action='session' THEN
  SELECT app.timetable_projection(s)||jsonb_build_object('notificationId',n.id,'assignmentStatus',app.timetable_assignment_status(n.user_id,s.id)) INTO result FROM notification_inbox n JOIN notification_events e ON e.organization_id=n.organization_id AND e.id=n.event_id JOIN timetable_sessions s ON s.organization_id=e.organization_id AND s.id=e.entity_id
   WHERE n.organization_id=app.org_id() AND n.user_id=app.user_id() AND n.id=nid AND e.kind LIKE 'session_%' AND app.notification_allowed(n.user_id,e,n.student_id);
  IF result IS NULL THEN RAISE EXCEPTION 'session notification not found' USING ERRCODE='P0002';END IF;RETURN result;
 END IF;
 IF action='announcement' THEN
  SELECT jsonb_build_object('notificationId',n.id,'announcementId',a.id,'title',a.title,'body',a.body,'branchName',b.name,'targetKind',a.target_kind,
   'targetName',CASE WHEN a.target_kind='class' THEN c.name WHEN a.target_kind='group' THEN g.name ELSE b.name END,'publishedAt',a.published_at) INTO result
   FROM notification_inbox n JOIN notification_events e ON e.organization_id=n.organization_id AND e.id=n.event_id
   JOIN announcements a ON a.organization_id=e.organization_id AND a.id=e.entity_id JOIN branches b ON b.organization_id=a.organization_id AND b.id=a.branch_id
   LEFT JOIN classes c ON c.organization_id=a.organization_id AND c.id=a.class_id LEFT JOIN service_groups g ON g.organization_id=a.organization_id AND g.id=a.group_id
   WHERE n.organization_id=app.org_id() AND n.user_id=app.user_id() AND n.id=nid AND e.kind='announcement_published' AND app.notification_allowed(n.user_id,e,n.student_id);
  IF result IS NULL THEN RAISE EXCEPTION 'announcement not found' USING ERRCODE='P0002'; END IF;RETURN result;
 END IF;
 IF action='registration' THEN
  SELECT jsonb_build_object('notificationId',n.id,'enrollmentId',en.id,'learnerName',l.name,'serviceName',s.name,'branchName',b.name,
   'status',CASE WHEN coalesce(a.group_id,en.group_id) IS NULL THEN 'waiting_group' ELSE 'assigned' END,'groupName',g.name,'deliveryMode',g.delivery_mode,
   'startsOn',en.starts_on::text,'endsOn',en.ends_on::text,'confirmedAt',en.confirmed_at,'assignedAt',a.assigned_at) INTO result
   FROM notification_inbox n JOIN notification_events e ON e.organization_id=n.organization_id AND e.id=n.event_id
   JOIN service_enrollments en ON en.organization_id=e.organization_id AND en.id=e.entity_id
   JOIN learners l ON l.organization_id=en.organization_id AND l.id=en.learner_id JOIN education_services s ON s.organization_id=en.organization_id AND s.id=en.service_id
   JOIN branches b ON b.organization_id=en.organization_id AND b.id=en.branch_id
   LEFT JOIN service_group_assignments a ON a.organization_id=en.organization_id AND a.enrollment_id=en.id
   LEFT JOIN service_groups g ON g.organization_id=en.organization_id AND g.id=coalesce(a.group_id,en.group_id)
   WHERE n.organization_id=app.org_id() AND n.user_id=app.user_id() AND n.id=nid AND e.kind LIKE 'registration_%' AND app.notification_allowed(n.user_id,e,n.student_id);
  IF result IS NULL THEN RAISE EXCEPTION 'registration notification not found' USING ERRCODE='P0002'; END IF;
  RETURN result;
 END IF;
 IF action='meeting' THEN
  SELECT jsonb_build_object('notificationId',n.id,'meetingId',m.id,'title',m.title,'branchName',b.name,'startsAt',m.starts_at,
   'status',CASE WHEN m.deleted_at IS NULL THEN 'scheduled' ELSE 'cancelled' END,
   'meetingUrl',CASE WHEN m.deleted_at IS NULL THEN m.meeting_url END,'notes',CASE WHEN m.deleted_at IS NULL THEN m.notes ELSE '' END) INTO result
   FROM notification_inbox n JOIN notification_events e ON e.organization_id=n.organization_id AND e.id=n.event_id
    JOIN meetings m ON m.organization_id=e.organization_id AND m.id=e.entity_id JOIN branches b ON b.organization_id=m.organization_id AND b.id=m.branch_id
   WHERE n.organization_id=app.org_id() AND n.user_id=app.user_id() AND n.id=nid AND e.kind LIKE 'meeting_%' AND app.notification_allowed(n.user_id,e,n.student_id);
  IF result IS NULL THEN RAISE EXCEPTION 'meeting notification not found' USING ERRCODE='P0002'; END IF;
  RETURN result;
 END IF;
 IF action='receipt' THEN
  SELECT jsonb_build_object('notificationId',n.id,'receiptId',pay.id,'organizationName',o.name,'branchName',b.name,'studentName',l.name,
   'paidAt',pay.paid_at,'amountMinor',pay.amount_minor::text,'currency',pay.currency,'method',pay.method,
   'reversedMinor',coalesce(rev.amount,0)::text,'netMinor',(pay.amount_minor-coalesce(rev.amount,0))::text,'checkedAt',now()) INTO result
  FROM notification_inbox n JOIN notification_events e ON e.organization_id=n.organization_id AND e.id=n.event_id
   JOIN payments pay ON pay.organization_id=e.organization_id AND pay.id=e.entity_id
   JOIN organizations o ON o.id=pay.organization_id JOIN branches b ON b.organization_id=pay.organization_id AND b.id=pay.branch_id
   JOIN learners l ON l.organization_id=n.organization_id AND l.id=n.student_id
   LEFT JOIN LATERAL(SELECT -sum(r.amount_minor) AS amount FROM payments r WHERE r.organization_id=pay.organization_id AND r.reverses_payment_id=pay.id) rev ON true
  WHERE n.organization_id=app.org_id() AND n.user_id=app.user_id() AND n.id=nid AND e.kind IN('payment_received','payment_reversed')
   AND app.notification_allowed(n.user_id,e,n.student_id);
  IF result IS NULL THEN RAISE EXCEPTION 'receipt not found' USING ERRCODE='P0002'; END IF;
  RETURN result;
 END IF;
 IF action NOT IN('list','read','read_all') OR page_size NOT BETWEEN 1 AND 100 OR (filter_kind IS NOT NULL AND filter_kind NOT IN('site','homework','billing','meetings','registrations','announcements','timetable','attendance','evaluations','pickup')) THEN RAISE EXCEPTION 'invalid inbox request' USING ERRCODE='23514'; END IF;
 IF action<>'list' THEN
  UPDATE notification_inbox n SET read_at=coalesce(n.read_at,now()) FROM notification_events e
  WHERE n.organization_id=app.org_id() AND n.user_id=app.user_id() AND e.organization_id=n.organization_id AND e.id=n.event_id
    AND (action='read_all' OR n.id=nid) AND app.notification_allowed(n.user_id,e,n.student_id);
  IF action='read' AND NOT FOUND THEN RAISE EXCEPTION 'notification not found' USING ERRCODE='P0002'; END IF;
 END IF;
 SELECT count(*)::integer INTO unread FROM notification_inbox n JOIN notification_events e ON e.organization_id=n.organization_id AND e.id=n.event_id
  WHERE n.organization_id=app.org_id() AND n.user_id=app.user_id() AND n.read_at IS NULL AND app.notification_allowed(n.user_id,e,n.student_id);
 SELECT coalesce(jsonb_agg(row ORDER BY row->>'id' DESC),'[]'::jsonb) INTO result FROM (
  SELECT jsonb_build_object('id',n.id,'kind',e.kind,'assignmentStatus',CASE WHEN e.kind IN('session_scheduled','session_changed','session_cancelled') THEN app.timetable_assignment_status(n.user_id,e.entity_id) END,'createdAt',n.created_at,'readAt',n.read_at,'entityId',e.entity_id,'studentId',n.student_id,
   'studentName',CASE WHEN n.student_id IS NOT NULL THEN (SELECT name FROM learners WHERE organization_id=n.organization_id AND id=n.student_id) END,
   'title',CASE WHEN e.kind='pickup_delegation_requested' THEN 'طلب تفويض لاستلام طفل' WHEN e.kind='pickup_delegation_approved' THEN 'اعتماد تفويض الاستلام' WHEN e.kind='pickup_delegation_rejected' THEN 'رفض طلب تفويض الاستلام' WHEN e.kind='pickup_delegation_revoked' THEN 'إلغاء تفويض الاستلام' WHEN e.kind='registration_transferred' THEN 'تغيير مجموعة الاشتراك' WHEN e.kind='registration_cancelled' THEN 'إلغاء الاشتراك' WHEN e.kind='registration_ended' THEN 'إنهاء الاشتراك' WHEN e.kind='evaluation_published' THEN 'تقرير تقييم شهري جديد' WHEN e.kind='evaluation_changed' THEN 'تحديث تقرير التقييم الشهري' WHEN e.kind='attendance_arrived' THEN 'تم تسجيل وصول الطفل' WHEN e.kind='attendance_departed' THEN 'تم تسجيل انصراف الطفل' WHEN e.kind='attendance_absent' THEN 'تم اعتماد غياب الطفل' WHEN e.kind='attendance_corrected' THEN 'تصحيح سجل الحضور' WHEN e.kind IN('session_plan_published','session_plan_changed','session_week_changed') THEN (SELECT title FROM timetable_plans WHERE organization_id=e.organization_id AND id=e.entity_id) WHEN e.kind LIKE 'session_%' THEN (SELECT title FROM timetable_sessions WHERE organization_id=e.organization_id AND id=e.entity_id) WHEN e.kind='announcement_published' THEN (SELECT title FROM announcements WHERE organization_id=e.organization_id AND id=e.entity_id) WHEN e.kind='site_request' THEN (SELECT CASE WHEN kind='visit' THEN 'طلب زيارة جديد' ELSE 'طلب تواصل جديد' END FROM site_enquiries WHERE id=e.entity_id AND organization_id=e.organization_id)
    WHEN e.kind LIKE 'homework_%' THEN (SELECT title FROM lms_lessons WHERE id=e.entity_id AND organization_id=e.organization_id) WHEN e.kind LIKE 'registration_%' THEN (SELECT s.name FROM service_enrollments en JOIN education_services s ON s.organization_id=en.organization_id AND s.id=en.service_id WHERE en.organization_id=e.organization_id AND en.id=e.entity_id) WHEN e.kind LIKE 'meeting_%' THEN (SELECT title FROM meetings WHERE id=e.entity_id AND organization_id=e.organization_id) WHEN e.kind='payment_received' THEN 'تم تسجيل دفعة سداد' WHEN e.kind='payment_reversed' THEN 'تم تصحيح دفعة سداد' ELSE 'استحقاق مالي' END,
   'dueAt',CASE WHEN e.kind LIKE 'attendance_%' THEN e.stage WHEN e.kind LIKE 'session_%' THEN (SELECT starts_at::text FROM timetable_sessions WHERE organization_id=e.organization_id AND id=e.entity_id) WHEN e.kind LIKE 'meeting_%' THEN (SELECT starts_at::text FROM meetings WHERE id=e.entity_id AND organization_id=e.organization_id) WHEN e.kind LIKE 'homework_%' THEN (SELECT homework_due_at::text FROM lms_lessons WHERE id=e.entity_id AND organization_id=e.organization_id) WHEN e.kind LIKE 'invoice_%' THEN (SELECT due_on::text FROM invoices WHERE id=e.entity_id AND organization_id=e.organization_id) END,
   'outstandingMinor',CASE WHEN e.kind LIKE 'invoice_%' THEN (SELECT outstanding_minor::text FROM invoice_balances WHERE invoice_id=e.entity_id) END,
   'currency',CASE WHEN e.kind LIKE 'invoice_%' THEN (SELECT currency FROM invoices WHERE id=e.entity_id AND organization_id=e.organization_id) WHEN e.kind IN('payment_received','payment_reversed') THEN (SELECT currency FROM payments WHERE id=e.entity_id AND organization_id=e.organization_id) END,
   'branchName',CASE WHEN e.kind LIKE 'pickup_delegation_%' THEN (SELECT b.name FROM student_pickup_delegations d JOIN students s ON s.organization_id=d.organization_id AND s.id=d.student_id JOIN branches b ON b.organization_id=s.organization_id AND b.id=s.branch_id WHERE d.organization_id=e.organization_id AND d.id=e.entity_id) WHEN e.kind LIKE 'evaluation_%' THEN (SELECT b.name FROM evaluation_reports r JOIN branches b ON b.organization_id=r.organization_id AND b.id=r.branch_id WHERE r.organization_id=e.organization_id AND r.id=e.entity_id) WHEN e.kind LIKE 'attendance_%' THEN (SELECT b.name FROM student_attendance a JOIN branches b ON b.organization_id=a.organization_id AND b.id=a.branch_id WHERE a.organization_id=e.organization_id AND a.id=e.entity_id AND a.date::text=e.stage) WHEN e.kind IN('session_plan_published','session_plan_changed','session_week_changed') THEN (SELECT b.name FROM timetable_plans p JOIN branches b ON b.organization_id=p.organization_id AND b.id=p.branch_id WHERE p.organization_id=e.organization_id AND p.id=e.entity_id) WHEN e.kind LIKE 'session_%' THEN (SELECT b.name FROM timetable_sessions s JOIN branches b ON b.organization_id=s.organization_id AND b.id=s.branch_id WHERE s.organization_id=e.organization_id AND s.id=e.entity_id) WHEN e.kind='announcement_published' THEN (SELECT b.name FROM announcements a JOIN branches b ON b.organization_id=a.organization_id AND b.id=a.branch_id WHERE a.organization_id=e.organization_id AND a.id=e.entity_id) WHEN e.kind LIKE 'registration_%' THEN (SELECT b.name FROM service_enrollments en JOIN branches b ON b.organization_id=en.organization_id AND b.id=en.branch_id WHERE en.organization_id=e.organization_id AND en.id=e.entity_id) WHEN e.kind LIKE 'meeting_%' THEN (SELECT b.name FROM meetings m JOIN branches b ON b.organization_id=m.organization_id AND b.id=m.branch_id WHERE m.organization_id=e.organization_id AND m.id=e.entity_id) END,
   'paidMinor',CASE WHEN e.kind IN('payment_received','payment_reversed') THEN (SELECT amount_minor::text FROM payments WHERE organization_id=e.organization_id AND id=e.entity_id) END,
   'reversedMinor',CASE WHEN e.kind IN('payment_received','payment_reversed') THEN (SELECT coalesce(-sum(amount_minor),0)::text FROM payments WHERE organization_id=e.organization_id AND reverses_payment_id=e.entity_id) END,
   'stage',CASE WHEN e.kind IN('payment_received','payment_reversed') THEN '' ELSE e.stage END) AS row
  FROM notification_inbox n JOIN notification_events e ON e.organization_id=n.organization_id AND e.id=n.event_id
  WHERE n.organization_id=app.org_id() AND n.user_id=app.user_id() AND (NOT only_unread OR n.read_at IS NULL)
   AND (action<>'list' OR nid IS NULL OR n.id=nid)
   AND (after_id IS NULL OR n.id<after_id) AND (filter_kind IS NULL OR (filter_kind='pickup' AND e.kind LIKE 'pickup_delegation_%') OR (filter_kind='evaluations' AND e.kind LIKE 'evaluation_%') OR (filter_kind='attendance' AND e.kind LIKE 'attendance_%') OR (filter_kind='timetable' AND e.kind LIKE 'session_%') OR (filter_kind='announcements' AND e.kind='announcement_published') OR (filter_kind='registrations' AND e.kind LIKE 'registration_%') OR (filter_kind='meetings' AND e.kind LIKE 'meeting_%') OR (filter_kind='site' AND e.kind='site_request') OR (filter_kind='homework' AND e.kind LIKE 'homework_%') OR (filter_kind='billing' AND (e.kind LIKE 'invoice_%' OR e.kind IN('payment_received','payment_reversed'))))
   AND app.notification_allowed(n.user_id,e,n.student_id) ORDER BY n.id DESC LIMIT page_size
 ) rows;
 RETURN jsonb_build_object('items',result,'unreadCount',unread);
END $$;
