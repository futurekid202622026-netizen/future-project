-- NOTIFY-01 phase6: dated class/service-group sessions with reviewed changes.
-- Recovery: verified complete0169 snapshot with matching code and reconciled later writes, or forward repair.
CREATE TABLE timetable_sessions(
 id uuid PRIMARY KEY DEFAULT app.uuid_v7(),organization_id uuid NOT NULL REFERENCES organizations(id),
 branch_id uuid NOT NULL,target_kind text NOT NULL CHECK(target_kind IN('class','group')),class_id uuid,group_id uuid,
 teacher_id uuid NOT NULL,title text NOT NULL CHECK(length(btrim(title)) BETWEEN 1 AND 200),
 starts_at timestamptz NOT NULL,ends_at timestamptz NOT NULL,status text NOT NULL DEFAULT 'draft' CHECK(status IN('draft','scheduled','cancelled')),
 revision bigint NOT NULL DEFAULT 1 CHECK(revision>0),previous_starts_at timestamptz,previous_ends_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),created_by uuid,updated_by uuid,
 UNIQUE(organization_id,id),FOREIGN KEY(organization_id,branch_id) REFERENCES branches(organization_id,id),
 FOREIGN KEY(organization_id,class_id) REFERENCES classes(organization_id,id),FOREIGN KEY(organization_id,group_id) REFERENCES service_groups(organization_id,id),
 FOREIGN KEY(organization_id,teacher_id) REFERENCES users(organization_id,id),
 CHECK((target_kind='class' AND class_id IS NOT NULL AND group_id IS NULL) OR (target_kind='group' AND group_id IS NOT NULL AND class_id IS NULL)),
 CHECK(ends_at>starts_at AND ends_at<=starts_at+interval '24 hours')
);
CREATE INDEX timetable_sessions_week_idx ON timetable_sessions(organization_id,starts_at,id);
CREATE INDEX timetable_sessions_teacher_idx ON timetable_sessions(organization_id,teacher_id,starts_at) WHERE status='scheduled';
SELECT app.attach_standard_triggers('timetable_sessions');SELECT app.enable_rls('timetable_sessions');
CREATE POLICY timetable_admin ON timetable_sessions FOR ALL TO app_user
 USING(app.role()='super_admin' AND EXISTS(SELECT 1 FROM users WHERE organization_id=app.org_id() AND id=app.user_id() AND role='super_admin' AND status='active' AND deleted_at IS NULL))
 WITH CHECK(app.role()='super_admin' AND EXISTS(SELECT 1 FROM users WHERE organization_id=app.org_id() AND id=app.user_id() AND role='super_admin' AND status='active' AND deleted_at IS NULL));
CREATE POLICY notification_projection_owner ON timetable_sessions FOR SELECT TO app_owner USING(organization_id=app.org_id());
GRANT SELECT,INSERT,UPDATE ON timetable_sessions TO app_user;
CREATE TABLE timetable_session_history(
 id uuid PRIMARY KEY DEFAULT app.uuid_v7(),organization_id uuid NOT NULL,session_id uuid NOT NULL,revision bigint NOT NULL,
 before_state jsonb,after_state jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),created_by uuid,
 UNIQUE(organization_id,session_id,revision),FOREIGN KEY(organization_id,session_id) REFERENCES timetable_sessions(organization_id,id)
);
SELECT app.enable_rls('timetable_session_history');SELECT app.make_append_only('timetable_session_history');
CREATE POLICY timetable_history_admin ON timetable_session_history FOR SELECT TO app_user USING(app.role()='super_admin' AND EXISTS(SELECT 1 FROM users WHERE organization_id=app.org_id() AND id=app.user_id() AND role='super_admin' AND status='active' AND deleted_at IS NULL));
CREATE POLICY timetable_history_capture ON timetable_session_history FOR INSERT TO app_owner WITH CHECK(organization_id=app.org_id());
GRANT SELECT ON timetable_session_history TO app_user;
ALTER TABLE notification_preferences ADD COLUMN timetable boolean NOT NULL DEFAULT true;
ALTER TABLE notification_events DROP CONSTRAINT notification_events_kind_check;
ALTER TABLE notification_events ADD CONSTRAINT notification_events_kind_check CHECK(kind IN('site_request','homework_published','homework_changed','homework_reminder','invoice_issued','invoice_reminder','payment_received','payment_reversed','meeting_created','meeting_changed','meeting_cancelled','registration_confirmed','registration_waiting','registration_assigned','announcement_published','session_scheduled','session_changed','session_cancelled'));

-- Runtime invoker helper: callable only by an actual administrator, using their RLS visibility.
CREATE FUNCTION app.timetable_teacher_eligible(uid uuid,br uuid,cls uuid,grp uuid,first_day date,last_day date) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v staff_nursery_assignment_versions%ROWTYPE;sv staff_service_assignment_versions%ROWTYPE;
BEGIN
 IF app.role() IS DISTINCT FROM 'super_admin' OR NOT EXISTS(SELECT 1 FROM users WHERE organization_id=app.org_id() AND id=app.user_id() AND role='super_admin' AND status='active' AND deleted_at IS NULL) THEN RAISE EXCEPTION 'administrator required' USING ERRCODE='42501';END IF;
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
REVOKE ALL ON FUNCTION app.timetable_teacher_eligible(uuid,uuid,uuid,uuid,date,date) FROM PUBLIC,app_readonly;
GRANT EXECUTE ON FUNCTION app.timetable_teacher_eligible(uuid,uuid,uuid,uuid,date,date) TO app_user;

CREATE FUNCTION app.guard_timetable_session() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE tz text;first_day date;last_day date;
BEGIN
 IF NEW.organization_id IS DISTINCT FROM app.org_id() OR app.role() IS DISTINCT FROM 'super_admin' OR NOT EXISTS(SELECT 1 FROM users WHERE organization_id=app.org_id() AND id=app.user_id() AND role='super_admin' AND status='active' AND deleted_at IS NULL) THEN RAISE EXCEPTION 'administrator required' USING ERRCODE='42501';END IF;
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
CREATE TRIGGER trg_timetable_guard BEFORE INSERT OR UPDATE ON timetable_sessions FOR EACH ROW EXECUTE FUNCTION app.guard_timetable_session();

CREATE FUNCTION app.notification_timetable_access(uid uuid,s timetable_sessions) RETURNS boolean LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE a announcements%ROWTYPE;day date;
BEGIN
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
CREATE FUNCTION app.timetable_projection(s timetable_sessions) RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT jsonb_build_object('id',s.id,'title',s.title,'status',s.status,'branchName',b.name,'targetKind',s.target_kind,'targetName',coalesce(c.name,es.name||' — '||g.name),'teacherName',CASE WHEN u.status='active' AND u.deleted_at IS NULL AND u.role='teacher' THEN u.name END,'startsAt',s.starts_at,'endsAt',s.ends_at,'previousStartsAt',s.previous_starts_at,'previousEndsAt',s.previous_ends_at)
 FROM branches b LEFT JOIN classes c ON c.organization_id=b.organization_id AND c.id=s.class_id LEFT JOIN service_groups g ON g.organization_id=b.organization_id AND g.id=s.group_id LEFT JOIN education_services es ON es.organization_id=g.organization_id AND es.id=g.service_id LEFT JOIN users u ON u.organization_id=b.organization_id AND u.id=s.teacher_id WHERE b.organization_id=s.organization_id AND b.id=s.branch_id
$$;
REVOKE ALL ON FUNCTION app.guard_timetable_session(),app.notification_timetable_access(uuid,timetable_sessions),app.timetable_projection(timetable_sessions) FROM PUBLIC,app_user,app_readonly;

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
 ELSIF TG_TABLE_NAME='timetable_sessions' THEN
  INSERT INTO timetable_session_history(organization_id,session_id,revision,before_state,after_state) VALUES(NEW.organization_id,NEW.id,NEW.revision,CASE WHEN TG_OP='UPDATE' THEN to_jsonb(OLD)-ARRAY['created_by','updated_by'] END,to_jsonb(NEW)-ARRAY['created_by','updated_by']);
  IF NEW.status='draft' THEN RETURN NEW;END IF;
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
CREATE TRIGGER trg_capture_timetable AFTER INSERT OR UPDATE ON timetable_sessions FOR EACH ROW EXECUTE FUNCTION app.capture_notification_event();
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
 IF action='timetable' THEN
  IF filter_kind IS NOT NULL AND filter_kind !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN RAISE EXCEPTION 'invalid week' USING ERRCODE='23514';END IF;
  SELECT jsonb_build_object('weekOf',coalesce(filter_kind::date,app.organization_today())::text,'items',coalesce(jsonb_agg(app.timetable_projection(s) ORDER BY s.starts_at,s.id),'[]'::jsonb)) INTO result
   FROM timetable_sessions s WHERE s.organization_id=app.org_id() AND s.status IN('scheduled','cancelled') AND (nid IS NULL OR s.branch_id=nid)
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
   'title',CASE WHEN e.kind LIKE 'session_%' THEN (SELECT title FROM timetable_sessions WHERE organization_id=e.organization_id AND id=e.entity_id) WHEN e.kind='announcement_published' THEN (SELECT title FROM announcements WHERE organization_id=e.organization_id AND id=e.entity_id) WHEN e.kind='site_request' THEN (SELECT CASE WHEN kind='visit' THEN 'طلب زيارة جديد' ELSE 'طلب تواصل جديد' END FROM site_enquiries WHERE id=e.entity_id AND organization_id=e.organization_id)
    WHEN e.kind LIKE 'homework_%' THEN (SELECT title FROM lms_lessons WHERE id=e.entity_id AND organization_id=e.organization_id) WHEN e.kind LIKE 'registration_%' THEN (SELECT s.name FROM service_enrollments en JOIN education_services s ON s.organization_id=en.organization_id AND s.id=en.service_id WHERE en.organization_id=e.organization_id AND en.id=e.entity_id) WHEN e.kind LIKE 'meeting_%' THEN (SELECT title FROM meetings WHERE id=e.entity_id AND organization_id=e.organization_id) WHEN e.kind='payment_received' THEN 'تم تسجيل دفعة سداد' WHEN e.kind='payment_reversed' THEN 'تم تصحيح دفعة سداد' ELSE 'استحقاق مالي' END,
   'dueAt',CASE WHEN e.kind LIKE 'session_%' THEN (SELECT starts_at::text FROM timetable_sessions WHERE organization_id=e.organization_id AND id=e.entity_id) WHEN e.kind LIKE 'meeting_%' THEN (SELECT starts_at::text FROM meetings WHERE id=e.entity_id AND organization_id=e.organization_id) WHEN e.kind LIKE 'homework_%' THEN (SELECT homework_due_at::text FROM lms_lessons WHERE id=e.entity_id AND organization_id=e.organization_id) WHEN e.kind LIKE 'invoice_%' THEN (SELECT due_on::text FROM invoices WHERE id=e.entity_id AND organization_id=e.organization_id) END,
   'outstandingMinor',CASE WHEN e.kind LIKE 'invoice_%' THEN (SELECT outstanding_minor::text FROM invoice_balances WHERE invoice_id=e.entity_id) END,
   'currency',CASE WHEN e.kind LIKE 'invoice_%' THEN (SELECT currency FROM invoices WHERE id=e.entity_id AND organization_id=e.organization_id) WHEN e.kind IN('payment_received','payment_reversed') THEN (SELECT currency FROM payments WHERE id=e.entity_id AND organization_id=e.organization_id) END,
   'branchName',CASE WHEN e.kind LIKE 'session_%' THEN (SELECT b.name FROM timetable_sessions s JOIN branches b ON b.organization_id=s.organization_id AND b.id=s.branch_id WHERE s.organization_id=e.organization_id AND s.id=e.entity_id) WHEN e.kind='announcement_published' THEN (SELECT b.name FROM announcements a JOIN branches b ON b.organization_id=a.organization_id AND b.id=a.branch_id WHERE a.organization_id=e.organization_id AND a.id=e.entity_id) WHEN e.kind LIKE 'registration_%' THEN (SELECT b.name FROM service_enrollments en JOIN branches b ON b.organization_id=en.organization_id AND b.id=en.branch_id WHERE en.organization_id=e.organization_id AND en.id=e.entity_id) WHEN e.kind LIKE 'meeting_%' THEN (SELECT b.name FROM meetings m JOIN branches b ON b.organization_id=m.organization_id AND b.id=m.branch_id WHERE m.organization_id=e.organization_id AND m.id=e.entity_id) END,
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
