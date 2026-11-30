-- 0123 — transport routes and their riders. Admin and the branch manager only.
--
-- Rollback (dev/test only): DROP POLICY ... ON transport_routes, transport_route_students; ... DISABLE ROW LEVEL SECURITY;

SELECT app.enable_rls('transport_routes');
CREATE POLICY transport_routes_admin ON transport_routes FOR ALL
  USING (app.role() = 'super_admin') WITH CHECK (app.role() = 'super_admin');
CREATE POLICY transport_routes_manager ON transport_routes FOR ALL
  USING (app.role() = 'branch_manager' AND branch_id = ANY (app.branch_ids()))
  WITH CHECK (app.role() = 'branch_manager' AND branch_id = ANY (app.branch_ids()));

SELECT app.enable_rls('transport_route_students');
CREATE POLICY transport_riders_admin ON transport_route_students FOR ALL
  USING (app.role() = 'super_admin') WITH CHECK (app.role() = 'super_admin');
CREATE POLICY transport_riders_manager ON transport_route_students FOR ALL
  USING (app.role() = 'branch_manager'
         AND EXISTS (SELECT 1 FROM transport_routes r WHERE r.id = transport_route_students.route_id))
  WITH CHECK (app.role() = 'branch_manager'
         AND EXISTS (SELECT 1 FROM transport_routes r WHERE r.id = transport_route_students.route_id)
         AND app.student_visible(student_id));
