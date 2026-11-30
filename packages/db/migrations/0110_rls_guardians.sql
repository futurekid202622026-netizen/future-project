-- 0110 — guardians (parents' contact data). A teacher sees only guardians of
-- children in their own classes (finding M1); a parent sees only themselves, never
-- the other guardian of the same child.
--
-- Rollback (dev/test only): DROP POLICY ... ON guardians; ALTER TABLE guardians DISABLE ROW LEVEL SECURITY;
--   DROP FUNCTION app.guardian_linked_to_visible_student(uuid, boolean);

SELECT app.enable_rls('guardians');

-- The guardian is linked to a student I can see. Wrapped in a function so the
-- policy graph guardians → student_guardians → students stays acyclic.
CREATE FUNCTION app.guardian_linked_to_visible_student(gid uuid, only_active boolean) RETURNS boolean
LANGUAGE sql STABLE PARALLEL SAFE AS $$
  SELECT EXISTS (
    SELECT 1 FROM student_guardians sg
    WHERE sg.guardian_id = gid AND (NOT only_active OR sg.active)
  )
$$;

CREATE POLICY guardians_admin ON guardians FOR ALL
  USING (app.role() = 'super_admin') WITH CHECK (app.role() = 'super_admin');

-- Managers may also see (and finish creating) guardians they just added, before
-- the link to a student exists.
CREATE POLICY guardians_manager ON guardians FOR ALL
  USING (app.role() = 'branch_manager'
         AND (created_by = app.user_id() OR app.guardian_linked_to_visible_student(id, false)))
  WITH CHECK (app.role() = 'branch_manager'
         AND (created_by = app.user_id() OR app.guardian_linked_to_visible_student(id, false)));

CREATE POLICY guardians_accountant_read ON guardians FOR SELECT
  USING (app.role() = 'accountant' AND app.guardian_linked_to_visible_student(id, true));

CREATE POLICY guardians_teacher_read ON guardians FOR SELECT
  USING (app.role() = 'teacher' AND app.guardian_linked_to_visible_student(id, true));

CREATE POLICY guardians_parent_read ON guardians FOR SELECT
  USING (app.role() = 'parent' AND user_id = app.user_id());
