-- 0143 — organization education stages are independent of class names.
-- Existing classes remain unassigned; no stage or institution age policy is inferred.
-- Rollback: use a forward migration on shared databases. On guarded disposable
-- databases, remove the organization seed trigger, class stage column/trigger,
-- stage guard functions and education_stages before recreating the schema.

CREATE TABLE education_stages (
  id uuid PRIMARY KEY DEFAULT app.uuid_v7(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  age_min integer,
  age_max integer,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  sort_order integer NOT NULL DEFAULT 0 CHECK (sort_order BETWEEN 0 AND 10000),
  revision bigint NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid,
  deleted_at timestamptz,
  UNIQUE (organization_id, id),
  CHECK ((age_min IS NULL AND age_max IS NULL) OR
    (age_min IS NOT NULL AND age_max IS NOT NULL AND age_min BETWEEN 0 AND 18
      AND age_max BETWEEN age_min AND 18))
);
CREATE UNIQUE INDEX education_stages_name_uk
  ON education_stages (organization_id, app.normalize_arabic(btrim(name)))
  WHERE deleted_at IS NULL;
SELECT app.attach_standard_triggers('education_stages');
CREATE TRIGGER trg_edit_revision BEFORE UPDATE ON education_stages
  FOR EACH ROW EXECUTE FUNCTION app.bump_edit_revision();

-- Owner-only backfill inside this migration transaction. RLS stays enabled for
-- runtime roles; FORCE is restored before commit, including on rollback failure.
ALTER TABLE organizations NO FORCE ROW LEVEL SECURITY;
INSERT INTO education_stages (organization_id, name, sort_order)
SELECT o.id, defaults.name, defaults.sort_order
FROM organizations o CROSS JOIN (VALUES ('Pre', 0), ('KG1', 1), ('KG2', 2)) AS defaults(name, sort_order);
ALTER TABLE organizations FORCE ROW LEVEL SECURITY;

SELECT app.enable_rls('education_stages');
CREATE POLICY education_stages_read ON education_stages FOR SELECT
  USING (app.role() IN ('super_admin', 'branch_manager', 'teacher', 'accountant')
    AND app.has_permission('classes'));
CREATE POLICY education_stages_custom_read ON education_stages FOR SELECT
  USING (app.custom_can('classes', 'classes.read'));
CREATE POLICY education_stages_admin ON education_stages FOR ALL
  USING (app.role() = 'super_admin' AND app.has_permission('classes'))
  WITH CHECK (app.role() = 'super_admin' AND app.has_permission('classes'));
-- New organizations are provisioned by app_owner under their own org context.
CREATE POLICY education_stages_provision ON education_stages FOR INSERT TO app_owner
  WITH CHECK (name IN ('Pre', 'KG1', 'KG2') AND age_min IS NULL AND age_max IS NULL
    AND status = 'active' AND revision = 1 AND deleted_at IS NULL);
GRANT SELECT, INSERT, UPDATE, DELETE ON education_stages TO app_user;
GRANT SELECT ON education_stages TO app_readonly;

CREATE FUNCTION app.seed_education_stages() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF current_user = 'app_owner' THEN
    INSERT INTO education_stages (organization_id, name, sort_order)
    VALUES (NEW.id, 'Pre', 0), (NEW.id, 'KG1', 1), (NEW.id, 'KG2', 2);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_seed_education_stages AFTER INSERT ON organizations
  FOR EACH ROW EXECUTE FUNCTION app.seed_education_stages();

ALTER TABLE classes ADD COLUMN education_stage_id uuid;
ALTER TABLE classes ADD CONSTRAINT classes_education_stage_fk
  FOREIGN KEY (organization_id, education_stage_id)
  REFERENCES education_stages (organization_id, id) ON DELETE RESTRICT;
CREATE INDEX classes_education_stage_idx ON classes (organization_id, education_stage_id)
  WHERE education_stage_id IS NOT NULL;

-- Assignment and catalog mutations share this transaction lock. It avoids
-- UPDATE-policy row locks on catalog metadata for branch/class writers.
CREATE FUNCTION app.guard_class_education_stage() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.education_stage_id IS NOT NULL AND
    (TG_OP = 'INSERT' OR NEW.education_stage_id IS DISTINCT FROM OLD.education_stage_id) THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('education-stage:' || NEW.education_stage_id::text, 0));
    IF NOT EXISTS (SELECT 1 FROM education_stages s
      WHERE s.id = NEW.education_stage_id AND s.organization_id = NEW.organization_id
        AND s.status = 'active' AND s.deleted_at IS NULL) THEN
      RAISE EXCEPTION 'Education stage must be active and belong to the organization'
        USING ERRCODE = '23514', CONSTRAINT = 'classes_education_stage_active';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_class_education_stage BEFORE INSERT OR UPDATE OF education_stage_id ON classes
  FOR EACH ROW EXECUTE FUNCTION app.guard_class_education_stage();

CREATE FUNCTION app.guard_education_stage_removal() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('education-stage:' || OLD.id::text, 0));
  IF (TG_OP = 'DELETE' OR (NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL))
    AND EXISTS (SELECT 1 FROM classes c
      WHERE c.organization_id = OLD.organization_id AND c.education_stage_id = OLD.id) THEN
    RAISE EXCEPTION 'Education stage is still linked to a class; deactivate it instead'
      USING ERRCODE = '23503', CONSTRAINT = 'education_stage_in_use';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_education_stage_removal BEFORE UPDATE OR DELETE ON education_stages
  FOR EACH ROW EXECUTE FUNCTION app.guard_education_stage_removal();
