-- Allow scoped evaluation drafting independently of student profile edits.
CREATE OR REPLACE FUNCTION app.known_permission(permission_key text) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
 SELECT coalesce(permission_key IN (
 'timetable','timetable.read','timetable.write','timetable.publish','timetable.cancel','attendance.pickup','attendance.pickup.cards','attendance.pickup.approve','attendance.approve','dashboard','users','permissions','branches','classes','students','attendance',
 'teachers','payroll','finance','reports','lms','meetings','transport',
 'finance.collect','finance.issue','finance.credit','finance.reverse','finance.expenses','finance.expenses.reverse','finance.receipts','finance.export',
 'classes.read','classes.write','students.read','students.write','students.evaluations.save','students.guardians.read','students.guardians.write','students.enrollment.read','students.enrollment.write','students.enrollment.fees','students.health.read','students.health.write','students.identity.read','students.identity.write','students.pickup.read','students.pickup.write','students.documents.read','students.documents.write','students.export',
 'attendance.read','attendance.write','attendance.export','attendance.scan','attendance.staff.scan','teachers.read','payroll.read','payroll.write','finance.read','reports.read','lms.read','lms.write','meetings.read','meetings.write','transport.read','transport.write','files.read','files.write','roles.manage','learners','learners.read','learners.create','learners.write','services','services.read','supervision','supervision.read'
 ),false)
$$;
-- Reuse the current child scope and keep deleted drafts outside the custom write path.
ALTER POLICY custom_insert ON evaluations
  WITH CHECK (app.custom_child_can('students.evaluations.save') AND deleted_at IS NULL
    AND EXISTS (SELECT 1 FROM students s
      WHERE s.organization_id = evaluations.organization_id AND s.id = evaluations.student_id
        AND s.branch_id = evaluations.branch_id AND s.status = 'active' AND s.deleted_at IS NULL));
ALTER POLICY custom_update ON evaluations
  USING (app.custom_child_can('students.evaluations.save') AND app.student_visible(student_id) AND deleted_at IS NULL)
  WITH CHECK (app.custom_child_can('students.evaluations.save') AND app.student_visible(student_id) AND deleted_at IS NULL);

-- Replacing criteria needs access to read, remove and reinsert scores for the scoped draft.
CREATE POLICY scores_custom_draft ON evaluation_scores FOR ALL
  USING (app.custom_child_can('students.evaluations.save') AND EXISTS (
    SELECT 1 FROM evaluations e WHERE e.organization_id = evaluation_scores.organization_id
      AND e.id = evaluation_scores.evaluation_id AND e.deleted_at IS NULL))
  WITH CHECK (app.custom_child_can('students.evaluations.save') AND EXISTS (
    SELECT 1 FROM evaluations e WHERE e.organization_id = evaluation_scores.organization_id
      AND e.id = evaluation_scores.evaluation_id AND e.deleted_at IS NULL));
ALTER POLICY scores_delete_restricted ON evaluation_scores
  USING (app.role() IN ('super_admin', 'branch_manager', 'teacher')
    OR app.custom_child_can('students.evaluations.save'));
CREATE OR REPLACE FUNCTION app.valid_custom_role_permissions(keys text[], scope_mode text) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
 SELECT coalesce(
  cardinality(keys)<=128 AND coalesce(array_ndims(keys),1)=1 AND array_position(keys,NULL) IS NULL
  AND cardinality(keys)=(SELECT count(DISTINCT key) FROM unnest(keys) key)
  AND NOT EXISTS(SELECT 1 FROM unnest(keys) key
    WHERE NOT app.known_permission(key) OR key IN('users','permissions','branches','roles.manage'))
  AND (NOT ('students.evaluations.save'=ANY(keys)) OR ARRAY['students','students.read']<@keys)
  AND (NOT ('students.enrollment.fees'=ANY(keys)) OR ARRAY['students','students.read','students.enrollment.read','students.enrollment.write']<@keys)
  AND (NOT ('attendance.pickup'=ANY(keys)) OR ARRAY['attendance','attendance.read','attendance.write','classes','classes.read']<@keys)
  AND (NOT ('attendance.pickup.approve'=ANY(keys)) OR ARRAY['attendance','attendance.read','classes','classes.read']<@keys)
  AND (NOT ('attendance.pickup.cards'=ANY(keys)) OR ARRAY['attendance','attendance.read','classes','classes.read']<@keys)
  AND (NOT ('attendance.approve'=ANY(keys)) OR ARRAY['attendance','attendance.read','classes','classes.read']<@keys)
  AND (NOT (keys && ARRAY['timetable.read','timetable.write','timetable.publish','timetable.cancel']) OR 'timetable'=ANY(keys))
  AND (NOT (keys && ARRAY['timetable.write','timetable.publish','timetable.cancel']) OR 'timetable.read'=ANY(keys))
  AND (NOT ('learners.read'=ANY(keys)) OR 'learners'=ANY(keys))
  AND (NOT ('learners.create'=ANY(keys) OR 'learners.write'=ANY(keys)) OR ('learners'=ANY(keys) AND 'learners.read'=ANY(keys)))
  AND (scope_mode<>'classes' OR NOT EXISTS(SELECT 1 FROM unnest(keys) key
    WHERE key IN('finance','payroll','meetings','transport','attendance.staff.scan','learners.create','learners.write')
      OR key LIKE 'finance.%' OR key LIKE 'payroll.%' OR key LIKE 'meetings.%' OR key LIKE 'transport.%')),
 false)
$$;
