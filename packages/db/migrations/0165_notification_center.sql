-- Operational in-app inbox; account-link delivery and legacy notifications are unchanged.
-- Recovery: restore a verified complete0164 snapshot with matching code, reconcile
-- subsequent writes, or apply a forward fix. Never rewrite applied migrations.

CREATE TABLE notification_events (
 id uuid PRIMARY KEY DEFAULT app.uuid_v7(), organization_id uuid NOT NULL REFERENCES organizations(id),
 event_key text NOT NULL CHECK(length(event_key) BETWEEN 1 AND 300),
 kind text NOT NULL CHECK(kind IN('site_request','homework_published','homework_changed','homework_reminder','invoice_issued','invoice_reminder')),
 entity_id uuid NOT NULL, source_version text NOT NULL DEFAULT '', stage text NOT NULL DEFAULT '',
 dispatched_at timestamptz, superseded_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 created_by uuid, updated_by uuid, UNIQUE(organization_id,id), UNIQUE(organization_id,event_key)
);
CREATE INDEX notification_events_pending_idx ON notification_events(organization_id,id) WHERE dispatched_at IS NULL;
CREATE TABLE notification_inbox (
 id uuid PRIMARY KEY DEFAULT app.uuid_v7(), organization_id uuid NOT NULL, event_id uuid NOT NULL,
 user_id uuid NOT NULL, student_id uuid, read_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), created_by uuid, updated_by uuid,
 UNIQUE(organization_id,event_id,user_id,student_id),
 FOREIGN KEY(organization_id,event_id) REFERENCES notification_events(organization_id,id),
 FOREIGN KEY(organization_id,user_id) REFERENCES users(organization_id,id),
 FOREIGN KEY(organization_id,student_id) REFERENCES learners(organization_id,id), UNIQUE(organization_id,id)
);
-- NULL student is used only for site requests; NULLS NOT DISTINCT also makes retries unique.
CREATE UNIQUE INDEX notification_inbox_delivery_uk ON notification_inbox(organization_id,event_id,user_id,student_id) NULLS NOT DISTINCT;
CREATE INDEX notification_inbox_user_idx ON notification_inbox(organization_id,user_id,id DESC);
CREATE TABLE notification_preferences (
 id uuid PRIMARY KEY DEFAULT app.uuid_v7(), organization_id uuid NOT NULL, user_id uuid NOT NULL,
 site_requests boolean NOT NULL DEFAULT true, homework boolean NOT NULL DEFAULT true, billing boolean NOT NULL DEFAULT true,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), created_by uuid, updated_by uuid,
 UNIQUE(organization_id,user_id), FOREIGN KEY(organization_id,user_id) REFERENCES users(organization_id,id)
);
CREATE TABLE organization_notification_settings (
 id uuid PRIMARY KEY DEFAULT app.uuid_v7(), organization_id uuid NOT NULL UNIQUE REFERENCES organizations(id),
 billing_reminders boolean NOT NULL DEFAULT false, days_before integer NOT NULL DEFAULT 3 CHECK(days_before BETWEEN 1 AND 30),
 overdue_days integer NOT NULL DEFAULT 7 CHECK(overdue_days BETWEEN 1 AND 30),
 homework_reminders boolean NOT NULL DEFAULT false, homework_hours integer NOT NULL DEFAULT 24 CHECK(homework_hours BETWEEN 1 AND 168),
 send_hour integer NOT NULL DEFAULT 9 CHECK(send_hour BETWEEN 0 AND 23), revision bigint NOT NULL DEFAULT 1,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), created_by uuid, updated_by uuid
);
CREATE TABLE learner_billing_contacts (
 id uuid PRIMARY KEY DEFAULT app.uuid_v7(), organization_id uuid NOT NULL, learner_id uuid NOT NULL,
 guardian_id uuid, revision bigint NOT NULL DEFAULT 1 CHECK(revision>0),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), created_by uuid, updated_by uuid,
 UNIQUE(organization_id,learner_id), FOREIGN KEY(organization_id,learner_id) REFERENCES learners(organization_id,id),
 FOREIGN KEY(organization_id,guardian_id) REFERENCES guardians(organization_id,id)
);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['notification_events','notification_inbox','notification_preferences','organization_notification_settings','learner_billing_contacts'] LOOP
  PERFORM app.attach_standard_triggers(t::regclass); PERFORM app.enable_rls(t::regclass);
  EXECUTE format('CREATE POLICY notification_owner ON %I FOR ALL TO app_owner USING(organization_id=app.org_id()) WITH CHECK(organization_id=app.org_id())',t);
 END LOOP;
 -- Owner-only reads support bounded definer projections, never staff table access.
 FOREACH t IN ARRAY ARRAY['users','guardians','student_guardians','guardian_nursery_rights_versions','learner_family_versions','learners','students','site_enquiries','lms_lessons','lms_subjects','invoices','payment_allocations','invoice_ledger_accounts','finance_ledger_accounts'] LOOP
  EXECUTE format('CREATE POLICY notification_projection_owner ON %I FOR SELECT TO app_owner USING(organization_id=app.org_id())',t);
 END LOOP;
END $$;
CREATE POLICY notification_projection_owner ON organizations FOR SELECT TO app_owner USING(id=app.org_id());
-- Existing runtime financial gates remain exact; only the private definer owner
-- can resolve a consented invoice projection while acting for a parent.
DROP POLICY invoices_finance_read ON invoices;
CREATE POLICY invoices_finance_read ON invoices AS RESTRICTIVE FOR SELECT
 USING(app.has_permission('finance') OR current_user='app_owner');
DROP POLICY allocations_finance_read ON payment_allocations;
CREATE POLICY allocations_finance_read ON payment_allocations AS RESTRICTIVE FOR SELECT
 USING(app.has_permission('finance') OR current_user='app_owner');

CREATE POLICY notification_preference_own ON notification_preferences FOR ALL TO app_user
 USING(user_id=app.user_id()) WITH CHECK(user_id=app.user_id());
CREATE POLICY notification_settings_admin ON organization_notification_settings FOR ALL TO app_user
 USING(app.role()='super_admin' AND EXISTS(SELECT 1 FROM users u WHERE u.organization_id=app.org_id() AND u.id=app.user_id() AND u.role='super_admin' AND u.status='active' AND u.deleted_at IS NULL))
 WITH CHECK(app.role()='super_admin' AND EXISTS(SELECT 1 FROM users u WHERE u.organization_id=app.org_id() AND u.id=app.user_id() AND u.role='super_admin' AND u.status='active' AND u.deleted_at IS NULL));
CREATE POLICY notification_billing_admin ON learner_billing_contacts FOR ALL TO app_user
 USING(app.role()='super_admin' AND EXISTS(SELECT 1 FROM users u WHERE u.organization_id=app.org_id() AND u.id=app.user_id() AND u.role='super_admin' AND u.status='active' AND u.deleted_at IS NULL))
 WITH CHECK(app.role()='super_admin' AND EXISTS(SELECT 1 FROM users u WHERE u.organization_id=app.org_id() AND u.id=app.user_id() AND u.role='super_admin' AND u.status='active' AND u.deleted_at IS NULL));
GRANT SELECT,INSERT,UPDATE ON notification_preferences,organization_notification_settings,learner_billing_contacts TO app_user;
REVOKE ALL ON notification_events,notification_inbox FROM app_user,app_readonly,PUBLIC;

CREATE FUNCTION app.notification_family_link(lid uuid,gid uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM guardians g JOIN users u ON u.id=g.user_id AND u.organization_id=g.organization_id
  WHERE g.organization_id=app.org_id() AND g.id=gid AND g.deleted_at IS NULL AND u.role='parent' AND u.status='active' AND u.deleted_at IS NULL
  AND (EXISTS(SELECT 1 FROM student_guardians sg JOIN students s ON s.id=sg.student_id AND s.organization_id=sg.organization_id
    WHERE sg.organization_id=g.organization_id AND sg.guardian_id=g.id AND sg.student_id=lid AND sg.active AND sg.started_at<=now() AND sg.ended_at IS NULL AND s.deleted_at IS NULL AND s.status<>'withdrawn')
   OR EXISTS(SELECT 1 FROM learner_family_versions f WHERE f.organization_id=g.organization_id AND f.learner_id=lid AND f.guardian_id=gid
     AND f.revision=(SELECT max(v.revision) FROM learner_family_versions v WHERE v.organization_id=f.organization_id AND v.learner_id=lid AND v.guardian_id=gid)
     AND f.active AND f.valid_from<=app.organization_today() AND (f.valid_until IS NULL OR f.valid_until>=app.organization_today()))))
$$;

CREATE FUNCTION app.guard_notification_configuration() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.organization_id IS DISTINCT FROM app.org_id() OR NOT EXISTS(SELECT 1 FROM users u WHERE u.organization_id=app.org_id() AND u.id=app.user_id() AND u.role='super_admin' AND app.role()='super_admin' AND u.status='active' AND u.deleted_at IS NULL) THEN
  RAISE EXCEPTION 'notification configuration denied' USING ERRCODE='42501'; END IF;
 IF TG_OP='UPDATE' AND (NEW.id,NEW.organization_id) IS DISTINCT FROM (OLD.id,OLD.organization_id) THEN RAISE EXCEPTION 'immutable configuration owner' USING ERRCODE='23514'; END IF;
 IF TG_TABLE_NAME='learner_billing_contacts' THEN
  IF TG_OP='UPDATE' AND NEW.learner_id IS DISTINCT FROM OLD.learner_id THEN RAISE EXCEPTION 'immutable learner binding' USING ERRCODE='23514'; END IF;
  IF NEW.guardian_id IS NOT NULL AND NOT app.notification_family_link(NEW.learner_id,NEW.guardian_id) THEN
   RAISE EXCEPTION 'choose an active linked parent account' USING ERRCODE='23514'; END IF;
 END IF;
 IF TG_OP='UPDATE' THEN NEW.revision:=OLD.revision+1; ELSE NEW.revision:=1; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER trg_notification_settings_guard BEFORE INSERT OR UPDATE ON organization_notification_settings FOR EACH ROW EXECUTE FUNCTION app.guard_notification_configuration();
CREATE TRIGGER trg_notification_billing_guard BEFORE INSERT OR UPDATE ON learner_billing_contacts FOR EACH ROW EXECUTE FUNCTION app.guard_notification_configuration();

CREATE FUNCTION app.notification_homework_version(homework text,due_at timestamptz) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,public,pg_temp AS $$ SELECT md5(coalesce(homework,'')||'|'||coalesce(extract(epoch FROM due_at)::text,'')) $$;

CREATE FUNCTION app.capture_notification_event() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE k text; v text:=''; occurrence text:='';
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
 ELSE
  IF NEW.reverses_invoice_id IS NOT NULL OR NEW.amount_minor<=0 THEN RETURN NEW; END IF; k:='invoice_issued';
 END IF;
 INSERT INTO notification_events(organization_id,event_key,kind,entity_id,source_version)
 VALUES(NEW.organization_id,k||':'||NEW.id::text||':'||v||occurrence,k,NEW.id,v) ON CONFLICT(organization_id,event_key) DO NOTHING;
 RETURN NEW;
END $$;
CREATE TRIGGER trg_notification_site AFTER INSERT ON site_enquiries FOR EACH ROW EXECUTE FUNCTION app.capture_notification_event();
CREATE TRIGGER trg_notification_homework AFTER INSERT OR UPDATE ON lms_lessons FOR EACH ROW EXECUTE FUNCTION app.capture_notification_event();
CREATE TRIGGER trg_zz_notification_invoice AFTER INSERT ON invoices FOR EACH ROW EXECUTE FUNCTION app.capture_notification_event();

CREATE FUNCTION app.notification_allowed(uid uuid,e notification_events,sid uuid) RETURNS boolean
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
 RETURN coalesce(p.billing,true) AND EXISTS(SELECT 1 FROM invoices i JOIN invoice_balances b ON b.invoice_id=i.id
  JOIN invoice_ledger_accounts il ON il.invoice_id=i.id AND il.organization_id=i.organization_id
  JOIN finance_ledger_accounts a ON a.id=il.account_id AND a.organization_id=i.organization_id
  JOIN learner_billing_contacts bc ON bc.organization_id=i.organization_id AND bc.learner_id=a.learner_id
  JOIN guardians g ON g.id=bc.guardian_id AND g.organization_id=i.organization_id
  WHERE i.organization_id=e.organization_id AND i.id=e.entity_id AND a.learner_id=sid AND g.user_id=uid AND b.outstanding_minor>0
   AND (e.kind='invoice_issued' OR e.source_version=i.due_on::text)
   AND app.notification_family_link(a.learner_id,g.id));
END $$;

CREATE FUNCTION app.dispatch_notification_events(batch_size integer DEFAULT 50) RETURNS integer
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
  LOOP
   IF app.notification_allowed(candidate.uid,e,candidate.sid) THEN
    INSERT INTO notification_inbox(organization_id,event_id,user_id,student_id) VALUES(e.organization_id,e.id,candidate.uid,candidate.sid) ON CONFLICT DO NOTHING;
   END IF;
  END LOOP;
  UPDATE notification_events SET dispatched_at=now() WHERE id=e.id AND organization_id=e.organization_id; processed:=processed+1;
 END LOOP;
 RETURN processed;
END $$;

CREATE FUNCTION app.notification_inbox(action text DEFAULT 'list',nid uuid DEFAULT NULL,filter_kind text DEFAULT NULL,only_unread boolean DEFAULT false,after_id uuid DEFAULT NULL,page_size integer DEFAULT 20) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE result jsonb; unread integer;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM users WHERE organization_id=app.org_id() AND id=app.user_id() AND role=app.role() AND status='active' AND deleted_at IS NULL) THEN RAISE EXCEPTION 'account unavailable' USING ERRCODE='42501'; END IF;
 IF action='status' THEN
  IF app.role()<>'super_admin' THEN RAISE EXCEPTION 'administrator required' USING ERRCODE='42501'; END IF;
  RETURN (SELECT jsonb_build_object('pendingEvents',count(*) FILTER(WHERE dispatched_at IS NULL),'oldestPendingAt',min(created_at) FILTER(WHERE dispatched_at IS NULL),'lastDispatchedAt',max(dispatched_at)) FROM notification_events WHERE organization_id=app.org_id());
 END IF;
 IF action NOT IN('list','read','read_all') OR page_size NOT BETWEEN 1 AND 100 OR (filter_kind IS NOT NULL AND filter_kind NOT IN('site','homework','billing')) THEN RAISE EXCEPTION 'invalid inbox request' USING ERRCODE='23514'; END IF;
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
   'title',CASE WHEN e.kind='site_request' THEN (SELECT CASE WHEN kind='visit' THEN 'طلب زيارة جديد' ELSE 'طلب تواصل جديد' END FROM site_enquiries WHERE id=e.entity_id AND organization_id=e.organization_id)
    WHEN e.kind LIKE 'homework_%' THEN (SELECT title FROM lms_lessons WHERE id=e.entity_id AND organization_id=e.organization_id) ELSE 'استحقاق مالي' END,
   'dueAt',CASE WHEN e.kind LIKE 'homework_%' THEN (SELECT homework_due_at::text FROM lms_lessons WHERE id=e.entity_id AND organization_id=e.organization_id) WHEN e.kind LIKE 'invoice_%' THEN (SELECT due_on::text FROM invoices WHERE id=e.entity_id AND organization_id=e.organization_id) END,
   'outstandingMinor',CASE WHEN e.kind LIKE 'invoice_%' THEN (SELECT outstanding_minor::text FROM invoice_balances WHERE invoice_id=e.entity_id) END,
   'currency',CASE WHEN e.kind LIKE 'invoice_%' THEN (SELECT currency FROM invoices WHERE id=e.entity_id AND organization_id=e.organization_id) END,
   'stage',e.stage) AS row
  FROM notification_inbox n JOIN notification_events e ON e.organization_id=n.organization_id AND e.id=n.event_id
  WHERE n.organization_id=app.org_id() AND n.user_id=app.user_id() AND (NOT only_unread OR n.read_at IS NULL)
   AND (action<>'list' OR nid IS NULL OR n.id=nid)
   AND (after_id IS NULL OR n.id<after_id) AND (filter_kind IS NULL OR (filter_kind='site' AND e.kind='site_request') OR (filter_kind='homework' AND e.kind LIKE 'homework_%') OR (filter_kind='billing' AND e.kind LIKE 'invoice_%'))
   AND app.notification_allowed(n.user_id,e,n.student_id) ORDER BY n.id DESC LIMIT page_size
 ) rows;
 RETURN jsonb_build_object('items',result,'unreadCount',unread);
END $$;

REVOKE ALL ON FUNCTION app.notification_family_link(uuid,uuid),app.notification_homework_version(text,timestamptz),app.notification_allowed(uuid,notification_events,uuid),app.guard_notification_configuration(),app.capture_notification_event(),app.dispatch_notification_events(integer),app.notification_inbox(text,uuid,text,boolean,uuid,integer) FROM PUBLIC,app_user,app_readonly;
GRANT EXECUTE ON FUNCTION app.dispatch_notification_events(integer),app.notification_inbox(text,uuid,text,boolean,uuid,integer) TO app_user;
