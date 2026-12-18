-- v16 Phase C4: staff accounts with roles, and who marked an invoice paid. Additive only.
-- The environment admin (DISPATCHER_PASSWORD) keeps working and always has the admin role.
CREATE TABLE IF NOT EXISTS staff_users (
  id            serial PRIMARY KEY,
  username      text NOT NULL,
  name          text NOT NULL,
  role          text NOT NULL CHECK (role IN ('admin','dispatcher','finance')),
  password_hash text NOT NULL,
  active        boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_login    timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS staff_username_idx ON staff_users (lower(username));
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS paid_by text;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS pay_method text;
