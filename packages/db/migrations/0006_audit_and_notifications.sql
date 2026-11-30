-- 0006 — audit log (append-only) and notifications. Both are range-partitioned by month.
--
-- Rollback (dev/test only): DROP TABLE notifications, audit_logs CASCADE;

-- Who did what, when, from where. Rows are written by the application for logins,
-- failed logins, role/permission changes, money operations, student changes,
-- sensitive document access and exports (Phase 3). No foreign keys on purpose:
-- the log must survive anything it describes. Never updated or deleted.
CREATE TABLE audit_logs (
  id              uuid NOT NULL DEFAULT app.uuid_v7(),
  at              timestamptz NOT NULL DEFAULT now(),
  organization_id uuid NOT NULL,
  actor_user_id   uuid,
  actor_role      text,
  branch_id       uuid,
  action          text NOT NULL CHECK (length(action) BETWEEN 1 AND 100),
  entity          text NOT NULL CHECK (length(entity) BETWEEN 1 AND 100),
  entity_id       uuid,
  before_data     jsonb,
  after_data      jsonb,
  ip              inet,
  user_agent      text CHECK (length(user_agent) <= 500),
  request_id      text CHECK (length(request_id) <= 128),
  created_by      uuid,
  PRIMARY KEY (id, at)
) PARTITION BY RANGE (at);
CREATE INDEX audit_logs_org_at_idx ON audit_logs (organization_id, at DESC);
CREATE INDEX audit_logs_entity_idx ON audit_logs (organization_id, entity, entity_id, at DESC);
CREATE INDEX audit_logs_actor_idx ON audit_logs (organization_id, actor_user_id, at DESC);
SELECT app.make_append_only('audit_logs');

CREATE TABLE notifications (
  id              uuid NOT NULL DEFAULT app.uuid_v7(),
  created_at      timestamptz NOT NULL DEFAULT now(),
  organization_id uuid NOT NULL,
  user_id         uuid NOT NULL,
  kind            text NOT NULL CHECK (length(kind) BETWEEN 1 AND 100),
  payload         jsonb NOT NULL DEFAULT '{}'::jsonb,
  read_at         timestamptz,
  updated_at      timestamptz NOT NULL DEFAULT now(),
  created_by      uuid,
  updated_by      uuid,
  PRIMARY KEY (id, created_at)
) PARTITION BY RANGE (created_at);
CREATE INDEX notifications_user_idx ON notifications (organization_id, user_id, created_at DESC);
CREATE INDEX notifications_unread_idx ON notifications (organization_id, user_id) WHERE read_at IS NULL;
SELECT app.attach_standard_triggers('notifications');

SELECT app.ensure_month_partitions('audit_logs', (date_trunc('year', current_date) - interval '1 year')::date, (current_date + interval '24 months')::date);
SELECT app.ensure_month_partitions('notifications', (date_trunc('year', current_date) - interval '1 year')::date, (current_date + interval '24 months')::date);

GRANT SELECT, INSERT ON audit_logs TO app_user;
GRANT SELECT ON audit_logs TO app_readonly;
GRANT SELECT, INSERT, UPDATE, DELETE ON notifications TO app_user;
GRANT SELECT ON notifications TO app_readonly;
