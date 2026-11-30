-- Keep custom role predicates opaque to the SQL planner. Inlining these
-- predicates expands nested RLS subqueries into legacy report joins, even
-- though a system-role caller can never satisfy the custom-role condition.
-- Explicit early returns retain the same authority and avoid those subplans.
-- Forward fix: 0141 has already been applied to the isolated local preview.
-- Rollback: restore the 0141 helper definitions in a forward migration; no
-- data or grants change, and guarded disposable test databases may be reset.

CREATE OR REPLACE FUNCTION app.custom_staff() RETURNS boolean
LANGUAGE plpgsql STABLE PARALLEL SAFE AS $$
BEGIN
  IF app.role() IS DISTINCT FROM 'custom_staff' THEN RETURN false; END IF;
  RETURN EXISTS (
    SELECT 1 FROM organization_roles r WHERE r.id = app.custom_role_id()
      AND r.status = 'active' AND r.scope_mode = app.scope_mode()
  );
END $$;

CREATE OR REPLACE FUNCTION app.custom_scope(branch uuid, class uuid DEFAULT NULL) RETURNS boolean
LANGUAGE plpgsql STABLE PARALLEL SAFE AS $$
BEGIN
  IF app.role() IS DISTINCT FROM 'custom_staff' THEN RETURN false; END IF;
  RETURN coalesce(app.custom_staff() AND branch = ANY(app.branch_ids())
    AND (app.scope_mode() = 'branches' OR (app.scope_mode() = 'classes' AND class = ANY(app.class_ids()))), false);
END $$;

CREATE OR REPLACE FUNCTION app.custom_branch_scope(branch uuid) RETURNS boolean
LANGUAGE plpgsql STABLE PARALLEL SAFE AS $$
BEGIN
  IF app.role() IS DISTINCT FROM 'custom_staff' THEN RETURN false; END IF;
  RETURN coalesce(app.custom_staff() AND app.scope_mode() = 'branches'
    AND branch = ANY(app.branch_ids()), false);
END $$;

CREATE OR REPLACE FUNCTION app.custom_can(section_key text, read_key text) RETURNS boolean
LANGUAGE plpgsql STABLE PARALLEL SAFE AS $$
BEGIN
  IF app.role() IS DISTINCT FROM 'custom_staff' THEN RETURN false; END IF;
  RETURN app.custom_staff() AND app.has_permission(section_key) AND app.has_permission(read_key);
END $$;

CREATE OR REPLACE FUNCTION app.custom_child_can(read_key text) RETURNS boolean
LANGUAGE plpgsql STABLE PARALLEL SAFE AS $$
BEGIN
  IF app.role() IS DISTINCT FROM 'custom_staff' THEN RETURN false; END IF;
  RETURN app.custom_can('students', 'students.read') AND app.has_permission(read_key);
END $$;

CREATE OR REPLACE FUNCTION app.can_finance_operation(permission_key text) RETURNS boolean
LANGUAGE plpgsql STABLE PARALLEL SAFE AS $$
BEGIN
  IF permission_key NOT IN ('finance.collect', 'finance.issue', 'finance.credit', 'finance.reverse',
    'finance.expenses', 'finance.expenses.reverse', 'finance.receipts', 'finance.export') THEN RETURN false; END IF;
  IF app.role() = 'custom_staff' THEN
    IF NOT app.custom_staff() OR app.scope_mode() IS DISTINCT FROM 'branches'
      OR NOT app.has_permission('finance.read') THEN RETURN false; END IF;
  ELSIF app.role() IS NULL OR app.role() NOT IN ('super_admin', 'branch_manager', 'accountant') THEN
    RETURN false;
  END IF;
  RETURN app.has_permission('finance') AND app.has_permission(permission_key);
END $$;
