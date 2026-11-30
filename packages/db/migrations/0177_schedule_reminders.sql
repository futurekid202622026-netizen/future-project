-- Remind current invitees before an actual scheduled meeting or lesson.
ALTER TABLE organization_notification_settings
  ADD COLUMN meeting_reminders boolean NOT NULL DEFAULT false,
  ADD COLUMN meeting_hours integer NOT NULL DEFAULT 24 CHECK (meeting_hours BETWEEN 1 AND 168),
  ADD COLUMN session_reminders boolean NOT NULL DEFAULT false,
  ADD COLUMN session_hours integer NOT NULL DEFAULT 24 CHECK (session_hours BETWEEN 1 AND 168);

ALTER TABLE notification_events DROP CONSTRAINT notification_events_kind_check;
ALTER TABLE notification_events ADD CONSTRAINT notification_events_kind_check CHECK(kind IN('site_request','homework_published','homework_changed','homework_reminder','invoice_issued','invoice_reminder','payment_received','payment_reversed','meeting_created','meeting_changed','meeting_cancelled','registration_confirmed','registration_waiting','registration_assigned','announcement_published','session_scheduled','session_changed','session_cancelled','session_plan_published','session_plan_changed','session_week_changed','attendance_arrived','attendance_departed','attendance_absent','attendance_corrected','evaluation_published','evaluation_changed','registration_transferred','registration_cancelled','registration_ended','pickup_delegation_requested','pickup_delegation_approved','pickup_delegation_rejected','pickup_delegation_revoked','meeting_reminder','session_reminder'));

CREATE INDEX meetings_reminder_window_idx ON meetings (organization_id, starts_at) WHERE deleted_at IS NULL;
CREATE INDEX notification_meeting_occurrence_idx ON notification_events (organization_id, entity_id, id DESC)
  WHERE kind IN ('meeting_created', 'meeting_changed') AND superseded_at IS NULL;

-- The current change event distinguishes A-to-B-to-A edits. Meetings created before
-- notifications existed can still be reminded by their current schedule fingerprint.
CREATE FUNCTION app.meeting_reminder_version(m meetings) RETURNS text
LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
  SELECT coalesce((
    SELECT e.id::text FROM notification_events e
    WHERE e.organization_id=m.organization_id AND e.entity_id=m.id
      AND e.kind IN ('meeting_created','meeting_changed') AND e.superseded_at IS NULL
      AND e.source_version=app.notification_meeting_version(m)
    ORDER BY e.id DESC LIMIT 1
  ), 'legacy:'||app.notification_meeting_version(m))
$$;
REVOKE ALL ON FUNCTION app.meeting_reminder_version(meetings) FROM PUBLIC,app_user,app_readonly;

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
 IF e.kind='session_reminder' THEN
  RETURN coalesce(p.timetable,true)
   AND EXISTS(SELECT 1 FROM organization_notification_settings WHERE organization_id=e.organization_id AND session_reminders)
   AND EXISTS(SELECT 1 FROM timetable_sessions s
     WHERE s.organization_id=e.organization_id AND s.id=e.entity_id AND s.revision::text=e.source_version
       AND s.status='scheduled' AND s.superseded_by_plan_revision IS NULL AND s.starts_at>now()
       AND (u.role='parent' OR s.teacher_id=uid) AND app.timetable_notification_recipient(uid,s));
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
 IF e.kind='meeting_reminder' THEN
  RETURN coalesce(p.meetings,true)
   AND EXISTS(SELECT 1 FROM organization_notification_settings WHERE organization_id=e.organization_id AND meeting_reminders)
   AND EXISTS(SELECT 1 FROM meetings m JOIN branches b ON b.organization_id=m.organization_id AND b.id=m.branch_id
     WHERE m.organization_id=e.organization_id AND m.id=e.entity_id AND m.deleted_at IS NULL AND m.starts_at>now()
       AND b.status='active' AND b.deleted_at IS NULL AND app.meeting_reminder_version(m)=e.source_version
       AND app.notification_meeting_access(uid,m.branch_id,m.audience));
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
 -- Appointment lead times are relative to the actual start, independent of the daily billing/assignment hour.
 IF config.meeting_reminders OR config.session_reminders THEN
  WITH due AS (
   SELECT m.id,m.starts_at,'meeting_reminder' AS kind,app.meeting_reminder_version(m) AS version
   FROM meetings m JOIN branches b ON b.organization_id=m.organization_id AND b.id=m.branch_id
   WHERE config.meeting_reminders AND m.organization_id=app.org_id() AND m.deleted_at IS NULL
     AND b.status='active' AND b.deleted_at IS NULL
     AND m.starts_at>now() AND m.starts_at<=now()+make_interval(hours=>config.meeting_hours)
   UNION ALL
   SELECT s.id,s.starts_at,'session_reminder',s.revision::text
   FROM timetable_sessions s
   WHERE config.session_reminders AND s.organization_id=app.org_id() AND s.status='scheduled'
     AND s.superseded_by_plan_revision IS NULL
     AND s.starts_at>now() AND s.starts_at<=now()+make_interval(hours=>config.session_hours)
  ), keyed AS (
   SELECT id,starts_at,kind,version,kind||':'||id||':'||version AS event_key FROM due
  )
  INSERT INTO notification_events(organization_id,event_key,kind,entity_id,source_version)
  SELECT app.org_id(),k.event_key,k.kind,k.id,k.version FROM keyed k
  WHERE NOT EXISTS(SELECT 1 FROM notification_events existing_event
    WHERE existing_event.organization_id=app.org_id() AND existing_event.event_key=k.event_key)
  ORDER BY k.starts_at,k.id,k.kind LIMIT batch_size
  ON CONFLICT(organization_id,event_key) DO NOTHING;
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
