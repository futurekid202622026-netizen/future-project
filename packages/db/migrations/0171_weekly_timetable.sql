-- Weekly timetable templates, reviewed whole-period generation and protected exceptions.
-- Recovery: verified complete0170 snapshot with matching code/later writes reconciled, or forward repair.
CREATE TABLE timetable_plans(
 id uuid PRIMARY KEY DEFAULT app.uuid_v7(),organization_id uuid NOT NULL REFERENCES organizations(id),branch_id uuid NOT NULL,target_kind text NOT NULL CHECK(target_kind IN('class','group')),class_id uuid,group_id uuid,
 title text NOT NULL,starts_on date NOT NULL,ends_on date NOT NULL,timezone text NOT NULL DEFAULT '',slots jsonb NOT NULL,
 status text NOT NULL DEFAULT 'draft' CHECK(status IN('draft','active')),revision bigint NOT NULL DEFAULT 1 CHECK(revision>0),last_change_kind text NOT NULL DEFAULT 'template' CHECK(last_change_kind IN('template','week')),last_changed_week date,
 last_preview_hash text,last_proposal_hash text,
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),created_by uuid,updated_by uuid,
 UNIQUE(organization_id,id),FOREIGN KEY(organization_id,branch_id) REFERENCES branches(organization_id,id),FOREIGN KEY(organization_id,class_id) REFERENCES classes(organization_id,id),FOREIGN KEY(organization_id,group_id) REFERENCES service_groups(organization_id,id),
 CHECK((target_kind='class' AND class_id IS NOT NULL AND group_id IS NULL) OR (target_kind='group' AND group_id IS NOT NULL AND class_id IS NULL)),CHECK(ends_on>=starts_on AND ends_on-starts_on<=365),CHECK(length(btrim(title)) BETWEEN 1 AND 200),CHECK(jsonb_typeof(slots)='array' AND jsonb_array_length(slots) BETWEEN 1 AND 70),
 CHECK(last_preview_hash IS NULL OR last_preview_hash ~ '^[a-f0-9]{64}$'),CHECK(last_proposal_hash IS NULL OR last_proposal_hash ~ '^[a-f0-9]{64}$')
);
SELECT app.attach_standard_triggers('timetable_plans');SELECT app.enable_rls('timetable_plans');
CREATE POLICY plan_admin ON timetable_plans FOR ALL TO app_user USING(app.role()='super_admin' AND EXISTS(SELECT 1 FROM users WHERE organization_id=app.org_id() AND id=app.user_id() AND role='super_admin' AND status='active' AND deleted_at IS NULL)) WITH CHECK(app.role()='super_admin' AND EXISTS(SELECT 1 FROM users WHERE organization_id=app.org_id() AND id=app.user_id() AND role='super_admin' AND status='active' AND deleted_at IS NULL));
CREATE POLICY notification_projection_owner ON timetable_plans FOR SELECT TO app_owner USING(organization_id=app.org_id());
GRANT SELECT,INSERT,UPDATE ON timetable_plans TO app_user;
CREATE TABLE timetable_plan_history(id uuid PRIMARY KEY DEFAULT app.uuid_v7(),organization_id uuid NOT NULL,plan_id uuid NOT NULL,revision bigint NOT NULL,before_state jsonb,after_state jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),created_by uuid,UNIQUE(organization_id,plan_id,revision),FOREIGN KEY(organization_id,plan_id) REFERENCES timetable_plans(organization_id,id));
SELECT app.enable_rls('timetable_plan_history');SELECT app.make_append_only('timetable_plan_history');
CREATE POLICY plan_history_admin ON timetable_plan_history FOR SELECT TO app_user USING(app.role()='super_admin' AND EXISTS(SELECT 1 FROM users WHERE organization_id=app.org_id() AND id=app.user_id() AND role='super_admin' AND status='active' AND deleted_at IS NULL));
CREATE POLICY plan_history_capture ON timetable_plan_history FOR INSERT TO app_owner WITH CHECK(organization_id=app.org_id());GRANT SELECT ON timetable_plan_history TO app_user;
CREATE TABLE timetable_plan_weeks(organization_id uuid NOT NULL,plan_id uuid NOT NULL,week_start date NOT NULL,revision bigint NOT NULL,changes jsonb NOT NULL,transaction_id bigint NOT NULL DEFAULT txid_current(),created_at timestamptz NOT NULL DEFAULT now(),created_by uuid,PRIMARY KEY(organization_id,plan_id,week_start,revision),FOREIGN KEY(organization_id,plan_id) REFERENCES timetable_plans(organization_id,id),CHECK(extract(dow FROM week_start)=6),CHECK(jsonb_typeof(changes)='array' AND jsonb_array_length(changes) BETWEEN 1 AND 100));
SELECT app.enable_rls('timetable_plan_weeks');SELECT app.make_append_only('timetable_plan_weeks');
CREATE POLICY plan_weeks_admin ON timetable_plan_weeks FOR ALL TO app_user USING(app.role()='super_admin' AND EXISTS(SELECT 1 FROM users WHERE organization_id=app.org_id() AND id=app.user_id() AND role='super_admin' AND status='active' AND deleted_at IS NULL)) WITH CHECK(app.role()='super_admin' AND EXISTS(SELECT 1 FROM users WHERE organization_id=app.org_id() AND id=app.user_id() AND role='super_admin' AND status='active' AND deleted_at IS NULL));
CREATE POLICY notification_projection_owner ON timetable_plan_weeks FOR SELECT TO app_owner USING(organization_id=app.org_id());GRANT SELECT,INSERT ON timetable_plan_weeks TO app_user;
ALTER TABLE timetable_sessions ADD COLUMN plan_id uuid,ADD COLUMN plan_slot_id uuid,ADD COLUMN plan_week_start date,ADD COLUMN plan_generation bigint,ADD COLUMN plan_exception boolean NOT NULL DEFAULT false,ADD COLUMN superseded_by_plan_revision bigint,
 ADD FOREIGN KEY(organization_id,plan_id) REFERENCES timetable_plans(organization_id,id),
 ADD CHECK((plan_id IS NULL AND plan_slot_id IS NULL AND plan_week_start IS NULL AND plan_generation IS NULL AND NOT plan_exception AND superseded_by_plan_revision IS NULL) OR (plan_id IS NOT NULL AND plan_slot_id IS NOT NULL AND plan_week_start IS NOT NULL AND extract(dow FROM plan_week_start)=6 AND plan_generation IS NOT NULL AND plan_generation>0));
CREATE UNIQUE INDEX timetable_plan_occurrence_current ON timetable_sessions(organization_id,plan_id,plan_slot_id,plan_week_start) WHERE plan_id IS NOT NULL AND superseded_by_plan_revision IS NULL;
CREATE INDEX timetable_plan_sessions_idx ON timetable_sessions(organization_id,plan_id,plan_week_start);
ALTER TABLE notification_events DROP CONSTRAINT notification_events_kind_check;
ALTER TABLE notification_events ADD CONSTRAINT notification_events_kind_check CHECK(kind IN('site_request','homework_published','homework_changed','homework_reminder','invoice_issued','invoice_reminder','payment_received','payment_reversed','meeting_created','meeting_changed','meeting_cancelled','registration_confirmed','registration_waiting','registration_assigned','announcement_published','session_scheduled','session_changed','session_cancelled','session_plan_published','session_plan_changed','session_week_changed'));

CREATE FUNCTION app.guard_timetable_plan_week() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF app.role() IS DISTINCT FROM 'super_admin' OR NOT EXISTS(SELECT 1 FROM users WHERE organization_id=app.org_id() AND id=app.user_id() AND role='super_admin' AND status='active' AND deleted_at IS NULL) OR NEW.organization_id IS DISTINCT FROM app.org_id() THEN RAISE EXCEPTION 'administrator required' USING ERRCODE='42501';END IF;
 IF NOT EXISTS(SELECT 1 FROM timetable_plans WHERE organization_id=NEW.organization_id AND id=NEW.plan_id AND status='active' AND revision+1=NEW.revision) THEN RAISE EXCEPTION 'نسخة الجدول الأسبوعي تغيرت' USING ERRCODE='23514';END IF;
 NEW.transaction_id:=txid_current();RETURN NEW;
END $$;
CREATE TRIGGER trg_plan_week_guard BEFORE INSERT ON timetable_plan_weeks FOR EACH ROW EXECUTE FUNCTION app.guard_timetable_plan_week();

CREATE FUNCTION app.guard_timetable_plan() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE slot jsonb;
BEGIN
 IF NEW.organization_id IS DISTINCT FROM app.org_id() OR app.role() IS DISTINCT FROM 'super_admin' OR NOT EXISTS(SELECT 1 FROM users WHERE organization_id=app.org_id() AND id=app.user_id() AND role='super_admin' AND status='active' AND deleted_at IS NULL) THEN RAISE EXCEPTION 'administrator required' USING ERRCODE='42501';END IF;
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
CREATE TRIGGER trg_plan_guard BEFORE INSERT OR UPDATE ON timetable_plans FOR EACH ROW EXECUTE FUNCTION app.guard_timetable_plan();

CREATE FUNCTION app.expand_timetable_plan(org uuid,first_day date,last_day date,tz text,definition jsonb) RETURNS TABLE(slot_id uuid,week_start date,local_date date,teacher_id uuid,title text,starts_at timestamptz,ends_at timestamptz,clock_valid boolean)
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF org IS DISTINCT FROM app.org_id() OR app.role() IS DISTINCT FROM 'super_admin' OR NOT EXISTS(SELECT 1 FROM users WHERE organization_id=app.org_id() AND id=app.user_id() AND role='super_admin' AND status='active' AND deleted_at IS NULL) THEN RAISE EXCEPTION 'administrator required' USING ERRCODE='42501';END IF;
 IF first_day IS NULL OR last_day IS NULL OR last_day<first_day OR last_day-first_day>365 OR jsonb_typeof(definition)<>'array' OR jsonb_array_length(definition) NOT BETWEEN 1 AND 70 THEN RAISE EXCEPTION 'فترة أو نموذج غير صحيح' USING ERRCODE='23514';END IF;
 RETURN QUERY WITH dates AS(SELECT d::date AS day FROM generate_series(first_day::timestamp,last_day::timestamp,interval '1 day') d),rows AS(
  SELECT (s->>'id')::uuid AS sid,day-((extract(dow FROM day)::int+1)%7) AS wk,day,(s->>'teacherId')::uuid AS uid,s->>'title' AS name,(day+(s->>'startTime')::time) AS wall_start,(day+(s->>'endTime')::time) AS wall_end FROM dates CROSS JOIN jsonb_array_elements(definition) s WHERE extract(dow FROM day)::int=(s->>'weekday')::int),instants AS(
  SELECT *,wall_start AT TIME ZONE tz AS begin_at,wall_end AT TIME ZONE tz AS finish_at FROM rows)
 SELECT sid,wk,day,uid,name,begin_at,finish_at,
  (begin_at AT TIME ZONE tz=wall_start AND finish_at AT TIME ZONE tz=wall_end AND finish_at>begin_at AND NOT EXISTS(SELECT 1 FROM unnest(ARRAY[interval '30 minutes',interval '1 hour',interval '2 hours']) delta WHERE (begin_at+delta) AT TIME ZONE tz=wall_start OR (begin_at-delta) AT TIME ZONE tz=wall_start OR (finish_at+delta) AT TIME ZONE tz=wall_end OR (finish_at-delta) AT TIME ZONE tz=wall_end))
 FROM instants ORDER BY begin_at,sid;
END $$;
REVOKE ALL ON FUNCTION app.expand_timetable_plan(uuid,date,date,text,jsonb) FROM PUBLIC,app_readonly;GRANT EXECUTE ON FUNCTION app.expand_timetable_plan(uuid,date,date,text,jsonb) TO app_user;

CREATE FUNCTION app.guard_timetable_plan_link() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE p timetable_plans%ROWTYPE;slot jsonb;day date;
BEGIN
 IF NEW.plan_id IS NULL THEN
  IF TG_OP='UPDATE' AND OLD.plan_id IS NOT NULL THEN RAISE EXCEPTION 'ارتباط الحصة بالنموذج ثابت' USING ERRCODE='23514';END IF;RETURN NEW;
 END IF;
 SELECT * INTO p FROM timetable_plans WHERE organization_id=NEW.organization_id AND id=NEW.plan_id AND status='active';
 IF NOT FOUND OR (p.branch_id,p.target_kind,p.class_id,p.group_id) IS DISTINCT FROM (NEW.branch_id,NEW.target_kind,NEW.class_id,NEW.group_id) THEN RAISE EXCEPTION 'الحصة خارج نطاق النموذج المعتمد' USING ERRCODE='23514';END IF;
 IF TG_OP='INSERT' THEN
  SELECT x INTO slot FROM jsonb_array_elements(p.slots) x WHERE (x->>'id')::uuid=NEW.plan_slot_id;
  IF slot IS NULL OR extract(dow FROM NEW.plan_week_start)<>6 OR NEW.plan_generation IS DISTINCT FROM p.revision OR NEW.plan_exception OR NEW.superseded_by_plan_revision IS NOT NULL THEN RAISE EXCEPTION 'هوية الحصة المتكررة غير صحيحة' USING ERRCODE='23514';END IF;
  day:=NEW.plan_week_start+(((slot->>'weekday')::int+1)%7);
  IF day<p.starts_on OR day>p.ends_on OR (NEW.title,NEW.teacher_id,NEW.starts_at,NEW.ends_at) IS DISTINCT FROM (slot->>'title',(slot->>'teacherId')::uuid,(day+(slot->>'startTime')::time) AT TIME ZONE p.timezone,(day+(slot->>'endTime')::time) AT TIME ZONE p.timezone) THEN RAISE EXCEPTION 'الحصة لا تطابق النموذج المراجع' USING ERRCODE='23514';END IF;
 ELSE
  IF (NEW.plan_id,NEW.plan_slot_id,NEW.plan_week_start,NEW.plan_generation) IS DISTINCT FROM (OLD.plan_id,OLD.plan_slot_id,OLD.plan_week_start,OLD.plan_generation) OR OLD.superseded_by_plan_revision IS NOT NULL THEN RAISE EXCEPTION 'هوية الحصة المتكررة ثابتة' USING ERRCODE='23514';END IF;
  IF NEW.superseded_by_plan_revision IS DISTINCT FROM OLD.superseded_by_plan_revision THEN
   IF OLD.plan_exception OR NEW.superseded_by_plan_revision IS DISTINCT FROM p.revision OR p.revision<=OLD.plan_generation OR NEW.status<>'cancelled' OR EXISTS(SELECT 1 FROM timetable_plan_weeks w WHERE w.organization_id=p.organization_id AND w.plan_id=p.id AND w.week_start=OLD.plan_week_start) THEN RAISE EXCEPTION 'لا تستبدل حصة أو أسبوعًا له تعديل خاص' USING ERRCODE='23514';END IF;
   NEW.plan_exception:=false;
  ELSIF (NEW.title,NEW.teacher_id,NEW.starts_at,NEW.ends_at,NEW.status) IS DISTINCT FROM (OLD.title,OLD.teacher_id,OLD.starts_at,OLD.ends_at,OLD.status) AND NOT(OLD.status='draft' AND NEW.status='scheduled') THEN NEW.plan_exception:=true;
  ELSE NEW.plan_exception:=OLD.plan_exception;END IF;
 END IF;RETURN NEW;
END $$;
CREATE TRIGGER trg_timetable_0_plan BEFORE INSERT OR UPDATE ON timetable_sessions FOR EACH ROW EXECUTE FUNCTION app.guard_timetable_plan_link();

-- Only the latest plan-change summary may resolve a just-superseded cancellation.
CREATE FUNCTION app.notification_weekly_row_access(uid uuid,s timetable_sessions) RETURNS boolean LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN s.superseded_by_plan_revision:=NULL;RETURN app.notification_timetable_access(uid,s);END $$;
CREATE FUNCTION app.notification_weekly_access(uid uuid,p timetable_plans,kind text,stage text) RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT p.organization_id=app.org_id() AND p.status='active' AND EXISTS(SELECT 1 FROM timetable_sessions s WHERE s.organization_id=p.organization_id AND s.plan_id=p.id AND s.starts_at>now() AND s.status IN('scheduled','cancelled') AND (s.superseded_by_plan_revision IS NULL OR (kind='session_plan_changed' AND s.superseded_by_plan_revision=p.revision)) AND (kind<>'session_week_changed' OR s.plan_week_start::text=stage) AND app.notification_weekly_row_access(uid,s))
$$;
REVOKE ALL ON FUNCTION app.guard_timetable_plan_week(),app.guard_timetable_plan(),app.guard_timetable_plan_link(),app.notification_weekly_row_access(uuid,timetable_sessions),app.notification_weekly_access(uuid,timetable_plans,text,text) FROM PUBLIC,app_user,app_readonly;


CREATE OR REPLACE FUNCTION app.notification_timetable_access(uid uuid,s timetable_sessions) RETURNS boolean LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE a announcements%ROWTYPE;day date;
BEGIN
 IF s.superseded_by_plan_revision IS NOT NULL THEN RETURN false;END IF;
 IF s.organization_id IS DISTINCT FROM app.org_id() OR s.status NOT IN('scheduled','cancelled') THEN RETURN false;END IF;
 a.organization_id:=s.organization_id;a.branch_id:=s.branch_id;a.target_kind:=s.target_kind;a.class_id:=s.class_id;a.group_id:=s.group_id;a.audience:='both';a.status:='published';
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

CREATE TRIGGER trg_capture_weekly_plan AFTER INSERT OR UPDATE ON timetable_plans FOR EACH ROW EXECUTE FUNCTION app.capture_notification_event();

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
  RETURN coalesce(p.timetable,true) AND EXISTS(SELECT 1 FROM timetable_sessions s WHERE s.organization_id=e.organization_id AND s.id=e.entity_id AND s.revision::text=e.source_version AND app.notification_timetable_access(uid,s));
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
  SELECT jsonb_build_object('notificationId',n.id,'planId',p.id,'title',p.title,'branchName',b.name,'targetName',coalesce(c.name,es.name||' — '||g.name),'timezone',p.timezone,'weekOf',min(s.plan_week_start)::text,'availableFrom',min((s.starts_at AT TIME ZONE p.timezone)::date)::text,'availableUntil',max((s.starts_at AT TIME ZONE p.timezone)::date)::text,'sessionCount',count(*) FILTER(WHERE s.superseded_by_plan_revision IS NULL AND s.status='scheduled')::int,'removedCount',count(*) FILTER(WHERE s.superseded_by_plan_revision IS NOT NULL OR s.status='cancelled')::int) INTO result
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
  SELECT app.timetable_projection(s)||jsonb_build_object('notificationId',n.id) INTO result FROM notification_inbox n JOIN notification_events e ON e.organization_id=n.organization_id AND e.id=n.event_id JOIN timetable_sessions s ON s.organization_id=e.organization_id AND s.id=e.entity_id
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
  SELECT jsonb_build_object('id',n.id,'kind',e.kind,'createdAt',n.created_at,'readAt',n.read_at,'entityId',e.entity_id,'studentId',n.student_id,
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
