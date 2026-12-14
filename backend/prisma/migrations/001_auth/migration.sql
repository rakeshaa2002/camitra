-- Sign-in and permissions. Every row belongs to one firm (tenant).

CREATE TABLE tenants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Roles and their permissions are defined in src/rbac.js. Adding a role needs a migration that widens this check.
CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  email text NOT NULL UNIQUE CHECK (email = lower(email)),
  name text NOT NULL,
  title text NOT NULL DEFAULT '',
  role text NOT NULL CHECK (role IN ('partner', 'ca', 'manager')),
  manager_id uuid,
  active boolean NOT NULL DEFAULT true,
  password_hash text,                         -- null until the person sets one with their invite
  mfa_enabled boolean NOT NULL DEFAULT false,
  mfa_secret text,                            -- AES-256-GCM encrypted
  mfa_last_step bigint NOT NULL DEFAULT 0,    -- an authenticator code works only once
  last_login_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, manager_id) REFERENCES users (tenant_id, id),
  CHECK (manager_id <> id),
  CHECK (NOT mfa_enabled OR mfa_secret IS NOT NULL)
);
CREATE INDEX users_manager ON users (tenant_id, manager_id);

-- Only hashes of tokens and codes are stored, so a leaked database cannot be used to sign in.
CREATE TABLE sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash text NOT NULL UNIQUE,
  user_id uuid NOT NULL REFERENCES users(id),
  stage text NOT NULL CHECK (stage IN ('mfa_setup', 'mfa', 'active')),
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  ip text,
  user_agent text
);
CREATE INDEX sessions_user ON sessions (user_id);

CREATE TABLE invites (
  user_id uuid PRIMARY KEY REFERENCES users(id), -- one live invite per person
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL
);

CREATE TABLE recovery_codes (
  user_id uuid NOT NULL REFERENCES users(id),
  code_hash text NOT NULL,
  PRIMARY KEY (user_id, code_hash)
);

CREATE TABLE auth_throttle (
  key text PRIMARY KEY,
  hits integer NOT NULL,
  reset_at timestamptz NOT NULL
);

CREATE TABLE audit_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  actor_id uuid REFERENCES users(id),         -- null = command line
  actor_role text NOT NULL,
  action text NOT NULL,
  target_id uuid REFERENCES users(id),
  summary text NOT NULL,
  before jsonb,
  after jsonb,
  ip text
);
CREATE INDEX audit_tenant ON audit_events (tenant_id, id DESC);

CREATE FUNCTION audit_is_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_events is append-only';
END $$;
CREATE TRIGGER audit_append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON audit_events
  FOR EACH STATEMENT EXECUTE FUNCTION audit_is_append_only();
