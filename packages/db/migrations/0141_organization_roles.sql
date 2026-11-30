-- 0141 — organization-defined staff roles, independent of legacy identities.
-- Existing accounts retain their original roles, assignments and permission overrides.
-- Custom roles are capabilities plus explicit branch/class scope, never manager impersonation.
-- Rollback: forward fixes on shared databases; guarded disposable test databases
-- may be recreated. Reassign custom users before removing the new tables/columns.

CREATE FUNCTION app.known_permission(permission_key text) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT coalesce(permission_key IN (
    'dashboard', 'users', 'permissions', 'branches', 'classes', 'students', 'attendance',
    'teachers', 'payroll', 'finance', 'reports', 'lms', 'meetings', 'transport',
    'finance.collect', 'finance.issue', 'finance.credit', 'finance.reverse',
    'finance.expenses', 'finance.expenses.reverse', 'finance.receipts', 'finance.export',
    'classes.read', 'classes.write', 'students.read', 'students.write',
    'students.guardians.read', 'students.guardians.write',
    'students.enrollment.read', 'students.enrollment.write',
    'students.health.read', 'students.health.write',
    'students.identity.read', 'students.identity.write',
    'students.pickup.read', 'students.pickup.write',
    'students.documents.read', 'students.documents.write', 'students.export',
    'attendance.read', 'attendance.write', 'attendance.export', 'teachers.read',
    'payroll.read', 'payroll.write', 'finance.read', 'reports.read',
    'lms.read', 'lms.write', 'meetings.read', 'meetings.write',
    'transport.read', 'transport.write', 'files.read', 'files.write', 'roles.manage'
  ), false)
$$;

CREATE OR REPLACE FUNCTION app.has_permission(permission_key text) RETURNS boolean
LANGUAGE plpgsql STABLE PARALLEL SAFE AS $$
DECLARE permissions jsonb;
BEGIN
  permissions := nullif(current_setting('app.permissions', true), '')::jsonb;
  IF permissions IS NULL OR jsonb_typeof(permissions) <> 'array' THEN RETURN false; END IF;
  IF jsonb_array_length(permissions) > 56 OR EXISTS (
    SELECT 1 FROM jsonb_array_elements(permissions) element
    WHERE jsonb_typeof(element) <> 'string' OR NOT app.known_permission(element #>> '{}')
  ) THEN RETURN false; END IF;
  RETURN permissions ? permission_key;
EXCEPTION WHEN invalid_text_representation THEN RETURN false;
END $$;

ALTER TABLE user_permission_overrides DROP CONSTRAINT user_permission_overrides_permission_check;
ALTER TABLE user_permission_overrides ADD CONSTRAINT user_permission_overrides_permission_check
  CHECK (app.known_permission(permission));

CREATE FUNCTION app.valid_custom_role_permissions(keys text[], scope_mode text) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT coalesce(
    cardinality(keys) <= 56 AND coalesce(array_ndims(keys), 1) = 1
    AND array_position(keys, NULL) IS NULL
    AND cardinality(keys) = (SELECT count(DISTINCT key) FROM unnest(keys) AS key)
    AND NOT EXISTS (SELECT 1 FROM unnest(keys) AS key
      WHERE NOT app.known_permission(key) OR key IN ('users', 'permissions', 'branches', 'roles.manage'))
    AND (scope_mode <> 'classes' OR NOT EXISTS (SELECT 1 FROM unnest(keys) AS key
      WHERE key IN ('finance', 'payroll', 'meetings', 'transport')
        OR key LIKE 'finance.%' OR key LIKE 'payroll.%'
        OR key LIKE 'meetings.%' OR key LIKE 'transport.%')),
    false)
$$;

CREATE TABLE organization_roles (
  id uuid PRIMARY KEY DEFAULT app.uuid_v7(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  description text CHECK (length(description) <= 500),
  permissions text[] NOT NULL DEFAULT '{}'::text[],
  scope_mode text NOT NULL CHECK (scope_mode IN ('branches', 'classes')),
  require_mfa boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  revision bigint NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid,
  UNIQUE (organization_id, id),
  CHECK (app.valid_custom_role_permissions(permissions, scope_mode))
);
CREATE UNIQUE INDEX organization_roles_name_uk ON organization_roles(organization_id, lower(btrim(name)));
SELECT app.attach_standard_triggers('organization_roles');
CREATE TRIGGER trg_edit_revision BEFORE UPDATE ON organization_roles
  FOR EACH ROW EXECUTE FUNCTION app.bump_edit_revision();

ALTER TABLE users DROP CONSTRAINT users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check
  CHECK (role IN ('super_admin', 'branch_manager', 'teacher', 'accountant', 'parent', 'custom_staff'));
ALTER TABLE users ADD COLUMN custom_role_id uuid;
ALTER TABLE users ADD CONSTRAINT users_custom_role_fk FOREIGN KEY (organization_id, custom_role_id)
  REFERENCES organization_roles(organization_id, id) ON DELETE RESTRICT;
ALTER TABLE users ADD CONSTRAINT users_custom_role_check
  CHECK ((role = 'custom_staff') = (custom_role_id IS NOT NULL));
CREATE INDEX users_custom_role_idx ON users(organization_id, custom_role_id)
  WHERE custom_role_id IS NOT NULL AND deleted_at IS NULL;

ALTER TABLE user_branches ADD CONSTRAINT user_branches_org_user_branch_uk
  UNIQUE (organization_id, user_id, branch_id);
CREATE TABLE user_class_scopes (
  organization_id uuid NOT NULL,
  user_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  class_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  PRIMARY KEY (user_id, class_id),
  FOREIGN KEY (organization_id, user_id, branch_id)
    REFERENCES user_branches(organization_id, user_id, branch_id) ON DELETE CASCADE,
  FOREIGN KEY (class_id, organization_id, branch_id)
    REFERENCES classes(id, organization_id, branch_id) ON DELETE CASCADE
);
CREATE INDEX user_class_scopes_class_idx ON user_class_scopes(organization_id, class_id);
CREATE TRIGGER trg_stamp_creator BEFORE INSERT ON user_class_scopes
  FOR EACH ROW EXECUTE FUNCTION app.stamp_creator();

CREATE FUNCTION app.custom_role_id() RETURNS uuid
LANGUAGE sql STABLE PARALLEL SAFE AS $$
  SELECT nullif(current_setting('app.custom_role_id', true), '')::uuid
$$;
CREATE FUNCTION app.scope_mode() RETURNS text
LANGUAGE sql STABLE PARALLEL SAFE AS $$
  SELECT nullif(current_setting('app.scope_mode', true), '')
$$;

SELECT app.enable_rls('organization_roles');
CREATE POLICY roles_admin ON organization_roles FOR ALL
  USING (app.role() = 'super_admin') WITH CHECK (app.role() = 'super_admin');
-- No users subquery here: user directory policies depend on the role helpers.
CREATE POLICY roles_self_read ON organization_roles FOR SELECT
  USING (id = app.custom_role_id());
CREATE POLICY roles_manager_read ON organization_roles FOR SELECT
  USING (app.role() = 'branch_manager');

CREATE FUNCTION app.custom_staff() RETURNS boolean
LANGUAGE sql STABLE PARALLEL SAFE AS $$
  SELECT coalesce(app.role() = 'custom_staff' AND EXISTS (
    SELECT 1 FROM organization_roles r WHERE r.id = app.custom_role_id()
      AND r.status = 'active' AND r.scope_mode = app.scope_mode()
  ), false)
$$;
CREATE FUNCTION app.custom_scope(branch uuid, class uuid DEFAULT NULL) RETURNS boolean
LANGUAGE sql STABLE PARALLEL SAFE AS $$
  SELECT coalesce(app.custom_staff() AND branch = ANY(app.branch_ids())
    AND (app.scope_mode() = 'branches' OR (app.scope_mode() = 'classes' AND class = ANY(app.class_ids()))), false)
$$;
CREATE FUNCTION app.custom_branch_scope(branch uuid) RETURNS boolean
LANGUAGE sql STABLE PARALLEL SAFE AS $$
  SELECT coalesce(app.custom_staff() AND app.scope_mode() = 'branches'
    AND branch = ANY(app.branch_ids()), false)
$$;
CREATE FUNCTION app.custom_can(section_key text, read_key text) RETURNS boolean
LANGUAGE sql STABLE PARALLEL SAFE AS $$
  SELECT app.custom_staff() AND app.has_permission(section_key) AND app.has_permission(read_key)
$$;
CREATE FUNCTION app.custom_child_can(read_key text) RETURNS boolean
LANGUAGE sql STABLE PARALLEL SAFE AS $$
  SELECT app.custom_can('students', 'students.read') AND app.has_permission(read_key)
$$;
CREATE FUNCTION app.manager_can_create_custom_role(role_id uuid) RETURNS boolean
LANGUAGE sql STABLE PARALLEL SAFE AS $$
  SELECT app.role() = 'branch_manager' AND EXISTS (
    SELECT 1 FROM organization_roles r WHERE r.id = role_id AND r.status = 'active'
      AND NOT EXISTS (SELECT 1 FROM unnest(r.permissions) key WHERE NOT app.has_permission(key))
  )
$$;

CREATE FUNCTION app.guard_custom_role_assignment() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.custom_role_id IS DISTINCT FROM OLD.custom_role_id
     AND app.role() IS DISTINCT FROM 'super_admin' THEN
    RAISE EXCEPTION 'only a super admin can reassign an existing custom role' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.custom_role_id IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.custom_role_id IS DISTINCT FROM OLD.custom_role_id) THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(NEW.custom_role_id::text, 141));
    IF NOT EXISTS (SELECT 1 FROM organization_roles r
      WHERE r.id = NEW.custom_role_id AND r.organization_id = NEW.organization_id AND r.status = 'active') THEN
      RAISE EXCEPTION 'an assigned custom role must be active in the same organization' USING ERRCODE = 'check_violation';
    END IF;
    IF app.role() = 'branch_manager' AND NOT app.manager_can_create_custom_role(NEW.custom_role_id) THEN
      RAISE EXCEPTION 'a manager cannot assign capabilities they do not hold' USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.id = app.user_id() AND NEW.custom_role_id IS DISTINCT FROM OLD.custom_role_id THEN
    RAISE EXCEPTION 'you cannot change your own custom role' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_custom_role_assignment BEFORE INSERT OR UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION app.guard_custom_role_assignment();

CREATE POLICY users_manager_custom ON users FOR ALL
  USING (app.role() = 'branch_manager' AND role = 'custom_staff'
    AND (app.staff_in_my_branches(id) OR created_by = app.user_id()))
  WITH CHECK (app.role() = 'branch_manager' AND role = 'custom_staff');
CREATE POLICY user_branches_manager_custom_insert ON user_branches FOR INSERT
  WITH CHECK (app.role() = 'branch_manager' AND branch_id = ANY(app.branch_ids())
    AND EXISTS (SELECT 1 FROM users u WHERE u.id = user_branches.user_id AND u.role = 'custom_staff'
      AND app.manager_can_create_custom_role(u.custom_role_id)));
CREATE POLICY user_branches_manager_custom_delete ON user_branches FOR DELETE
  USING (app.role() = 'branch_manager' AND branch_id = ANY(app.branch_ids())
    AND EXISTS (SELECT 1 FROM users u WHERE u.id = user_branches.user_id AND u.role = 'custom_staff'));
-- Custom overrides are only explicit denials; grants belong to the reusable role.
CREATE POLICY overrides_custom_denials_insert ON user_permission_overrides AS RESTRICTIVE FOR INSERT
  WITH CHECK (NOT granted OR NOT EXISTS (SELECT 1 FROM users u
    WHERE u.id = user_permission_overrides.user_id AND u.role = 'custom_staff'));
CREATE POLICY overrides_custom_denials_update ON user_permission_overrides AS RESTRICTIVE FOR UPDATE
  WITH CHECK (NOT granted OR NOT EXISTS (SELECT 1 FROM users u
    WHERE u.id = user_permission_overrides.user_id AND u.role = 'custom_staff'));

SELECT app.enable_rls('user_class_scopes');
CREATE POLICY class_scopes_admin ON user_class_scopes FOR ALL
  USING (app.role() = 'super_admin') WITH CHECK (app.role() = 'super_admin');
CREATE POLICY class_scopes_self_read ON user_class_scopes FOR SELECT USING (user_id = app.user_id());
CREATE POLICY class_scopes_manager ON user_class_scopes FOR ALL
  USING (app.role() = 'branch_manager' AND branch_id = ANY(app.branch_ids())
    AND EXISTS (SELECT 1 FROM users u WHERE u.id = user_class_scopes.user_id AND u.role = 'custom_staff'))
  WITH CHECK (app.role() = 'branch_manager' AND branch_id = ANY(app.branch_ids())
    AND EXISTS (SELECT 1 FROM users u WHERE u.id = user_class_scopes.user_id AND u.role = 'custom_staff'
      AND app.manager_can_create_custom_role(u.custom_role_id)));

CREATE FUNCTION app.check_class_scope() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM users u JOIN organization_roles r ON r.id = u.custom_role_id
    WHERE u.id = NEW.user_id AND u.organization_id = NEW.organization_id
      AND u.role = 'custom_staff' AND r.status = 'active' AND r.scope_mode = 'classes') THEN
    RAISE EXCEPTION 'class scope requires an active custom role with class scope' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_check_class_scope BEFORE INSERT OR UPDATE ON user_class_scopes
  FOR EACH ROW EXECUTE FUNCTION app.check_class_scope();

GRANT SELECT, INSERT, UPDATE ON organization_roles TO app_user;
GRANT SELECT ON organization_roles TO app_readonly;
GRANT SELECT, INSERT, UPDATE, DELETE ON user_class_scopes TO app_user;
GRANT SELECT ON user_class_scopes TO app_readonly;
GRANT SELECT (custom_role_id) ON users TO app_readonly;

-- Capabilities are bounded by the current role definition even for an older
-- in-flight context. A stale grant cannot survive editing/deactivating a role.
CREATE OR REPLACE FUNCTION app.has_permission(permission_key text) RETURNS boolean
LANGUAGE plpgsql STABLE PARALLEL SAFE AS $$
DECLARE permissions jsonb;
BEGIN
  permissions := nullif(current_setting('app.permissions', true), '')::jsonb;
  IF permissions IS NULL OR jsonb_typeof(permissions) <> 'array' THEN RETURN false; END IF;
  IF jsonb_array_length(permissions) > 56 OR EXISTS (
    SELECT 1 FROM jsonb_array_elements(permissions) element
    WHERE jsonb_typeof(element) <> 'string' OR NOT app.known_permission(element #>> '{}')
  ) THEN RETURN false; END IF;
  IF app.role() = 'custom_staff' AND NOT EXISTS (
    SELECT 1 FROM organization_roles r WHERE r.id = app.custom_role_id() AND r.status = 'active'
      AND (permission_key = 'dashboard' OR permission_key = ANY(r.permissions))
  ) THEN RETURN false; END IF;
  RETURN permissions ? permission_key;
EXCEPTION WHEN invalid_text_representation THEN RETURN false;
END $$;

CREATE OR REPLACE FUNCTION app.can_finance_operation(permission_key text) RETURNS boolean
LANGUAGE sql STABLE PARALLEL SAFE AS $$
  SELECT coalesce(
    (app.role() IN ('super_admin', 'branch_manager', 'accountant')
      OR (app.custom_staff() AND app.scope_mode() = 'branches' AND app.has_permission('finance.read')))
    AND permission_key IN ('finance.collect', 'finance.issue', 'finance.credit', 'finance.reverse',
      'finance.expenses', 'finance.expenses.reverse', 'finance.receipts', 'finance.export')
    AND app.has_permission('finance') AND app.has_permission(permission_key), false)
$$;

CREATE POLICY branches_custom_read ON branches FOR SELECT
  USING (app.custom_staff() AND id = ANY(app.branch_ids()));
CREATE POLICY user_branches_custom_read ON user_branches FOR SELECT
  USING (app.custom_staff() AND branch_id = ANY(app.branch_ids())
    AND (app.has_permission('teachers.read') OR app.custom_can('payroll', 'payroll.read')
      OR app.custom_can('transport', 'transport.read')));
CREATE POLICY class_teachers_custom_read ON class_teachers FOR SELECT
  USING (app.custom_staff() AND EXISTS (SELECT 1 FROM classes c WHERE c.id = class_teachers.class_id)
    AND (app.scope_mode() = 'branches' OR class_id = ANY(app.class_ids()))
    AND (app.has_permission('classes.read') OR app.has_permission('teachers.read')));
CREATE POLICY users_custom_directory_read ON users FOR SELECT
  USING (app.custom_staff() AND role <> 'parent' AND (
    (app.scope_mode() = 'branches' AND app.staff_in_my_branches(id)
      AND (app.has_permission('teachers.read') OR app.custom_can('payroll', 'payroll.read')
        OR app.custom_can('transport', 'transport.read')))
    OR (app.scope_mode() = 'classes' AND role = 'teacher' AND app.has_permission('teachers.read')
      AND EXISTS (SELECT 1 FROM class_teachers ct WHERE ct.user_id = users.id))
  ));
CREATE POLICY staff_profiles_custom_read ON staff_profiles FOR SELECT
  USING (app.custom_can('payroll', 'payroll.read') AND app.scope_mode() = 'branches'
    AND app.staff_in_my_branches(user_id));
CREATE POLICY staff_profiles_manager_custom ON staff_profiles FOR ALL
  USING (app.role() = 'branch_manager' AND EXISTS (SELECT 1 FROM users u WHERE u.id = user_id AND u.role = 'custom_staff'))
  WITH CHECK (app.role() = 'branch_manager' AND EXISTS (SELECT 1 FROM users u WHERE u.id = user_id AND u.role = 'custom_staff'));
CREATE POLICY auth_tokens_manager_custom ON auth_tokens FOR ALL
  USING (app.role() = 'branch_manager' AND EXISTS (SELECT 1 FROM users u WHERE u.id = user_id AND u.role = 'custom_staff'))
  WITH CHECK (app.role() = 'branch_manager' AND EXISTS (SELECT 1 FROM users u WHERE u.id = user_id AND u.role = 'custom_staff'));

CREATE POLICY classes_custom_read ON classes FOR SELECT
  USING (app.custom_scope(branch_id, id) AND (
    app.custom_can('classes', 'classes.read') OR app.custom_can('students', 'students.read')
    OR app.custom_can('attendance', 'attendance.read') OR app.custom_can('lms', 'lms.read')
    OR app.custom_can('finance', 'finance.read') OR app.custom_can('transport', 'transport.read')));
CREATE POLICY classes_custom_insert ON classes FOR INSERT
  WITH CHECK (app.custom_scope(branch_id, id) AND app.custom_can('classes', 'classes.read') AND app.has_permission('classes.write'));
CREATE POLICY classes_custom_update ON classes FOR UPDATE
  USING (app.custom_scope(branch_id, id) AND app.custom_can('classes', 'classes.read') AND app.has_permission('classes.write'))
  WITH CHECK (app.custom_scope(branch_id, id) AND app.custom_can('classes', 'classes.read') AND app.has_permission('classes.write'));

-- Finance uses only minimal child identity DTOs in the API. Private child tables
-- below still require their own capabilities; finance never grants them.
CREATE POLICY students_custom_read ON students FOR SELECT
  USING (app.custom_scope(branch_id, class_id) AND (
    app.custom_can('students', 'students.read') OR app.custom_can('finance', 'finance.read')
    OR app.custom_can('transport', 'transport.read')));
CREATE POLICY students_custom_insert ON students FOR INSERT
  WITH CHECK (app.custom_scope(branch_id, class_id) AND app.custom_child_can('students.write'));
CREATE POLICY students_custom_update ON students FOR UPDATE
  USING (app.custom_scope(branch_id, class_id) AND app.custom_child_can('students.write'))
  WITH CHECK (app.custom_scope(branch_id, class_id) AND app.custom_child_can('students.write'));

CREATE POLICY student_guardians_custom_read ON student_guardians FOR SELECT
  USING (app.student_visible(student_id) AND (
    app.custom_child_can('students.guardians.read') OR app.custom_child_can('students.identity.read')));
CREATE POLICY student_guardians_custom_insert ON student_guardians FOR INSERT
  WITH CHECK (app.custom_child_can('students.guardians.read') AND app.has_permission('students.guardians.write')
    AND app.student_visible(student_id) AND app.guardian_visible(guardian_id));
CREATE POLICY student_guardians_custom_update ON student_guardians FOR UPDATE
  USING (app.custom_child_can('students.guardians.read') AND app.has_permission('students.guardians.write') AND app.student_visible(student_id))
  WITH CHECK (app.custom_child_can('students.guardians.read') AND app.has_permission('students.guardians.write')
    AND app.student_visible(student_id) AND app.guardian_visible(guardian_id));
CREATE POLICY guardians_custom_read ON guardians FOR SELECT
  USING (app.custom_child_can('students.guardians.read') AND app.guardian_linked_to_visible_student(id, true)
    OR (app.custom_child_can('students.guardians.read') AND app.has_permission('students.guardians.write') AND created_by = app.user_id()));
CREATE POLICY guardians_custom_insert ON guardians FOR INSERT
  WITH CHECK (app.custom_child_can('students.guardians.read') AND app.has_permission('students.guardians.write') AND created_by = app.user_id());
CREATE POLICY guardians_custom_update ON guardians FOR UPDATE
  USING (app.custom_child_can('students.guardians.read') AND app.has_permission('students.guardians.write')
    AND (created_by = app.user_id() OR app.guardian_linked_to_visible_student(id, true)))
  WITH CHECK (app.custom_child_can('students.guardians.read') AND app.has_permission('students.guardians.write')
    AND (created_by = app.user_id() OR app.guardian_linked_to_visible_student(id, true)));
CREATE POLICY guardian_identity_custom_read ON guardian_identity FOR SELECT
  USING (app.custom_child_can('students.identity.read') AND app.guardian_linked_to_visible_student(guardian_id, true));
CREATE POLICY guardian_identity_custom_insert ON guardian_identity FOR INSERT
  WITH CHECK (app.custom_child_can('students.identity.read') AND app.has_permission('students.identity.write')
    AND app.guardian_linked_to_visible_student(guardian_id, true));
CREATE POLICY guardian_identity_custom_update ON guardian_identity FOR UPDATE
  USING (app.custom_child_can('students.identity.read') AND app.has_permission('students.identity.write')
    AND app.guardian_linked_to_visible_student(guardian_id, true))
  WITH CHECK (app.custom_child_can('students.identity.read') AND app.has_permission('students.identity.write')
    AND app.guardian_linked_to_visible_student(guardian_id, true));

-- Private child sections, class content and attendance have independent read/write gates.
DO $$
DECLARE target text; capability text; section_key text; predicate text;
BEGIN
  FOR target, capability IN VALUES
    ('student_health', 'students.health'), ('student_enrollment', 'students.enrollment'),
    ('pickup_authorizations', 'students.pickup'), ('evaluations', 'students'), ('behavior_notes', 'students')
  LOOP
    predicate := format('app.custom_child_can(%L) AND app.student_visible(student_id)', capability || '.read');
    EXECUTE format('CREATE POLICY custom_read ON %I FOR SELECT USING (%s)', target, predicate);
    EXECUTE format('CREATE POLICY custom_insert ON %I FOR INSERT WITH CHECK (%s AND app.has_permission(%L))', target, predicate, capability || '.write');
    EXECUTE format('CREATE POLICY custom_update ON %I FOR UPDATE USING (%s AND app.has_permission(%L)) WITH CHECK (%s AND app.has_permission(%L))', target, predicate, capability || '.write', predicate, capability || '.write');
  END LOOP;
  FOR target, section_key IN VALUES
    ('student_attendance', 'attendance'), ('lms_subjects', 'lms'), ('lms_textbooks', 'lms'), ('lms_lessons', 'lms')
  LOOP
    predicate := format('app.custom_can(%L, %L) AND app.custom_scope(branch_id, class_id)', section_key, section_key || '.read');
    EXECUTE format('CREATE POLICY custom_read ON %I FOR SELECT USING (%s)', target, predicate);
    EXECUTE format('CREATE POLICY custom_insert ON %I FOR INSERT WITH CHECK (%s AND app.has_permission(%L))', target, predicate, section_key || '.write');
    EXECUTE format('CREATE POLICY custom_update ON %I FOR UPDATE USING (%s AND app.has_permission(%L)) WITH CHECK (%s AND app.has_permission(%L))', target, predicate, section_key || '.write', predicate, section_key || '.write');
  END LOOP;
  FOR target, section_key IN VALUES ('meetings', 'meetings'), ('transport_routes', 'transport')
  LOOP
    predicate := format('app.custom_can(%L, %L) AND app.custom_branch_scope(branch_id)', section_key, section_key || '.read');
    EXECUTE format('CREATE POLICY custom_read ON %I FOR SELECT USING (%s)', target, predicate);
    EXECUTE format('CREATE POLICY custom_insert ON %I FOR INSERT WITH CHECK (%s AND app.has_permission(%L))', target, predicate, section_key || '.write');
    EXECUTE format('CREATE POLICY custom_update ON %I FOR UPDATE USING (%s AND app.has_permission(%L)) WITH CHECK (%s AND app.has_permission(%L))', target, predicate, section_key || '.write', predicate, section_key || '.write');
  END LOOP;
END $$;

CREATE POLICY transport_riders_custom_read ON transport_route_students FOR SELECT
  USING (app.custom_can('transport', 'transport.read') AND EXISTS (SELECT 1 FROM transport_routes r WHERE r.id = route_id));
CREATE POLICY transport_riders_custom_insert ON transport_route_students FOR INSERT
  WITH CHECK (app.custom_can('transport', 'transport.read') AND app.has_permission('transport.write')
    AND EXISTS (SELECT 1 FROM transport_routes r WHERE r.id = route_id) AND app.student_visible(student_id));
CREATE POLICY transport_riders_custom_delete ON transport_route_students FOR DELETE
  USING (app.custom_can('transport', 'transport.read') AND app.has_permission('transport.write')
    AND EXISTS (SELECT 1 FROM transport_routes r WHERE r.id = route_id));

CREATE POLICY invoices_custom_read ON invoices FOR SELECT
  USING (app.custom_can('finance', 'finance.read') AND app.custom_branch_scope(branch_id));
CREATE POLICY invoices_custom_insert ON invoices FOR INSERT
  WITH CHECK (app.custom_can('finance', 'finance.read') AND app.custom_branch_scope(branch_id) AND app.student_visible(student_id));
CREATE POLICY payments_custom_read ON payments FOR SELECT
  USING (app.custom_can('finance', 'finance.read') AND app.custom_branch_scope(branch_id));
CREATE POLICY payments_custom_insert ON payments FOR INSERT
  WITH CHECK (app.custom_can('finance', 'finance.read') AND app.custom_branch_scope(branch_id)
    AND (student_id IS NULL OR app.student_visible(student_id)));
CREATE POLICY allocations_custom_read ON payment_allocations FOR SELECT
  USING (app.custom_can('finance', 'finance.read') AND EXISTS (SELECT 1 FROM payments p WHERE p.id = payment_id));
CREATE POLICY allocations_custom_insert ON payment_allocations FOR INSERT
  WITH CHECK (app.custom_can('finance', 'finance.read')
    AND EXISTS (SELECT 1 FROM payments p WHERE p.id = payment_id) AND EXISTS (SELECT 1 FROM invoices i WHERE i.id = invoice_id));
CREATE POLICY expenses_custom_read ON expenses FOR SELECT
  USING (app.custom_can('finance', 'finance.read') AND app.custom_branch_scope(branch_id));
CREATE POLICY expenses_custom_insert ON expenses FOR INSERT
  WITH CHECK (app.custom_can('finance', 'finance.read') AND app.custom_branch_scope(branch_id));
CREATE POLICY financial_operations_custom ON financial_operations FOR ALL
  USING (actor_id = app.user_id() AND app.custom_branch_scope(branch_id)
    AND (app.custom_can('finance', 'finance.read') OR app.custom_can('payroll', 'payroll.read')))
  WITH CHECK (actor_id = app.user_id() AND app.custom_branch_scope(branch_id)
    AND (app.custom_can('finance', 'finance.read') OR app.custom_can('payroll', 'payroll.read')));
CREATE POLICY payroll_adjustments_custom_delete ON payroll_adjustments FOR DELETE
  USING (app.custom_can('payroll', 'payroll.read') AND app.has_permission('payroll.write')
    AND EXISTS (SELECT 1 FROM payroll_records r WHERE r.id = record_id AND r.status = 'draft'));

CREATE POLICY payroll_custom_read ON payroll_records FOR SELECT
  USING (app.custom_can('payroll', 'payroll.read') AND app.custom_branch_scope(branch_id));
CREATE POLICY payroll_custom_insert ON payroll_records FOR INSERT
  WITH CHECK (app.custom_can('payroll', 'payroll.read') AND app.has_permission('payroll.write')
    AND app.custom_branch_scope(branch_id) AND app.staff_in_my_branches(user_id));
CREATE POLICY payroll_custom_update ON payroll_records FOR UPDATE
  USING (app.custom_can('payroll', 'payroll.read') AND app.has_permission('payroll.write') AND app.custom_branch_scope(branch_id))
  WITH CHECK (app.custom_can('payroll', 'payroll.read') AND app.has_permission('payroll.write')
    AND app.custom_branch_scope(branch_id) AND app.staff_in_my_branches(user_id));
CREATE POLICY payroll_adjustments_custom_read ON payroll_adjustments FOR SELECT
  USING (app.custom_can('payroll', 'payroll.read') AND EXISTS (SELECT 1 FROM payroll_records r WHERE r.id = record_id));
CREATE POLICY payroll_adjustments_custom_insert ON payroll_adjustments FOR INSERT
  WITH CHECK (app.custom_can('payroll', 'payroll.read') AND app.has_permission('payroll.write') AND EXISTS (SELECT 1 FROM payroll_records r WHERE r.id = record_id));
CREATE POLICY payroll_payouts_custom_insert ON payroll_payouts FOR INSERT
  WITH CHECK (app.custom_can('payroll', 'payroll.read') AND app.has_permission('payroll.write') AND EXISTS (SELECT 1 FROM payroll_records r WHERE r.id = record_id));
CREATE POLICY staff_attendance_custom_read ON staff_attendance FOR SELECT
  USING (app.custom_can('payroll', 'payroll.read') AND app.custom_branch_scope(branch_id));

-- Files need both a generic file operation and the exact domain purpose. Class
-- scoped roles can read referenced files but uploads require branch scope,
-- because an unattached upload has no student/class association to authorize.
CREATE FUNCTION app.custom_file_purpose(file_purpose text, writing boolean) RETURNS boolean
LANGUAGE sql STABLE PARALLEL SAFE AS $$
  SELECT app.custom_staff() AND app.has_permission('files.read')
    AND (NOT writing OR app.has_permission('files.write')) AND CASE file_purpose
      WHEN 'payment_receipt' THEN app.can_finance_operation('finance.receipts') AND (NOT writing OR app.can_finance_operation('finance.collect'))
      WHEN 'expense_attachment' THEN app.can_finance_operation('finance.expenses')
      WHEN 'student_photo' THEN app.custom_child_can('students.read') AND (NOT writing OR app.has_permission('students.write'))
      WHEN 'birth_certificate' THEN app.custom_child_can('students.documents.read') AND (NOT writing OR app.has_permission('students.documents.write'))
      WHEN 'guardian_id' THEN app.custom_child_can('students.identity.read') AND (NOT writing OR app.has_permission('students.identity.write'))
      WHEN 'lms_lesson' THEN app.custom_can('lms', 'lms.read') AND (NOT writing OR app.has_permission('lms.write'))
      WHEN 'lms_textbook' THEN app.custom_can('lms', 'lms.read') AND (NOT writing OR app.has_permission('lms.write'))
      ELSE false END
$$;
CREATE POLICY files_custom_boundary ON files AS RESTRICTIVE FOR ALL
  USING (app.role() <> 'custom_staff' OR (app.custom_file_purpose(purpose, false)
    AND branch_id = ANY(app.branch_ids()) AND (app.scope_mode() = 'branches' OR
      (purpose = 'student_photo' AND EXISTS (SELECT 1 FROM students s WHERE s.photo_file_id = files.id)) OR
      (purpose = 'birth_certificate' AND EXISTS (SELECT 1 FROM student_enrollment e WHERE e.birth_certificate_file_id = files.id)) OR
      (purpose = 'guardian_id' AND EXISTS (SELECT 1 FROM guardian_identity gi WHERE gi.id_front_file_id = files.id OR gi.id_back_file_id = files.id)) OR
      (purpose = 'lms_lesson' AND EXISTS (SELECT 1 FROM lms_lessons l WHERE l.pdf_file_id = files.id)) OR
      (purpose = 'lms_textbook' AND EXISTS (SELECT 1 FROM lms_textbooks t WHERE t.file_id = files.id)))))
  WITH CHECK (app.role() <> 'custom_staff' OR (app.custom_branch_scope(branch_id) AND app.custom_file_purpose(purpose, true)));
CREATE POLICY files_custom_read ON files FOR SELECT
  USING (app.custom_staff() AND app.custom_file_purpose(purpose, false) AND branch_id = ANY(app.branch_ids()));
CREATE POLICY files_custom_insert ON files FOR INSERT
  WITH CHECK (app.custom_branch_scope(branch_id) AND app.custom_file_purpose(purpose, true));

-- A manager's global denial edits on a custom user could affect a hidden branch.
CREATE POLICY overrides_custom_admin_insert ON user_permission_overrides AS RESTRICTIVE FOR INSERT
  WITH CHECK (app.role() <> 'branch_manager' OR NOT EXISTS (SELECT 1 FROM users u WHERE u.id = user_id AND u.role = 'custom_staff'));
CREATE POLICY overrides_custom_admin_update ON user_permission_overrides AS RESTRICTIVE FOR UPDATE
  USING (app.role() <> 'branch_manager' OR NOT EXISTS (SELECT 1 FROM users u WHERE u.id = user_id AND u.role = 'custom_staff'))
  WITH CHECK (app.role() <> 'branch_manager' OR NOT EXISTS (SELECT 1 FROM users u WHERE u.id = user_id AND u.role = 'custom_staff'));
CREATE POLICY overrides_custom_admin_delete ON user_permission_overrides AS RESTRICTIVE FOR DELETE
  USING (app.role() <> 'branch_manager' OR NOT EXISTS (SELECT 1 FROM users u WHERE u.id = user_id AND u.role = 'custom_staff'));
