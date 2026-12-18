-- v8 Phase B: customer bookings and doorstep pickups (additive; existing parcels and manifests are untouched).
CREATE TABLE IF NOT EXISTS pickups (
  id             serial PRIMARY KEY,
  ref            text NOT NULL UNIQUE,
  status         text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','confirmed','assigned','enroute','picked_up','failed','rescheduled')),
  location_type  text NOT NULL DEFAULT 'residential' CHECK (location_type IN ('residential','office','business')),
  contact_name   text NOT NULL,
  contact_phone  text NOT NULL,
  address        text NOT NULL,
  city           text NOT NULL,
  postal         text NOT NULL,
  country        text NOT NULL,
  pickup_date    date NOT NULL,
  slot           text NOT NULL,
  package_count  int NOT NULL DEFAULT 1,
  instructions   text,
  driver_id      int REFERENCES drivers(id) ON DELETE SET NULL,
  attempt        int NOT NULL DEFAULT 1,
  failure_reason text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pickups_date_idx ON pickups (pickup_date, slot);
CREATE INDEX IF NOT EXISTS pickups_status_idx ON pickups (status);
CREATE TABLE IF NOT EXISTS pickup_events (
  id          bigserial PRIMARY KEY,
  event_id    text NOT NULL UNIQUE,
  pickup_id   int NOT NULL REFERENCES pickups(id) ON DELETE CASCADE,
  status      text NOT NULL,
  actor       text,
  driver_id   int,
  note        text,
  reason      text,
  occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pickup_events_idx ON pickup_events (pickup_id, id);

ALTER TABLE parcels
  ADD COLUMN IF NOT EXISTS source        text NOT NULL DEFAULT 'manifest' CHECK (source IN ('manifest','booking')),
  ADD COLUMN IF NOT EXISTS booking_key   text UNIQUE,
  ADD COLUMN IF NOT EXISTS service_code  text,
  ADD COLUMN IF NOT EXISTS quote_total   numeric(10,2),
  ADD COLUMN IF NOT EXISTS quote_currency text,
  ADD COLUMN IF NOT EXISTS shipment_type text,
  ADD COLUMN IF NOT EXISTS sender_name   text,
  ADD COLUMN IF NOT EXISTS sender_phone  text,
  ADD COLUMN IF NOT EXISTS sender_email  text,
  ADD COLUMN IF NOT EXISTS origin_city   text,
  ADD COLUMN IF NOT EXISTS dest_city     text,
  ADD COLUMN IF NOT EXISTS origin_country text,
  ADD COLUMN IF NOT EXISTS dest_country  text,
  ADD COLUMN IF NOT EXISTS delivery_instructions text,
  ADD COLUMN IF NOT EXISTS declared_value numeric(12,2),
  ADD COLUMN IF NOT EXISTS pickup_id     int REFERENCES pickups(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS parcels_pickup_idx ON parcels (pickup_id);

-- parcel_events gain two kinds so booking and pickup steps appear in the parcel history
ALTER TABLE parcel_events DROP CONSTRAINT IF EXISTS parcel_events_kind_check;
ALTER TABLE parcel_events ADD CONSTRAINT parcel_events_kind_check CHECK (kind IN ('import','status','assign','retry','note','booking','pickup'));
