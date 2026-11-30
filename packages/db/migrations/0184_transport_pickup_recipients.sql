-- Allow a route pickup employee to review eligible recipients for their assigned riders.
ALTER TABLE transport_routes ADD COLUMN pickup_staff_user_id uuid;
ALTER TABLE transport_routes ADD CONSTRAINT transport_pickup_staff_fk
  FOREIGN KEY (organization_id, pickup_staff_user_id) REFERENCES users (organization_id, id)
  ON DELETE SET NULL (pickup_staff_user_id);
CREATE INDEX transport_routes_pickup_staff ON transport_routes (organization_id, pickup_staff_user_id)
  WHERE deleted_at IS NULL AND status = 'active' AND pickup_staff_user_id IS NOT NULL;

CREATE OR REPLACE FUNCTION app.known_permission(permission_key text) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
 SELECT coalesce(permission_key IN (
 'timetable','timetable.read','timetable.write','timetable.publish','timetable.cancel','attendance.pickup','attendance.pickup.cards','attendance.pickup.approve','attendance.approve','dashboard','users','permissions','branches','classes','students','attendance',
 'teachers','payroll','finance','reports','lms','meetings','transport',
 'finance.collect','finance.issue','finance.credit','finance.reverse','finance.expenses','finance.expenses.reverse','finance.receipts','finance.export',
 'classes.read','classes.write','students.read','students.write','students.evaluations.save','students.guardians.read','students.guardians.write','students.enrollment.read','students.enrollment.write','students.enrollment.fees','students.health.read','students.health.write','students.identity.read','students.identity.write','students.pickup.read','students.pickup.write','students.documents.read','students.documents.write','students.export',
 'attendance.read','attendance.write','attendance.export','attendance.scan','attendance.staff.scan','teachers.read','payroll.read','payroll.write','finance.read','reports.read','lms.read','lms.write','meetings.read','meetings.write','transport.read','transport.write','transport.pickup','files.read','files.write','roles.manage','learners','learners.read','learners.create','learners.write','services','services.read','supervision','supervision.read'
 ),false)
$$;
CREATE OR REPLACE FUNCTION app.valid_custom_role_permissions(keys text[], scope_mode text) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
 SELECT coalesce(
  cardinality(keys)<=128 AND coalesce(array_ndims(keys),1)=1 AND array_position(keys,NULL) IS NULL
  AND cardinality(keys)=(SELECT count(DISTINCT key) FROM unnest(keys) key)
  AND NOT EXISTS(SELECT 1 FROM unnest(keys) key
    WHERE NOT app.known_permission(key) OR key IN('users','permissions','branches','roles.manage'))
  AND (NOT ('transport.pickup'=ANY(keys)) OR 'transport'=ANY(keys))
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

CREATE POLICY transport_pickup_owner ON transport_routes FOR SELECT TO app_owner
  USING (organization_id = app.org_id());
CREATE POLICY transport_pickup_owner ON transport_route_students FOR SELECT TO app_owner
  USING (organization_id = app.org_id());

CREATE FUNCTION app.transport_pickup_view(route_id uuid, child_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE assigned jsonb; route_branch uuid; result jsonb;
BEGIN
  IF NOT app.custom_can('transport', 'transport.pickup') OR app.scope_mode() IS DISTINCT FROM 'branches' THEN
    RAISE EXCEPTION 'transport pickup permission required' USING ERRCODE = '42501';
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'branchId', r.branch_id,
    'name', r.name, 'busName', r.bus_name) ORDER BY r.name, r.id), '[]'::jsonb)
  INTO assigned
  FROM transport_routes r
  JOIN users u ON u.organization_id = r.organization_id AND u.id = r.pickup_staff_user_id
  JOIN user_branches ub ON ub.organization_id = r.organization_id AND ub.user_id = u.id AND ub.branch_id = r.branch_id
  JOIN branches b ON b.organization_id = r.organization_id AND b.id = r.branch_id
  WHERE r.organization_id = app.org_id() AND r.pickup_staff_user_id = app.user_id()
    AND r.branch_id = ANY(app.branch_ids()) AND r.status = 'active' AND r.deleted_at IS NULL
    AND b.status = 'active' AND b.deleted_at IS NULL
    AND u.role = 'custom_staff' AND u.custom_role_id = app.custom_role_id()
    AND u.status = 'active' AND u.deleted_at IS NULL
    AND (route_id IS NULL OR r.id = route_id);

  IF route_id IS NULL THEN RETURN assigned; END IF;
  route_branch := (assigned->0->>'branchId')::uuid;
  IF route_branch IS NULL THEN RETURN NULL; END IF;

  IF child_id IS NULL THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name)
      ORDER BY s.name_normalized, s.id), '[]'::jsonb) INTO result
    FROM transport_route_students x
    JOIN students s ON s.organization_id = x.organization_id AND s.id = x.student_id
    WHERE x.organization_id = app.org_id() AND x.route_id = transport_pickup_view.route_id
      AND s.branch_id = route_branch AND s.status = 'active' AND s.deleted_at IS NULL;
    RETURN result;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM transport_route_students x
    JOIN students s ON s.organization_id = x.organization_id AND s.id = x.student_id
    WHERE x.organization_id = app.org_id() AND x.route_id = transport_pickup_view.route_id
      AND s.id = child_id AND s.branch_id = route_branch AND s.status = 'active' AND s.deleted_at IS NULL
  ) THEN RETURN NULL; END IF;

  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('name', recipient->'name',
    'relation', recipient->'relation', 'kind', recipient->'kind') ORDER BY ordering), '[]'::jsonb)
    FROM jsonb_array_elements(app.pickup_recipient_projection(child_id)) WITH ORDINALITY AS people(recipient, ordering));
END $$;
REVOKE ALL ON FUNCTION app.transport_pickup_view(uuid, uuid) FROM PUBLIC, app_readonly;
GRANT EXECUTE ON FUNCTION app.transport_pickup_view(uuid, uuid) TO app_user;
