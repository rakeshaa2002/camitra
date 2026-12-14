-- A firm's clients and their portal sign-in. The client's work is still in the app; this is who they are and who signs in.
CREATE TABLE clients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  name text NOT NULL,
  type text NOT NULL DEFAULT '',                 -- e.g. Pvt Ltd
  state_code text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);

ALTER TABLE users DROP CONSTRAINT users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('superadmin', 'partner', 'ca', 'manager', 'senior', 'article', 'hr', 'admin', 'billing', 'client'));
ALTER TABLE users
  ADD client_id uuid UNIQUE,                     -- one sign-in per client for now
  ADD CONSTRAINT users_client FOREIGN KEY (tenant_id, client_id) REFERENCES clients (tenant_id, id),
  ADD CONSTRAINT users_client_role CHECK ((role = 'client') = (client_id IS NOT NULL));
