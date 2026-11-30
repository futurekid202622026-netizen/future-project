-- 0001 — extensions, the `app` schema and shared helper functions.
--
-- Rollback (dev/test only; production is forward-only): DROP SCHEMA app CASCADE;
--   DROP EXTENSION pg_trgm;

-- pg_trgm provides similarity() for fuzzy ranking. Its GIN/GiST indexes are NOT created:
-- LIKE/similarity operators are not LEAKPROOF, so with row-level security the planner never
-- uses an index on them (ADR-025). Search = btree-ordered scan inside the caller's visible rows.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE SCHEMA IF NOT EXISTS app;
GRANT USAGE ON SCHEMA app TO app_user, app_readonly;

-- ---------------------------------------------------------------------------
-- UUID v7 (time-ordered). PostgreSQL 18 has uuidv7() natively; this works on 16+.
-- A random v4 uuid with its first 48 bits replaced by the unix-millisecond
-- timestamp and the version nibble flipped from 4 to 7.
-- ---------------------------------------------------------------------------
CREATE FUNCTION app.uuid_v7() RETURNS uuid
LANGUAGE sql VOLATILE PARALLEL SAFE AS $$
  SELECT encode(
    set_bit(
      set_bit(
        overlay(
          uuid_send(gen_random_uuid())
          PLACING substring(int8send(floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint) FROM 3)
          FROM 1 FOR 6
        ),
        52, 1
      ),
      53, 1
    ),
    'hex'
  )::uuid
$$;

-- ---------------------------------------------------------------------------
-- Request context. The API/worker set these with set_config(..., true) at the
-- start of every transaction (see @fk/db withTenant). Unset or empty ⇒ NULL /
-- empty array ⇒ every policy denies. Malformed ids raise an error (also a deny).
-- ---------------------------------------------------------------------------
CREATE FUNCTION app.org_id() RETURNS uuid
LANGUAGE sql STABLE PARALLEL SAFE AS $$
  SELECT nullif(current_setting('app.org_id', true), '')::uuid
$$;

CREATE FUNCTION app.user_id() RETURNS uuid
LANGUAGE sql STABLE PARALLEL SAFE AS $$
  SELECT nullif(current_setting('app.user_id', true), '')::uuid
$$;

CREATE FUNCTION app.role() RETURNS text
LANGUAGE sql STABLE PARALLEL SAFE AS $$
  SELECT nullif(current_setting('app.role', true), '')
$$;

CREATE FUNCTION app.uuid_list(setting text) RETURNS uuid[]
LANGUAGE sql STABLE PARALLEL SAFE AS $$
  SELECT coalesce(string_to_array(nullif(current_setting(setting, true), ''), ',')::uuid[], '{}'::uuid[])
$$;

CREATE FUNCTION app.branch_ids() RETURNS uuid[]
LANGUAGE sql STABLE PARALLEL SAFE AS $$ SELECT app.uuid_list('app.branch_ids') $$;

CREATE FUNCTION app.class_ids() RETURNS uuid[]
LANGUAGE sql STABLE PARALLEL SAFE AS $$ SELECT app.uuid_list('app.class_ids') $$;

CREATE FUNCTION app.student_ids() RETURNS uuid[]
LANGUAGE sql STABLE PARALLEL SAFE AS $$ SELECT app.uuid_list('app.student_ids') $$;

-- Identifier used only while looking an account up at sign-in (before any
-- identity is known). Lower-cased e-mail or E.164 phone.
CREATE FUNCTION app.login_identifier() RETURNS text
LANGUAGE sql STABLE PARALLEL SAFE AS $$
  SELECT nullif(current_setting('app.login_identifier', true), '')
$$;

-- ---------------------------------------------------------------------------
-- Arabic-aware search normalisation: unify alef forms (أ إ آ ٱ → ا), taa marbuta
-- → haa, alef maqsura → yaa, drop tashkeel and tatweel, map Arabic-Indic digits
-- to ASCII, lower-case, collapse whitespace.
-- ---------------------------------------------------------------------------
CREATE FUNCTION app.normalize_arabic(input text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT AS $$
  SELECT btrim(
    regexp_replace(
      translate(
        regexp_replace(lower(input), '[ً-ٰٟـ]', '', 'g'),
        'أإآٱةى٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹',
        'ااااهي01234567890123456789'
      ),
      '\s+', ' ', 'g'
    )
  )
$$;

-- ---------------------------------------------------------------------------
-- Trigger functions
-- ---------------------------------------------------------------------------
CREATE FUNCTION app.set_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END
$$;

-- created_by / updated_by always come from the trusted request context, never
-- from the client. NULL when no user is acting (provisioning, system jobs).
CREATE FUNCTION app.stamp_actor() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.created_by := app.user_id();
    NEW.updated_by := app.user_id();
  ELSE
    NEW.created_by := OLD.created_by;
    NEW.updated_by := app.user_id();
  END IF;
  RETURN NEW;
END
$$;

-- Append-only tables: even the owner cannot rewrite history by accident.
CREATE FUNCTION app.forbid_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % is not allowed (record a reversing entry instead)',
    TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'restrict_violation';
END
$$;

-- Insert-only stamp for append-only tables (no updated_* columns).
CREATE FUNCTION app.stamp_creator() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.created_by := app.user_id();
  RETURN NEW;
END
$$;

-- ---------------------------------------------------------------------------
-- DDL helpers used by later migrations (owner only; not granted to app roles).
-- ---------------------------------------------------------------------------
-- Mutable tables: maintain updated_at and the created_by/updated_by stamps.
CREATE FUNCTION app.attach_standard_triggers(p_table regclass) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE format('CREATE TRIGGER trg_updated_at BEFORE UPDATE ON %s FOR EACH ROW EXECUTE FUNCTION app.set_updated_at()', p_table);
  EXECUTE format('CREATE TRIGGER trg_stamp_actor BEFORE INSERT OR UPDATE ON %s FOR EACH ROW EXECUTE FUNCTION app.stamp_actor()', p_table);
END
$$;

-- Append-only tables: stamp the creator and reject UPDATE, DELETE and TRUNCATE.
CREATE FUNCTION app.make_append_only(p_table regclass) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE format('CREATE TRIGGER trg_stamp_creator BEFORE INSERT ON %s FOR EACH ROW EXECUTE FUNCTION app.stamp_creator()', p_table);
  EXECUTE format('CREATE TRIGGER trg_append_only BEFORE UPDATE OR DELETE ON %s FOR EACH ROW EXECUTE FUNCTION app.forbid_mutation()', p_table);
  EXECUTE format('CREATE TRIGGER trg_append_only_truncate BEFORE TRUNCATE ON %s FOR EACH STATEMENT EXECUTE FUNCTION app.forbid_mutation()', p_table);
END
$$;

-- ---------------------------------------------------------------------------
-- Monthly range partitions. Creates any missing partitions between two dates
-- (inclusive) for a partitioned table and makes sure a DEFAULT partition exists.
-- SECURITY DEFINER: callable by the maintenance job without DDL rights.
-- ---------------------------------------------------------------------------
CREATE FUNCTION app.ensure_month_partitions(p_parent regclass, p_from date, p_to date)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_schema text;
  v_name text;
  v_key_type oid;
  v_month date;
  v_part text;
  v_lower text;
  v_upper text;
  v_created integer := 0;
BEGIN
  SELECT n.nspname, c.relname INTO v_schema, v_name
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE c.oid = p_parent AND c.relkind = 'p';
  IF v_name IS NULL THEN
    RAISE EXCEPTION '% is not a partitioned table', p_parent;
  END IF;
  IF p_to < p_from OR p_to > (current_date + interval '5 years') THEN
    RAISE EXCEPTION 'unreasonable partition range % .. %', p_from, p_to;
  END IF;

  SELECT a.atttypid INTO v_key_type
  FROM pg_partitioned_table pt
  JOIN pg_attribute a ON a.attrelid = pt.partrelid AND a.attnum = pt.partattrs[0]
  WHERE pt.partrelid = p_parent;

  EXECUTE format('CREATE TABLE IF NOT EXISTS %I.%I PARTITION OF %s DEFAULT',
                 v_schema, v_name || '_default', p_parent);

  FOR v_month IN
    SELECT generate_series(date_trunc('month', p_from)::date, date_trunc('month', p_to)::date, interval '1 month')::date
  LOOP
    v_part := v_name || '_' || to_char(v_month, 'YYYY_MM');
    IF to_regclass(format('%I.%I', v_schema, v_part)) IS NULL THEN
      IF v_key_type = 'timestamptz'::regtype THEN
        v_lower := to_char(v_month, 'YYYY-MM-DD') || ' 00:00:00+00';
        v_upper := to_char(v_month + interval '1 month', 'YYYY-MM-DD') || ' 00:00:00+00';
      ELSE
        v_lower := to_char(v_month, 'YYYY-MM-DD');
        v_upper := to_char(v_month + interval '1 month', 'YYYY-MM-DD');
      END IF;
      EXECUTE format('CREATE TABLE %I.%I PARTITION OF %s FOR VALUES FROM (%L) TO (%L)',
                     v_schema, v_part, p_parent, v_lower, v_upper);
      v_created := v_created + 1;
    END IF;
  END LOOP;
  RETURN v_created;
END
$$;
REVOKE ALL ON FUNCTION app.ensure_month_partitions(regclass, date, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.ensure_month_partitions(regclass, date, date) TO app_user;
