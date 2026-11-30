-- Subscription lifecycle keeps original enrollment, assignments and ledger immutable.
-- Recovery: complete rehearsed0174 baseline and compatible code, or forward repair.
CREATE TABLE service_subscription_changes(
 id uuid PRIMARY KEY DEFAULT app.uuid_v7(),organization_id uuid NOT NULL REFERENCES organizations(id),request_id uuid NOT NULL,enrollment_id uuid,request_revision bigint NOT NULL,revision bigint NOT NULL CHECK(revision>0),command_id uuid NOT NULL,
 learner_id uuid NOT NULL,service_id uuid NOT NULL,branch_id uuid NOT NULL,
 action text NOT NULL CHECK(action IN('cancel','terminate','transfer')),effective_on date NOT NULL,
 from_group_id uuid,group_id uuid,from_group_name text,group_name text,capacity_version_id uuid,capacity_limit integer,
 preview_hash text NOT NULL CHECK(preview_hash ~ '^[a-f0-9]{64}$'),reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 1000),
 created_at timestamptz NOT NULL DEFAULT now(),created_by uuid NOT NULL,
 UNIQUE(organization_id,id),UNIQUE(organization_id,request_id,revision),UNIQUE(organization_id,command_id),
 FOREIGN KEY(organization_id,request_id,request_revision) REFERENCES service_registration_request_versions(organization_id,request_id,revision),
 FOREIGN KEY(organization_id,enrollment_id) REFERENCES service_enrollments(organization_id,id),FOREIGN KEY(organization_id,learner_id) REFERENCES learners(organization_id,id),FOREIGN KEY(organization_id,service_id) REFERENCES education_services(organization_id,id),FOREIGN KEY(organization_id,branch_id) REFERENCES branches(organization_id,id),FOREIGN KEY(organization_id,group_id) REFERENCES service_groups(organization_id,id),FOREIGN KEY(organization_id,capacity_version_id) REFERENCES service_offer_versions(organization_id,id),
 CHECK((action='transfer' AND group_id IS NOT NULL AND capacity_version_id IS NOT NULL AND capacity_limit IS NOT NULL) OR(action<>'transfer' AND group_id IS NULL AND capacity_version_id IS NULL AND capacity_limit IS NULL))
);
SELECT app.enable_rls('service_subscription_changes');SELECT app.make_append_only('service_subscription_changes');
CREATE POLICY subscription_change_read ON service_subscription_changes FOR SELECT TO app_user USING(app.role()='super_admin' AND app.learner_identity_read() AND app.has_permission('services.read') AND app.has_permission('finance') AND app.has_permission('finance.read'));
CREATE POLICY subscription_change_insert ON service_subscription_changes FOR INSERT TO app_user WITH CHECK(app.role()='super_admin' AND app.learner_identity_read() AND app.learner_identity_write() AND app.has_permission('services.read') AND app.has_permission('finance') AND app.has_permission('finance.read'));
CREATE POLICY subscription_change_owner_read ON service_subscription_changes FOR SELECT TO app_owner USING(organization_id=app.org_id());GRANT SELECT,INSERT ON service_subscription_changes TO app_user;
-- Each newest command replaces only the future from its effective day. Past facts stay intact.
CREATE VIEW service_enrollment_periods WITH(security_invoker=true) AS
WITH bounds AS(
 SELECT e.organization_id,e.id,e.starts_on AS day FROM service_enrollments e
 UNION SELECT e.organization_id,e.id,c.effective_on FROM service_enrollments e JOIN service_subscription_changes c ON c.organization_id=e.organization_id AND c.request_id=e.request_id WHERE c.effective_on>=e.starts_on AND(c.effective_on<=e.ends_on OR e.ends_on IS NULL)
),ranges AS(SELECT *,lead(day) OVER(PARTITION BY organization_id,id ORDER BY day) AS next_day FROM bounds)
SELECT e.organization_id,e.id AS enrollment_id,e.request_id,e.learner_id,e.service_id,e.branch_id,
 CASE WHEN change.action='transfer' THEN change.group_id ELSE coalesce(ass.group_id,e.group_id) END AS group_id,
 r.day AS starts_on,least(e.ends_on,r.next_day-1) AS ends_on
FROM ranges r JOIN service_enrollments e ON e.organization_id=r.organization_id AND e.id=r.id
LEFT JOIN service_group_assignments ass ON ass.organization_id=e.organization_id AND ass.enrollment_id=e.id
LEFT JOIN LATERAL(SELECT c.action,c.group_id FROM service_subscription_changes c WHERE c.organization_id=e.organization_id AND c.request_id=e.request_id AND c.effective_on<=r.day ORDER BY revision DESC LIMIT 1) change ON true
WHERE coalesce(change.action,'') NOT IN('cancel','terminate') AND(least(e.ends_on,r.next_day-1) IS NULL OR least(e.ends_on,r.next_day-1)>=r.day);
GRANT SELECT ON service_enrollment_periods TO app_user;
CREATE FUNCTION app.service_subscription_cutoff(rid uuid) RETURNS date LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT min(effective_on) FROM service_subscription_changes WHERE organization_id=app.org_id() AND request_id=rid AND action IN('cancel','terminate')
$$;
CREATE FUNCTION app.service_group_seat_usage_excluding(gid uuid,from_date date,to_date date,excluded uuid) RETURNS integer LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
 WITH seats AS(SELECT p.starts_on,p.ends_on FROM service_enrollment_periods p WHERE p.organization_id=app.org_id() AND p.group_id=gid AND(excluded IS NULL OR p.enrollment_id<>excluded)),points AS(SELECT from_date AS day UNION SELECT starts_on FROM seats WHERE starts_on>=from_date AND starts_on<=coalesce(to_date,'infinity'::date)) SELECT coalesce(max((SELECT count(*) FROM seats s WHERE s.starts_on<=p.day AND coalesce(s.ends_on,'infinity'::date)>=p.day)),0)::integer FROM points p
$$;
CREATE OR REPLACE FUNCTION app.service_group_seat_usage(gid uuid,from_date date,to_date date) RETURNS integer LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS $$ SELECT app.service_group_seat_usage_excluding(gid,from_date,to_date,NULL) $$;
CREATE FUNCTION app.service_subscription_review(rid uuid,operation text,from_day date,target uuid,note text) RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE h service_registration_requests%ROWTYPE;v service_registration_request_versions%ROWTYPE;en service_enrollments%ROWTYPE;g service_groups%ROWTYPE;cap service_offer_versions%ROWTYPE;source uuid;current_revision bigint;cutoff date;blockers text[]:='{}';used integer;paid bigint;totals jsonb;result jsonb;age integer;today date:=app.organization_today();
BEGIN
 IF app.role() IS DISTINCT FROM 'super_admin' OR NOT EXISTS(SELECT 1 FROM users WHERE organization_id=app.org_id() AND id=app.user_id() AND role='super_admin' AND status='active' AND deleted_at IS NULL) OR NOT app.learner_identity_read() OR NOT app.learner_identity_write() OR NOT app.has_permission('services.read') OR NOT app.has_permission('finance.read') OR NOT app.has_permission('finance') THEN RAISE EXCEPTION 'authorized registration administrator required' USING ERRCODE='42501';END IF;
 SELECT * INTO h FROM service_registration_requests WHERE organization_id=app.org_id() AND id=rid;IF NOT FOUND THEN RAISE EXCEPTION 'request unavailable' USING ERRCODE='P0002';END IF;
 SELECT * INTO v FROM service_registration_request_versions WHERE organization_id=h.organization_id AND request_id=h.id ORDER BY revision DESC LIMIT 1;
 SELECT * INTO en FROM service_enrollments WHERE organization_id=h.organization_id AND request_id=h.id;
 SELECT coalesce(max(revision),0) INTO current_revision FROM service_subscription_changes WHERE organization_id=h.organization_id AND request_id=h.id;
 cutoff:=app.service_subscription_cutoff(h.id);
 IF operation NOT IN('cancel','terminate','transfer') OR operation IS NULL OR from_day IS NULL OR length(btrim(coalesce(note,''))) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'complete the operation date and reason' USING ERRCODE='23514';END IF;
 IF from_day<today THEN blockers:=array_append(blockers,'past_date');END IF;
 IF v.ends_on IS NOT NULL AND from_day>v.ends_on+1 THEN blockers:=array_append(blockers,'period_ended');END IF;
 IF cutoff IS NOT NULL AND(operation='transfer' OR from_day>=cutoff) THEN blockers:=array_append(blockers,'already_closing');END IF;
 IF operation='cancel' AND v.starts_on IS NOT NULL AND(from_day>v.starts_on OR today>v.starts_on) THEN blockers:=array_append(blockers,'use_termination');END IF;
 IF operation='terminate' AND(en.id IS NULL OR from_day<en.starts_on) THEN blockers:=array_append(blockers,'confirmed_registration_required');END IF;
 SELECT p.group_id INTO source FROM service_enrollment_periods p WHERE p.organization_id=h.organization_id AND p.enrollment_id=en.id AND p.starts_on<=from_day AND(p.ends_on IS NULL OR p.ends_on>=from_day) LIMIT 1;
 IF operation='transfer' THEN
  IF en.id IS NULL OR source IS NULL OR from_day<en.starts_on OR(en.ends_on IS NOT NULL AND from_day>en.ends_on) THEN blockers:=array_append(blockers,'assigned_registration_required');END IF;
  IF target IS NULL OR target IS NOT DISTINCT FROM source THEN blockers:=array_append(blockers,'different_group_required');END IF;
  SELECT * INTO g FROM service_groups WHERE organization_id=h.organization_id AND id=target AND service_id=h.service_id AND branch_id=h.branch_id;
  IF NOT FOUND OR g.status<>'active' OR NOT EXISTS(SELECT 1 FROM education_services s JOIN branches b ON b.organization_id=s.organization_id WHERE s.organization_id=h.organization_id AND s.id=h.service_id AND s.status='active' AND b.id=h.branch_id AND b.status='active' AND b.deleted_at IS NULL) THEN blockers:=array_append(blockers,'inactive_destination');END IF;
  SELECT ov.* INTO cap FROM service_offers o JOIN service_offer_versions ov ON ov.organization_id=o.organization_id AND ov.offer_id=o.id WHERE o.organization_id=h.organization_id AND o.service_id=h.service_id AND o.branch_id=h.branch_id AND o.group_id=target AND ov.status='approved' AND ov.effective_from<=today ORDER BY ov.version_number DESC LIMIT 1;
  IF NOT FOUND THEN blockers:=array_append(blockers,'capacity_unavailable');
  ELSE
   IF cap.definition->>'levelName' IS DISTINCT FROM v.level_name THEN blockers:=array_append(blockers,'level_mismatch');END IF;
   IF g.delivery_mode IS DISTINCT FROM v.offer_snapshot->>'deliveryMode' THEN blockers:=array_append(blockers,'delivery_mismatch');END IF;
   SELECT app.completed_age_months(dob,(cap.definition->>'ageOn')::date) INTO age FROM learners WHERE organization_id=h.organization_id AND id=h.learner_id;
   IF age IS NULL OR age<(cap.definition->>'minAgeMonths')::integer OR(cap.definition->>'ageMaxMode'='bounded' AND age>(cap.definition->>'maxAgeMonths')::integer) THEN blockers:=array_append(blockers,'age_ineligible');END IF;
   IF(cap.definition->>'startsOn')::date>from_day OR(cap.definition->>'endsOn' IS NOT NULL AND(en.ends_on IS NULL OR en.ends_on>(cap.definition->>'endsOn')::date)) THEN blockers:=array_append(blockers,'period_ineligible');END IF;
   used:=app.service_group_seat_usage_excluding(target,from_day,en.ends_on,en.id);IF used>=(cap.definition->>'capacity')::integer THEN blockers:=array_append(blockers,'group_full');END IF;
  END IF;
  SELECT coalesce(sum(amount_minor),0) INTO paid FROM payment_allocations WHERE organization_id=h.organization_id AND invoice_id=en.required_invoice_id;
  IF en.registration_rules->>'seatConfirmation'='after_payment' AND paid<en.required_payment_minor THEN blockers:=array_append(blockers,'payment_required');END IF;
 END IF;
 SELECT jsonb_build_object('currency',v.agreement->>'currency','invoiceCount',count(*),'billedMinor',coalesce(sum(b.billed_minor),0)::text,'paidMinor',coalesce(sum(b.paid_minor),0)::text,'outstandingMinor',coalesce(sum(b.outstanding_minor),0)::text) INTO totals FROM invoices i JOIN invoice_balances b ON b.invoice_id=i.id WHERE i.organization_id=h.organization_id AND i.reverses_invoice_id IS NULL AND(i.service_issue_id IN(SELECT id FROM service_invoice_issues WHERE organization_id=h.organization_id AND request_id=h.id) OR i.service_monthly_period_id IN(SELECT p.id FROM service_monthly_invoice_periods p JOIN service_monthly_agreements a ON a.organization_id=p.organization_id AND a.id=p.agreement_id WHERE a.organization_id=h.organization_id AND a.request_id=h.id));
 result:=jsonb_build_object('requestId',h.id,'learnerId',h.learner_id,'serviceId',h.service_id,'branchId',h.branch_id,'reviewedBy',app.user_id(),'revision',current_revision::text,'requestRevision',v.revision::text,'action',operation,'effectiveOn',from_day,'groupId',target,'sourceGroupId',source,'sourceGroupName',(SELECT name FROM service_groups WHERE organization_id=h.organization_id AND id=source),'groupName',g.name,'capacityVersionId',cap.id,'capacity',(cap.definition->>'capacity')::integer,'occupied',used,'eligible',cardinality(blockers)=0,'blockers',to_jsonb(blockers),'financial',totals,'reason',btrim(note),'today',today,'endsOn',en.ends_on);
 RETURN result||jsonb_build_object('fingerprint',encode(sha256(convert_to(result::text,'UTF8')),'hex'));
END $$;
CREATE FUNCTION app.guard_service_subscription_change() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE h service_registration_requests%ROWTYPE;en service_enrollments%ROWTYPE;review jsonb;gid uuid;offer_id uuid;
BEGIN
 IF app.role() IS DISTINCT FROM 'super_admin' OR NOT EXISTS(SELECT 1 FROM users WHERE organization_id=app.org_id() AND id=app.user_id() AND role='super_admin' AND status='active' AND deleted_at IS NULL) OR NOT app.learner_identity_write() OR NOT app.has_permission('finance.read') OR NOT app.has_permission('services.read') THEN RAISE EXCEPTION 'authorized registration administrator required' USING ERRCODE='42501';END IF;
 IF NEW.organization_id IS DISTINCT FROM app.org_id() THEN RAISE EXCEPTION 'tenant mismatch' USING ERRCODE='42501';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('service-request:'||NEW.request_id::text,0));
 SELECT * INTO h FROM service_registration_requests WHERE organization_id=NEW.organization_id AND id=NEW.request_id;IF NOT FOUND THEN RAISE EXCEPTION 'request unavailable' USING ERRCODE='23514';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('service-enrollment-learner:'||NEW.organization_id::text||':'||h.learner_id::text||':'||h.service_id::text,0));
 SELECT * INTO en FROM service_enrollments WHERE organization_id=NEW.organization_id AND request_id=h.id;
 FOR gid IN SELECT DISTINCT x FROM(SELECT group_id AS x FROM service_enrollment_periods WHERE organization_id=NEW.organization_id AND request_id=h.id UNION SELECT NEW.group_id) q WHERE x IS NOT NULL ORDER BY x LOOP PERFORM pg_advisory_xact_lock(hashtextextended('service-group-seats:'||NEW.organization_id::text||':'||gid::text,0));END LOOP;
 IF NEW.action='transfer' THEN
  SELECT id INTO offer_id FROM service_offers WHERE organization_id=NEW.organization_id AND group_id=NEW.group_id AND service_id=h.service_id AND branch_id=h.branch_id;
  IF offer_id IS NOT NULL THEN PERFORM pg_advisory_xact_lock(hashtextextended('service-offer:'||offer_id::text,0));END IF;
  PERFORM 1 FROM service_groups g JOIN education_services service ON service.organization_id=g.organization_id AND service.id=g.service_id JOIN branches b ON b.organization_id=g.organization_id AND b.id=g.branch_id WHERE g.organization_id=NEW.organization_id AND g.id=NEW.group_id FOR SHARE OF g,service,b;
  PERFORM 1 FROM learners WHERE organization_id=NEW.organization_id AND id=h.learner_id FOR SHARE;
  PERFORM pg_advisory_xact_lock(hashtextextended(en.required_invoice_id::text,0));
 END IF;
 review:=app.service_subscription_review(h.id,NEW.action,NEW.effective_on,NEW.group_id,NEW.reason);
 IF NEW.preview_hash IS DISTINCT FROM review->>'fingerprint' OR NEW.revision IS DISTINCT FROM(review->>'revision')::bigint+1 THEN RAISE EXCEPTION 'subscription review changed; review again' USING ERRCODE='40001';END IF;
 IF NOT(review->>'eligible')::boolean THEN RAISE EXCEPTION 'subscription operation blocked: %',review->'blockers' USING ERRCODE='23514';END IF;
 NEW.request_revision:=(review->>'requestRevision')::bigint;NEW.enrollment_id:=en.id;NEW.learner_id:=h.learner_id;NEW.service_id:=h.service_id;NEW.branch_id:=h.branch_id;NEW.from_group_id:=(review->>'sourceGroupId')::uuid;NEW.from_group_name:=review->>'sourceGroupName';NEW.group_name:=review->>'groupName';NEW.capacity_version_id:=(review->>'capacityVersionId')::uuid;NEW.capacity_limit:=(review->>'capacity')::integer;NEW.reason:=btrim(NEW.reason);NEW.created_at:=now();NEW.created_by:=app.user_id();RETURN NEW;
END $$;
CREATE TRIGGER trg_subscription_change_guard BEFORE INSERT ON service_subscription_changes FOR EACH ROW EXECUTE FUNCTION app.guard_service_subscription_change();

CREATE FUNCTION app.service_subscription_status(rid uuid) RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT jsonb_build_object('revision',(SELECT coalesce(max(revision),0)::text FROM service_subscription_changes WHERE organization_id=h.organization_id AND request_id=h.id),'cutoff',app.service_subscription_cutoff(h.id),'closingAction',(SELECT action FROM service_subscription_changes WHERE organization_id=h.organization_id AND request_id=h.id AND action IN('cancel','terminate') ORDER BY effective_on,revision DESC LIMIT 1),'state',CASE WHEN app.service_subscription_cutoff(h.id)<=app.organization_today() THEN CASE WHEN(SELECT action FROM service_subscription_changes WHERE organization_id=h.organization_id AND request_id=h.id AND action IN('cancel','terminate') ORDER BY effective_on,revision DESC LIMIT 1)='cancel' THEN 'cancelled' ELSE 'ended' END WHEN en.ends_on<app.organization_today() THEN 'ended' WHEN en.id IS NOT NULL THEN 'confirmed' ELSE 'draft' END,'groupId',p.group_id,'groupName',g.name)
 FROM service_registration_requests h LEFT JOIN service_enrollments en ON en.organization_id=h.organization_id AND en.request_id=h.id LEFT JOIN service_enrollment_periods p ON p.organization_id=en.organization_id AND p.enrollment_id=en.id AND p.starts_on<=greatest(app.organization_today(),en.starts_on) AND(p.ends_on IS NULL OR p.ends_on>=greatest(app.organization_today(),en.starts_on)) LEFT JOIN service_groups g ON g.organization_id=p.organization_id AND g.id=p.group_id WHERE h.organization_id=app.org_id() AND h.id=rid
$$;

CREATE OR REPLACE FUNCTION app.guard_service_enrollment() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE r service_registration_requests%ROWTYPE;v service_registration_request_versions%ROWTYPE;
 monthly service_monthly_agreements%ROWTYPE;
 issue service_invoice_issues%ROWTYPE;live service_offer_versions%ROWTYPE;first_invoice invoices%ROWTYPE;
 rules jsonb;required bigint;paid bigint;used integer;live_offer uuid;learner_dob date;age_months integer;
BEGIN
 IF app.service_subscription_cutoff(NEW.request_id) IS NOT NULL THEN RAISE EXCEPTION 'request has a closing operation; create a new registration' USING ERRCODE='23514';END IF;
 IF NEW.organization_id IS DISTINCT FROM app.org_id() OR app.role() IS DISTINCT FROM 'super_admin' OR app.user_id() IS NULL
  OR NOT app.learner_identity_read() OR NOT app.learner_identity_write() OR NOT app.has_permission('services.read') OR NOT app.has_permission('finance') OR NOT app.has_permission('finance.read') THEN RAISE EXCEPTION 'service confirmation requires the authorized administrator' USING ERRCODE='42501';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('service-request:'||NEW.request_id::text,0));
 SELECT * INTO r FROM service_registration_requests WHERE organization_id=NEW.organization_id AND id=NEW.request_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'service confirmation request not found' USING ERRCODE='23514';END IF;
 SELECT * INTO v FROM service_registration_request_versions WHERE organization_id=NEW.organization_id AND request_id=r.id ORDER BY revision DESC LIMIT 1;
 IF v.revision IS DISTINCT FROM NEW.request_revision THEN RAISE EXCEPTION 'service confirmation request revision changed' USING ERRCODE='23514';END IF;
 SELECT * INTO issue FROM service_invoice_issues WHERE organization_id=NEW.organization_id AND request_id=r.id AND request_revision=v.revision;
 IF v.agreement->>'billingModel'='monthly' THEN
  SELECT * INTO monthly FROM service_monthly_agreements WHERE organization_id=NEW.organization_id AND request_id=r.id AND request_revision=v.revision;
  IF NOT FOUND THEN RAISE EXCEPTION 'issue the first monthly period before confirming registration' USING ERRCODE='23514';END IF;
 ELSIF v.agreement->>'billingModel' IS DISTINCT FROM 'fixed_total' OR issue.id IS NULL THEN RAISE EXCEPTION 'issue the fixed total agreement before confirming registration' USING ERRCODE='23514';END IF;
 IF v.starts_on IS NULL OR (v.ends_on IS NULL AND monthly.id IS NULL) OR (v.ends_on IS NOT NULL AND v.ends_on<app.organization_today()) THEN RAISE EXCEPTION 'service confirmation requires a current or future dated group' USING ERRCODE='23514';END IF;
 rules:=v.policy_snapshot->'registrationRules';
 IF NOT coalesce(app.course_registration_rules_complete(rules),false) THEN RAISE EXCEPTION 'service confirmation requires saved complete registration rules' USING ERRCODE='23514';END IF;
 IF v.group_id IS NULL AND (rules->>'groupSelection' IS DISTINCT FROM 'staff_assignment' OR v.offer_snapshot->>'sourceGroupId' IS NULL OR v.offer_snapshot->>'deliveryMode' IS NULL) THEN RAISE EXCEPTION 'unassigned confirmation requires saved staff assignment rules and pricing source' USING ERRCODE='23514';END IF;
 -- A billed agreement's immutable approved snapshots remain authoritative even
 -- after a new price/rules version. Only operational capacity is read live.
 IF v.offer_snapshot IS NULL OR v.policy_snapshot->>'status' IS DISTINCT FROM 'approved'
  OR NOT EXISTS(SELECT 1 FROM service_offer_versions WHERE organization_id=NEW.organization_id AND id=v.offer_version_id AND status='approved') THEN RAISE EXCEPTION 'service confirmation requires an approved billed agreement' USING ERRCODE='23514';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('service-enrollment-learner:'||NEW.organization_id::text||':'||r.learner_id::text||':'||r.service_id::text,0));
 IF v.group_id IS NOT NULL THEN
 PERFORM pg_advisory_xact_lock(hashtextextended('service-group-seats:'||NEW.organization_id::text||':'||v.group_id::text,0));
 SELECT o.id INTO live_offer FROM service_offers o WHERE o.organization_id=NEW.organization_id AND o.group_id=v.group_id AND o.service_id=r.service_id AND o.branch_id=r.branch_id;
 IF live_offer IS NULL THEN RAISE EXCEPTION 'service confirmation requires an active group plan' USING ERRCODE='23514';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('service-offer:'||live_offer::text,0));
 SELECT * INTO live FROM service_offer_versions WHERE organization_id=NEW.organization_id AND offer_id=live_offer AND status='approved' AND effective_from<=app.organization_today() ORDER BY version_number DESC LIMIT 1;
 IF NOT FOUND THEN RAISE EXCEPTION 'service confirmation requires an effective capacity plan' USING ERRCODE='23514';END IF;
 END IF;
 PERFORM 1 FROM education_services s JOIN service_groups g ON g.organization_id=s.organization_id AND g.service_id=s.id JOIN branches b ON b.organization_id=g.organization_id AND b.id=g.branch_id
  WHERE s.organization_id=NEW.organization_id AND s.id=r.service_id AND s.status='active' AND g.id=app.service_request_operational_group(v.request_id,v.revision) AND g.branch_id=r.branch_id AND g.status='active' AND b.status='active' AND b.deleted_at IS NULL FOR SHARE OF s,g,b;
 IF NOT FOUND THEN RAISE EXCEPTION 'service confirmation requires active service group and branch' USING ERRCODE='23514';END IF;
 SELECT dob INTO learner_dob FROM learners WHERE organization_id=NEW.organization_id AND id=r.learner_id FOR SHARE;
 age_months:=app.completed_age_months(learner_dob,(v.offer_snapshot->'definition'->>'ageOn')::date);
 IF age_months IS NULL OR age_months<(v.offer_snapshot->'definition'->>'minAgeMonths')::integer OR (v.offer_snapshot->'definition'->>'ageMaxMode'='bounded' AND age_months>(v.offer_snapshot->'definition'->>'maxAgeMonths')::integer) THEN RAISE EXCEPTION 'learner age is outside the saved plan' USING ERRCODE='23514';END IF;
 IF EXISTS(SELECT 1 FROM service_enrollment_periods e WHERE e.organization_id=NEW.organization_id AND e.learner_id=r.learner_id AND e.service_id=r.service_id AND e.starts_on<=coalesce(v.ends_on,'infinity'::date) AND coalesce(e.ends_on,'infinity'::date)>=v.starts_on) THEN RAISE EXCEPTION 'learner already has an overlapping registration for this service' USING ERRCODE='23514';END IF;
 IF v.group_id IS NOT NULL THEN
 used:=app.service_group_seat_usage(v.group_id,v.starts_on,v.ends_on);
 IF used>=(live.definition->>'capacity')::integer THEN RAISE EXCEPTION 'no service group seats remain for this period' USING ERRCODE='23514';END IF;
 END IF;
 IF monthly.id IS NOT NULL THEN
  SELECT i.* INTO first_invoice FROM service_monthly_invoice_periods p JOIN invoices i ON i.organization_id=p.organization_id AND i.service_monthly_period_id=p.id WHERE p.organization_id=NEW.organization_id AND p.agreement_id=monthly.id AND p.period_index=0 AND i.reverses_invoice_id IS NULL;
 ELSE
  SELECT * INTO first_invoice FROM invoices WHERE organization_id=NEW.organization_id AND service_issue_id=issue.id AND service_line=1 AND reverses_invoice_id IS NULL;
 END IF;
 IF NOT FOUND THEN RAISE EXCEPTION 'service confirmation invoice is missing' USING ERRCODE='23514';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(first_invoice.id::text,0));
 required:=CASE WHEN rules->>'seatConfirmation'='after_payment' THEN first_invoice.amount_minor ELSE 0 END;
 SELECT coalesce(sum(amount_minor),0) INTO paid FROM payment_allocations WHERE organization_id=NEW.organization_id AND invoice_id=first_invoice.id;
 IF paid<required THEN RAISE EXCEPTION 'pay the first agreed installment or full one time invoice before confirmation' USING ERRCODE='23514';END IF;
 IF (NEW.invoice_issue_id IS NOT NULL AND NEW.invoice_issue_id IS DISTINCT FROM issue.id)
  OR (NEW.monthly_agreement_id IS NOT NULL AND NEW.monthly_agreement_id IS DISTINCT FROM monthly.id)
  OR (NEW.learner_id IS NOT NULL AND NEW.learner_id IS DISTINCT FROM r.learner_id)
  OR (NEW.service_id IS NOT NULL AND NEW.service_id IS DISTINCT FROM r.service_id)
  OR (NEW.group_id IS NOT NULL AND NEW.group_id IS DISTINCT FROM v.group_id)
  OR (NEW.branch_id IS NOT NULL AND NEW.branch_id IS DISTINCT FROM r.branch_id)
  OR (NEW.starts_on IS NOT NULL AND NEW.starts_on IS DISTINCT FROM v.starts_on)
  OR (NEW.ends_on IS NOT NULL AND NEW.ends_on IS DISTINCT FROM v.ends_on)
  OR (NEW.registration_rules IS NOT NULL AND NEW.registration_rules IS DISTINCT FROM rules)
  OR (NEW.required_invoice_id IS NOT NULL AND NEW.required_invoice_id IS DISTINCT FROM first_invoice.id)
  OR (NEW.required_payment_minor IS NOT NULL AND NEW.required_payment_minor IS DISTINCT FROM required)
  OR (NEW.capacity_version_id IS NOT NULL AND NEW.capacity_version_id IS DISTINCT FROM live.id)
  OR (NEW.capacity_limit IS NOT NULL AND NEW.capacity_limit IS DISTINCT FROM (live.definition->>'capacity')::integer)
  OR (NEW.confirmed_by IS NOT NULL AND NEW.confirmed_by IS DISTINCT FROM app.user_id())
  OR NEW.confirmed_at IS DISTINCT FROM now() THEN RAISE EXCEPTION 'service confirmation facts are derived from the saved agreement' USING ERRCODE='23514';END IF;
 NEW.invoice_issue_id:=issue.id;NEW.monthly_agreement_id:=monthly.id;NEW.learner_id:=r.learner_id;NEW.service_id:=r.service_id;NEW.group_id:=v.group_id;NEW.branch_id:=r.branch_id;
 NEW.starts_on:=v.starts_on;NEW.ends_on:=v.ends_on;NEW.registration_rules:=rules;NEW.required_invoice_id:=first_invoice.id;NEW.required_payment_minor:=required;
 NEW.capacity_version_id:=live.id;NEW.capacity_limit:=(live.definition->>'capacity')::integer;NEW.confirmed_at:=now();NEW.confirmed_by:=app.user_id();NEW.reason:=btrim(NEW.reason);
 NEW.created_at:=now();NEW.created_by:=app.user_id();
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION app.guard_service_group_assignment() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE e service_enrollments%ROWTYPE;v service_registration_request_versions%ROWTYPE;
 g service_groups%ROWTYPE;live service_offer_versions%ROWTYPE;live_offer uuid;
 age_months integer;paid bigint;used integer;
BEGIN
 IF app.service_subscription_cutoff(NEW.request_id) IS NOT NULL THEN RAISE EXCEPTION 'request has a closing operation; create a new registration' USING ERRCODE='23514';END IF;
 IF NEW.organization_id IS DISTINCT FROM app.org_id() OR app.role() IS DISTINCT FROM 'super_admin' OR app.user_id() IS NULL
  OR NOT app.learner_identity_read() OR NOT app.learner_identity_write() OR NOT app.has_permission('services.read') OR NOT app.has_permission('finance') OR NOT app.has_permission('finance.read') THEN RAISE EXCEPTION 'service assignment requires the authorized administrator' USING ERRCODE='42501';END IF;
 IF EXISTS(SELECT 1 FROM service_enrollments x WHERE x.organization_id=NEW.organization_id AND x.id=NEW.enrollment_id AND app.service_subscription_cutoff(x.request_id) IS NOT NULL) THEN RAISE EXCEPTION 'registration is closing; cannot assign a group' USING ERRCODE='23514';END IF;
 SELECT * INTO e FROM service_enrollments WHERE organization_id=NEW.organization_id AND id=NEW.enrollment_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'confirmed registration not found' USING ERRCODE='23514';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('service-request:'||e.request_id::text,0));
 IF e.group_id IS NOT NULL OR EXISTS(SELECT 1 FROM service_group_assignments WHERE organization_id=NEW.organization_id AND enrollment_id=e.id) THEN RAISE EXCEPTION 'registration already has an assigned group' USING ERRCODE='23514';END IF;
 SELECT * INTO v FROM service_registration_request_versions WHERE organization_id=NEW.organization_id AND request_id=e.request_id ORDER BY revision DESC LIMIT 1;
 IF v.revision IS DISTINCT FROM e.request_revision OR v.group_id IS NOT NULL OR e.registration_rules->>'groupSelection' IS DISTINCT FROM 'staff_assignment' OR v.offer_snapshot->>'sourceGroupId' IS NULL OR v.offer_snapshot->>'deliveryMode' IS NULL THEN RAISE EXCEPTION 'registration does not permit a first staff assignment' USING ERRCODE='23514';END IF;
 IF e.ends_on IS NOT NULL AND e.ends_on<app.organization_today() THEN RAISE EXCEPTION 'registration period has ended' USING ERRCODE='23514';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('service-enrollment-learner:'||NEW.organization_id::text||':'||e.learner_id::text||':'||e.service_id::text,0));
 IF NEW.group_id IS NULL OR NEW.capacity_version_id IS NULL THEN RAISE EXCEPTION 'choose a group and its current capacity version' USING ERRCODE='23514';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('service-group-seats:'||NEW.organization_id::text||':'||NEW.group_id::text,0));
 SELECT o.id INTO live_offer FROM service_offers o WHERE o.organization_id=NEW.organization_id AND o.group_id=NEW.group_id AND o.service_id=e.service_id AND o.branch_id=e.branch_id;
 IF live_offer IS NULL THEN RAISE EXCEPTION 'destination group requires a plan in the same service and branch' USING ERRCODE='23514';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('service-offer:'||live_offer::text,0));
 SELECT * INTO live FROM service_offer_versions WHERE organization_id=NEW.organization_id AND offer_id=live_offer AND status='approved' AND effective_from<=app.organization_today() ORDER BY version_number DESC LIMIT 1;
 IF NOT FOUND OR NEW.capacity_version_id IS DISTINCT FROM live.id THEN RAISE EXCEPTION 'destination capacity plan changed; refresh the available groups' USING ERRCODE='23514';END IF;
 SELECT g0.* INTO g FROM education_services s JOIN service_groups g0 ON g0.organization_id=s.organization_id AND g0.service_id=s.id JOIN branches b ON b.organization_id=g0.organization_id AND b.id=g0.branch_id
  WHERE s.organization_id=NEW.organization_id AND s.id=e.service_id AND s.status='active' AND g0.id=NEW.group_id AND g0.branch_id=e.branch_id AND g0.status='active' AND b.status='active' AND b.deleted_at IS NULL FOR SHARE OF s,g0,b;
 IF NOT FOUND THEN RAISE EXCEPTION 'assignment requires active service group and branch' USING ERRCODE='23514';END IF;
 IF g.delivery_mode IS DISTINCT FROM v.offer_snapshot->>'deliveryMode' THEN RAISE EXCEPTION 'destination delivery mode does not match the saved agreement' USING ERRCODE='23514';END IF;
 IF live.definition->>'levelName' IS DISTINCT FROM v.level_name THEN RAISE EXCEPTION 'destination level does not match the saved agreement' USING ERRCODE='23514';END IF;
 IF (live.definition->>'startsOn')::date>e.starts_on OR ((live.definition->>'endsOn') IS NOT NULL AND (e.ends_on IS NULL OR (live.definition->>'endsOn')::date<e.ends_on)) THEN RAISE EXCEPTION 'destination plan does not cover the saved registration period' USING ERRCODE='23514';END IF;
 SELECT app.completed_age_months(dob,(live.definition->>'ageOn')::date) INTO age_months FROM learners WHERE organization_id=NEW.organization_id AND id=e.learner_id FOR SHARE;
 IF age_months IS NULL OR age_months<(live.definition->>'minAgeMonths')::integer OR (live.definition->>'ageMaxMode'='bounded' AND age_months>(live.definition->>'maxAgeMonths')::integer) THEN RAISE EXCEPTION 'learner age is outside the destination plan' USING ERRCODE='23514';END IF;
 used:=app.service_group_seat_usage(g.id,e.starts_on,e.ends_on);
 IF used>=(live.definition->>'capacity')::integer THEN RAISE EXCEPTION 'no service group seats remain for this period' USING ERRCODE='23514';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(e.required_invoice_id::text,0));
 SELECT coalesce(sum(amount_minor),0) INTO paid FROM payment_allocations WHERE organization_id=NEW.organization_id AND invoice_id=e.required_invoice_id;
 IF paid<e.required_payment_minor THEN RAISE EXCEPTION 'pay the first agreed installment or full one time invoice before assignment' USING ERRCODE='23514';END IF;
 IF (NEW.request_id IS NOT NULL AND NEW.request_id IS DISTINCT FROM e.request_id)
  OR (NEW.request_revision IS NOT NULL AND NEW.request_revision IS DISTINCT FROM e.request_revision)
  OR (NEW.learner_id IS NOT NULL AND NEW.learner_id IS DISTINCT FROM e.learner_id)
  OR (NEW.service_id IS NOT NULL AND NEW.service_id IS DISTINCT FROM e.service_id)
  OR (NEW.branch_id IS NOT NULL AND NEW.branch_id IS DISTINCT FROM e.branch_id)
  OR (NEW.group_name IS NOT NULL AND NEW.group_name IS DISTINCT FROM g.name)
  OR (NEW.delivery_mode IS NOT NULL AND NEW.delivery_mode IS DISTINCT FROM g.delivery_mode)
  OR (NEW.starts_on IS NOT NULL AND NEW.starts_on IS DISTINCT FROM e.starts_on)
  OR (NEW.ends_on IS NOT NULL AND NEW.ends_on IS DISTINCT FROM e.ends_on)
  OR (NEW.capacity_limit IS NOT NULL AND NEW.capacity_limit IS DISTINCT FROM (live.definition->>'capacity')::integer)
  OR (NEW.assigned_by IS NOT NULL AND NEW.assigned_by IS DISTINCT FROM app.user_id())
  OR NEW.assigned_at IS DISTINCT FROM now() THEN RAISE EXCEPTION 'assignment facts are derived from the confirmed registration' USING ERRCODE='23514';END IF;
 NEW.request_id:=e.request_id;NEW.request_revision:=e.request_revision;NEW.learner_id:=e.learner_id;NEW.service_id:=e.service_id;NEW.branch_id:=e.branch_id;
 NEW.group_name:=g.name;NEW.delivery_mode:=g.delivery_mode;NEW.starts_on:=e.starts_on;NEW.ends_on:=e.ends_on;
 NEW.capacity_limit:=(live.definition->>'capacity')::integer;NEW.assigned_at:=now();NEW.assigned_by:=app.user_id();
 NEW.reason:=btrim(NEW.reason);NEW.created_at:=now();NEW.created_by:=app.user_id();RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION app.service_monthly_period(rid uuid,request_revision bigint,p_index integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE v service_registration_request_versions%ROWTYPE;anchor date;base_month date;next_month date;
 canonical_start date;next_start date;covered_start date;covered_end date;full_days integer;covered_days integer;amount bigint;price bigint;
BEGIN
 IF p_index IS NULL OR p_index<0 OR p_index>1200 THEN RAISE EXCEPTION 'invalid monthly period index' USING ERRCODE='23514';END IF;
 SELECT * INTO v FROM service_registration_request_versions WHERE organization_id=app.org_id() AND request_id=rid AND revision=request_revision;
 IF NOT FOUND OR v.starts_on IS NULL OR v.agreement->>'billingModel' IS DISTINCT FROM 'monthly' OR v.agreement->>'paymentMode' IS DISTINCT FROM 'full'
  OR v.agreement->>'partialMonthBilling' IS NULL OR v.agreement->>'partialMonthBilling' NOT IN('full','prorated')
  OR (v.agreement->>'amountMinor')::bigint IS NULL OR (v.agreement->>'amountMinor')::bigint<=0 THEN RAISE EXCEPTION 'complete the monthly agreement and partial period rule before billing' USING ERRCODE='23514';END IF;
 v.ends_on:=least(v.ends_on,app.service_subscription_cutoff(rid)-1);
 anchor:=v.starts_on;price:=(v.agreement->>'amountMinor')::bigint;
 base_month:=(date_trunc('month',anchor)+make_interval(months=>p_index))::date;next_month:=(base_month+interval '1 month')::date;
 IF v.agreement->>'monthlyPeriod'='calendar' THEN canonical_start:=base_month;next_start:=next_month;
 ELSIF v.agreement->>'monthlyPeriod'='subscription_date' THEN
  canonical_start:=base_month+least(extract(day FROM anchor)::integer,extract(day FROM (base_month+interval '1 month'-interval '1 day'))::integer)-1;
  next_start:=next_month+least(extract(day FROM anchor)::integer,extract(day FROM (next_month+interval '1 month'-interval '1 day'))::integer)-1;
 ELSE RAISE EXCEPTION 'choose a monthly period basis before billing' USING ERRCODE='23514';END IF;
 IF canonical_start>DATE '9999-12-31' OR next_start>=DATE '10000-01-01' THEN RAISE EXCEPTION 'monthly period is outside the supported date range' USING ERRCODE='23514';END IF;
 covered_start:=greatest(canonical_start,anchor);covered_end:=least(next_start-1,coalesce(v.ends_on,next_start-1));
 IF covered_start>covered_end THEN RAISE EXCEPTION 'monthly period is outside the saved agreement dates' USING ERRCODE='23514';END IF;
 full_days:=next_start-canonical_start;covered_days:=covered_end-covered_start+1;
 amount:=CASE WHEN v.agreement->>'partialMonthBilling'='prorated' THEN floor((price::numeric*covered_days*2+full_days)/(full_days*2))::bigint ELSE price END;
 IF amount<=0 THEN RAISE EXCEPTION 'monthly partial period rounds below one minor unit; review the plan' USING ERRCODE='23514';END IF;
 RETURN jsonb_build_object('canonicalStart',canonical_start,'canonicalEnd',next_start-1,'startsOn',covered_start,'endsOn',covered_end,'fullDays',full_days,'coveredDays',covered_days,'amountMinor',amount,'isPartial',covered_days<>full_days);
END $$;
CREATE OR REPLACE FUNCTION app.guard_service_registration_request_version() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE parent service_registration_requests%ROWTYPE;next_revision bigint;
BEGIN
 IF app.service_subscription_cutoff(NEW.request_id) IS NOT NULL THEN RAISE EXCEPTION 'cancelled or closing request is immutable' USING ERRCODE='23514';END IF;
 IF NOT app.learner_identity_write() OR app.role() IS DISTINCT FROM 'super_admin' OR NEW.organization_id IS DISTINCT FROM app.org_id() THEN RAISE EXCEPTION 'service request changes require the administrator' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('service-request:'||NEW.request_id::text,0));
 SELECT * INTO parent FROM service_registration_requests WHERE organization_id=NEW.organization_id AND id=NEW.request_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'service request not found' USING ERRCODE='23514'; END IF;
 SELECT coalesce(max(revision),0)+1 INTO next_revision FROM service_registration_request_versions WHERE organization_id=NEW.organization_id AND request_id=NEW.request_id;
 IF NEW.revision IS DISTINCT FROM next_revision THEN RAISE EXCEPTION 'service request revision changed' USING ERRCODE='23514'; END IF;
 PERFORM 1 FROM education_services WHERE organization_id=NEW.organization_id AND id=parent.service_id AND status='active' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'service request requires an active service' USING ERRCODE='23514'; END IF;
 PERFORM 1 FROM branches WHERE organization_id=NEW.organization_id AND id=parent.branch_id AND status='active' AND deleted_at IS NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'service request requires an active branch' USING ERRCODE='23514'; END IF;
 NEW.group_name:=NULL;
 IF NEW.group_id IS NOT NULL THEN
  SELECT name INTO NEW.group_name FROM service_groups WHERE organization_id=NEW.organization_id AND id=NEW.group_id AND service_id=parent.service_id AND branch_id=parent.branch_id AND status='active' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'service request group does not match its service and branch' USING ERRCODE='23514'; END IF;
 END IF;
 NEW.policy_snapshot:=NULL;
 IF NEW.policy_id IS NOT NULL THEN
  SELECT jsonb_build_object('id',p.id,'name',p.name,'versionId',v.id,'versionNumber',v.version_number,'revision',v.revision::text,'status',v.status,'effectiveFrom',v.effective_from,'content',v.content,'registrationRules',v.registration_rules)
   INTO NEW.policy_snapshot FROM service_policies p JOIN service_policy_versions v ON v.organization_id=p.organization_id AND v.policy_id=p.id
   WHERE p.organization_id=NEW.organization_id AND p.id=NEW.policy_id AND v.id=NEW.policy_version_id AND p.service_id=parent.service_id AND p.category='registration' AND (p.branch_id IS NULL OR p.branch_id=parent.branch_id) FOR SHARE OF v;
  IF NOT FOUND THEN RAISE EXCEPTION 'service request policy version does not match its service and branch' USING ERRCODE='23514'; END IF;
 END IF;
 NEW.created_by:=app.user_id();NEW.created_at:=now();NEW.reason:=btrim(NEW.reason);RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION app.service_request_operational_group(rid uuid,rev bigint) RETURNS uuid
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
 SELECT coalesce((SELECT p.group_id FROM service_enrollments en JOIN service_enrollment_periods p ON p.organization_id=en.organization_id AND p.enrollment_id=en.id WHERE en.organization_id=v.organization_id AND en.request_id=v.request_id AND p.starts_on<=greatest(app.organization_today(),en.starts_on) AND(p.ends_on IS NULL OR p.ends_on>=greatest(app.organization_today(),en.starts_on)) LIMIT 1),a.group_id,v.group_id,CASE WHEN v.policy_snapshot->'registrationRules'->>'groupSelection'='staff_assignment' THEN (v.offer_snapshot->>'sourceGroupId')::uuid END)
 FROM service_registration_request_versions v LEFT JOIN service_group_assignments a ON a.organization_id=v.organization_id AND a.request_id=v.request_id AND a.request_revision=v.revision
 WHERE v.organization_id=app.org_id() AND v.request_id=rid AND v.revision=rev
$$;
CREATE OR REPLACE FUNCTION app.notification_announcement_access(uid uuid,a announcements) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE u users%ROWTYPE;r organization_roles%ROWTYPE;v staff_nursery_assignment_versions%ROWTYPE;sv staff_service_assignment_versions%ROWTYPE;mode text;service uuid;nursery boolean:=false;course boolean:=false;
BEGIN
 IF a.organization_id IS DISTINCT FROM app.org_id() OR a.status<>'published' THEN RETURN false; END IF;
 IF NOT EXISTS(SELECT 1 FROM branches WHERE organization_id=a.organization_id AND id=a.branch_id AND status='active' AND deleted_at IS NULL) THEN RETURN false; END IF;
 IF a.target_kind='class' AND NOT EXISTS(SELECT 1 FROM classes WHERE organization_id=a.organization_id AND id=a.class_id AND branch_id=a.branch_id AND status='active' AND deleted_at IS NULL) THEN RETURN false; END IF;
 IF a.target_kind='group' THEN
  SELECT g.service_id INTO service FROM service_groups g JOIN education_services s ON s.organization_id=g.organization_id AND s.id=g.service_id WHERE g.organization_id=a.organization_id AND g.id=a.group_id AND g.branch_id=a.branch_id AND g.status='active' AND s.status='active';
  IF NOT FOUND THEN RETURN false; END IF;
 END IF;
 SELECT * INTO u FROM users WHERE organization_id=a.organization_id AND id=uid AND status='active' AND deleted_at IS NULL;
 IF NOT FOUND THEN RETURN false; END IF;
 IF u.role='parent' THEN
  IF a.audience NOT IN('parents','both') THEN RETURN false; END IF;
  IF a.target_kind<>'group' THEN
   SELECT EXISTS(SELECT 1 FROM students s JOIN student_guardians sg ON sg.organization_id=s.organization_id AND sg.student_id=s.id JOIN guardians g ON g.organization_id=sg.organization_id AND g.id=sg.guardian_id
    LEFT JOIN LATERAL(SELECT * FROM guardian_nursery_rights_versions rights WHERE rights.organization_id=s.organization_id AND rights.student_id=s.id AND rights.guardian_id=g.id ORDER BY revision DESC LIMIT 1) rights ON true
    WHERE s.organization_id=a.organization_id AND s.branch_id=a.branch_id AND (a.target_kind='branch' OR s.class_id=a.class_id) AND s.status='active' AND s.deleted_at IS NULL
     AND g.user_id=uid AND g.deleted_at IS NULL AND sg.active AND sg.started_at<=now() AND sg.ended_at IS NULL
     AND (rights.revision IS NULL OR (rights.education AND rights.valid_from<=app.organization_today() AND (rights.valid_until IS NULL OR rights.valid_until>=app.organization_today())))) INTO nursery;
  END IF;
  IF a.target_kind<>'class' THEN
   SELECT EXISTS(SELECT 1 FROM service_enrollments en JOIN education_services s ON s.organization_id=en.organization_id AND s.id=en.service_id
    JOIN service_enrollment_periods membership ON membership.organization_id=en.organization_id AND membership.enrollment_id=en.id AND membership.starts_on<=greatest(app.organization_today(),en.starts_on) AND(membership.ends_on IS NULL OR membership.ends_on>=greatest(app.organization_today(),en.starts_on))
    WHERE en.organization_id=a.organization_id AND en.branch_id=a.branch_id AND s.status='active' AND (en.ends_on IS NULL OR en.ends_on>=app.organization_today())
     AND (a.target_kind='branch' OR membership.group_id=a.group_id) AND app.notification_registration_access(uid,en)) INTO course;
  END IF;
  RETURN nursery OR course;
 END IF;
 IF a.audience NOT IN('staff','both') THEN RETURN false; END IF;
 IF u.role='super_admin' THEN RETURN true; END IF;
 IF u.role NOT IN('branch_manager','teacher','accountant','custom_staff') THEN RETURN false; END IF;
 mode:=CASE WHEN u.role='teacher' THEN 'classes' ELSE 'branches' END;
 IF u.role='custom_staff' THEN
  SELECT * INTO r FROM organization_roles WHERE organization_id=u.organization_id AND id=u.custom_role_id AND status='active';
  IF NOT FOUND THEN RETURN false; END IF;mode:=r.scope_mode;
 END IF;
 IF a.target_kind<>'group' THEN
  SELECT * INTO v FROM staff_nursery_assignment_versions WHERE organization_id=u.organization_id AND user_id=uid ORDER BY revision DESC LIMIT 1;
  IF FOUND THEN
   IF (v.role,v.custom_role_id,v.scope_mode) IS NOT DISTINCT FROM (u.role,u.custom_role_id,mode) THEN
    SELECT EXISTS(SELECT 1 FROM staff_nursery_assignment_entries e WHERE e.organization_id=u.organization_id AND e.user_id=uid AND e.revision=v.revision AND e.branch_id=a.branch_id
     AND e.valid_from<=app.organization_today() AND (e.valid_until IS NULL OR e.valid_until>=app.organization_today()) AND (a.target_kind='branch' OR e.class_id=a.class_id OR u.role='branch_manager')) INTO nursery;
   END IF;
  ELSE
   SELECT EXISTS(SELECT 1 FROM user_branches b WHERE b.organization_id=u.organization_id AND b.user_id=uid AND b.branch_id=a.branch_id
    AND (a.target_kind='branch' OR u.role='branch_manager' OR (u.role='teacher' AND EXISTS(SELECT 1 FROM class_teachers c WHERE c.organization_id=u.organization_id AND c.user_id=uid AND c.class_id=a.class_id))
     OR (u.role='custom_staff' AND mode='classes' AND EXISTS(SELECT 1 FROM user_class_scopes c WHERE c.organization_id=u.organization_id AND c.user_id=uid AND c.class_id=a.class_id)))) INTO nursery;
  END IF;
 END IF;
 IF a.target_kind<>'class' AND NOT EXISTS(SELECT 1 FROM user_permission_overrides o WHERE o.organization_id=u.organization_id AND o.user_id=uid AND o.permission IN('services','services.read') AND NOT o.granted) THEN
  IF (u.role='custom_staff' AND 'services'=ANY(r.permissions) AND 'services.read'=ANY(r.permissions)) OR (u.role<>'custom_staff' AND (SELECT count(*) FROM user_permission_overrides o WHERE o.organization_id=u.organization_id AND o.user_id=uid AND o.permission IN('services','services.read') AND o.granted)=2) THEN
   SELECT * INTO sv FROM staff_service_assignment_versions WHERE organization_id=u.organization_id AND user_id=uid ORDER BY revision DESC LIMIT 1;
   IF FOUND AND (sv.role,sv.custom_role_id,sv.scope_mode) IS NOT DISTINCT FROM (u.role,u.custom_role_id,mode) THEN
    SELECT EXISTS(SELECT 1 FROM staff_service_assignment_entries e JOIN education_services s ON s.organization_id=e.organization_id AND s.id=e.service_id
     WHERE e.organization_id=u.organization_id AND e.user_id=uid AND e.revision=sv.revision AND e.branch_id=a.branch_id AND s.status='active'
      AND e.valid_from<=app.organization_today() AND (e.valid_until IS NULL OR e.valid_until>=app.organization_today())
      AND (a.target_kind='branch' OR (e.service_id=service AND (e.group_id=a.group_id OR (mode='branches' AND e.group_id IS NULL))))) INTO course;
   END IF;
  END IF;
 END IF;
 RETURN nursery OR course;
END $$;
CREATE OR REPLACE FUNCTION app.notification_timetable_access(uid uuid,s timetable_sessions) RETURNS boolean LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE a announcements%ROWTYPE;day date;
BEGIN
 IF s.superseded_by_plan_revision IS NOT NULL THEN RETURN false;END IF;
 IF s.organization_id IS DISTINCT FROM app.org_id() OR s.status NOT IN('scheduled','cancelled') THEN RETURN false;END IF;
 a.organization_id:=s.organization_id;a.branch_id:=s.branch_id;a.target_kind:=s.target_kind;a.class_id:=s.class_id;a.group_id:=s.group_id;a.audience:='both';a.status:='published';
 IF uid=app.user_id() AND app.role()<>'parent' THEN RETURN app.timetable_scope(s.branch_id,s.class_id,s.group_id);END IF;
 IF s.target_kind='group' AND EXISTS(SELECT 1 FROM users WHERE organization_id=s.organization_id AND id=uid AND role='parent' AND status='active' AND deleted_at IS NULL) THEN
  SELECT(s.starts_at AT TIME ZONE timezone)::date INTO day FROM organizations WHERE id=s.organization_id;
  RETURN EXISTS(SELECT 1 FROM service_enrollments en JOIN service_enrollment_periods membership ON membership.organization_id=en.organization_id AND membership.enrollment_id=en.id JOIN service_groups g ON g.organization_id=en.organization_id AND g.id=membership.group_id JOIN education_services service ON service.organization_id=en.organization_id AND service.id=en.service_id JOIN branches b ON b.organization_id=en.organization_id AND b.id=en.branch_id WHERE en.organization_id=s.organization_id AND g.id=s.group_id AND g.status='active' AND service.status='active' AND b.status='active' AND b.deleted_at IS NULL AND en.branch_id=s.branch_id AND membership.starts_on<=day AND(membership.ends_on IS NULL OR membership.ends_on>=day) AND app.notification_registration_access(uid,en));
 END IF;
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
CREATE TRIGGER trg_subscription_change_notice AFTER INSERT ON service_subscription_changes FOR EACH ROW EXECUTE FUNCTION app.capture_notification_event();
ALTER TABLE notification_events DROP CONSTRAINT notification_events_kind_check;ALTER TABLE notification_events ADD CONSTRAINT notification_events_kind_check CHECK(kind IN('site_request','homework_published','homework_changed','homework_reminder','invoice_issued','invoice_reminder','payment_received','payment_reversed','meeting_created','meeting_changed','meeting_cancelled','registration_confirmed','registration_waiting','registration_assigned','announcement_published','session_scheduled','session_changed','session_cancelled','session_plan_published','session_plan_changed','session_week_changed','attendance_arrived','attendance_departed','attendance_absent','attendance_corrected','evaluation_published','evaluation_changed','registration_transferred','registration_cancelled','registration_ended'));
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
CREATE OR REPLACE FUNCTION app.notification_inbox(action text DEFAULT 'list',nid uuid DEFAULT NULL,filter_kind text DEFAULT NULL,only_unread boolean DEFAULT false,after_id uuid DEFAULT NULL,page_size integer DEFAULT 20) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE result jsonb; unread integer;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM users WHERE organization_id=app.org_id() AND id=app.user_id() AND role=app.role() AND status='active' AND deleted_at IS NULL) THEN RAISE EXCEPTION 'account unavailable' USING ERRCODE='42501'; END IF;
 IF action='status' THEN
  IF app.role()<>'super_admin' THEN RAISE EXCEPTION 'administrator required' USING ERRCODE='42501'; END IF;
  RETURN (SELECT jsonb_build_object('pendingEvents',count(*) FILTER(WHERE dispatched_at IS NULL),'oldestPendingAt',min(created_at) FILTER(WHERE dispatched_at IS NULL),'lastDispatchedAt',max(dispatched_at)) FROM notification_events WHERE organization_id=app.org_id());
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
   'title',CASE WHEN e.kind='registration_transferred' THEN 'تغيير مجموعة الاشتراك' WHEN e.kind='registration_cancelled' THEN 'إلغاء الاشتراك' WHEN e.kind='registration_ended' THEN 'إنهاء الاشتراك' WHEN e.kind='evaluation_published' THEN 'تقرير تقييم شهري جديد' WHEN e.kind='evaluation_changed' THEN 'تحديث تقرير التقييم الشهري' WHEN e.kind='attendance_arrived' THEN 'تم تسجيل وصول الطفل' WHEN e.kind='attendance_departed' THEN 'تم تسجيل انصراف الطفل' WHEN e.kind='attendance_absent' THEN 'تم اعتماد غياب الطفل' WHEN e.kind='attendance_corrected' THEN 'تصحيح سجل الحضور' WHEN e.kind IN('session_plan_published','session_plan_changed','session_week_changed') THEN (SELECT title FROM timetable_plans WHERE organization_id=e.organization_id AND id=e.entity_id) WHEN e.kind LIKE 'session_%' THEN (SELECT title FROM timetable_sessions WHERE organization_id=e.organization_id AND id=e.entity_id) WHEN e.kind='announcement_published' THEN (SELECT title FROM announcements WHERE organization_id=e.organization_id AND id=e.entity_id) WHEN e.kind='site_request' THEN (SELECT CASE WHEN kind='visit' THEN 'طلب زيارة جديد' ELSE 'طلب تواصل جديد' END FROM site_enquiries WHERE id=e.entity_id AND organization_id=e.organization_id)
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
CREATE OR REPLACE FUNCTION app.guard_service_invoice_issue() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE r service_registration_requests%ROWTYPE;v service_registration_request_versions%ROWTYPE;a finance_ledger_accounts%ROWTYPE;
 o service_offer_versions%ROWTYPE;d jsonb;age_months integer;mode text;
BEGIN
 IF NEW.organization_id IS DISTINCT FROM app.org_id() OR app.role() IS DISTINCT FROM 'super_admin' OR app.user_id() IS NULL
  OR NOT app.learner_identity_read() OR NOT app.has_permission('services.read') OR NOT app.can_finance_operation('finance.issue') THEN RAISE EXCEPTION 'service invoice issue requires the authorized administrator' USING ERRCODE='42501';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('service-request:'||NEW.request_id::text,0));
 IF app.service_subscription_cutoff(NEW.request_id) IS NOT NULL THEN RAISE EXCEPTION 'cancelled or closing registration cannot start billing' USING ERRCODE='23514';END IF;
 SELECT * INTO r FROM service_registration_requests WHERE organization_id=NEW.organization_id AND id=NEW.request_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'service invoice request not found' USING ERRCODE='23514';END IF;
 SELECT * INTO v FROM service_registration_request_versions WHERE organization_id=NEW.organization_id AND request_id=r.id ORDER BY revision DESC LIMIT 1;
 IF v.revision IS DISTINCT FROM NEW.request_revision THEN RAISE EXCEPTION 'service invoice request revision changed' USING ERRCODE='23514';END IF;
 SELECT * INTO o FROM service_offer_versions WHERE organization_id=NEW.organization_id AND id=v.offer_version_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'service invoice requires a current approved plan' USING ERRCODE='23514';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('service-policy:'||o.policy_id::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('service-offer:'||o.offer_id::text,0));
 PERFORM 1 FROM education_services s JOIN service_groups g ON g.organization_id=s.organization_id AND g.service_id=s.id JOIN branches b ON b.organization_id=g.organization_id AND b.id=g.branch_id
  WHERE s.organization_id=NEW.organization_id AND s.id=r.service_id AND s.status='active' AND g.id=app.service_request_operational_group(v.request_id,v.revision) AND g.branch_id=r.branch_id AND g.status='active' AND b.status='active' AND b.deleted_at IS NULL FOR SHARE OF s,g,b;
 IF NOT FOUND OR NOT app.service_offer_current(v.offer_version_id) THEN RAISE EXCEPTION 'service invoice requires a current approved plan' USING ERRCODE='23514';END IF;
 d:=o.definition;
 SELECT app.completed_age_months(dob,(d->>'ageOn')::date) INTO age_months FROM learners WHERE organization_id=NEW.organization_id AND id=r.learner_id FOR SHARE;
 IF age_months IS NULL OR age_months<(d->>'minAgeMonths')::integer OR (d->>'ageMaxMode'='bounded' AND age_months>(d->>'maxAgeMonths')::integer) THEN RAISE EXCEPTION 'learner age is outside the approved plan' USING ERRCODE='23514';END IF;
 IF v.agreement->>'billingModel' IS DISTINCT FROM 'fixed_total' OR (v.agreement->>'amountMinor')::bigint IS NULL OR (v.agreement->>'amountMinor')::bigint<=0 THEN RAISE EXCEPTION 'service invoices currently require a positive fixed total agreement' USING ERRCODE='23514';END IF;
 IF v.starts_on IS NULL OR v.ends_on IS NULL OR (v.starts_on,v.ends_on) IS DISTINCT FROM ((d->>'startsOn')::date,(d->>'endsOn')::date) THEN RAISE EXCEPTION 'service request period does not match the approved plan' USING ERRCODE='23514';END IF;
 mode:=v.agreement->>'paymentMode';
 IF mode='full' THEN
  IF NEW.due_on IS NULL OR NEW.due_on<app.organization_today() THEN RAISE EXCEPTION 'choose a current or future invoice due date' USING ERRCODE='23514';END IF;
 ELSIF mode='installments' THEN
  IF NEW.due_on IS NOT NULL OR jsonb_array_length(v.agreement->'installments')=0
   OR EXISTS(SELECT 1 FROM jsonb_array_elements(v.agreement->'installments') i WHERE i->>'dueOn' IS NULL OR (i->>'dueOn')::date<app.organization_today() OR (i->>'amountMinor')::bigint IS NULL OR (i->>'amountMinor')::bigint<=0)
   OR (SELECT sum((i->>'amountMinor')::bigint) FROM jsonb_array_elements(v.agreement->'installments') i) IS DISTINCT FROM (v.agreement->>'amountMinor')::bigint THEN RAISE EXCEPTION 'complete a current or future installment schedule before issuance' USING ERRCODE='23514';END IF;
 ELSE RAISE EXCEPTION 'choose an agreed payment mode before issuance' USING ERRCODE='23514';END IF;
 SELECT * INTO a FROM finance_ledger_accounts WHERE organization_id=NEW.organization_id AND id=NEW.account_id;
 IF NOT FOUND OR a.kind<>'service' OR (a.learner_id,a.service_id,a.branch_id,a.currency::text) IS DISTINCT FROM (r.learner_id,r.service_id,r.branch_id,v.agreement->>'currency') THEN RAISE EXCEPTION 'service invoice account does not match the agreement' USING ERRCODE='23514';END IF;
 NEW.created_by:=app.user_id();NEW.created_at:=now();NEW.reason:=btrim(NEW.reason);RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION app.guard_service_monthly_agreement() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE r service_registration_requests%ROWTYPE;v service_registration_request_versions%ROWTYPE;o service_offer_versions%ROWTYPE;a finance_ledger_accounts%ROWTYPE;age_months integer;d jsonb;
BEGIN
 IF NEW.organization_id IS DISTINCT FROM app.org_id() OR app.role() IS DISTINCT FROM 'super_admin' OR app.user_id() IS NULL OR NOT app.learner_identity_read() OR NOT app.has_permission('services.read') OR NOT app.can_finance_operation('finance.issue') THEN RAISE EXCEPTION 'monthly billing requires the authorized administrator' USING ERRCODE='42501';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('service-request:'||NEW.request_id::text,0));
 IF app.service_subscription_cutoff(NEW.request_id) IS NOT NULL THEN RAISE EXCEPTION 'cancelled or closing registration cannot start billing' USING ERRCODE='23514';END IF;
 SELECT * INTO r FROM service_registration_requests WHERE organization_id=NEW.organization_id AND id=NEW.request_id;
 SELECT * INTO v FROM service_registration_request_versions WHERE organization_id=NEW.organization_id AND request_id=NEW.request_id ORDER BY revision DESC LIMIT 1;
 IF r.id IS NULL OR v.revision IS DISTINCT FROM NEW.request_revision THEN RAISE EXCEPTION 'monthly agreement request revision changed' USING ERRCODE='23514';END IF;
 IF EXISTS(SELECT 1 FROM service_invoice_issues WHERE request_id=r.id) THEN RAISE EXCEPTION 'request already has a fixed total issuance' USING ERRCODE='23514';END IF;
 SELECT * INTO o FROM service_offer_versions WHERE organization_id=NEW.organization_id AND id=v.offer_version_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'monthly agreement requires a current approved plan' USING ERRCODE='23514';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('service-policy:'||o.policy_id::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('service-offer:'||o.offer_id::text,0));
 IF NOT app.service_offer_current(v.offer_version_id) OR NOT app.service_offer_complete(o.definition) THEN RAISE EXCEPTION 'monthly agreement requires a current approved complete plan' USING ERRCODE='23514';END IF;
 d:=o.definition;
 IF v.agreement->>'billingModel' IS DISTINCT FROM 'monthly' OR v.starts_on IS NULL OR v.starts_on<(d->>'startsOn')::date
  OR ((d->>'endsOn') IS NOT NULL AND (v.starts_on>(d->>'endsOn')::date OR v.ends_on IS NULL OR v.ends_on>(d->>'endsOn')::date)) THEN RAISE EXCEPTION 'monthly agreement dates do not match the saved plan' USING ERRCODE='23514';END IF;
 PERFORM 1 FROM education_services s JOIN service_groups g ON g.organization_id=s.organization_id AND g.service_id=s.id JOIN branches b ON b.organization_id=g.organization_id AND b.id=g.branch_id WHERE s.organization_id=NEW.organization_id AND s.id=r.service_id AND s.status='active' AND g.id=app.service_request_operational_group(v.request_id,v.revision) AND g.branch_id=r.branch_id AND g.status='active' AND b.status='active' AND b.deleted_at IS NULL FOR SHARE OF s,g,b;
 IF NOT FOUND THEN RAISE EXCEPTION 'monthly billing requires active service group and branch' USING ERRCODE='23514';END IF;
 SELECT app.completed_age_months(dob,(d->>'ageOn')::date) INTO age_months FROM learners WHERE organization_id=NEW.organization_id AND id=r.learner_id FOR SHARE;
 IF age_months IS NULL OR age_months<(d->>'minAgeMonths')::integer OR (d->>'ageMaxMode'='bounded' AND age_months>(d->>'maxAgeMonths')::integer) THEN RAISE EXCEPTION 'learner age is outside the saved monthly plan' USING ERRCODE='23514';END IF;
 PERFORM app.service_monthly_period(r.id,v.revision,0);
 SELECT * INTO a FROM finance_ledger_accounts WHERE organization_id=NEW.organization_id AND id=NEW.account_id;
 IF NOT FOUND OR a.kind<>'service' OR (a.learner_id,a.service_id,a.branch_id,a.currency::text) IS DISTINCT FROM (r.learner_id,r.service_id,r.branch_id,v.agreement->>'currency') THEN RAISE EXCEPTION 'monthly account does not match the saved agreement' USING ERRCODE='23514';END IF;
 NEW.reason:=btrim(NEW.reason);NEW.created_at:=now();NEW.created_by:=app.user_id();RETURN NEW;
END $$;
