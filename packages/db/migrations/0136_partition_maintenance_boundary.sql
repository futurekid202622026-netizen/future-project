-- Retain implementation under an owner-only name; all callers use the bounded entry point.
-- Rollback (dev/test only): DROP FUNCTION app.ensure_month_partitions(regclass,date,date);
-- rename ensure_month_partitions_internal back; restore its SECURITY DEFINER and grants from 0001.
ALTER FUNCTION app.ensure_month_partitions(regclass, date, date) RENAME TO ensure_month_partitions_internal;
ALTER FUNCTION app.ensure_month_partitions_internal(regclass, date, date) SECURITY INVOKER;
REVOKE ALL ON FUNCTION app.ensure_month_partitions_internal(regclass, date, date) FROM PUBLIC, app_user;
CREATE FUNCTION app.ensure_month_partitions(p_parent regclass, p_from date, p_to date) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF p_parent NOT IN ('public.student_attendance'::regclass, 'public.staff_attendance'::regclass,
                     'public.audit_logs'::regclass, 'public.notifications'::regclass) THEN
    RAISE EXCEPTION 'partition table is not approved' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from
     OR p_from < current_date - interval '10 years'
     OR p_to > current_date + interval '5 years'
     OR date_trunc('month', p_to) >= date_trunc('month', p_from) + interval '36 months' THEN
    RAISE EXCEPTION 'partition range is outside the maintenance limit' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  RETURN app.ensure_month_partitions_internal(p_parent, p_from, p_to);
END $$;
REVOKE ALL ON FUNCTION app.ensure_month_partitions(regclass, date, date) FROM PUBLIC, app_user;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_maintenance') THEN
    GRANT USAGE ON SCHEMA app TO app_maintenance;
    GRANT EXECUTE ON FUNCTION app.ensure_month_partitions(regclass, date, date) TO app_maintenance;
  END IF;
END $$;
-- The operator provisions a dedicated maintenance role and grants only this bounded entry point.
