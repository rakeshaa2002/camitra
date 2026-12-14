-- What the super admin needs to run the platform: each firm's plan, its payments, and announcements.
ALTER TABLE tenants
  ADD plan text NOT NULL DEFAULT 'trial' CHECK (plan IN ('trial', 'monthly', 'yearly')),
  ADD price_paise bigint NOT NULL DEFAULT 0 CHECK (price_paise >= 0), -- per month or per year, as the plan says
  ADD valid_until date,                                               -- last day of the plan; null = no end date. Passing it warns, it does not block
  ADD staff_limit integer CHECK (staff_limit > 0),                    -- active staff; null = no limit
  ADD note text NOT NULL DEFAULT '';                                  -- private to the super admin

-- A wrong entry is cancelled, not deleted.
CREATE TABLE payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  paid_on date NOT NULL,
  amount_paise bigint NOT NULL CHECK (amount_paise > 0),
  method text NOT NULL CHECK (method IN ('upi', 'bank', 'cheque', 'cash', 'card', 'other')),
  reference text NOT NULL DEFAULT '',
  plan text NOT NULL CHECK (plan IN ('monthly', 'yearly')),
  valid_until date NOT NULL,                                          -- the end date this payment gave the firm
  created_at timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz
);
CREATE INDEX payments_tenant ON payments (tenant_id, paid_on DESC);

CREATE TABLE announcements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid REFERENCES tenants(id),                              -- null = every firm
  message text NOT NULL,
  ends_on date,                                                       -- last day it is shown; null = until taken down
  created_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz
);
