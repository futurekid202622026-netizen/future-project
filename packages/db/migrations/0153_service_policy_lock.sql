-- Correct policy serialization without granting UPDATE on the immutable header.
-- 0152 remains unchanged; the correction precedes any runtime selection.
-- Recovery follows the complete pre-policy snapshot and matching code.
CREATE OR REPLACE FUNCTION app.guard_service_policy_version() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE parent service_policies%ROWTYPE; next_number integer;
BEGIN
  IF app.role() IS DISTINCT FROM 'super_admin' OR app.user_id() IS NULL OR NEW.organization_id IS DISTINCT FROM app.org_id() THEN
    RAISE EXCEPTION 'policies require the current administrator' USING ERRCODE='42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('service-policy:'||NEW.policy_id::text,0));
  SELECT * INTO parent FROM service_policies p WHERE p.organization_id=NEW.organization_id AND p.id=NEW.policy_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'policy not found' USING ERRCODE='23514'; END IF;
  IF TG_OP='INSERT' THEN
    SELECT coalesce(max(v.version_number),0)+1 INTO next_number FROM service_policy_versions v WHERE v.organization_id=NEW.organization_id AND v.policy_id=NEW.policy_id;
    IF NEW.version_number IS DISTINCT FROM next_number OR NEW.status <> 'draft' OR NEW.revision <> 1 OR NEW.approved_at IS NOT NULL OR NEW.approved_by IS NOT NULL THEN
      RAISE EXCEPTION 'new policy versions must be sequential drafts' USING ERRCODE='23514';
    END IF;
    NEW.created_by:=app.user_id(); NEW.created_at:=now();
  ELSE
    IF OLD.status='approved' THEN RAISE EXCEPTION 'approved policy versions are immutable' USING ERRCODE='23001'; END IF;
    IF (NEW.id,NEW.organization_id,NEW.policy_id,NEW.version_number,NEW.created_at,NEW.created_by)
       IS DISTINCT FROM (OLD.id,OLD.organization_id,OLD.policy_id,OLD.version_number,OLD.created_at,OLD.created_by)
       OR NEW.revision IS DISTINCT FROM OLD.revision+1 THEN
      RAISE EXCEPTION 'policy identity or revision changed' USING ERRCODE='23514';
    END IF;
    IF NOT ((OLD.status IN ('draft','returned') AND NEW.status IN (OLD.status,'submitted')) OR
            (OLD.status='submitted' AND NEW.status IN ('returned','approved'))) THEN
      RAISE EXCEPTION 'invalid policy transition' USING ERRCODE='23514';
    END IF;
    IF NEW.status IS DISTINCT FROM OLD.status AND
       (NEW.content,NEW.owner_user_id,NEW.effective_from) IS DISTINCT FROM (OLD.content,OLD.owner_user_id,OLD.effective_from) THEN
      RAISE EXCEPTION 'save the draft before submitting it' USING ERRCODE='23514';
    END IF;
    IF OLD.status='submitted' AND (NEW.content,NEW.owner_user_id,NEW.effective_from) IS DISTINCT FROM (OLD.content,OLD.owner_user_id,OLD.effective_from) THEN
      RAISE EXCEPTION 'submitted policy content is locked' USING ERRCODE='23514';
    END IF;
  END IF;
  IF NEW.status IN ('submitted','approved') THEN
    IF length(btrim(NEW.content))=0 OR NEW.owner_user_id IS NULL OR NEW.effective_from IS NULL OR NEW.effective_from < app.organization_today() THEN
      RAISE EXCEPTION 'complete the policy content, owner and current or future effective date' USING ERRCODE='23514';
    END IF;
    PERFORM 1 FROM users u WHERE u.id=NEW.owner_user_id AND u.organization_id=NEW.organization_id AND u.role<>'parent' AND u.status='active' AND u.deleted_at IS NULL FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'policy owner must be active staff' USING ERRCODE='23514'; END IF;
    PERFORM 1 FROM education_services s WHERE s.id=parent.service_id AND s.organization_id=NEW.organization_id AND s.status='active' FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'policy requires an active service' USING ERRCODE='23514'; END IF;
    IF parent.branch_id IS NOT NULL THEN
      PERFORM 1 FROM branches b WHERE b.id=parent.branch_id AND b.organization_id=NEW.organization_id AND b.status='active' AND b.deleted_at IS NULL FOR SHARE;
      IF NOT FOUND THEN RAISE EXCEPTION 'policy requires an active branch' USING ERRCODE='23514'; END IF;
    END IF;
  END IF;
  IF NEW.status='approved' THEN NEW.approved_at:=now(); NEW.approved_by:=app.user_id();
  ELSE NEW.approved_at:=NULL; NEW.approved_by:=NULL; END IF;
  NEW.updated_at:=now(); NEW.updated_by:=app.user_id(); NEW.reason:=btrim(NEW.reason);
  RETURN NEW;
END $$;
