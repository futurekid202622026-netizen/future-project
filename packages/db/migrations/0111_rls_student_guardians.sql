-- 0111 — student_guardians (who may act for which child). Links are never deleted
-- (only a super admin may): ending a link keeps the history and revokes the
-- parent's access (finding M5).
--
-- Rollback (dev/test only): DROP FUNCTION app.is_my_guardian(uuid); DROP POLICY ... ON student_guardians; ALTER TABLE student_guardians DISABLE ROW LEVEL SECURITY;

SELECT app.enable_rls('student_guardians');

CREATE POLICY student_guardians_admin ON student_guardians FOR ALL
  USING (app.role() = 'super_admin') WITH CHECK (app.role() = 'super_admin');

-- Reads must not reference `guardians` (guardians' policies read this table).
CREATE POLICY student_guardians_staff_read ON student_guardians FOR SELECT
  USING (app.role() IN ('branch_manager', 'accountant', 'teacher') AND app.student_visible(student_id));

-- A parent sees only their own link to each child (never the other guardian's), and
-- this is also how their set of children (app.student_ids) is resolved at sign-in,
-- before it exists: so it cannot depend on app.student_ids.
CREATE FUNCTION app.is_my_guardian(gid uuid) RETURNS boolean
LANGUAGE sql STABLE PARALLEL SAFE AS $$
  SELECT EXISTS (SELECT 1 FROM guardians g WHERE g.id = gid AND g.user_id = app.user_id())
$$;

CREATE POLICY student_guardians_parent_read ON student_guardians FOR SELECT
  USING (app.role() = 'parent' AND active AND app.is_my_guardian(guardian_id));

CREATE POLICY student_guardians_manager_insert ON student_guardians FOR INSERT
  WITH CHECK (app.role() = 'branch_manager'
              AND app.student_visible(student_id)
              AND app.guardian_visible(guardian_id));

CREATE POLICY student_guardians_manager_update ON student_guardians FOR UPDATE
  USING (app.role() = 'branch_manager' AND app.student_visible(student_id))
  WITH CHECK (app.role() = 'branch_manager'
              AND app.student_visible(student_id)
              AND app.guardian_visible(guardian_id));
