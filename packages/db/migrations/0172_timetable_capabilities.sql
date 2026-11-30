-- Explicit scoped timetable capabilities. No automatic write grants or credential changes.
-- Recovery: verified complete0171 snapshot + matching code and reconciled later writes, or forward fix.
CREATE OR REPLACE FUNCTION app.known_permission(permission_key text) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
 SELECT coalesce(permission_key IN (
 'timetable','timetable.read','timetable.write','timetable.publish','timetable.cancel','dashboard','users','permissions','branches','classes','students','attendance',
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
  AND (NOT (keys && ARRAY['timetable.read','timetable.write','timetable.publish','timetable.cancel']) OR 'timetable'=ANY(keys))
  AND (NOT (keys && ARRAY['timetable.write','timetable.publish','timetable.cancel']) OR 'timetable.read'=ANY(keys))
  AND (NOT ('learners.read'=ANY(keys)) OR 'learners'=ANY(keys))
  AND (NOT ('learners.create'=ANY(keys) OR 'learners.write'=ANY(keys)) OR ('learners'=ANY(keys) AND 'learners.read'=ANY(keys)))
  AND (scope_mode<>'classes' OR NOT EXISTS(SELECT 1 FROM unnest(keys) key
    WHERE key IN('finance','payroll','meetings','transport','attendance.staff.scan','learners.create','learners.write')
      OR key LIKE 'finance.%' OR key LIKE 'payroll.%' OR key LIKE 'meetings.%' OR key LIKE 'transport.%')),
 false)
$$;
CREATE FUNCTION app.timetable_actor(action text DEFAULT 'read') RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE u users%ROWTYPE;r organization_roles%ROWTYPE;k text;
BEGIN
 IF action NOT IN('read','write','publish','cancel') OR app.user_id() IS NULL OR app.org_id() IS NULL THEN RETURN false;END IF;
 SELECT * INTO u FROM users WHERE organization_id=app.org_id() AND id=app.user_id() AND status='active' AND deleted_at IS NULL;
 IF NOT FOUND OR u.role IS DISTINCT FROM app.role() OR u.custom_role_id IS DISTINCT FROM app.custom_role_id() OR u.role='parent' THEN RETURN false;END IF;
 IF u.role='super_admin' THEN RETURN true;END IF;
 IF u.role='custom_staff' THEN
  SELECT * INTO r FROM organization_roles WHERE organization_id=app.org_id() AND id=u.custom_role_id AND status='active';
  IF NOT FOUND OR r.scope_mode IS DISTINCT FROM app.scope_mode() THEN RETURN false;END IF;
 END IF;
 FOREACH k IN ARRAY CASE WHEN action='read' THEN ARRAY['timetable','timetable.read'] ELSE ARRAY['timetable','timetable.read','timetable.'||action] END LOOP
  IF NOT app.has_permission(k) OR EXISTS(SELECT 1 FROM user_permission_overrides WHERE organization_id=app.org_id() AND user_id=u.id AND permission=k AND NOT granted) THEN RETURN false;END IF;
  IF u.role='custom_staff' THEN IF NOT(k=ANY(r.permissions)) THEN RETURN false;END IF;
  ELSIF k NOT IN('timetable','timetable.read') AND NOT EXISTS(SELECT 1 FROM user_permission_overrides WHERE organization_id=app.org_id() AND user_id=u.id AND permission=k AND granted) THEN RETURN false;END IF;
 END LOOP;RETURN true;
END $$;
CREATE FUNCTION app.timetable_scope(bid uuid,cid uuid,gid uuid,action text DEFAULT 'read') RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v staff_nursery_assignment_versions%ROWTYPE;sv staff_service_assignment_versions%ROWTYPE;sid uuid;mode text;
BEGIN
 IF NOT app.timetable_actor(action) OR bid IS NULL OR (cid IS NULL)=(gid IS NULL) THEN RETURN false;END IF;
 IF app.role()='super_admin' THEN RETURN true;END IF;
 IF NOT EXISTS(SELECT 1 FROM branches WHERE organization_id=app.org_id() AND id=bid AND status='active' AND deleted_at IS NULL) THEN RETURN false;END IF;
 IF cid IS NOT NULL AND NOT EXISTS(SELECT 1 FROM classes WHERE organization_id=app.org_id() AND id=cid AND branch_id=bid AND status='active' AND deleted_at IS NULL) THEN RETURN false;END IF;
 IF gid IS NOT NULL THEN
  SELECT g.service_id INTO sid FROM service_groups g JOIN education_services s ON s.organization_id=g.organization_id AND s.id=g.service_id WHERE g.organization_id=app.org_id() AND g.id=gid AND g.branch_id=bid AND g.status='active' AND s.status='active';
  IF NOT FOUND THEN RETURN false;END IF;
 END IF;
 IF app.role()='super_admin' THEN RETURN true;END IF;
 mode:=CASE WHEN app.role()='custom_staff' THEN app.scope_mode() WHEN app.role()='teacher' THEN 'classes' ELSE 'branches' END;
 IF cid IS NOT NULL THEN
  SELECT * INTO v FROM staff_nursery_assignment_versions WHERE organization_id=app.org_id() AND user_id=app.user_id() ORDER BY revision DESC LIMIT 1;
  IF FOUND THEN
   RETURN app.staff_nursery_assignment_matches(v) AND EXISTS(SELECT 1 FROM staff_nursery_assignment_entries e WHERE e.organization_id=app.org_id() AND e.user_id=app.user_id() AND e.revision=v.revision AND e.branch_id=bid AND e.valid_from<=app.organization_today() AND (e.valid_until IS NULL OR e.valid_until>=app.organization_today()) AND (e.class_id=cid OR (mode='branches' AND e.class_id IS NULL))) AND bid=ANY(app.branch_ids()) AND (mode<>'classes' OR cid=ANY(app.class_ids()));
  END IF;
  RETURN bid=ANY(app.branch_ids()) AND EXISTS(SELECT 1 FROM user_branches WHERE organization_id=app.org_id() AND user_id=app.user_id() AND branch_id=bid) AND (mode<>'classes' OR (cid=ANY(app.class_ids()) AND (EXISTS(SELECT 1 FROM class_teachers WHERE organization_id=app.org_id() AND user_id=app.user_id() AND class_id=cid) OR EXISTS(SELECT 1 FROM user_class_scopes WHERE organization_id=app.org_id() AND user_id=app.user_id() AND class_id=cid))));
 END IF;
 SELECT * INTO sv FROM staff_service_assignment_versions WHERE organization_id=app.org_id() AND user_id=app.user_id() ORDER BY revision DESC LIMIT 1;
 RETURN FOUND AND (sv.role,sv.custom_role_id,sv.scope_mode) IS NOT DISTINCT FROM (app.role(),app.custom_role_id(),mode) AND EXISTS(SELECT 1 FROM staff_service_assignment_entries e WHERE e.organization_id=app.org_id() AND e.user_id=app.user_id() AND e.revision=sv.revision AND e.branch_id=bid AND e.service_id=sid AND (e.group_id=gid OR (mode='branches' AND e.group_id IS NULL)) AND e.valid_from<=app.organization_today() AND (e.valid_until IS NULL OR e.valid_until>=app.organization_today()));
END $$;
-- Owner reads support closed projections and validation, never runtime raw-user reads.
DO $$ DECLARE t text;BEGIN
 FOREACH t IN ARRAY ARRAY['users','organization_roles','user_permission_overrides','user_branches','user_class_scopes','branches','classes','class_teachers','staff_nursery_assignment_versions','staff_nursery_assignment_entries','staff_service_assignment_versions','staff_service_assignment_entries','service_groups','education_services','timetable_sessions','timetable_plans','timetable_plan_weeks'] LOOP
  EXECUTE format('CREATE POLICY timetable_owner_read ON %I FOR SELECT TO app_owner USING(organization_id=app.org_id())',t);
 END LOOP;
END $$;

CREATE FUNCTION app.timetable_labels(bid uuid,cid uuid,gid uuid,tid uuid DEFAULT NULL) RETURNS TABLE(branch_name text,target_name text,teacher_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT b.name,coalesce(c.name,es.name||' — '||g.name),CASE WHEN u.role='teacher' AND u.status='active' AND u.deleted_at IS NULL AND EXISTS(SELECT 1 FROM timetable_sessions ts WHERE ts.organization_id=b.organization_id AND ts.teacher_id=tid AND ts.branch_id=bid AND ts.class_id IS NOT DISTINCT FROM cid AND ts.group_id IS NOT DISTINCT FROM gid) THEN u.name END FROM branches b LEFT JOIN classes c ON c.organization_id=b.organization_id AND c.id=cid LEFT JOIN service_groups g ON g.organization_id=b.organization_id AND g.id=gid LEFT JOIN education_services es ON es.organization_id=g.organization_id AND es.id=g.service_id LEFT JOIN users u ON u.organization_id=b.organization_id AND u.id=tid WHERE b.organization_id=app.org_id() AND b.id=bid AND app.timetable_scope(bid,cid,gid)
$$;
CREATE FUNCTION app.timetable_targets(bid uuid,kind text) RETURNS TABLE(id uuid,name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT c.id,c.name FROM classes c WHERE kind='class' AND c.organization_id=app.org_id() AND c.branch_id=bid AND app.timetable_scope(bid,c.id,NULL)
 UNION ALL SELECT g.id,s.name||' — '||g.name FROM service_groups g JOIN education_services s ON s.organization_id=g.organization_id AND s.id=g.service_id WHERE kind='group' AND g.organization_id=app.org_id() AND g.branch_id=bid AND app.timetable_scope(bid,NULL,g.id)
$$;
CREATE FUNCTION app.timetable_teacher_choices(bid uuid,cid uuid,gid uuid,first_day date,last_day date,weekday integer DEFAULT NULL) RETURNS TABLE(id uuid,name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 WITH days AS(SELECT d::date AS day FROM generate_series(first_day::timestamp,last_day::timestamp,interval '1 day') d WHERE weekday IS NULL OR (extract(dow FROM d)::int=weekday AND d::date>=app.organization_today()))
 SELECT u.id,u.name FROM users u WHERE app.timetable_scope(bid,cid,gid) AND first_day<=last_day AND last_day-first_day<=365 AND u.organization_id=app.org_id() AND u.role='teacher' AND u.status='active' AND u.deleted_at IS NULL AND EXISTS(SELECT 1 FROM days) AND NOT EXISTS(SELECT 1 FROM days WHERE NOT app.timetable_teacher_eligible(u.id,bid,cid,gid,day,day)) ORDER BY u.name,u.id
$$;
DROP POLICY timetable_admin ON timetable_sessions;
CREATE POLICY timetable_read ON timetable_sessions FOR SELECT TO app_user USING(app.timetable_scope(branch_id,class_id,group_id));
CREATE POLICY timetable_insert ON timetable_sessions FOR INSERT TO app_user WITH CHECK(app.timetable_scope(branch_id,class_id,group_id) AND (app.timetable_actor('write') OR app.timetable_actor('publish')));
CREATE POLICY timetable_update ON timetable_sessions FOR UPDATE TO app_user USING(app.timetable_scope(branch_id,class_id,group_id) AND (app.timetable_actor('write') OR app.timetable_actor('publish') OR app.timetable_actor('cancel'))) WITH CHECK(app.timetable_scope(branch_id,class_id,group_id));
DROP POLICY plan_admin ON timetable_plans;
CREATE POLICY plan_read ON timetable_plans FOR SELECT TO app_user USING(app.timetable_scope(branch_id,class_id,group_id));
CREATE POLICY plan_insert ON timetable_plans FOR INSERT TO app_user WITH CHECK(app.timetable_scope(branch_id,class_id,group_id,'write'));
CREATE POLICY plan_update ON timetable_plans FOR UPDATE TO app_user USING(app.timetable_scope(branch_id,class_id,group_id) AND (app.timetable_actor('write') OR app.timetable_actor('publish'))) WITH CHECK(app.timetable_scope(branch_id,class_id,group_id));
DROP POLICY timetable_history_admin ON timetable_session_history;
CREATE POLICY timetable_history_read ON timetable_session_history FOR SELECT TO app_user USING(EXISTS(SELECT 1 FROM timetable_sessions s WHERE s.organization_id=app.org_id() AND s.id=session_id));
DROP POLICY plan_history_admin ON timetable_plan_history;
CREATE POLICY plan_history_read ON timetable_plan_history FOR SELECT TO app_user USING(EXISTS(SELECT 1 FROM timetable_plans p WHERE p.organization_id=app.org_id() AND p.id=plan_id));
DROP POLICY plan_weeks_admin ON timetable_plan_weeks;
CREATE POLICY plan_weeks_read ON timetable_plan_weeks FOR SELECT TO app_user USING(EXISTS(SELECT 1 FROM timetable_plans p WHERE p.organization_id=app.org_id() AND p.id=plan_id));
CREATE POLICY plan_weeks_insert ON timetable_plan_weeks FOR INSERT TO app_user WITH CHECK(app.timetable_actor('publish') AND app.timetable_actor('write') AND EXISTS(SELECT 1 FROM timetable_plans p WHERE p.organization_id=app.org_id() AND p.id=plan_id));

CREATE POLICY timetable_owner_lock ON branches FOR UPDATE TO app_owner USING(organization_id=app.org_id() AND app.timetable_actor('read')) WITH CHECK(organization_id=app.org_id() AND app.timetable_actor('read'));

CREATE POLICY timetable_owner_lock ON classes FOR UPDATE TO app_owner USING(organization_id=app.org_id() AND app.timetable_actor('read')) WITH CHECK(organization_id=app.org_id() AND app.timetable_actor('read'));

CREATE POLICY timetable_owner_lock ON service_groups FOR UPDATE TO app_owner USING(organization_id=app.org_id() AND app.timetable_actor('read')) WITH CHECK(organization_id=app.org_id() AND app.timetable_actor('read'));

CREATE POLICY timetable_owner_lock ON education_services FOR UPDATE TO app_owner USING(organization_id=app.org_id() AND app.timetable_actor('read')) WITH CHECK(organization_id=app.org_id() AND app.timetable_actor('read'));
CREATE OR REPLACE FUNCTION app.guard_timetable_session() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE tz text;first_day date;last_day date;
BEGIN
 IF NEW.organization_id IS DISTINCT FROM app.org_id() OR NOT app.timetable_scope(NEW.branch_id,NEW.class_id,NEW.group_id) THEN RAISE EXCEPTION 'Timetable scope denied' USING ERRCODE='42501';END IF;
 IF TG_OP='INSERT' THEN
  IF NOT app.timetable_actor('write') AND NOT(NEW.plan_id IS NOT NULL AND app.timetable_actor('publish')) THEN RAISE EXCEPTION 'Timetable write denied' USING ERRCODE='42501';END IF;
 ELSE
  IF NEW.status='cancelled' AND OLD.status<>'cancelled' THEN
   IF NOT app.timetable_actor('cancel') AND NOT(NEW.superseded_by_plan_revision IS DISTINCT FROM OLD.superseded_by_plan_revision AND app.timetable_actor('write') AND app.timetable_actor('publish') AND EXISTS(SELECT 1 FROM timetable_plans p CROSS JOIN LATERAL jsonb_array_elements(p.slots) x WHERE p.organization_id=NEW.organization_id AND p.id=NEW.plan_id AND (x->>'id')::uuid=NEW.plan_slot_id AND NEW.plan_week_start+(((x->>'weekday')::int+1)%7) BETWEEN p.starts_on AND p.ends_on)) THEN RAISE EXCEPTION 'Timetable cancellation denied' USING ERRCODE='42501';END IF;
  ELSIF OLD.status='draft' AND NEW.status='scheduled' THEN
   IF NOT app.timetable_actor('publish') THEN RAISE EXCEPTION 'Timetable approval denied' USING ERRCODE='42501';END IF;
  ELSIF (NEW.title,NEW.teacher_id,NEW.starts_at,NEW.ends_at) IS DISTINCT FROM (OLD.title,OLD.teacher_id,OLD.starts_at,OLD.ends_at) THEN
   IF NOT app.timetable_actor('write') OR (OLD.status='scheduled' AND NOT app.timetable_actor('publish')) THEN RAISE EXCEPTION 'Timetable edit denied' USING ERRCODE='42501';END IF;
  END IF;
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('timetable:'||NEW.organization_id,0));
 NEW.title:=btrim(NEW.title);
 IF TG_OP='INSERT' THEN
  IF NEW.status<>'draft' THEN RAISE EXCEPTION 'احفظ مسودة الحصة قبل اعتمادها' USING ERRCODE='23514';END IF;
  NEW.revision:=1;NEW.previous_starts_at:=NULL;NEW.previous_ends_at:=NULL;
 ELSE
  IF (NEW.id,NEW.organization_id,NEW.created_at,NEW.created_by,NEW.branch_id,NEW.target_kind,NEW.class_id,NEW.group_id) IS DISTINCT FROM (OLD.id,OLD.organization_id,OLD.created_at,OLD.created_by,OLD.branch_id,OLD.target_kind,OLD.class_id,OLD.group_id) THEN RAISE EXCEPTION 'نطاق الحصة ثابت؛ أنشئ حصة جديدة للنطاق الآخر' USING ERRCODE='23514';END IF;
  IF (NEW.title,NEW.teacher_id,NEW.starts_at,NEW.ends_at,NEW.status) IS NOT DISTINCT FROM (OLD.title,OLD.teacher_id,OLD.starts_at,OLD.ends_at,OLD.status) THEN RETURN NULL;END IF;
  IF OLD.status='cancelled' OR (OLD.status='scheduled' AND (OLD.starts_at<=now() OR NEW.status NOT IN('scheduled','cancelled'))) OR (OLD.status='draft' AND NEW.status NOT IN('draft','scheduled')) THEN RAISE EXCEPTION 'الحصة لم تعد قابلة لهذا التعديل' USING ERRCODE='23514';END IF;
  IF NEW.status='cancelled' AND (NEW.title,NEW.teacher_id,NEW.starts_at,NEW.ends_at) IS DISTINCT FROM (OLD.title,OLD.teacher_id,OLD.starts_at,OLD.ends_at) THEN RAISE EXCEPTION 'الإلغاء يحفظ الموعد والمحتوى المعتمدين' USING ERRCODE='23514';END IF;
  IF OLD.status='draft' AND NEW.status='scheduled' AND (NEW.title,NEW.teacher_id,NEW.starts_at,NEW.ends_at) IS DISTINCT FROM (OLD.title,OLD.teacher_id,OLD.starts_at,OLD.ends_at) THEN RAISE EXCEPTION 'اعتمد النسخة المحفوظة بعد مراجعتها' USING ERRCODE='23514';END IF;
  NEW.revision:=OLD.revision+1;NEW.previous_starts_at:=OLD.previous_starts_at;NEW.previous_ends_at:=OLD.previous_ends_at;
  IF OLD.status='scheduled' AND (NEW.starts_at,NEW.ends_at) IS DISTINCT FROM (OLD.starts_at,OLD.ends_at) THEN NEW.previous_starts_at:=OLD.starts_at;NEW.previous_ends_at:=OLD.ends_at;END IF;
 END IF;
 IF NEW.status='cancelled' THEN RETURN NEW;END IF;
 IF NEW.ends_at<=NEW.starts_at OR NEW.ends_at>NEW.starts_at+interval '24 hours' THEN RAISE EXCEPTION 'نهاية الحصة يجب أن تلي البداية خلال 24 ساعة' USING ERRCODE='23514';END IF;
 IF NEW.status='scheduled' AND NEW.starts_at<=now() THEN RAISE EXCEPTION 'اختر موعد حصة قادمًا' USING ERRCODE='23514';END IF;
 PERFORM 1 FROM branches WHERE organization_id=NEW.organization_id AND id=NEW.branch_id AND status='active' AND deleted_at IS NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'اختر فرعًا نشطًا' USING ERRCODE='23514';END IF;
 IF NEW.target_kind='class' THEN
  PERFORM 1 FROM classes WHERE organization_id=NEW.organization_id AND id=NEW.class_id AND branch_id=NEW.branch_id AND status='active' AND deleted_at IS NULL FOR SHARE;
 ELSE
  PERFORM 1 FROM service_groups g JOIN education_services s ON s.organization_id=g.organization_id AND s.id=g.service_id WHERE g.organization_id=NEW.organization_id AND g.id=NEW.group_id AND g.branch_id=NEW.branch_id AND g.status='active' AND s.status='active' FOR SHARE OF g,s;
 END IF;
 IF NOT FOUND THEN RAISE EXCEPTION 'اختر فصلًا أو مجموعة نشطة في الفرع' USING ERRCODE='23514';END IF;
 SELECT timezone INTO tz FROM organizations WHERE id=NEW.organization_id;
 first_day:=(NEW.starts_at AT TIME ZONE tz)::date;last_day:=((NEW.ends_at-interval '1 microsecond') AT TIME ZONE tz)::date;
 IF NOT app.timetable_teacher_eligible(NEW.teacher_id,NEW.branch_id,NEW.class_id,NEW.group_id,first_day,last_day) THEN RAISE EXCEPTION 'المدرس غير مكلّف بهذا الفصل أو المجموعة طوال موعد الحصة' USING ERRCODE='23514';END IF;
 IF NEW.status='scheduled' AND EXISTS(SELECT 1 FROM timetable_sessions s WHERE s.organization_id=NEW.organization_id AND s.id<>NEW.id AND s.status='scheduled' AND s.starts_at<NEW.ends_at AND s.ends_at>NEW.starts_at AND (s.teacher_id=NEW.teacher_id OR (s.class_id IS NOT NULL AND s.class_id=NEW.class_id) OR (s.group_id IS NOT NULL AND s.group_id=NEW.group_id))) THEN RAISE EXCEPTION 'يوجد تعارض في موعد المدرس أو الفصل أو المجموعة' USING ERRCODE='23514';END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION app.guard_timetable_plan() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE slot jsonb;
BEGIN
 IF NEW.organization_id IS DISTINCT FROM app.org_id() OR NOT app.timetable_scope(NEW.branch_id,NEW.class_id,NEW.group_id) THEN RAISE EXCEPTION 'Timetable scope denied' USING ERRCODE='42501';END IF;
 IF TG_OP='INSERT' THEN
  IF NOT app.timetable_actor('write') THEN RAISE EXCEPTION 'Timetable write denied' USING ERRCODE='42501';END IF;
 ELSE
  IF NEW.status='active' THEN
   IF NOT app.timetable_actor('publish') OR ((OLD.title,OLD.starts_on,OLD.ends_on,OLD.slots) IS DISTINCT FROM (NEW.title,NEW.starts_on,NEW.ends_on,NEW.slots) AND NOT app.timetable_actor('write')) THEN RAISE EXCEPTION 'Timetable approval denied' USING ERRCODE='42501';END IF;
  ELSIF NOT app.timetable_actor('write') THEN RAISE EXCEPTION 'Timetable write denied' USING ERRCODE='42501';END IF;
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('timetable:'||NEW.organization_id,0));NEW.title:=btrim(NEW.title);
 IF TG_OP='INSERT' THEN
  IF NEW.status<>'draft' THEN RAISE EXCEPTION 'احفظ النموذج كمسودة أولًا' USING ERRCODE='23514';END IF;
  SELECT timezone INTO NEW.timezone FROM organizations WHERE id=NEW.organization_id;NEW.revision:=1;NEW.last_change_kind:='template';NEW.last_changed_week:=NULL;NEW.last_preview_hash:=NULL;NEW.last_proposal_hash:=NULL;
 ELSE
  IF (NEW.id,NEW.organization_id,NEW.branch_id,NEW.target_kind,NEW.class_id,NEW.group_id,NEW.timezone,NEW.created_at,NEW.created_by) IS DISTINCT FROM (OLD.id,OLD.organization_id,OLD.branch_id,OLD.target_kind,OLD.class_id,OLD.group_id,OLD.timezone,OLD.created_at,OLD.created_by) THEN RAISE EXCEPTION 'نطاق النموذج وتوقيته ثابتان' USING ERRCODE='23514';END IF;
  IF OLD.status='active' AND NEW.status<>'active' THEN RAISE EXCEPTION 'النموذج المعتمد لا يعود لمسودة' USING ERRCODE='23514';END IF;
  IF (NEW.title,NEW.starts_on,NEW.ends_on,NEW.slots,NEW.status) IS NOT DISTINCT FROM (OLD.title,OLD.starts_on,OLD.ends_on,OLD.slots,OLD.status) THEN
   IF NEW.last_preview_hash IS NOT DISTINCT FROM OLD.last_preview_hash THEN RETURN NULL;END IF;
   IF NEW.status<>'active' OR NEW.last_changed_week IS NULL OR NOT EXISTS(SELECT 1 FROM timetable_plan_weeks WHERE organization_id=NEW.organization_id AND plan_id=NEW.id AND week_start=NEW.last_changed_week AND revision=OLD.revision+1 AND transaction_id=txid_current()) THEN RAISE EXCEPTION 'اعتمد تعديل الأسبوع بعد مراجعته' USING ERRCODE='23514';END IF;
   NEW.last_change_kind:='week';
  ELSE NEW.last_change_kind:='template';NEW.last_changed_week:=NULL;END IF;
  IF NEW.status='active' AND (NEW.last_preview_hash IS NULL OR NEW.last_proposal_hash IS NULL OR NEW.last_preview_hash IS NOT DISTINCT FROM OLD.last_preview_hash) THEN RAISE EXCEPTION 'معاينة معتمدة مطلوبة' USING ERRCODE='23514';END IF;
  NEW.revision:=OLD.revision+1;
 END IF;
 IF NEW.last_change_kind='week' THEN RETURN NEW;END IF;
 IF jsonb_typeof(NEW.slots)<>'array' OR jsonb_array_length(NEW.slots) NOT BETWEEN 1 AND 70 OR NEW.ends_on<NEW.starts_on OR NEW.ends_on-NEW.starts_on>365 THEN RAISE EXCEPTION 'اختر حصصًا وفترة صحيحة حتى سنة واحدة' USING ERRCODE='23514';END IF;
 IF (SELECT count(DISTINCT x->>'id') FROM jsonb_array_elements(NEW.slots) x)<>jsonb_array_length(NEW.slots) THEN RAISE EXCEPTION 'معرّف الحصة مكرر' USING ERRCODE='23514';END IF;
 FOR slot IN SELECT * FROM jsonb_array_elements(NEW.slots) LOOP
  IF jsonb_typeof(slot)<>'object' OR (SELECT count(*) FROM jsonb_object_keys(slot))<>6 OR NOT(slot ?& ARRAY['id','weekday','title','teacherId','startTime','endTime']) OR jsonb_typeof(slot->'weekday')<>'number' OR (slot->>'weekday')!~'^[0-6]$' OR length(btrim(slot->>'title')) NOT BETWEEN 1 AND 200 OR (slot->>'startTime')!~'^(0[0-9]|1[0-9]|2[0-3]):[0-5][0-9]$' OR (slot->>'endTime')!~'^(0[0-9]|1[0-9]|2[0-3]):[0-5][0-9]$' OR (slot->>'endTime')<=(slot->>'startTime') THEN RAISE EXCEPTION 'بيانات الحصة الأسبوعية غير صحيحة' USING ERRCODE='23514';END IF;
  PERFORM (slot->>'id')::uuid;
  IF NOT EXISTS(SELECT 1 FROM users WHERE organization_id=NEW.organization_id AND id=(slot->>'teacherId')::uuid AND role='teacher' AND status='active' AND deleted_at IS NULL) THEN RAISE EXCEPTION 'اختر مدرسًا نشطًا' USING ERRCODE='23514';END IF;
 END LOOP;
 IF NOT EXISTS(SELECT 1 FROM branches WHERE organization_id=NEW.organization_id AND id=NEW.branch_id AND status='active' AND deleted_at IS NULL) THEN RAISE EXCEPTION 'اختر فرعًا نشطًا' USING ERRCODE='23514';END IF;
 IF NEW.target_kind='class' THEN
  IF NOT EXISTS(SELECT 1 FROM classes WHERE organization_id=NEW.organization_id AND id=NEW.class_id AND branch_id=NEW.branch_id AND status='active' AND deleted_at IS NULL) THEN RAISE EXCEPTION 'اختر فصلًا نشطًا في الفرع' USING ERRCODE='23514';END IF;
 ELSE
  IF NOT EXISTS(SELECT 1 FROM service_groups g JOIN education_services es ON es.organization_id=g.organization_id AND es.id=g.service_id WHERE g.organization_id=NEW.organization_id AND g.id=NEW.group_id AND g.branch_id=NEW.branch_id AND g.status='active' AND es.status='active') THEN RAISE EXCEPTION 'اختر مجموعة نشطة في الفرع' USING ERRCODE='23514';END IF;
 END IF;RETURN NEW;
EXCEPTION WHEN invalid_text_representation THEN RAISE EXCEPTION 'معرّف غير صحيح في النموذج' USING ERRCODE='23514';
END $$;
CREATE OR REPLACE FUNCTION app.guard_timetable_plan_week() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.organization_id IS DISTINCT FROM app.org_id() OR NOT app.timetable_actor('write') OR NOT app.timetable_actor('publish') OR NOT EXISTS(SELECT 1 FROM timetable_plans p WHERE p.organization_id=app.org_id() AND p.id=NEW.plan_id AND app.timetable_scope(p.branch_id,p.class_id,p.group_id)) THEN RAISE EXCEPTION 'Timetable approval denied' USING ERRCODE='42501';END IF;
 IF NOT EXISTS(SELECT 1 FROM timetable_plans WHERE organization_id=NEW.organization_id AND id=NEW.plan_id AND status='active' AND revision+1=NEW.revision) THEN RAISE EXCEPTION 'نسخة الجدول الأسبوعي تغيرت' USING ERRCODE='23514';END IF;
 NEW.transaction_id:=txid_current();RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION app.expand_timetable_plan(org uuid,first_day date,last_day date,tz text,definition jsonb) RETURNS TABLE(slot_id uuid,week_start date,local_date date,teacher_id uuid,title text,starts_at timestamptz,ends_at timestamptz,clock_valid boolean)
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF org IS DISTINCT FROM app.org_id() OR NOT app.timetable_actor('read') THEN RAISE EXCEPTION 'Timetable access denied' USING ERRCODE='42501';END IF;
 IF first_day IS NULL OR last_day IS NULL OR last_day<first_day OR last_day-first_day>365 OR jsonb_typeof(definition)<>'array' OR jsonb_array_length(definition) NOT BETWEEN 1 AND 70 THEN RAISE EXCEPTION 'فترة أو نموذج غير صحيح' USING ERRCODE='23514';END IF;
 RETURN QUERY WITH dates AS(SELECT d::date AS day FROM generate_series(first_day::timestamp,last_day::timestamp,interval '1 day') d),rows AS(
  SELECT (s->>'id')::uuid AS sid,day-((extract(dow FROM day)::int+1)%7) AS wk,day,(s->>'teacherId')::uuid AS uid,s->>'title' AS name,(day+(s->>'startTime')::time) AS wall_start,(day+(s->>'endTime')::time) AS wall_end FROM dates CROSS JOIN jsonb_array_elements(definition) s WHERE extract(dow FROM day)::int=(s->>'weekday')::int),instants AS(
  SELECT *,wall_start AT TIME ZONE tz AS begin_at,wall_end AT TIME ZONE tz AS finish_at FROM rows)
 SELECT sid,wk,day,uid,name,begin_at,finish_at,
  (begin_at AT TIME ZONE tz=wall_start AND finish_at AT TIME ZONE tz=wall_end AND finish_at>begin_at AND NOT EXISTS(SELECT 1 FROM unnest(ARRAY[interval '30 minutes',interval '1 hour',interval '2 hours']) delta WHERE (begin_at+delta) AT TIME ZONE tz=wall_start OR (begin_at-delta) AT TIME ZONE tz=wall_start OR (finish_at+delta) AT TIME ZONE tz=wall_end OR (finish_at-delta) AT TIME ZONE tz=wall_end))
 FROM instants ORDER BY begin_at,sid;
END $$;
CREATE OR REPLACE FUNCTION app.timetable_teacher_eligible(uid uuid,br uuid,cls uuid,grp uuid,first_day date,last_day date) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v staff_nursery_assignment_versions%ROWTYPE;sv staff_service_assignment_versions%ROWTYPE;
BEGIN
 IF NOT app.timetable_scope(br,cls,grp) THEN RAISE EXCEPTION 'Timetable teacher scope denied' USING ERRCODE='42501';END IF;
 IF NOT EXISTS(SELECT 1 FROM users WHERE organization_id=app.org_id() AND id=uid AND role='teacher' AND status='active' AND deleted_at IS NULL) THEN RETURN false;END IF;
 IF cls IS NOT NULL THEN
  SELECT * INTO v FROM staff_nursery_assignment_versions WHERE organization_id=app.org_id() AND user_id=uid ORDER BY revision DESC LIMIT 1;
  IF FOUND THEN
   RETURN v.role='teacher' AND v.custom_role_id IS NULL AND v.scope_mode='classes' AND EXISTS(SELECT 1 FROM staff_nursery_assignment_entries WHERE organization_id=app.org_id() AND user_id=uid AND revision=v.revision AND branch_id=br AND class_id=cls AND valid_from<=least(first_day,app.organization_today()) AND (valid_until IS NULL OR valid_until>=greatest(last_day,app.organization_today())));
  END IF;
  RETURN EXISTS(SELECT 1 FROM user_branches b JOIN class_teachers c ON c.organization_id=b.organization_id AND c.user_id=b.user_id WHERE b.organization_id=app.org_id() AND b.user_id=uid AND b.branch_id=br AND c.class_id=cls);
 END IF;
 IF grp IS NULL OR NOT EXISTS(SELECT 1 FROM user_permission_overrides WHERE organization_id=app.org_id() AND user_id=uid AND permission='services' AND granted) OR NOT EXISTS(SELECT 1 FROM user_permission_overrides WHERE organization_id=app.org_id() AND user_id=uid AND permission='services.read' AND granted) THEN RETURN false;END IF;
 SELECT * INTO sv FROM staff_service_assignment_versions WHERE organization_id=app.org_id() AND user_id=uid ORDER BY revision DESC LIMIT 1;
 RETURN FOUND AND sv.role='teacher' AND sv.custom_role_id IS NULL AND sv.scope_mode='classes' AND EXISTS(SELECT 1 FROM staff_service_assignment_entries WHERE organization_id=app.org_id() AND user_id=uid AND revision=sv.revision AND branch_id=br AND group_id=grp AND valid_from<=least(first_day,app.organization_today()) AND (valid_until IS NULL OR valid_until>=greatest(last_day,app.organization_today())));
END $$;
CREATE OR REPLACE FUNCTION app.notification_timetable_access(uid uuid,s timetable_sessions) RETURNS boolean LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE a announcements%ROWTYPE;day date;
BEGIN
 IF s.superseded_by_plan_revision IS NOT NULL THEN RETURN false;END IF;
 IF s.organization_id IS DISTINCT FROM app.org_id() OR s.status NOT IN('scheduled','cancelled') THEN RETURN false;END IF;
 a.organization_id:=s.organization_id;a.branch_id:=s.branch_id;a.target_kind:=s.target_kind;a.class_id:=s.class_id;a.group_id:=s.group_id;a.audience:='both';a.status:='published';
 IF uid=app.user_id() AND app.role()<>'parent' THEN RETURN app.timetable_scope(s.branch_id,s.class_id,s.group_id);END IF;
 IF NOT app.notification_announcement_access(uid,a) THEN RETURN false;END IF;
 IF EXISTS(SELECT 1 FROM users WHERE organization_id=s.organization_id AND id=uid AND role='parent') THEN
  SELECT (s.starts_at AT TIME ZONE timezone)::date INTO day FROM organizations WHERE id=s.organization_id;
  IF s.target_kind='group' THEN
   RETURN EXISTS(SELECT 1 FROM service_enrollments en LEFT JOIN service_group_assignments ass ON ass.organization_id=en.organization_id AND ass.enrollment_id=en.id WHERE en.organization_id=s.organization_id AND coalesce(ass.group_id,en.group_id)=s.group_id AND en.starts_on<=day AND (en.ends_on IS NULL OR en.ends_on>=day) AND app.notification_registration_access(uid,en));
  ELSE
   RETURN EXISTS(SELECT 1 FROM students child JOIN student_guardians sg ON sg.organization_id=child.organization_id AND sg.student_id=child.id JOIN guardians g ON g.organization_id=sg.organization_id AND g.id=sg.guardian_id
    LEFT JOIN LATERAL(SELECT * FROM guardian_nursery_rights_versions r WHERE r.organization_id=child.organization_id AND r.student_id=child.id AND r.guardian_id=g.id ORDER BY revision DESC LIMIT 1) r ON true
    WHERE child.organization_id=s.organization_id AND child.class_id=s.class_id AND child.status='active' AND child.deleted_at IS NULL AND g.user_id=uid AND g.deleted_at IS NULL AND sg.active AND sg.started_at<=now() AND sg.ended_at IS NULL AND (r.revision IS NULL OR (r.education AND r.valid_from<=least(day,app.organization_today()) AND (r.valid_until IS NULL OR r.valid_until>=greatest(day,app.organization_today())))));
  END IF;
 END IF;
 RETURN true;
END $$;

CREATE POLICY timetable_owner_read ON timetable_session_history FOR SELECT TO app_owner USING(organization_id=app.org_id());
-- Recipient checks are independent of the worker's identity and never change its context.
CREATE FUNCTION app.timetable_recipient_scope(uid uuid,bid uuid,cid uuid,gid uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE u users%ROWTYPE;r organization_roles%ROWTYPE;v staff_nursery_assignment_versions%ROWTYPE;sv staff_service_assignment_versions%ROWTYPE;mode text;sid uuid;k text;
BEGIN
 SELECT * INTO u FROM users WHERE organization_id=app.org_id() AND id=uid AND status='active' AND deleted_at IS NULL;
 IF NOT FOUND OR u.role='parent' THEN RETURN false;END IF;
 IF NOT EXISTS(SELECT 1 FROM branches WHERE organization_id=app.org_id() AND id=bid AND status='active' AND deleted_at IS NULL) THEN RETURN false;END IF;
 IF u.role='super_admin' THEN RETURN true;END IF;
 mode:=CASE WHEN u.role='teacher' THEN 'classes' WHEN u.role='custom_staff' THEN NULL ELSE 'branches' END;
 IF u.role='custom_staff' THEN
  SELECT * INTO r FROM organization_roles WHERE organization_id=app.org_id() AND id=u.custom_role_id AND status='active';
  IF NOT FOUND THEN RETURN false;END IF;mode:=r.scope_mode;
 END IF;
 FOREACH k IN ARRAY ARRAY['timetable','timetable.read'] LOOP
  IF EXISTS(SELECT 1 FROM user_permission_overrides WHERE organization_id=app.org_id() AND user_id=uid AND permission=k AND NOT granted) THEN RETURN false;END IF;
  IF u.role='custom_staff' THEN IF NOT(k=ANY(r.permissions)) THEN RETURN false;END IF;
  ELSIF u.role NOT IN('branch_manager','teacher') AND NOT EXISTS(SELECT 1 FROM user_permission_overrides WHERE organization_id=app.org_id() AND user_id=uid AND permission=k AND granted) THEN RETURN false;END IF;
 END LOOP;
 IF cid IS NOT NULL THEN
  IF NOT EXISTS(SELECT 1 FROM classes WHERE organization_id=app.org_id() AND id=cid AND branch_id=bid AND status='active' AND deleted_at IS NULL) THEN RETURN false;END IF;
  SELECT * INTO v FROM staff_nursery_assignment_versions WHERE organization_id=app.org_id() AND user_id=uid ORDER BY revision DESC LIMIT 1;
  IF FOUND THEN RETURN (v.role,v.custom_role_id,v.scope_mode) IS NOT DISTINCT FROM (u.role,u.custom_role_id,mode) AND EXISTS(SELECT 1 FROM staff_nursery_assignment_entries e WHERE e.organization_id=app.org_id() AND e.user_id=uid AND e.revision=v.revision AND e.branch_id=bid AND (e.class_id=cid OR (mode='branches' AND e.class_id IS NULL)) AND e.valid_from<=app.organization_today() AND (e.valid_until IS NULL OR e.valid_until>=app.organization_today()));END IF;
  RETURN EXISTS(SELECT 1 FROM user_branches WHERE organization_id=app.org_id() AND user_id=uid AND branch_id=bid) AND (mode='branches' OR EXISTS(SELECT 1 FROM class_teachers WHERE organization_id=app.org_id() AND user_id=uid AND class_id=cid) OR EXISTS(SELECT 1 FROM user_class_scopes WHERE organization_id=app.org_id() AND user_id=uid AND class_id=cid));
 END IF;
 SELECT g.service_id INTO sid FROM service_groups g JOIN education_services s ON s.organization_id=g.organization_id AND s.id=g.service_id WHERE g.organization_id=app.org_id() AND g.id=gid AND g.branch_id=bid AND g.status='active' AND s.status='active';
 IF NOT FOUND THEN RETURN false;END IF;
 SELECT * INTO sv FROM staff_service_assignment_versions WHERE organization_id=app.org_id() AND user_id=uid ORDER BY revision DESC LIMIT 1;
 RETURN FOUND AND (sv.role,sv.custom_role_id,sv.scope_mode) IS NOT DISTINCT FROM (u.role,u.custom_role_id,mode) AND EXISTS(SELECT 1 FROM staff_service_assignment_entries e WHERE e.organization_id=app.org_id() AND e.user_id=uid AND e.revision=sv.revision AND e.service_id=sid AND e.branch_id=bid AND (e.group_id=gid OR (mode='branches' AND e.group_id IS NULL)) AND e.valid_from<=app.organization_today() AND (e.valid_until IS NULL OR e.valid_until>=app.organization_today()));
END $$;
CREATE FUNCTION app.timetable_notification_recipient(uid uuid,s timetable_sessions) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE role text;
BEGIN
 IF s.organization_id IS DISTINCT FROM app.org_id() OR s.status NOT IN('scheduled','cancelled') THEN RETURN false;END IF;
 SELECT u.role INTO role FROM users u WHERE u.organization_id=app.org_id() AND u.id=uid AND u.status='active' AND u.deleted_at IS NULL;
 IF role='parent' THEN RETURN app.notification_timetable_access(uid,s);END IF;
 IF NOT app.timetable_recipient_scope(uid,s.branch_id,s.class_id,s.group_id) THEN RETURN false;END IF;
 IF role<>'teacher' THEN RETURN true;END IF;
 RETURN s.teacher_id=uid OR EXISTS(SELECT 1 FROM timetable_session_history h WHERE h.organization_id=s.organization_id AND h.session_id=s.id AND h.revision=s.revision AND h.before_state->>'teacher_id'=uid::text AND h.after_state->>'teacher_id'<>uid::text);
END $$;
CREATE FUNCTION app.timetable_assignment_status(uid uuid,sid uuid) RETURNS text
LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT CASE WHEN s.status='cancelled' THEN NULL WHEN s.teacher_id<>uid THEN 'removed' WHEN h.before_state->>'teacher_id' IS DISTINCT FROM uid::text OR h.before_state->>'status'='draft' THEN 'assigned' ELSE NULL END
 FROM timetable_sessions s JOIN users u ON u.organization_id=s.organization_id AND u.id=uid AND u.role='teacher'
 LEFT JOIN timetable_session_history h ON h.organization_id=s.organization_id AND h.session_id=s.id AND h.revision=s.revision
 WHERE s.organization_id=app.org_id() AND s.id=sid AND app.timetable_notification_recipient(uid,s)
$$;
REVOKE ALL ON FUNCTION app.timetable_recipient_scope(uuid,uuid,uuid,uuid),app.timetable_notification_recipient(uuid,timetable_sessions),app.timetable_assignment_status(uuid,uuid) FROM PUBLIC,app_user,app_readonly;
CREATE OR REPLACE FUNCTION app.notification_weekly_row_access(uid uuid,s timetable_sessions) RETURNS boolean LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN s.superseded_by_plan_revision:=NULL;RETURN app.timetable_notification_recipient(uid,s);END $$;
CREATE OR REPLACE FUNCTION app.notification_allowed(uid uuid,e notification_events,sid uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE u users%ROWTYPE; p notification_preferences%ROWTYPE; l lms_lessons%ROWTYPE; head notification_events%ROWTYPE; fingerprint text;
BEGIN
 SELECT * INTO u FROM users WHERE organization_id=app.org_id() AND id=uid AND status='active' AND deleted_at IS NULL;
 IF NOT FOUND OR e.organization_id IS DISTINCT FROM app.org_id() OR e.superseded_at IS NOT NULL THEN RETURN false; END IF;
 IF e.kind='homework_reminder' AND NOT EXISTS(SELECT 1 FROM organization_notification_settings WHERE organization_id=e.organization_id AND homework_reminders) THEN RETURN false; END IF;
 IF e.kind='invoice_reminder' AND NOT EXISTS(SELECT 1 FROM organization_notification_settings WHERE organization_id=e.organization_id AND billing_reminders) THEN RETURN false; END IF;
 SELECT * INTO p FROM notification_preferences WHERE organization_id=app.org_id() AND user_id=uid;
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
CREATE OR REPLACE FUNCTION app.notification_inbox(action text DEFAULT 'list',nid uuid DEFAULT NULL,filter_kind text DEFAULT NULL,only_unread boolean DEFAULT false,after_id uuid DEFAULT NULL,page_size integer DEFAULT 20) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE result jsonb; unread integer;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM users WHERE organization_id=app.org_id() AND id=app.user_id() AND role=app.role() AND status='active' AND deleted_at IS NULL) THEN RAISE EXCEPTION 'account unavailable' USING ERRCODE='42501'; END IF;
 IF action='status' THEN
  IF app.role()<>'super_admin' THEN RAISE EXCEPTION 'administrator required' USING ERRCODE='42501'; END IF;
  RETURN (SELECT jsonb_build_object('pendingEvents',count(*) FILTER(WHERE dispatched_at IS NULL),'oldestPendingAt',min(created_at) FILTER(WHERE dispatched_at IS NULL),'lastDispatchedAt',max(dispatched_at)) FROM notification_events WHERE organization_id=app.org_id());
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
 IF action NOT IN('list','read','read_all') OR page_size NOT BETWEEN 1 AND 100 OR (filter_kind IS NOT NULL AND filter_kind NOT IN('site','homework','billing','meetings','registrations','announcements','timetable')) THEN RAISE EXCEPTION 'invalid inbox request' USING ERRCODE='23514'; END IF;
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
   'title',CASE WHEN e.kind IN('session_plan_published','session_plan_changed','session_week_changed') THEN (SELECT title FROM timetable_plans WHERE organization_id=e.organization_id AND id=e.entity_id) WHEN e.kind LIKE 'session_%' THEN (SELECT title FROM timetable_sessions WHERE organization_id=e.organization_id AND id=e.entity_id) WHEN e.kind='announcement_published' THEN (SELECT title FROM announcements WHERE organization_id=e.organization_id AND id=e.entity_id) WHEN e.kind='site_request' THEN (SELECT CASE WHEN kind='visit' THEN 'طلب زيارة جديد' ELSE 'طلب تواصل جديد' END FROM site_enquiries WHERE id=e.entity_id AND organization_id=e.organization_id)
    WHEN e.kind LIKE 'homework_%' THEN (SELECT title FROM lms_lessons WHERE id=e.entity_id AND organization_id=e.organization_id) WHEN e.kind LIKE 'registration_%' THEN (SELECT s.name FROM service_enrollments en JOIN education_services s ON s.organization_id=en.organization_id AND s.id=en.service_id WHERE en.organization_id=e.organization_id AND en.id=e.entity_id) WHEN e.kind LIKE 'meeting_%' THEN (SELECT title FROM meetings WHERE id=e.entity_id AND organization_id=e.organization_id) WHEN e.kind='payment_received' THEN 'تم تسجيل دفعة سداد' WHEN e.kind='payment_reversed' THEN 'تم تصحيح دفعة سداد' ELSE 'استحقاق مالي' END,
   'dueAt',CASE WHEN e.kind LIKE 'session_%' THEN (SELECT starts_at::text FROM timetable_sessions WHERE organization_id=e.organization_id AND id=e.entity_id) WHEN e.kind LIKE 'meeting_%' THEN (SELECT starts_at::text FROM meetings WHERE id=e.entity_id AND organization_id=e.organization_id) WHEN e.kind LIKE 'homework_%' THEN (SELECT homework_due_at::text FROM lms_lessons WHERE id=e.entity_id AND organization_id=e.organization_id) WHEN e.kind LIKE 'invoice_%' THEN (SELECT due_on::text FROM invoices WHERE id=e.entity_id AND organization_id=e.organization_id) END,
   'outstandingMinor',CASE WHEN e.kind LIKE 'invoice_%' THEN (SELECT outstanding_minor::text FROM invoice_balances WHERE invoice_id=e.entity_id) END,
   'currency',CASE WHEN e.kind LIKE 'invoice_%' THEN (SELECT currency FROM invoices WHERE id=e.entity_id AND organization_id=e.organization_id) WHEN e.kind IN('payment_received','payment_reversed') THEN (SELECT currency FROM payments WHERE id=e.entity_id AND organization_id=e.organization_id) END,
   'branchName',CASE WHEN e.kind IN('session_plan_published','session_plan_changed','session_week_changed') THEN (SELECT b.name FROM timetable_plans p JOIN branches b ON b.organization_id=p.organization_id AND b.id=p.branch_id WHERE p.organization_id=e.organization_id AND p.id=e.entity_id) WHEN e.kind LIKE 'session_%' THEN (SELECT b.name FROM timetable_sessions s JOIN branches b ON b.organization_id=s.organization_id AND b.id=s.branch_id WHERE s.organization_id=e.organization_id AND s.id=e.entity_id) WHEN e.kind='announcement_published' THEN (SELECT b.name FROM announcements a JOIN branches b ON b.organization_id=a.organization_id AND b.id=a.branch_id WHERE a.organization_id=e.organization_id AND a.id=e.entity_id) WHEN e.kind LIKE 'registration_%' THEN (SELECT b.name FROM service_enrollments en JOIN branches b ON b.organization_id=en.organization_id AND b.id=en.branch_id WHERE en.organization_id=e.organization_id AND en.id=e.entity_id) WHEN e.kind LIKE 'meeting_%' THEN (SELECT b.name FROM meetings m JOIN branches b ON b.organization_id=m.organization_id AND b.id=m.branch_id WHERE m.organization_id=e.organization_id AND m.id=e.entity_id) END,
   'paidMinor',CASE WHEN e.kind IN('payment_received','payment_reversed') THEN (SELECT amount_minor::text FROM payments WHERE organization_id=e.organization_id AND id=e.entity_id) END,
   'reversedMinor',CASE WHEN e.kind IN('payment_received','payment_reversed') THEN (SELECT coalesce(-sum(amount_minor),0)::text FROM payments WHERE organization_id=e.organization_id AND reverses_payment_id=e.entity_id) END,
   'stage',CASE WHEN e.kind IN('payment_received','payment_reversed') THEN '' ELSE e.stage END) AS row
  FROM notification_inbox n JOIN notification_events e ON e.organization_id=n.organization_id AND e.id=n.event_id
  WHERE n.organization_id=app.org_id() AND n.user_id=app.user_id() AND (NOT only_unread OR n.read_at IS NULL)
   AND (action<>'list' OR nid IS NULL OR n.id=nid)
   AND (after_id IS NULL OR n.id<after_id) AND (filter_kind IS NULL OR (filter_kind='timetable' AND e.kind LIKE 'session_%') OR (filter_kind='announcements' AND e.kind='announcement_published') OR (filter_kind='registrations' AND e.kind LIKE 'registration_%') OR (filter_kind='meetings' AND e.kind LIKE 'meeting_%') OR (filter_kind='site' AND e.kind='site_request') OR (filter_kind='homework' AND e.kind LIKE 'homework_%') OR (filter_kind='billing' AND (e.kind LIKE 'invoice_%' OR e.kind IN('payment_received','payment_reversed'))))
   AND app.notification_allowed(n.user_id,e,n.student_id) ORDER BY n.id DESC LIMIT page_size
 ) rows;
 RETURN jsonb_build_object('items',result,'unreadCount',unread);
END $$;

CREATE FUNCTION app.timetable_busy(bid uuid,cid uuid,gid uuid,first_at timestamptz,last_at timestamptz,excluded uuid[],teachers uuid[]) RETURNS TABLE(id uuid,revision text,"teacherId" uuid,"classId" uuid,"groupId" uuid,"startsAt" timestamptz,"endsAt" timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT s.id,s.revision::text,s.teacher_id,s.class_id,s.group_id,s.starts_at,s.ends_at FROM timetable_sessions s WHERE s.organization_id=app.org_id() AND app.timetable_scope(bid,cid,gid) AND last_at>first_at AND last_at<=first_at+interval '367 days' AND cardinality(teachers)<=70 AND cardinality(excluded)<=5000 AND s.status='scheduled' AND s.superseded_by_plan_revision IS NULL AND s.starts_at<last_at AND s.ends_at>first_at AND NOT(s.id=ANY(excluded)) AND ((s.teacher_id=ANY(teachers) AND EXISTS(SELECT 1 FROM generate_series((first_at AT TIME ZONE 'UTC')::date::timestamp,(last_at AT TIME ZONE 'UTC')::date::timestamp,interval '1 day') d WHERE app.timetable_teacher_eligible(s.teacher_id,bid,cid,gid,d::date,d::date))) OR s.class_id=cid OR s.group_id=gid) ORDER BY s.id
$$;
CREATE POLICY timetable_teacher_owner_lock ON users FOR UPDATE TO app_owner USING(organization_id=app.org_id() AND role='teacher' AND app.timetable_actor('publish')) WITH CHECK(organization_id=app.org_id() AND role='teacher' AND app.timetable_actor('publish'));
CREATE FUNCTION app.timetable_lock_teachers(bid uuid,cid uuid,gid uuid,ids uuid[]) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NOT app.timetable_scope(bid,cid,gid,'publish') OR cardinality(ids)>70 THEN RAISE EXCEPTION 'Timetable access denied' USING ERRCODE='42501';END IF;
 PERFORM 1 FROM users WHERE organization_id=app.org_id() AND id=ANY(ids) AND role='teacher' AND status='active' AND deleted_at IS NULL ORDER BY id FOR SHARE;
END $$;
REVOKE ALL ON FUNCTION app.timetable_busy(uuid,uuid,uuid,timestamptz,timestamptz,uuid[],uuid[]),app.timetable_lock_teachers(uuid,uuid,uuid,uuid[]) FROM PUBLIC,app_readonly;
GRANT EXECUTE ON FUNCTION app.timetable_busy(uuid,uuid,uuid,timestamptz,timestamptz,uuid[],uuid[]),app.timetable_lock_teachers(uuid,uuid,uuid,uuid[]) TO app_user;

CREATE POLICY timetable_override_admin_boundary ON user_permission_overrides AS RESTRICTIVE FOR ALL USING(permission NOT LIKE 'timetable%' OR app.role()='super_admin' OR user_id=app.user_id()) WITH CHECK(permission NOT LIKE 'timetable%' OR app.role()='super_admin');
CREATE POLICY timetable_override_update_boundary ON user_permission_overrides AS RESTRICTIVE FOR UPDATE USING(permission NOT LIKE 'timetable%' OR app.role()='super_admin');
CREATE POLICY timetable_override_delete_boundary ON user_permission_overrides AS RESTRICTIVE FOR DELETE USING(permission NOT LIKE 'timetable%' OR app.role()='super_admin');
CREATE OR REPLACE FUNCTION app.manager_can_create_custom_role(role_id uuid) RETURNS boolean
LANGUAGE sql STABLE PARALLEL SAFE SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT app.role()='branch_manager' AND EXISTS(
   SELECT 1 FROM organization_roles r WHERE r.organization_id=app.org_id()
     AND r.id=role_id AND r.status='active'
     AND NOT EXISTS(SELECT 1 FROM unnest(r.permissions) key
       WHERE key LIKE 'timetable%' OR key='learners' OR key LIKE 'learners.%' OR NOT app.has_permission(key))
 )
$$;
REVOKE ALL ON FUNCTION app.timetable_actor(text) FROM PUBLIC,app_readonly;GRANT EXECUTE ON FUNCTION app.timetable_actor(text) TO app_user;
REVOKE ALL ON FUNCTION app.timetable_scope(uuid,uuid,uuid,text) FROM PUBLIC,app_readonly;GRANT EXECUTE ON FUNCTION app.timetable_scope(uuid,uuid,uuid,text) TO app_user;
REVOKE ALL ON FUNCTION app.timetable_labels(uuid,uuid,uuid,uuid) FROM PUBLIC,app_readonly;GRANT EXECUTE ON FUNCTION app.timetable_labels(uuid,uuid,uuid,uuid) TO app_user;
REVOKE ALL ON FUNCTION app.timetable_targets(uuid,text) FROM PUBLIC,app_readonly;GRANT EXECUTE ON FUNCTION app.timetable_targets(uuid,text) TO app_user;
REVOKE ALL ON FUNCTION app.timetable_teacher_choices(uuid,uuid,uuid,date,date,integer) FROM PUBLIC,app_readonly;GRANT EXECUTE ON FUNCTION app.timetable_teacher_choices(uuid,uuid,uuid,date,date,integer) TO app_user;
