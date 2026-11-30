-- Reviewed monthly child evaluation reports; no historic auto-publishing or backfill.
-- Recovery: complete rehearsed0173 snapshot with compatible code and later writes reconciled, or forward fix.
ALTER TABLE evaluations ADD COLUMN published_report_id uuid,ADD COLUMN publication_revision bigint NOT NULL DEFAULT 0 CHECK(publication_revision>=0);
CREATE TABLE evaluation_reports(
 id uuid PRIMARY KEY DEFAULT app.uuid_v7(),organization_id uuid NOT NULL REFERENCES organizations(id),evaluation_id uuid NOT NULL,student_id uuid NOT NULL,branch_id uuid NOT NULL,
 previous_report_id uuid,publication_revision bigint NOT NULL CHECK(publication_revision>0),draft_fingerprint text NOT NULL CHECK(draft_fingerprint ~ '^[a-f0-9]{64}$'),content jsonb NOT NULL CHECK(jsonb_typeof(content)='object'),
 created_at timestamptz NOT NULL DEFAULT now(),created_by uuid NOT NULL,
 UNIQUE(organization_id,id),UNIQUE(organization_id,evaluation_id,publication_revision),FOREIGN KEY(organization_id,evaluation_id) REFERENCES evaluations(organization_id,id),FOREIGN KEY(organization_id,student_id) REFERENCES students(organization_id,id),FOREIGN KEY(organization_id,branch_id) REFERENCES branches(organization_id,id),FOREIGN KEY(organization_id,previous_report_id) REFERENCES evaluation_reports(organization_id,id)
);
ALTER TABLE evaluations ADD CONSTRAINT evaluation_current_report_fk FOREIGN KEY(organization_id,published_report_id) REFERENCES evaluation_reports(organization_id,id);
SELECT app.enable_rls('evaluation_reports');SELECT app.make_append_only('evaluation_reports');
CREATE POLICY evaluation_report_owner ON evaluation_reports FOR ALL TO app_owner USING(organization_id=app.org_id()) WITH CHECK(organization_id=app.org_id());
REVOKE ALL ON evaluation_reports FROM app_user,app_readonly;
GRANT SELECT ON evaluation_reports TO app_user;
CREATE POLICY evaluation_report_staff_read ON evaluation_reports FOR SELECT TO app_user USING(app.role()<>'parent' AND EXISTS(SELECT 1 FROM evaluations e WHERE e.organization_id=evaluation_reports.organization_id AND e.id=evaluation_reports.evaluation_id AND e.deleted_at IS NULL));
CREATE POLICY evaluation_projection_owner ON evaluations FOR ALL TO app_owner USING(organization_id=app.org_id()) WITH CHECK(organization_id=app.org_id());
CREATE POLICY evaluation_score_projection_owner ON evaluation_scores FOR SELECT TO app_owner USING(organization_id=app.org_id());
DROP POLICY evaluations_parent_read ON evaluations;
-- Parents now read only the reviewed immutable publication through a bounded bridge.
ALTER TABLE notification_preferences ADD COLUMN evaluations boolean NOT NULL DEFAULT true;
ALTER TABLE notification_events DROP CONSTRAINT notification_events_kind_check;
ALTER TABLE notification_events ADD CONSTRAINT notification_events_kind_check CHECK(kind IN('site_request','homework_published','homework_changed','homework_reminder','invoice_issued','invoice_reminder','payment_received','payment_reversed','meeting_created','meeting_changed','meeting_cancelled','registration_confirmed','registration_waiting','registration_assigned','announcement_published','session_scheduled','session_changed','session_cancelled','session_plan_published','session_plan_changed','session_week_changed','attendance_arrived','attendance_departed','attendance_absent','attendance_corrected','evaluation_published','evaluation_changed'));
CREATE FUNCTION app.evaluation_draft(eid uuid) RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT jsonb_build_object('month',e.period_month::text,'ageGroup',e.age_group,'overallNote',e.overall_note,'criteria',coalesce((SELECT jsonb_agg(jsonb_build_object('name',criterion,'score',score,'note',note) ORDER BY criterion) FROM evaluation_scores WHERE organization_id=e.organization_id AND evaluation_id=e.id),'[]'::jsonb)) FROM evaluations e WHERE e.organization_id=app.org_id() AND e.id=eid AND e.deleted_at IS NULL
$$;
CREATE FUNCTION app.evaluation_fingerprint(eid uuid) RETURNS text LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT encode(sha256(convert_to(jsonb_build_object('evaluationId',e.id,'studentId',e.student_id,'branchId',e.branch_id,'content',app.evaluation_draft(e.id))::text,'UTF8')),'hex') FROM evaluations e WHERE e.organization_id=app.org_id() AND e.id=eid AND e.deleted_at IS NULL
$$;
CREATE FUNCTION app.guard_evaluation_publication() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF TG_OP='INSERT' THEN IF (NEW.published_report_id IS NOT NULL OR NEW.publication_revision<>0) THEN RAISE EXCEPTION 'save draft before publishing' USING ERRCODE='23514';END IF;
 ELSE
  IF (NEW.id,NEW.organization_id,NEW.student_id,NEW.branch_id,NEW.period_month) IS DISTINCT FROM (OLD.id,OLD.organization_id,OLD.student_id,OLD.branch_id,OLD.period_month) THEN RAISE EXCEPTION 'immutable evaluation identity' USING ERRCODE='23514';END IF;
  IF (NEW.published_report_id,NEW.publication_revision) IS DISTINCT FROM (OLD.published_report_id,OLD.publication_revision) AND current_user<>'app_owner' THEN RAISE EXCEPTION 'review and publish through the guarded operation' USING ERRCODE='42501';END IF;
 END IF;RETURN NEW;
END $$;
CREATE TRIGGER trg_evaluation_publication_guard BEFORE INSERT OR UPDATE ON evaluations FOR EACH ROW EXECUTE FUNCTION app.guard_evaluation_publication();
CREATE FUNCTION app.lock_evaluation_score_draft() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF TG_OP='UPDATE' AND (NEW.organization_id,NEW.evaluation_id) IS DISTINCT FROM (OLD.organization_id,OLD.evaluation_id) THEN RAISE EXCEPTION 'immutable score identity' USING ERRCODE='23514';END IF;
 IF TG_OP='DELETE' THEN PERFORM 1 FROM evaluations WHERE organization_id=OLD.organization_id AND id=OLD.evaluation_id FOR UPDATE;RETURN OLD;END IF;
 PERFORM 1 FROM evaluations WHERE organization_id=NEW.organization_id AND id=NEW.evaluation_id FOR UPDATE;RETURN NEW;
END $$;
CREATE TRIGGER trg_evaluation_score_lock BEFORE INSERT OR UPDATE OR DELETE ON evaluation_scores FOR EACH ROW EXECUTE FUNCTION app.lock_evaluation_score_draft();
CREATE FUNCTION app.notification_evaluation_access(uid uuid,r evaluation_reports) RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT r.organization_id=app.org_id() AND EXISTS(
 SELECT 1 FROM evaluations e JOIN students s ON s.organization_id=e.organization_id AND s.id=e.student_id JOIN branches b ON b.organization_id=s.organization_id AND b.id=s.branch_id
 JOIN student_guardians sg ON sg.organization_id=s.organization_id AND sg.student_id=s.id JOIN guardians g ON g.organization_id=sg.organization_id AND g.id=sg.guardian_id
 JOIN users u ON u.organization_id=g.organization_id AND u.id=g.user_id
 LEFT JOIN LATERAL(SELECT * FROM guardian_nursery_rights_versions v WHERE v.organization_id=s.organization_id AND v.student_id=s.id AND v.guardian_id=g.id ORDER BY revision DESC LIMIT 1) rights ON true
 WHERE e.organization_id=r.organization_id AND e.id=r.evaluation_id AND e.published_report_id=r.id AND e.deleted_at IS NULL AND e.student_id=r.student_id AND e.branch_id=r.branch_id
 AND s.deleted_at IS NULL AND s.status='active' AND s.branch_id=r.branch_id AND b.deleted_at IS NULL AND b.status='active'
 AND u.id=uid AND u.role='parent' AND u.status='active' AND u.deleted_at IS NULL AND g.deleted_at IS NULL AND sg.active AND sg.started_at<=now() AND sg.ended_at IS NULL
 AND (rights.revision IS NULL OR(rights.education AND rights.valid_from<=app.organization_today() AND(rights.valid_until IS NULL OR rights.valid_until>=app.organization_today()))))
$$;
CREATE FUNCTION app.evaluation_report_projection(r evaluation_reports) RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT r.content||jsonb_build_object('id',r.id,'studentName',s.name,'branchName',b.name,'publishedAt',r.created_at,'averageScore',(SELECT round(avg((x->>'score')::numeric),1) FROM jsonb_array_elements(r.content->'criteria') x)) FROM students s JOIN branches b ON b.organization_id=s.organization_id AND b.id=r.branch_id WHERE s.organization_id=r.organization_id AND s.id=r.student_id
$$;
CREATE FUNCTION app.evaluation_report(action text,entity uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE result jsonb;
BEGIN
 IF app.role() IS DISTINCT FROM 'parent' OR NOT EXISTS(SELECT 1 FROM users WHERE organization_id=app.org_id() AND id=app.user_id() AND role='parent' AND status='active' AND deleted_at IS NULL) THEN RAISE EXCEPTION 'family report unavailable' USING ERRCODE='42501';END IF;
 IF action='list' THEN
  SELECT coalesce(jsonb_agg(item ORDER BY item->>'month' DESC),'[]'::jsonb) INTO result FROM(SELECT app.evaluation_report_projection(r) AS item FROM evaluation_reports r WHERE r.organization_id=app.org_id() AND r.student_id=entity AND app.notification_evaluation_access(app.user_id(),r) ORDER BY r.content->>'month' DESC,r.id DESC LIMIT 24) q;RETURN jsonb_build_object('items',result);
 ELSIF action='one' THEN SELECT app.evaluation_report_projection(r) INTO result FROM evaluation_reports r WHERE r.organization_id=app.org_id() AND r.id=entity AND app.notification_evaluation_access(app.user_id(),r);
 ELSE RAISE EXCEPTION 'invalid report action' USING ERRCODE='23514';END IF;
 IF result IS NULL THEN RAISE EXCEPTION 'report unavailable' USING ERRCODE='P0002';END IF;RETURN result;
END $$;
REVOKE ALL ON FUNCTION app.evaluation_report(text,uuid) FROM PUBLIC;GRANT EXECUTE ON FUNCTION app.evaluation_report(text,uuid) TO app_user;
CREATE FUNCTION app.publish_evaluation(eid uuid,expected text,previous uuid,expected_revision bigint,withdraw boolean DEFAULT false) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE e evaluations%ROWTYPE;r evaluation_reports%ROWTYPE;fingerprint text;draft jsonb;notice_kind text;
BEGIN
 IF app.role() IS DISTINCT FROM 'super_admin' OR NOT EXISTS(SELECT 1 FROM users WHERE organization_id=app.org_id() AND id=app.user_id() AND role='super_admin' AND status='active' AND deleted_at IS NULL) THEN RAISE EXCEPTION 'actual administrator required for report publishing' USING ERRCODE='42501';END IF;
 IF expected IS NULL OR expected !~ '^[a-f0-9]{64}$' OR withdraw IS NULL OR expected_revision IS NULL OR expected_revision<0 THEN RAISE EXCEPTION 'review the saved draft' USING ERRCODE='23514';END IF;
 -- Match the ordinary save order (student then evaluation), and serialize direct score writes on the evaluation.
 PERFORM 1 FROM students s JOIN evaluations v ON v.organization_id=s.organization_id AND v.student_id=s.id WHERE v.organization_id=app.org_id() AND v.id=eid AND s.status='active' AND s.deleted_at IS NULL AND s.branch_id=v.branch_id FOR UPDATE OF s;
 IF NOT FOUND THEN RAISE EXCEPTION 'active child unavailable' USING ERRCODE='P0002';END IF;
 SELECT * INTO e FROM evaluations WHERE organization_id=app.org_id() AND id=eid AND deleted_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'evaluation unavailable' USING ERRCODE='P0002';END IF;
 fingerprint:=app.evaluation_fingerprint(e.id);IF fingerprint IS DISTINCT FROM expected THEN RAISE EXCEPTION 'draft changed; review again' USING ERRCODE='40001';END IF;
 IF withdraw THEN
  IF e.published_report_id IS NULL AND (e.publication_revision=expected_revision OR (e.publication_revision=expected_revision+1 AND EXISTS(SELECT 1 FROM evaluation_reports WHERE organization_id=e.organization_id AND id=previous AND publication_revision=expected_revision))) THEN RETURN jsonb_build_object('id',NULL,'withdrawn',true);END IF;
  IF previous IS DISTINCT FROM e.published_report_id OR e.publication_revision<>expected_revision THEN RAISE EXCEPTION 'published report changed; review again' USING ERRCODE='40001';END IF;
  UPDATE notification_events SET superseded_at=coalesce(superseded_at,now()) WHERE organization_id=e.organization_id AND entity_id=e.published_report_id AND kind LIKE 'evaluation_%';
  UPDATE evaluations SET published_report_id=NULL,publication_revision=publication_revision+1 WHERE organization_id=e.organization_id AND id=e.id;RETURN jsonb_build_object('id',NULL,'withdrawn',true);
 END IF;
 IF NOT EXISTS(SELECT 1 FROM branches WHERE organization_id=e.organization_id AND id=e.branch_id AND status='active' AND deleted_at IS NULL) THEN RAISE EXCEPTION 'active branch required' USING ERRCODE='23514';END IF;
 SELECT * INTO r FROM evaluation_reports WHERE organization_id=e.organization_id AND id=e.published_report_id;
 IF FOUND AND r.draft_fingerprint=fingerprint AND ((previous=e.published_report_id AND e.publication_revision=expected_revision) OR(previous IS NOT DISTINCT FROM r.previous_report_id AND e.publication_revision=expected_revision+1)) THEN RETURN jsonb_build_object('id',r.id,'withdrawn',false);END IF;
 IF previous IS DISTINCT FROM e.published_report_id OR e.publication_revision<>expected_revision THEN RAISE EXCEPTION 'published report changed; review again' USING ERRCODE='40001';END IF;
 draft:=app.evaluation_draft(e.id);IF jsonb_array_length(draft->'criteria') NOT BETWEEN 1 AND 30 OR e.period_month>date_trunc('month',app.organization_today())::date THEN RAISE EXCEPTION 'saved monthly criteria required' USING ERRCODE='23514';END IF;
 INSERT INTO evaluation_reports(organization_id,evaluation_id,student_id,branch_id,previous_report_id,publication_revision,draft_fingerprint,content,created_by) VALUES(e.organization_id,e.id,e.student_id,e.branch_id,e.published_report_id,e.publication_revision+1,fingerprint,draft,app.user_id()) RETURNING * INTO r;
 UPDATE notification_events SET superseded_at=coalesce(superseded_at,now()) WHERE organization_id=e.organization_id AND entity_id=e.published_report_id AND kind LIKE 'evaluation_%';
 UPDATE evaluations SET published_report_id=r.id,publication_revision=publication_revision+1 WHERE organization_id=e.organization_id AND id=e.id;
 notice_kind:=CASE WHEN e.published_report_id IS NULL THEN 'evaluation_published' ELSE 'evaluation_changed' END;
 INSERT INTO notification_events(organization_id,event_key,kind,entity_id,source_version) VALUES(e.organization_id,notice_kind||':'||r.id,notice_kind,r.id,r.draft_fingerprint) ON CONFLICT(organization_id,event_key) DO NOTHING;
 RETURN jsonb_build_object('id',r.id,'withdrawn',false);
END $$;
REVOKE ALL ON FUNCTION app.publish_evaluation(uuid,text,uuid,bigint,boolean) FROM PUBLIC;GRANT EXECUTE ON FUNCTION app.publish_evaluation(uuid,text,uuid,bigint,boolean) TO app_user;
CREATE OR REPLACE FUNCTION app.notification_allowed(uid uuid,e notification_events,sid uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE u users%ROWTYPE; p notification_preferences%ROWTYPE; l lms_lessons%ROWTYPE; head notification_events%ROWTYPE; fingerprint text;
BEGIN
 SELECT * INTO u FROM users WHERE organization_id=app.org_id() AND id=uid AND status='active' AND deleted_at IS NULL;
 IF NOT FOUND OR e.organization_id IS DISTINCT FROM app.org_id() OR e.superseded_at IS NOT NULL THEN RETURN false; END IF;
 IF e.kind='homework_reminder' AND NOT EXISTS(SELECT 1 FROM organization_notification_settings WHERE organization_id=e.organization_id AND homework_reminders) THEN RETURN false; END IF;
 IF e.kind='invoice_reminder' AND NOT EXISTS(SELECT 1 FROM organization_notification_settings WHERE organization_id=e.organization_id AND billing_reminders) THEN RETURN false; END IF;
 SELECT * INTO p FROM notification_preferences WHERE organization_id=app.org_id() AND user_id=uid;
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
 IF action NOT IN('list','read','read_all') OR page_size NOT BETWEEN 1 AND 100 OR (filter_kind IS NOT NULL AND filter_kind NOT IN('site','homework','billing','meetings','registrations','announcements','timetable','attendance','evaluations')) THEN RAISE EXCEPTION 'invalid inbox request' USING ERRCODE='23514'; END IF;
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
   'title',CASE WHEN e.kind='evaluation_published' THEN 'تقرير تقييم شهري جديد' WHEN e.kind='evaluation_changed' THEN 'تحديث تقرير التقييم الشهري' WHEN e.kind='attendance_arrived' THEN 'تم تسجيل وصول الطفل' WHEN e.kind='attendance_departed' THEN 'تم تسجيل انصراف الطفل' WHEN e.kind='attendance_absent' THEN 'تم اعتماد غياب الطفل' WHEN e.kind='attendance_corrected' THEN 'تصحيح سجل الحضور' WHEN e.kind IN('session_plan_published','session_plan_changed','session_week_changed') THEN (SELECT title FROM timetable_plans WHERE organization_id=e.organization_id AND id=e.entity_id) WHEN e.kind LIKE 'session_%' THEN (SELECT title FROM timetable_sessions WHERE organization_id=e.organization_id AND id=e.entity_id) WHEN e.kind='announcement_published' THEN (SELECT title FROM announcements WHERE organization_id=e.organization_id AND id=e.entity_id) WHEN e.kind='site_request' THEN (SELECT CASE WHEN kind='visit' THEN 'طلب زيارة جديد' ELSE 'طلب تواصل جديد' END FROM site_enquiries WHERE id=e.entity_id AND organization_id=e.organization_id)
    WHEN e.kind LIKE 'homework_%' THEN (SELECT title FROM lms_lessons WHERE id=e.entity_id AND organization_id=e.organization_id) WHEN e.kind LIKE 'registration_%' THEN (SELECT s.name FROM service_enrollments en JOIN education_services s ON s.organization_id=en.organization_id AND s.id=en.service_id WHERE en.organization_id=e.organization_id AND en.id=e.entity_id) WHEN e.kind LIKE 'meeting_%' THEN (SELECT title FROM meetings WHERE id=e.entity_id AND organization_id=e.organization_id) WHEN e.kind='payment_received' THEN 'تم تسجيل دفعة سداد' WHEN e.kind='payment_reversed' THEN 'تم تصحيح دفعة سداد' ELSE 'استحقاق مالي' END,
   'dueAt',CASE WHEN e.kind LIKE 'attendance_%' THEN e.stage WHEN e.kind LIKE 'session_%' THEN (SELECT starts_at::text FROM timetable_sessions WHERE organization_id=e.organization_id AND id=e.entity_id) WHEN e.kind LIKE 'meeting_%' THEN (SELECT starts_at::text FROM meetings WHERE id=e.entity_id AND organization_id=e.organization_id) WHEN e.kind LIKE 'homework_%' THEN (SELECT homework_due_at::text FROM lms_lessons WHERE id=e.entity_id AND organization_id=e.organization_id) WHEN e.kind LIKE 'invoice_%' THEN (SELECT due_on::text FROM invoices WHERE id=e.entity_id AND organization_id=e.organization_id) END,
   'outstandingMinor',CASE WHEN e.kind LIKE 'invoice_%' THEN (SELECT outstanding_minor::text FROM invoice_balances WHERE invoice_id=e.entity_id) END,
   'currency',CASE WHEN e.kind LIKE 'invoice_%' THEN (SELECT currency FROM invoices WHERE id=e.entity_id AND organization_id=e.organization_id) WHEN e.kind IN('payment_received','payment_reversed') THEN (SELECT currency FROM payments WHERE id=e.entity_id AND organization_id=e.organization_id) END,
   'branchName',CASE WHEN e.kind LIKE 'evaluation_%' THEN (SELECT b.name FROM evaluation_reports r JOIN branches b ON b.organization_id=r.organization_id AND b.id=r.branch_id WHERE r.organization_id=e.organization_id AND r.id=e.entity_id) WHEN e.kind LIKE 'attendance_%' THEN (SELECT b.name FROM student_attendance a JOIN branches b ON b.organization_id=a.organization_id AND b.id=a.branch_id WHERE a.organization_id=e.organization_id AND a.id=e.entity_id AND a.date::text=e.stage) WHEN e.kind IN('session_plan_published','session_plan_changed','session_week_changed') THEN (SELECT b.name FROM timetable_plans p JOIN branches b ON b.organization_id=p.organization_id AND b.id=p.branch_id WHERE p.organization_id=e.organization_id AND p.id=e.entity_id) WHEN e.kind LIKE 'session_%' THEN (SELECT b.name FROM timetable_sessions s JOIN branches b ON b.organization_id=s.organization_id AND b.id=s.branch_id WHERE s.organization_id=e.organization_id AND s.id=e.entity_id) WHEN e.kind='announcement_published' THEN (SELECT b.name FROM announcements a JOIN branches b ON b.organization_id=a.organization_id AND b.id=a.branch_id WHERE a.organization_id=e.organization_id AND a.id=e.entity_id) WHEN e.kind LIKE 'registration_%' THEN (SELECT b.name FROM service_enrollments en JOIN branches b ON b.organization_id=en.organization_id AND b.id=en.branch_id WHERE en.organization_id=e.organization_id AND en.id=e.entity_id) WHEN e.kind LIKE 'meeting_%' THEN (SELECT b.name FROM meetings m JOIN branches b ON b.organization_id=m.organization_id AND b.id=m.branch_id WHERE m.organization_id=e.organization_id AND m.id=e.entity_id) END,
   'paidMinor',CASE WHEN e.kind IN('payment_received','payment_reversed') THEN (SELECT amount_minor::text FROM payments WHERE organization_id=e.organization_id AND id=e.entity_id) END,
   'reversedMinor',CASE WHEN e.kind IN('payment_received','payment_reversed') THEN (SELECT coalesce(-sum(amount_minor),0)::text FROM payments WHERE organization_id=e.organization_id AND reverses_payment_id=e.entity_id) END,
   'stage',CASE WHEN e.kind IN('payment_received','payment_reversed') THEN '' ELSE e.stage END) AS row
  FROM notification_inbox n JOIN notification_events e ON e.organization_id=n.organization_id AND e.id=n.event_id
  WHERE n.organization_id=app.org_id() AND n.user_id=app.user_id() AND (NOT only_unread OR n.read_at IS NULL)
   AND (action<>'list' OR nid IS NULL OR n.id=nid)
   AND (after_id IS NULL OR n.id<after_id) AND (filter_kind IS NULL OR (filter_kind='evaluations' AND e.kind LIKE 'evaluation_%') OR (filter_kind='attendance' AND e.kind LIKE 'attendance_%') OR (filter_kind='timetable' AND e.kind LIKE 'session_%') OR (filter_kind='announcements' AND e.kind='announcement_published') OR (filter_kind='registrations' AND e.kind LIKE 'registration_%') OR (filter_kind='meetings' AND e.kind LIKE 'meeting_%') OR (filter_kind='site' AND e.kind='site_request') OR (filter_kind='homework' AND e.kind LIKE 'homework_%') OR (filter_kind='billing' AND (e.kind LIKE 'invoice_%' OR e.kind IN('payment_received','payment_reversed'))))
   AND app.notification_allowed(n.user_id,e,n.student_id) ORDER BY n.id DESC LIMIT page_size
 ) rows;
 RETURN jsonb_build_object('items',result,'unreadCount',unread);
END $$;
