-- Additive compare-and-save tokens for the two sensitive inline editors.
-- Exact bigint revisions change on every UPDATE, including maintenance and
-- legacy callers. They do not depend on timestamp precision or transaction time.
-- Rollback (dev/test only): DROP TRIGGER trg_edit_revision ON student_health;
-- DROP TRIGGER trg_edit_revision ON staff_profiles; DROP FUNCTION app.bump_edit_revision();
-- ALTER TABLE student_health DROP COLUMN revision; ALTER TABLE staff_profiles DROP COLUMN revision;
ALTER TABLE student_health ADD COLUMN revision bigint NOT NULL DEFAULT 1 CHECK (revision > 0);
ALTER TABLE staff_profiles ADD COLUMN revision bigint NOT NULL DEFAULT 1 CHECK (revision > 0);

CREATE FUNCTION app.bump_edit_revision() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.revision := OLD.revision + 1;
  RETURN NEW;
END
$$;

CREATE TRIGGER trg_edit_revision BEFORE UPDATE ON student_health
  FOR EACH ROW EXECUTE FUNCTION app.bump_edit_revision();
CREATE TRIGGER trg_edit_revision BEFORE UPDATE ON staff_profiles
  FOR EACH ROW EXECUTE FUNCTION app.bump_edit_revision();
