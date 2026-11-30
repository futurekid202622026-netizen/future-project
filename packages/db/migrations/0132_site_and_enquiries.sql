-- 0132 — bilingual public content, site contact settings and consented enquiries.
-- Anonymous clients have no database policies: the API uses only its configured
-- public organization's system context, and projects published content explicitly.
-- Rollback (dev/test only): DROP TABLE site_enquiries, site_content, site_settings;

CREATE TABLE site_settings (
  id uuid PRIMARY KEY DEFAULT app.uuid_v7(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  data jsonb NOT NULL CHECK (jsonb_typeof(data) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid,
  UNIQUE (organization_id)
);
SELECT app.attach_standard_triggers('site_settings');
SELECT app.enable_rls('site_settings');
CREATE POLICY site_settings_admin ON site_settings FOR ALL
  USING (app.role() = 'super_admin') WITH CHECK (app.role() = 'super_admin');

CREATE TABLE site_content (
  id uuid PRIMARY KEY DEFAULT app.uuid_v7(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  kind text NOT NULL CHECK (kind IN ('page', 'program', 'article', 'activity')),
  slug text NOT NULL CHECK (length(slug) <= 100 AND slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  ar jsonb NOT NULL CHECK (coalesce(jsonb_typeof(ar) = 'object' AND jsonb_typeof(ar->'title') = 'string' AND length(ar->>'title') BETWEEN 1 AND 200
    AND jsonb_typeof(ar->'summary') = 'string' AND length(ar->>'summary') <= 1000 AND jsonb_typeof(ar->'body') = 'string' AND length(ar->>'body') <= 20000, false)),
  en jsonb NOT NULL CHECK (coalesce(jsonb_typeof(en) = 'object' AND jsonb_typeof(en->'title') = 'string' AND length(en->>'title') BETWEEN 1 AND 200
    AND jsonb_typeof(en->'summary') = 'string' AND length(en->>'summary') <= 1000 AND jsonb_typeof(en->'body') = 'string' AND length(en->>'body') <= 20000, false)),
  image_url text CHECK (length(image_url) <= 240 AND image_url ~* '^/media/[A-Za-z0-9/_-]+\.(png|jpe?g|webp|svg)$'),
  published boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 0 CHECK (sort_order BETWEEN 0 AND 10000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid,
  UNIQUE (organization_id, kind, slug)
);
CREATE INDEX site_content_public_idx ON site_content (organization_id, kind, sort_order, id) WHERE published;
SELECT app.attach_standard_triggers('site_content');
SELECT app.enable_rls('site_content');
CREATE POLICY site_content_admin ON site_content FOR ALL
  USING (app.role() = 'super_admin') WITH CHECK (app.role() = 'super_admin');

CREATE TABLE site_enquiries (
  id uuid PRIMARY KEY DEFAULT app.uuid_v7(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  kind text NOT NULL CHECK (kind IN ('contact', 'visit', 'newsletter')),
  locale text NOT NULL DEFAULT 'ar' CHECK (locale IN ('ar', 'en')),
  name text CHECK (length(name) BETWEEN 1 AND 200),
  email text CHECK (length(email) <= 254 AND email = lower(email)),
  phone_e164 text CHECK (phone_e164 ~ '^\+[1-9][0-9]{6,14}$'),
  message text CHECK (length(message) <= 5000),
  branch_id uuid,
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'contacted', 'closed')),
  consent_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid,
  CHECK ((kind = 'newsletter' AND email IS NOT NULL)
    OR (kind IN ('contact', 'visit') AND name IS NOT NULL AND (email IS NOT NULL OR phone_e164 IS NOT NULL))),
  CHECK (kind <> 'contact' OR coalesce(length(message) > 0, false)),
  FOREIGN KEY (organization_id, branch_id) REFERENCES branches (organization_id, id) ON DELETE RESTRICT
);
CREATE INDEX site_enquiries_list_idx ON site_enquiries (organization_id, created_at DESC, id DESC);
CREATE UNIQUE INDEX site_enquiries_newsletter_email_idx ON site_enquiries (organization_id, email) WHERE kind = 'newsletter';
SELECT app.attach_standard_triggers('site_enquiries');
SELECT app.enable_rls('site_enquiries');
CREATE POLICY site_enquiries_admin ON site_enquiries FOR ALL
  USING (app.role() = 'super_admin') WITH CHECK (app.role() = 'super_admin');

GRANT SELECT, INSERT, UPDATE, DELETE ON site_settings, site_content, site_enquiries TO app_user;
GRANT SELECT ON site_settings, site_content, site_enquiries TO app_readonly;
