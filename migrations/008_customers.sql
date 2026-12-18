-- v15 Phase C3: customer accounts, address book and invoices. Additive only. Guests can still book without an account.
CREATE TABLE IF NOT EXISTS customers (
  id            serial PRIMARY KEY,
  email         text NOT NULL,
  password_hash text NOT NULL,
  name          text NOT NULL,
  phone         text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_login    timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS customers_email_idx ON customers (lower(email));
CREATE TABLE IF NOT EXISTS customer_addresses (
  id                serial PRIMARY KEY,
  customer_id       int NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  label             text NOT NULL,
  name              text NOT NULL,
  phone             text NOT NULL,
  email             text NOT NULL,
  address           text NOT NULL,
  city              text NOT NULL,
  postal            text NOT NULL,
  country           text NOT NULL,
  is_default_sender boolean NOT NULL DEFAULT false,
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS customer_addresses_idx ON customer_addresses (customer_id);
CREATE SEQUENCE IF NOT EXISTS invoice_seq;
CREATE TABLE IF NOT EXISTS invoices (
  id          serial PRIMARY KEY,
  number      text NOT NULL UNIQUE,
  customer_id int NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  parcel_id   int REFERENCES parcels(id) ON DELETE SET NULL,
  batch_id    int REFERENCES bulk_batches(id) ON DELETE SET NULL,
  status      text NOT NULL DEFAULT 'unpaid' CHECK (status IN ('unpaid','paid')),
  currency    text NOT NULL,
  total       numeric(12,2) NOT NULL,
  lines       jsonb NOT NULL,
  bill_to     jsonb NOT NULL,
  issued_at   timestamptz NOT NULL DEFAULT now(),
  due_date    date,
  paid_at     timestamptz
);
CREATE INDEX IF NOT EXISTS invoices_customer_idx ON invoices (customer_id, id DESC);
ALTER TABLE parcels ADD COLUMN IF NOT EXISTS customer_id int REFERENCES customers(id) ON DELETE SET NULL;
ALTER TABLE bulk_batches ADD COLUMN IF NOT EXISTS customer_id int REFERENCES customers(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS parcels_customer_idx ON parcels (customer_id, id DESC);
