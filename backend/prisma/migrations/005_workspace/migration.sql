-- Each firm's work: clients, tasks, documents, books, HR, chat and everything else in the app, one row per record.
-- Which parts exist and how they become rows is in frontend/src/store/parts.js. The app's rules run on the server
-- (src/workspace), so rows are read and written only there.
CREATE TABLE workspaces (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id),
  rev integer NOT NULL DEFAULT 0,                -- goes up with every change
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE records (
  tenant_id uuid NOT NULL REFERENCES workspaces(tenant_id),
  part text NOT NULL,                            -- e.g. tasks or books.journals
  id text NOT NULL,                              -- the record's id; '' is the row for the part itself
  pos double precision NOT NULL,                 -- order within the part
  data json NOT NULL,                            -- json, not jsonb, keeps the text exactly as the app wrote it
  live boolean NOT NULL DEFAULT true,            -- the app shows the newest audit events; older ones stay here
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, part, id)
);

-- A change that was saved but whose answer got lost is sent again by the browser; this stops it from running twice.
CREATE TABLE workspace_ops (
  tenant_id uuid NOT NULL REFERENCES workspaces(tenant_id),
  seed text NOT NULL,
  user_id uuid NOT NULL REFERENCES users(id),
  method text NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, seed)
);
CREATE INDEX workspace_ops_at ON workspace_ops (at);

-- Uploaded documents, receipts, and chat photos, files and voice messages.
CREATE TABLE files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  user_id uuid NOT NULL REFERENCES users(id),    -- who uploaded it
  name text NOT NULL,
  type text NOT NULL,                            -- from the file extension, never from the sender
  size integer NOT NULL,
  sha256 text NOT NULL,
  data bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX files_tenant ON files (tenant_id);
