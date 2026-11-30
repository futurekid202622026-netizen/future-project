-- Explicit versioned course-registration choices; existing documents remain NULL.
-- This adds no enrollment, price, payment, seat allocation or account permission.
-- Recovery: retain0156 and later writes for reconciliation; restore a verified
-- complete0155 snapshot with matching code/profiles, or apply a forward fix.
CREATE FUNCTION app.course_registration_rules_valid(value jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
 SELECT value IS NULL OR coalesce(
  jsonb_typeof(value)='object'
  AND value ?& ARRAY['schemaVersion','groupSelection','seatConfirmation','learnerAccess']
  AND value - ARRAY['schemaVersion','groupSelection','seatConfirmation','learnerAccess']='{}'::jsonb
  AND value->'schemaVersion'='1'::jsonb
  AND value->'groupSelection' IN ('null'::jsonb,'"family_choice"'::jsonb,'"staff_assignment"'::jsonb)
  AND value->'seatConfirmation' IN ('null'::jsonb,'"before_payment"'::jsonb,'"after_payment"'::jsonb)
  AND value->'learnerAccess' IN ('null'::jsonb,'"family_only"'::jsonb,'"learner_allowed"'::jsonb),false)
$$;
CREATE FUNCTION app.course_registration_rules_complete(value jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
 SELECT value IS NOT NULL AND app.course_registration_rules_valid(value)
  AND value->>'groupSelection' IS NOT NULL
  AND value->>'seatConfirmation' IS NOT NULL
  AND value->>'learnerAccess' IS NOT NULL
$$;
ALTER TABLE service_policy_versions ADD COLUMN registration_rules jsonb
 CHECK(app.course_registration_rules_valid(registration_rules));

CREATE FUNCTION app.guard_policy_registration_rules() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE category text;
BEGIN
 -- Same serialization key as the existing policy lifecycle guard and API.
 PERFORM pg_advisory_xact_lock(hashtextextended('service-policy:'||NEW.policy_id::text,0));
 SELECT p.category INTO category FROM service_policies p
  WHERE p.organization_id=NEW.organization_id AND p.id=NEW.policy_id;
 IF NEW.registration_rules IS NOT NULL AND category IS DISTINCT FROM 'registration' THEN
  RAISE EXCEPTION 'course registration rules require a registration policy' USING ERRCODE='23514';
 END IF;
 IF TG_OP='UPDATE' AND NEW.registration_rules IS DISTINCT FROM OLD.registration_rules
  AND (OLD.status NOT IN('draft','returned') OR NEW.status IS DISTINCT FROM OLD.status) THEN
  RAISE EXCEPTION 'policy registration rules are locked; save the draft before submission' USING ERRCODE='23001';
 END IF;
 IF NEW.status IN('submitted','approved') AND NEW.registration_rules IS NOT NULL
  AND NOT app.course_registration_rules_complete(NEW.registration_rules) THEN
  RAISE EXCEPTION 'complete the course registration choices before submission' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER trg_guard_policy_registration_rules BEFORE INSERT OR UPDATE ON service_policy_versions
 FOR EACH ROW EXECUTE FUNCTION app.guard_policy_registration_rules();
