-- 0100 — row-level security helpers. Every policy file after this one uses them.
--
-- Rollback (dev/test only): DROP FUNCTION app.enable_rls(regclass), app.staff_in_my_branches(uuid),
--   app.student_visible(uuid), app.guardian_visible(uuid);
--
-- Model (see docs/ERD.md for the full matrix):
--   * a RESTRICTIVE policy on every table pins rows to the caller's organization;
--   * PERMISSIVE policies then grant access per role;
--   * no policy ⇒ no access; FORCE ROW LEVEL SECURITY also binds the table owner.
-- The caller's identity comes only from the app.* settings set by @fk/db withTenant.

-- Enables and forces RLS and adds the organization boundary. Used on every
-- table that has an organization_id column.
CREATE FUNCTION app.enable_rls(p_table regclass) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', p_table);
  EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', p_table);
  EXECUTE format(
    'CREATE POLICY tenant_boundary ON %s AS RESTRICTIVE FOR ALL USING (organization_id = app.org_id()) WITH CHECK (organization_id = app.org_id())',
    p_table);
END
$$;

-- The helpers below run as the CALLER (not security definer), so the row-level
-- security of the tables they read applies to them as well. "Visible to me" in a
-- policy therefore always means "visible under my own role's policies".

-- A staff member who works in at least one of my branches.
CREATE FUNCTION app.staff_in_my_branches(uid uuid) RETURNS boolean
LANGUAGE sql STABLE PARALLEL SAFE AS $$
  SELECT EXISTS (
    SELECT 1 FROM user_branches ub
    WHERE ub.user_id = uid AND ub.branch_id = ANY (app.branch_ids())
  )
$$;

-- The student is visible to me (my branch, my class or my child, by role).
CREATE FUNCTION app.student_visible(sid uuid) RETURNS boolean
LANGUAGE sql STABLE PARALLEL SAFE AS $$
  SELECT EXISTS (SELECT 1 FROM students s WHERE s.id = sid)
$$;

-- The guardian is visible to me.
CREATE FUNCTION app.guardian_visible(gid uuid) RETURNS boolean
LANGUAGE sql STABLE PARALLEL SAFE AS $$
  SELECT EXISTS (SELECT 1 FROM guardians g WHERE g.id = gid)
$$;
