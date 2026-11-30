#!/bin/sh
# Runs once, on first start of an empty data directory (docker-entrypoint-initdb.d).
# Mirrors tools/dev-setup/setup-local.mjs: least-privilege roles, the app
# database owned by app_owner, role-level timeouts. RLS policies and table
# grants are created by migrations (Phase 2).
set -eu

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres \
  -v owner_pw="$APP_OWNER_PASSWORD" \
  -v user_pw="$APP_USER_PASSWORD" \
  -v readonly_pw="$APP_READONLY_PASSWORD" <<'SQL'
CREATE ROLE app_owner    WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD :'owner_pw';
CREATE ROLE app_user     WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD :'user_pw';
CREATE ROLE app_readonly WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD :'readonly_pw';
CREATE ROLE app_maintenance WITH NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT app_maintenance TO app_owner;

ALTER ROLE app_user     SET statement_timeout = '15s';
ALTER ROLE app_user     SET idle_in_transaction_session_timeout = '30s';
ALTER ROLE app_readonly SET statement_timeout = '15s';
ALTER ROLE app_readonly SET idle_in_transaction_session_timeout = '30s';
ALTER ROLE app_readonly SET default_transaction_read_only = on;

CREATE DATABASE futurekid OWNER app_owner ENCODING 'UTF8' TEMPLATE template0;
REVOKE ALL ON DATABASE futurekid FROM PUBLIC;
GRANT CONNECT ON DATABASE futurekid TO app_owner, app_user, app_readonly;
SQL

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname futurekid <<'SQL'
ALTER SCHEMA public OWNER TO app_owner;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO app_user, app_readonly;
SQL
