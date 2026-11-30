-- Scoped canonical learner registry. Existing administrator-only identity,
-- family, admission, service agreement and finance gates remain unchanged.
-- Runtime staff never SELECT raw learner rows: only these bounded projections.
-- Recovery: restore a verified complete0163 snapshot with matching code and reconcile
-- later writes, or apply a forward fix. Do not rewrite earlier migrations.

-- pg_temp must be explicit and last: omitting it otherwise lets runtime TEMP
-- relations precede public even inside a SECURITY DEFINER helper. Stabilize
-- the existing transitive scope/calendar/identity helpers in this forward step.
ALTER FUNCTION app.branch_ids() SET search_path=pg_catalog,public,pg_temp;
ALTER FUNCTION app.class_ids() SET search_path=pg_catalog,public,pg_temp;
ALTER FUNCTION app.staff_nursery_assignment_matches(staff_nursery_assignment_versions) SET search_path=pg_catalog,public,pg_temp;
ALTER FUNCTION app.staff_service_scope(uuid,uuid,uuid,boolean) SET search_path=pg_catalog,public,pg_temp;
ALTER FUNCTION app.organization_today(timestamptz) SET search_path=pg_catalog,public,pg_temp;
ALTER FUNCTION app.custom_staff() SET search_path=pg_catalog,public,pg_temp;
ALTER FUNCTION app.custom_scope(uuid,uuid) SET search_path=pg_catalog,public,pg_temp;
ALTER FUNCTION app.custom_branch_scope(uuid) SET search_path=pg_catalog,public,pg_temp;
ALTER FUNCTION app.custom_can(text,text) SET search_path=pg_catalog,public,pg_temp;
ALTER FUNCTION app.custom_child_can(text) SET search_path=pg_catalog,public,pg_temp;
ALTER FUNCTION app.guard_learner_identity() SET search_path=pg_catalog,public,pg_temp;
ALTER FUNCTION app.guard_nursery_projection() SET search_path=pg_catalog,public,pg_temp;
ALTER FUNCTION app.sync_guarded_student_learner() SET search_path=pg_catalog,public,pg_temp;
ALTER FUNCTION app.sync_guarded_learner_student() SET search_path=pg_catalog,public,pg_temp;

CREATE OR REPLACE FUNCTION app.known_permission(permission_key text) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
 SELECT coalesce(permission_key IN (
 'dashboard','users','permissions','branches','classes','students','attendance',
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
  AND (NOT ('learners.read'=ANY(keys)) OR 'learners'=ANY(keys))
  AND (NOT ('learners.create'=ANY(keys) OR 'learners.write'=ANY(keys)) OR ('learners'=ANY(keys) AND 'learners.read'=ANY(keys)))
  AND (scope_mode<>'classes' OR NOT EXISTS(SELECT 1 FROM unnest(keys) key
    WHERE key IN('finance','payroll','meetings','transport','attendance.staff.scan','learners.create','learners.write')
      OR key LIKE 'finance.%' OR key LIKE 'payroll.%' OR key LIKE 'meetings.%' OR key LIKE 'transport.%')),
 false)
$$;

-- Only the administrator can delegate the newly usable registry capabilities.
-- Self-read remains available to context loading; manager UPDATE/DELETE do not.
CREATE POLICY learner_override_admin_boundary ON user_permission_overrides AS RESTRICTIVE FOR ALL
 USING(permission NOT IN('learners','learners.read','learners.create','learners.write') OR app.role()='super_admin' OR user_id=app.user_id())
 WITH CHECK(permission NOT IN('learners','learners.read','learners.create','learners.write') OR app.role()='super_admin');
CREATE POLICY learner_override_update_boundary ON user_permission_overrides AS RESTRICTIVE FOR UPDATE
 USING(permission NOT IN('learners','learners.read','learners.create','learners.write') OR app.role()='super_admin');
CREATE POLICY learner_override_delete_boundary ON user_permission_overrides AS RESTRICTIVE FOR DELETE
 USING(permission NOT IN('learners','learners.read','learners.create','learners.write') OR app.role()='super_admin');

-- Holding a registry grant does not permit delegating it through a reusable
-- role assigned to a new employee or through expanded class scope.
CREATE OR REPLACE FUNCTION app.manager_can_create_custom_role(role_id uuid) RETURNS boolean
LANGUAGE sql STABLE PARALLEL SAFE SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT app.role()='branch_manager' AND EXISTS(
   SELECT 1 FROM organization_roles r WHERE r.organization_id=app.org_id()
     AND r.id=role_id AND r.status='active'
     AND NOT EXISTS(SELECT 1 FROM unnest(r.permissions) key
       WHERE key='learners' OR key LIKE 'learners.%' OR NOT app.has_permission(key))
 )
$$;

-- This helper rechecks the database definition/removals for an in-flight context.
-- Builtin staff have no default registry or service grants; every such key must
-- still be explicitly granted. Custom-user overrides can only remove a key.
CREATE FUNCTION app.learner_registry_live_permission(permission_key text) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF permission_key NOT IN('learners','learners.read','learners.create','learners.write','services','services.read')
   OR NOT app.has_permission(permission_key) THEN RETURN false; END IF;
 IF app.role()='super_admin' THEN RETURN true; END IF;
 IF EXISTS(SELECT 1 FROM user_permission_overrides o WHERE o.organization_id=app.org_id()
   AND o.user_id=app.user_id() AND o.permission=permission_key AND NOT o.granted) THEN RETURN false; END IF;
 IF app.role()='custom_staff' THEN
   RETURN EXISTS(SELECT 1 FROM organization_roles r WHERE r.organization_id=app.org_id()
     AND r.id=app.custom_role_id() AND r.status='active' AND r.scope_mode=app.scope_mode()
     AND permission_key=ANY(r.permissions));
 END IF;
 RETURN EXISTS(SELECT 1 FROM user_permission_overrides o WHERE o.organization_id=app.org_id()
   AND o.user_id=app.user_id() AND o.permission=permission_key AND o.granted);
END $$;

CREATE FUNCTION app.learner_registry_actor(action text DEFAULT 'read') RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE actor users%ROWTYPE; live_scope text;
BEGIN
 IF action NOT IN('read','create','write') OR app.user_id() IS NULL OR app.org_id() IS NULL
   OR app.role() NOT IN('super_admin','branch_manager','teacher','custom_staff') THEN RETURN false; END IF;
 SELECT * INTO actor FROM users u WHERE u.organization_id=app.org_id() AND u.id=app.user_id()
   AND u.status='active' AND u.deleted_at IS NULL;
 IF NOT FOUND OR actor.role IS DISTINCT FROM app.role()
   OR actor.custom_role_id IS DISTINCT FROM app.custom_role_id() THEN RETURN false; END IF;
 IF actor.role='custom_staff' THEN
   SELECT r.scope_mode INTO live_scope FROM organization_roles r WHERE r.organization_id=app.org_id()
     AND r.id=actor.custom_role_id AND r.status='active';
   IF NOT FOUND OR live_scope IS DISTINCT FROM app.scope_mode() THEN RETURN false; END IF;
 ELSE live_scope:=CASE WHEN actor.role='teacher' THEN 'classes' ELSE 'branches' END; END IF;
 IF action<>'read' AND actor.role<>'super_admin'
   AND (actor.role NOT IN('branch_manager','custom_staff') OR live_scope<>'branches') THEN RETURN false; END IF;
 RETURN app.learner_registry_live_permission('learners') AND app.learner_registry_live_permission('learners.read')
   AND (action='read' OR app.learner_registry_live_permission('learners.'||action));
END $$;

-- Owner-only row access supports the closed projection and exact trigger checks.
-- app_user cannot assume app_owner, and no client-set "bypass" flag is used.
-- FORCE RLS plus the existing restrictive tenant boundary remains in force.
CREATE FUNCTION app.learner_registry_owner_context() RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF current_user<>'app_owner' OR app.org_id() IS NULL OR app.user_id() IS NULL
   OR app.role() NOT IN('super_admin','branch_manager','teacher','accountant','custom_staff') THEN RETURN false; END IF;
 IF pg_trigger_depth()>0 THEN RETURN true; END IF;
 RETURN app.learner_registry_actor('read');
END $$;

CREATE POLICY learner_registry_owner_read ON learners FOR SELECT TO app_owner USING(app.learner_registry_owner_context());
CREATE POLICY learner_registry_nursery_owner_read ON nursery_enrollments FOR SELECT TO app_owner USING(app.learner_registry_owner_context());
CREATE POLICY learner_registry_request_owner_read ON service_registration_requests FOR SELECT TO app_owner USING(app.learner_registry_owner_context());
CREATE POLICY learner_registry_enrollment_owner_read ON service_enrollments FOR SELECT TO app_owner USING(app.learner_registry_owner_context());
CREATE POLICY learner_registry_assignment_owner_read ON service_group_assignments FOR SELECT TO app_owner USING(app.learner_registry_owner_context());
CREATE POLICY learner_registry_branch_owner_read ON branches FOR SELECT TO app_owner USING(app.learner_registry_owner_context());
-- SELECT FOR SHARE also consults UPDATE RLS. Only the bounded creator RPC uses
-- this owner policy, after validating the complete branch authority.
CREATE POLICY learner_registry_branch_owner_lock ON branches FOR UPDATE TO app_owner
 USING(app.learner_registry_actor('create')) WITH CHECK(app.learner_registry_actor('create'));
CREATE POLICY learner_registry_class_owner_read ON classes FOR SELECT TO app_owner USING(app.learner_registry_owner_context());
CREATE POLICY learner_registry_service_owner_read ON education_services FOR SELECT TO app_owner USING(app.learner_registry_owner_context());
CREATE POLICY learner_registry_group_owner_read ON service_groups FOR SELECT TO app_owner USING(app.learner_registry_owner_context());
CREATE POLICY learner_registry_student_owner_read ON students FOR SELECT TO app_owner USING(app.learner_registry_owner_context());
CREATE POLICY learner_registry_student_owner_lock ON students FOR UPDATE TO app_owner
 USING(app.learner_registry_actor('write')) WITH CHECK(app.learner_registry_actor('write'));
CREATE POLICY learner_registry_owner_insert ON learners FOR INSERT TO app_owner
 WITH CHECK(app.learner_registry_actor('create') AND origin='independent');
CREATE POLICY learner_registry_owner_update ON learners FOR UPDATE TO app_owner
 USING(app.learner_registry_actor('write')) WITH CHECK(app.learner_registry_actor('write'));
CREATE POLICY learner_registry_command_owner_read ON learner_identity_commands FOR SELECT TO app_owner
 USING(app.learner_registry_actor('read') AND actor_id=app.user_id());
CREATE POLICY learner_registry_command_owner_insert ON learner_identity_commands FOR INSERT TO app_owner
 WITH CHECK(app.learner_registry_actor('create') AND actor_id=app.user_id());

CREATE FUNCTION app.learner_registry_nursery_scope(bid uuid,cid uuid DEFAULT NULL,full_branch boolean DEFAULT false) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NOT app.learner_registry_actor('read') THEN RETURN false; END IF;
 IF app.role()='super_admin' THEN RETURN true; END IF;
 IF NOT EXISTS(SELECT 1 FROM branches b WHERE b.id=bid AND b.organization_id=app.org_id()
   AND b.status='active' AND b.deleted_at IS NULL) THEN RETURN false; END IF;
 IF NOT (bid=ANY(app.branch_ids())) OR NOT EXISTS(SELECT 1 FROM user_branches b
   WHERE b.organization_id=app.org_id() AND b.user_id=app.user_id() AND b.branch_id=bid) THEN RETURN false; END IF;
 IF app.role()='branch_manager' OR (app.role()='custom_staff' AND app.scope_mode()='branches') THEN RETURN true; END IF;
 IF full_branch OR cid IS NULL OR NOT (cid=ANY(app.class_ids()))
   OR NOT EXISTS(SELECT 1 FROM classes c WHERE c.organization_id=app.org_id() AND c.id=cid
     AND c.branch_id=bid AND c.status='active' AND c.deleted_at IS NULL) THEN RETURN false; END IF;
 IF app.role()='teacher' THEN
   RETURN EXISTS(SELECT 1 FROM class_teachers c WHERE c.organization_id=app.org_id() AND c.user_id=app.user_id() AND c.class_id=cid);
 END IF;
 RETURN app.role()='custom_staff' AND app.scope_mode()='classes'
   AND EXISTS(SELECT 1 FROM user_class_scopes c WHERE c.organization_id=app.org_id()
     AND c.user_id=app.user_id() AND c.branch_id=bid AND c.class_id=cid);
END $$;

CREATE FUNCTION app.learner_registry_service_scope(sid uuid,bid uuid,gid uuid DEFAULT NULL) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NOT app.learner_registry_actor('read') THEN RETURN false; END IF;
 IF app.role()='super_admin' THEN RETURN true; END IF;
 IF NOT app.learner_registry_live_permission('services') OR NOT app.learner_registry_live_permission('services.read')
   OR NOT app.staff_service_scope(sid,bid,gid)
   OR NOT EXISTS(SELECT 1 FROM branches b WHERE b.id=bid AND b.organization_id=app.org_id()
     AND b.status='active' AND b.deleted_at IS NULL)
   OR NOT EXISTS(SELECT 1 FROM education_services s WHERE s.id=sid AND s.organization_id=app.org_id() AND s.status='active') THEN RETURN false; END IF;
 IF gid IS NOT NULL AND NOT EXISTS(SELECT 1 FROM service_groups g WHERE g.organization_id=app.org_id()
   AND g.id=gid AND g.branch_id=bid AND g.service_id=sid AND g.status='active') THEN RETURN false; END IF;
 RETURN true;
END $$;

CREATE FUNCTION app.learner_registry_full_branch(bid uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NOT app.learner_registry_actor('read') THEN RETURN false; END IF;
 IF app.role()='super_admin' THEN RETURN true; END IF;
 IF app.role() NOT IN('branch_manager','custom_staff')
   OR (app.role()='custom_staff' AND app.scope_mode()<>'branches') THEN RETURN false; END IF;
 IF app.learner_registry_nursery_scope(bid,NULL,true) THEN RETURN true; END IF;
 RETURN EXISTS(SELECT 1 FROM education_services s WHERE s.organization_id=app.org_id()
   AND s.status='active' AND app.learner_registry_service_scope(s.id,bid,NULL));
END $$;

CREATE FUNCTION app.learner_registry_visible(lid uuid,bid uuid DEFAULT NULL) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE l learners%ROWTYPE; basic boolean;
BEGIN
 IF NOT app.learner_registry_actor('read') THEN RETURN false; END IF;
 SELECT * INTO l FROM learners WHERE id=lid AND organization_id=app.org_id();
 IF NOT FOUND THEN RETURN false; END IF;
 IF app.role()='super_admin' THEN RETURN true; END IF;
 basic:=app.role()='teacher' OR (app.role()='custom_staff' AND app.scope_mode()='classes');
 IF NOT basic AND l.registration_branch_id IS NOT NULL
   AND (bid IS NULL OR bid=l.registration_branch_id)
   AND app.learner_registry_full_branch(l.registration_branch_id) THEN RETURN true; END IF;
 IF EXISTS(SELECT 1 FROM nursery_enrollments n WHERE n.organization_id=app.org_id()
   AND n.learner_id=lid AND n.deleted_at IS NULL AND (bid IS NULL OR n.branch_id=bid)
   AND (NOT basic OR (n.status='active' AND n.enrollment_date<=app.organization_today()
     AND n.withdrawn_on IS NULL)) AND app.learner_registry_nursery_scope(n.branch_id,n.class_id,false)) THEN RETURN true; END IF;
 -- A price-source group never grants a roster. Null effective group is visible
 -- only to an explicitly branch-wide service assignee while awaiting placement.
 RETURN EXISTS(SELECT 1 FROM service_enrollments e
   LEFT JOIN service_group_assignments a ON a.organization_id=e.organization_id AND a.enrollment_id=e.id
   WHERE e.organization_id=app.org_id() AND e.learner_id=lid AND (bid IS NULL OR e.branch_id=bid)
     AND e.starts_on<=app.organization_today() AND (e.ends_on IS NULL OR e.ends_on>=app.organization_today())
     AND app.learner_registry_service_scope(e.service_id,e.branch_id,coalesce(a.group_id,e.group_id)));
END $$;

-- Identity UPDATE may wait for an association writer. Use a fresh snapshot for
-- this check after that lock is obtained, rather than the UPDATE's old snapshot.
CREATE FUNCTION app.learner_registry_shared(lid uuid,extra_branch uuid DEFAULT NULL) RETURNS boolean
LANGUAGE sql VOLATILE SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT count(DISTINCT branch)>1 FROM (
   SELECT registration_branch_id AS branch FROM learners WHERE organization_id=app.org_id() AND id=lid
   UNION ALL SELECT branch_id FROM nursery_enrollments WHERE organization_id=app.org_id() AND learner_id=lid
   UNION ALL SELECT branch_id FROM service_registration_requests WHERE organization_id=app.org_id() AND learner_id=lid
   UNION ALL SELECT extra_branch
 ) references_to_identity WHERE branch IS NOT NULL
$$;

CREATE FUNCTION app.learner_registry_edit_scope(lid uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE branch uuid;
BEGIN
 IF NOT app.learner_registry_actor('write') OR NOT app.learner_registry_visible(lid) THEN RETURN false; END IF;
 IF app.role()='super_admin' THEN RETURN true; END IF;
 IF app.learner_registry_shared(lid) THEN RETURN false; END IF;
 SELECT min(branch_id::text)::uuid INTO branch FROM (
   SELECT registration_branch_id AS branch_id FROM learners WHERE organization_id=app.org_id() AND id=lid
   UNION ALL SELECT branch_id FROM nursery_enrollments WHERE organization_id=app.org_id() AND learner_id=lid
   UNION ALL SELECT branch_id FROM service_registration_requests WHERE organization_id=app.org_id() AND learner_id=lid
 ) branches WHERE branch_id IS NOT NULL;
 RETURN branch IS NOT NULL AND app.learner_registry_full_branch(branch);
END $$;

CREATE FUNCTION app.learner_registry_detail(lid uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE l learners%ROWTYPE; basic boolean; editable boolean; restriction text; nursery jsonb; registration_name text; registration_id uuid;
BEGIN
 IF NOT app.learner_registry_actor('read') THEN RAISE EXCEPTION 'Learner registry access denied' USING ERRCODE='42501'; END IF;
 IF NOT app.learner_registry_visible(lid) THEN RETURN NULL; END IF;
 SELECT * INTO l FROM learners WHERE organization_id=app.org_id() AND id=lid;
 IF NOT FOUND THEN RETURN NULL; END IF;
 basic:=app.role()='teacher' OR (app.role()='custom_staff' AND app.scope_mode()='classes');
 IF basic THEN
   RETURN jsonb_build_object('accessLevel','basic','id',l.id,'name',l.name,
     'ageYears',greatest(0,extract(year FROM age(app.organization_today(),l.dob))::integer),
     'gender',l.gender,'canEdit',false,'editRestriction','read_only_role','nurseryEnrollment',NULL);
 END IF;
 editable:=app.learner_registry_edit_scope(lid);
 restriction:=CASE WHEN editable THEN NULL WHEN NOT app.learner_registry_actor('write') THEN 'missing_permission'
   WHEN app.learner_registry_shared(lid) THEN 'shared_branches' ELSE 'outside_edit_scope' END;
 IF l.registration_branch_id IS NOT NULL AND app.learner_registry_full_branch(l.registration_branch_id) THEN
   registration_id:=l.registration_branch_id;
   SELECT b.name INTO registration_name FROM branches b WHERE b.organization_id=app.org_id() AND b.id=registration_id;
 END IF;
 SELECT jsonb_build_object('id',n.id,'branchId',n.branch_id,'branchName',b.name,'classId',n.class_id,'className',c.name,
   'status',n.status,'enrollmentDate',to_char(n.enrollment_date,'YYYY-MM-DD'),
   'withdrawnOn',CASE WHEN n.withdrawn_on IS NULL THEN NULL ELSE to_char(n.withdrawn_on,'YYYY-MM-DD') END,'deletedAt',n.deleted_at)
 INTO nursery FROM nursery_enrollments n JOIN branches b ON b.organization_id=n.organization_id AND b.id=n.branch_id
 LEFT JOIN classes c ON c.organization_id=n.organization_id AND c.id=n.class_id
 WHERE n.organization_id=app.org_id() AND n.learner_id=lid AND n.deleted_at IS NULL
   AND app.learner_registry_nursery_scope(n.branch_id,n.class_id,false);
 RETURN jsonb_build_object('accessLevel','identity','id',l.id,'name',l.name,'dob',to_char(l.dob,'YYYY-MM-DD'),
   'ageYears',greatest(0,extract(year FROM age(app.organization_today(),l.dob))::integer),'gender',l.gender,
   'address',l.address,'photoFileId',NULL,'revision',l.revision::text,'origin',l.origin,
   'registrationBranchId',registration_id,'registrationBranchName',registration_name,
   'createdAt',l.created_at,'updatedAt',l.updated_at,'nurseryEnrollment',nursery,'canEdit',editable,'editRestriction',restriction);
END $$;

CREATE FUNCTION app.learner_registry_list(q text,bid uuid,p_origin text,after_name text,after_id uuid,page_size integer)
RETURNS TABLE(record jsonb,sort_key text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE basic boolean;
BEGIN
 IF NOT app.learner_registry_actor('read') THEN RAISE EXCEPTION 'Learner registry access denied' USING ERRCODE='42501'; END IF;
 basic:=app.role()='teacher' OR (app.role()='custom_staff' AND app.scope_mode()='classes');
 IF page_size IS NULL OR page_size<1 OR page_size>101 OR length(coalesce(q,''))>100
   OR (after_name IS NULL)<>(after_id IS NULL)
   OR (p_origin IS NOT NULL AND p_origin NOT IN('legacy_nursery','independent')) THEN
   RAISE EXCEPTION 'Invalid learner registry filters' USING ERRCODE='23514'; END IF;
 IF basic AND p_origin IS NOT NULL THEN RAISE EXCEPTION 'Basic learner access cannot filter identity origin' USING ERRCODE='23514'; END IF;
 RETURN QUERY SELECT app.learner_registry_detail(l.id),l.name_normalized FROM learners l
 WHERE l.organization_id=app.org_id() AND app.learner_registry_visible(l.id,bid)
   AND (q IS NULL OR strpos(l.name_normalized,app.normalize_arabic(q))>0)
   AND (p_origin IS NULL OR l.origin=p_origin)
   AND (after_name IS NULL OR (l.name_normalized,l.id)>(after_name,after_id))
 ORDER BY l.name_normalized,l.id LIMIT page_size;
END $$;

CREATE FUNCTION app.learner_registry_branches() RETURNS TABLE(id uuid,name text,can_create boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NOT app.learner_registry_actor('read') THEN RAISE EXCEPTION 'Learner registry access denied' USING ERRCODE='42501'; END IF;
 RETURN QUERY SELECT b.id,b.name,app.learner_registry_actor('create') AND app.learner_registry_full_branch(b.id)
 FROM branches b WHERE b.organization_id=app.org_id() AND b.status='active' AND b.deleted_at IS NULL
 AND (app.learner_registry_full_branch(b.id)
   OR EXISTS(SELECT 1 FROM classes c WHERE c.organization_id=app.org_id() AND c.branch_id=b.id
     AND c.status='active' AND c.deleted_at IS NULL AND app.learner_registry_nursery_scope(b.id,c.id,false))
   OR EXISTS(SELECT 1 FROM education_services s WHERE s.organization_id=app.org_id() AND s.status='active'
     AND (app.learner_registry_service_scope(s.id,b.id,NULL)
       OR EXISTS(SELECT 1 FROM service_groups g WHERE g.organization_id=app.org_id() AND g.service_id=s.id
         AND g.branch_id=b.id AND g.status='active' AND app.learner_registry_service_scope(s.id,b.id,g.id)))))
 ORDER BY b.name,b.id;
END $$;

CREATE FUNCTION app.learner_registry_create(p_key uuid,p_bid uuid,p_name text,p_dob date,p_gender text,p_address text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE prior learner_identity_commands%ROWTYPE; fingerprint text; canonical text; created uuid;
BEGIN
 IF NOT app.learner_registry_actor('create') THEN RAISE EXCEPTION 'Learner registry creation denied' USING ERRCODE='42501'; END IF;
 IF p_key IS NULL OR p_bid IS NULL OR p_name IS NULL OR length(btrim(p_name)) NOT BETWEEN 1 AND 200
   OR p_dob IS NULL OR p_dob<DATE '0001-01-01' OR p_dob>app.organization_today()
   OR (p_gender IS NOT NULL AND p_gender NOT IN('boy','girl')) OR length(coalesce(p_address,''))>500 THEN
   RAISE EXCEPTION 'Invalid learner identity fields' USING ERRCODE='23514'; END IF;
 IF NOT app.learner_registry_full_branch(p_bid) THEN RAISE EXCEPTION 'Learner creation branch is outside scope' USING ERRCODE='42501'; END IF;
 -- Same sorted, compact JSON structure as the existing API canonicalPayload.
 canonical:='{"address":'||to_jsonb(btrim(coalesce(p_address,'')))::text||',"dob":'||to_jsonb(to_char(p_dob,'YYYY-MM-DD'))::text
   ||',"gender":'||coalesce(to_jsonb(p_gender)::text,'null')||',"name":'||to_jsonb(btrim(p_name))::text
   ||',"registrationBranchId":'||to_jsonb(p_bid::text)::text||'}';
 fingerprint:=encode(sha256(convert_to(canonical,'UTF8')),'hex');
 PERFORM pg_advisory_xact_lock(hashtextextended(app.org_id()::text||':'||app.user_id()::text||':learner.identity.create:'||p_key::text,147));
 SELECT * INTO prior FROM learner_identity_commands c WHERE c.organization_id=app.org_id()
   AND c.actor_id=app.user_id() AND c.operation_key=p_key;
 IF FOUND THEN
   IF prior.payload_hash IS DISTINCT FROM fingerprint THEN RAISE EXCEPTION 'This operation key was already used with different details' USING ERRCODE='23001'; END IF;
   IF NOT app.learner_registry_visible(prior.learner_id) THEN RAISE EXCEPTION 'Learner not found' USING ERRCODE='P0002'; END IF;
   RETURN jsonb_build_object('id',prior.learner_id,'created',false);
 END IF;
 PERFORM 1 FROM branches b WHERE b.organization_id=app.org_id() AND b.id=p_bid
   AND b.status='active' AND b.deleted_at IS NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Learner creation branch is outside scope' USING ERRCODE='42501'; END IF;
 INSERT INTO learners(organization_id,origin,registration_branch_id,name,dob,gender,address)
 VALUES(app.org_id(),'independent',p_bid,btrim(p_name),p_dob,p_gender,btrim(coalesce(p_address,''))) RETURNING learners.id INTO created;
 INSERT INTO learner_identity_commands(organization_id,actor_id,operation_key,payload_hash,learner_id)
 VALUES(app.org_id(),app.user_id(),p_key,fingerprint,created);
 RETURN jsonb_build_object('id',created,'created',true);
END $$;

CREATE FUNCTION app.learner_registry_update(lid uuid,expected_revision bigint,patch jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE l learners%ROWTYPE; birth date; updated uuid;
BEGIN
 IF NOT app.learner_registry_actor('write') THEN RAISE EXCEPTION 'Learner registry editing denied' USING ERRCODE='42501'; END IF;
 IF lid IS NULL OR expected_revision IS NULL OR expected_revision<1 OR patch IS NULL OR jsonb_typeof(patch)<>'object'
   OR patch='{}'::jsonb OR patch-ARRAY['name','dob','gender','address']<>'{}'::jsonb
   OR (patch?'name' AND (jsonb_typeof(patch->'name')<>'string' OR length(btrim(patch->>'name')) NOT BETWEEN 1 AND 200))
   OR (patch?'address' AND (jsonb_typeof(patch->'address')<>'string' OR length(patch->>'address')>500))
   OR (patch?'gender' AND patch->'gender'<>'null'::jsonb AND (jsonb_typeof(patch->'gender')<>'string' OR patch->>'gender' NOT IN('boy','girl')))
   OR (patch?'dob' AND (jsonb_typeof(patch->'dob')<>'string' OR patch->>'dob'!~'^\d{4}-\d{2}-\d{2}$')) THEN
   RAISE EXCEPTION 'Invalid learner identity fields' USING ERRCODE='23514'; END IF;
 BEGIN birth:=CASE WHEN patch?'dob' THEN (patch->>'dob')::date ELSE NULL END;
 EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN RAISE EXCEPTION 'Invalid learner identity fields' USING ERRCODE='23514'; END;
 IF birth IS NOT NULL AND (birth<DATE '0001-01-01' OR birth>app.organization_today()) THEN
   RAISE EXCEPTION 'Date of birth cannot be in the future' USING ERRCODE='23514'; END IF;
 IF NOT app.learner_registry_visible(lid) THEN RAISE EXCEPTION 'Learner not found' USING ERRCODE='P0002'; END IF;
 -- Preserve the established compatibility lock order, including a same-ID
 -- nursery row that appeared after the client read an independent identity.
 PERFORM 1 FROM students s WHERE s.organization_id=app.org_id() AND s.id=lid FOR UPDATE;
 SELECT * INTO l FROM learners WHERE organization_id=app.org_id() AND id=lid FOR UPDATE;
 IF NOT FOUND OR NOT app.learner_registry_visible(lid) THEN RAISE EXCEPTION 'Learner not found' USING ERRCODE='P0002'; END IF;
 IF app.role()<>'super_admin' AND app.learner_registry_shared(lid) THEN
   RAISE EXCEPTION 'Shared learner identity requires administrator' USING ERRCODE='42501'; END IF;
 IF NOT app.learner_registry_edit_scope(lid) THEN RAISE EXCEPTION 'Learner identity is outside edit scope' USING ERRCODE='42501'; END IF;
 IF l.revision<>expected_revision THEN RAISE EXCEPTION 'This learner changed; reload before saving' USING ERRCODE='23001'; END IF;
 IF birth IS NOT NULL AND birth<DATE '2000-01-01' AND EXISTS(SELECT 1 FROM students s WHERE s.organization_id=app.org_id() AND s.id=lid) THEN
   RAISE EXCEPTION 'Nursery identities must retain a date of birth from 2000 onward' USING ERRCODE='23514'; END IF;
 UPDATE learners SET name=CASE WHEN patch?'name' THEN btrim(patch->>'name') ELSE name END,
   dob=coalesce(birth,dob),gender=CASE WHEN patch?'gender' THEN patch->>'gender' ELSE gender END,
   address=CASE WHEN patch?'address' THEN btrim(patch->>'address') ELSE address END
 WHERE organization_id=app.org_id() AND id=lid AND revision=expected_revision RETURNING id INTO updated;
 IF updated IS NULL THEN RAISE EXCEPTION 'This learner changed; reload before saving' USING ERRCODE='23001'; END IF;
 RETURN updated;
END $$;

-- Association writers and identity edits serialize on the same canonical row.
-- Request branch/provenance are immutable; later enrollments and assignments
-- cannot introduce a branch not already represented by the request.
CREATE FUNCTION app.lock_learner_registry_association() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.organization_id IS DISTINCT FROM app.org_id() OR TG_TABLE_NAME NOT IN('service_registration_requests','nursery_enrollments') THEN
   RAISE EXCEPTION 'Invalid learner association context' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM learners WHERE organization_id=NEW.organization_id AND id=NEW.learner_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Learner association identity is missing' USING ERRCODE='23503'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER trg_aaa_lock_registry_request BEFORE INSERT ON service_registration_requests
 FOR EACH ROW EXECUTE FUNCTION app.lock_learner_registry_association();
CREATE TRIGGER trg_aaa_lock_registry_nursery BEFORE INSERT OR UPDATE ON nursery_enrollments
 FOR EACH ROW EXECUTE FUNCTION app.lock_learner_registry_association();

CREATE FUNCTION app.guard_shared_learner_identity() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE canonical_id uuid; prospective_branch uuid;
BEGIN
 IF TG_OP<>'UPDATE' OR TG_TABLE_NAME NOT IN('students','learners') OR NEW.organization_id IS DISTINCT FROM app.org_id() THEN
   RAISE EXCEPTION 'Invalid shared learner identity guard' USING ERRCODE='42501'; END IF;
 IF ROW(NEW.name,NEW.dob,NEW.gender,NEW.address,NEW.photo_file_id)
   IS NOT DISTINCT FROM ROW(OLD.name,OLD.dob,OLD.gender,OLD.address,OLD.photo_file_id)
   OR app.role()='super_admin' THEN RETURN NEW; END IF;
 canonical_id:=NEW.id;
 IF TG_TABLE_NAME='students' THEN
   prospective_branch:=NEW.branch_id;
   -- The source student row is locked first by UPDATE, then its identity.
   PERFORM 1 FROM learners WHERE organization_id=NEW.organization_id AND id=canonical_id FOR UPDATE;
 END IF;
 IF app.learner_registry_shared(canonical_id,prospective_branch) THEN
   RAISE EXCEPTION 'Shared learner identity requires administrator' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER trg_aaa_guard_shared_identity BEFORE UPDATE ON students
 FOR EACH ROW EXECUTE FUNCTION app.guard_shared_learner_identity();
CREATE TRIGGER trg_aaa_guard_shared_identity BEFORE UPDATE ON learners
 FOR EACH ROW EXECUTE FUNCTION app.guard_shared_learner_identity();

-- No runtime access to internal predicates or triggers. Only the five bounded
-- entry points may be called, and each validates the authenticated live actor.
REVOKE ALL ON FUNCTION app.learner_registry_live_permission(text),app.learner_registry_actor(text),app.learner_registry_owner_context(),
 app.learner_registry_nursery_scope(uuid,uuid,boolean),app.learner_registry_service_scope(uuid,uuid,uuid),
 app.learner_registry_full_branch(uuid),app.learner_registry_visible(uuid,uuid),app.learner_registry_shared(uuid,uuid),
 app.learner_registry_edit_scope(uuid),app.lock_learner_registry_association(),app.guard_shared_learner_identity()
 FROM PUBLIC,app_user,app_readonly;
REVOKE ALL ON FUNCTION app.learner_registry_list(text,uuid,text,text,uuid,integer),app.learner_registry_detail(uuid),
 app.learner_registry_branches(),app.learner_registry_create(uuid,uuid,text,date,text,text),app.learner_registry_update(uuid,bigint,jsonb)
 FROM PUBLIC,app_user,app_readonly;
GRANT EXECUTE ON FUNCTION app.learner_registry_list(text,uuid,text,text,uuid,integer),app.learner_registry_detail(uuid),
 app.learner_registry_branches(),app.learner_registry_create(uuid,uuid,text,date,text,text),app.learner_registry_update(uuid,bigint,jsonb)
 TO app_user;
