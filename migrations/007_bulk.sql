-- v14 Phase C2: customer bulk bookings (one CSV or Excel file, one shared pickup). Additive only.
CREATE TABLE IF NOT EXISTS bulk_batches (
  id            serial PRIMARY KEY,
  ref           text NOT NULL UNIQUE,
  request_key   text NOT NULL UNIQUE,
  filename      text,
  total_rows    int NOT NULL,
  booked_count  int NOT NULL,
  skipped_count int NOT NULL DEFAULT 0,
  pickup_id     int REFERENCES pickups(id) ON DELETE SET NULL,
  sender_name   text NOT NULL,
  sender_phone  text NOT NULL,
  sender_email  text,
  currency      text NOT NULL,
  parcels_total numeric(12,2) NOT NULL,
  pickup_fee    numeric(10,2) NOT NULL DEFAULT 0,
  created_at    timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE parcels ADD COLUMN IF NOT EXISTS batch_id int REFERENCES bulk_batches(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS parcels_batch_idx ON parcels (batch_id);
