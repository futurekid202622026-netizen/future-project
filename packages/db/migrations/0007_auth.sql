-- 0007 — authentication: sessions (refresh-token families), one-time tokens
-- (activation, password reset), TOTP two-factor, recovery codes, share links.
--
-- Secrets are never stored: refresh tokens, one-time tokens and share tokens are
-- random 256-bit values kept only as SHA-256 hashes (never bcrypt: finding C4).
--
-- Rollback (dev/test only): DROP TABLE share_links, user_recovery_codes, user_totp,
--   auth_tokens, sessions CASCADE; ALTER TABLE users DROP COLUMN password_changed_at, DROP COLUMN last_login_at;
--   DROP FUNCTION app.lookup_token();

-- Hash of the token being looked up before anyone is identified (refresh cookie,
-- activation link, share link). Used by the narrow lookup policies below.
CREATE FUNCTION app.lookup_token() RETURNS text
LANGUAGE sql STABLE PARALLEL SAFE AS $$
  SELECT nullif(current_setting('app.lookup_token', true), '')
$$;

ALTER TABLE users
  ADD COLUMN password_changed_at timestamptz,
  ADD COLUMN last_login_at timestamptz;

-- One row per refresh token. Every refresh rotates: the old row is marked rotated
-- and a new row (same family) is issued. Presenting a rotated token again means
-- it was stolen or replayed: the whole family is revoked.
CREATE TABLE sessions (
  id                uuid PRIMARY KEY DEFAULT app.uuid_v7(),
  organization_id   uuid NOT NULL,
  user_id           uuid NOT NULL,
  family_id         uuid NOT NULL,
  token_hash        text NOT NULL UNIQUE CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  created_at        timestamptz NOT NULL DEFAULT now(),
  expires_at        timestamptz NOT NULL,
  family_expires_at timestamptz NOT NULL,
  rotated_at        timestamptz,
  revoked_at        timestamptz,
  revoked_reason    text CHECK (length(revoked_reason) <= 100),
  ip                inet,
  user_agent        text CHECK (length(user_agent) <= 500),
  mfa_verified      boolean NOT NULL DEFAULT false,
  CHECK (expires_at <= family_expires_at),
  FOREIGN KEY (organization_id, user_id) REFERENCES users (organization_id, id) ON DELETE CASCADE
);
CREATE INDEX sessions_family_idx ON sessions (family_id);
CREATE INDEX sessions_user_idx ON sessions (organization_id, user_id, created_at DESC) WHERE revoked_at IS NULL;

-- Activation links (new accounts) and password-reset links.
CREATE TABLE auth_tokens (
  id              uuid PRIMARY KEY DEFAULT app.uuid_v7(),
  organization_id uuid NOT NULL,
  user_id         uuid NOT NULL,
  purpose         text NOT NULL CHECK (purpose IN ('activation', 'password_reset')),
  token_hash      text NOT NULL UNIQUE CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  expires_at      timestamptz NOT NULL,
  used_at         timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  created_by      uuid,
  FOREIGN KEY (organization_id, user_id) REFERENCES users (organization_id, id) ON DELETE CASCADE
);
CREATE INDEX auth_tokens_user_idx ON auth_tokens (organization_id, user_id, purpose) WHERE used_at IS NULL;
CREATE TRIGGER trg_stamp_creator BEFORE INSERT ON auth_tokens FOR EACH ROW EXECUTE FUNCTION app.stamp_creator();

-- TOTP (RFC 6238). The secret is encrypted in the application (AES-256-GCM).
-- last_step stops a code from being used twice (replay).
CREATE TABLE user_totp (
  organization_id  uuid NOT NULL,
  user_id          uuid PRIMARY KEY,
  secret_encrypted text NOT NULL CHECK (secret_encrypted ~ '^v[0-9]+:'),
  confirmed_at     timestamptz,
  last_step        bigint,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  created_by       uuid,
  updated_by       uuid,
  FOREIGN KEY (organization_id, user_id) REFERENCES users (organization_id, id) ON DELETE CASCADE
);
SELECT app.attach_standard_triggers('user_totp');

CREATE TABLE user_recovery_codes (
  id              uuid PRIMARY KEY DEFAULT app.uuid_v7(),
  organization_id uuid NOT NULL,
  user_id         uuid NOT NULL,
  code_hash       text NOT NULL CHECK (code_hash ~ '^[a-f0-9]{64}$'),
  used_at         timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  created_by      uuid,
  FOREIGN KEY (organization_id, user_id) REFERENCES users (organization_id, id) ON DELETE CASCADE
);
CREATE INDEX user_recovery_codes_user_idx ON user_recovery_codes (organization_id, user_id) WHERE used_at IS NULL;
CREATE TRIGGER trg_stamp_creator BEFORE INSERT ON user_recovery_codes FOR EACH ROW EXECUTE FUNCTION app.stamp_creator();

-- Links that let someone without an account open one document (finding H2):
-- random token stored hashed, an expiry, a scope, revocable, and revoked
-- automatically when the child withdraws.
CREATE TABLE share_links (
  id               uuid PRIMARY KEY DEFAULT app.uuid_v7(),
  organization_id  uuid NOT NULL,
  branch_id        uuid NOT NULL,
  student_id       uuid NOT NULL,
  scope            text NOT NULL CHECK (scope IN ('enrollment_contract')),
  token_hash       text NOT NULL UNIQUE CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  expires_at       timestamptz NOT NULL,
  revoked_at       timestamptz,
  revoked_reason   text CHECK (length(revoked_reason) <= 100),
  last_accessed_at timestamptz,
  access_count     integer NOT NULL DEFAULT 0 CHECK (access_count >= 0),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  created_by       uuid,
  updated_by       uuid,
  FOREIGN KEY (organization_id, branch_id) REFERENCES branches (organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, student_id) REFERENCES students (organization_id, id) ON DELETE CASCADE
);
CREATE INDEX share_links_student_idx ON share_links (organization_id, student_id) WHERE revoked_at IS NULL;
SELECT app.attach_standard_triggers('share_links');

-- Withdrawing a child revokes every open share link at once.
CREATE FUNCTION app.revoke_share_links_on_withdrawal() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'withdrawn' AND OLD.status IS DISTINCT FROM 'withdrawn' THEN
    UPDATE share_links SET revoked_at = now(), revoked_reason = 'student withdrawn'
     WHERE student_id = NEW.id AND revoked_at IS NULL;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER trg_revoke_share_links AFTER UPDATE OF status ON students
  FOR EACH ROW EXECUTE FUNCTION app.revoke_share_links_on_withdrawal();

-- Credentials are never visible to the reporting role (no grants for it here).
GRANT SELECT, INSERT, UPDATE, DELETE ON sessions, auth_tokens, user_totp, user_recovery_codes, share_links TO app_user;
