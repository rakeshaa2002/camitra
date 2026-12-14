-- Many firms (tenants) on one system: one super admin who adds them, and accounts for every staff role in a firm.
ALTER TABLE tenants
  ADD active boolean NOT NULL DEFAULT true,      -- paused firms cannot sign in
  ADD state_code text NOT NULL DEFAULT '';       -- GST state code, e.g. 29; decides CGST + SGST or IGST on the firm's invoices
CREATE UNIQUE INDEX tenants_name ON tenants (lower(name));

ALTER TABLE users DROP CONSTRAINT users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('superadmin', 'partner', 'ca', 'manager', 'senior', 'article', 'hr', 'admin', 'billing'));
ALTER TABLE users ALTER tenant_id DROP NOT NULL;
ALTER TABLE users ADD CONSTRAINT users_firm CHECK ((role = 'superadmin') = (tenant_id IS NULL)); -- everyone else belongs to one firm
CREATE UNIQUE INDEX one_superadmin ON users (role) WHERE role = 'superadmin';
ALTER TABLE users
  ADD phone text NOT NULL DEFAULT '',
  ADD team text NOT NULL DEFAULT '',
  ADD branch_id text NOT NULL DEFAULT '',               -- the app's branch key, e.g. br_main
  ADD mfa_required boolean NOT NULL DEFAULT false;      -- for one person; partners always need it

ALTER TABLE audit_events ALTER tenant_id DROP NOT NULL; -- null = the super admin's own sign-ins
