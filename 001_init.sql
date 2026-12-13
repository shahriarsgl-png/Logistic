-- SwiftRoute Logistic: initial schema (PostgreSQL 13+)
CREATE TABLE drivers (
  id          serial PRIMARY KEY,
  name        text NOT NULL,
  phone       text,
  pin_hash    text NOT NULL,
  active      boolean NOT NULL DEFAULT true,
  last_seen   timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE manifests (
  id              serial PRIMARY KEY,
  filename        text NOT NULL,
  shop            text NOT NULL,
  uploaded_by     text,
  total_rows      int NOT NULL DEFAULT 0,
  imported_count  int NOT NULL DEFAULT 0,
  duplicate_count int NOT NULL DEFAULT 0,
  error_count     int NOT NULL DEFAULT 0,
  problems        jsonb NOT NULL DEFAULT '[]'::jsonb,
  is_sample       boolean NOT NULL DEFAULT false,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE parcels (
  id               serial PRIMARY KEY,
  tracking_number  text NOT NULL UNIQUE,
  token            text NOT NULL UNIQUE,            -- secret id used in the public tracking link
  shop             text NOT NULL,
  order_ref        text,
  recipient_name   text NOT NULL,
  recipient_phone  text,
  recipient_email  text,
  address          text NOT NULL,
  description      text,
  weight_kg        numeric(6,2),
  delivery_date    date NOT NULL,
  due_time         text,
  driver_id        int REFERENCES drivers(id) ON DELETE SET NULL,
  status           text NOT NULL DEFAULT 'imported'
                   CHECK (status IN ('imported','assigned','picked_up','out_for_delivery','delivered','failed')),
  status_at        timestamptz NOT NULL DEFAULT now(),
  attempt          int NOT NULL DEFAULT 1,
  failure_reason   text,
  delivery_note    text,
  has_proof        boolean NOT NULL DEFAULT false,
  manifest_id      int REFERENCES manifests(id) ON DELETE SET NULL,
  is_sample        boolean NOT NULL DEFAULT false,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CHECK (recipient_phone IS NOT NULL OR recipient_email IS NOT NULL)
);
CREATE INDEX parcels_date_idx   ON parcels (delivery_date);
CREATE INDEX parcels_driver_idx ON parcels (driver_id, delivery_date);
CREATE INDEX parcels_status_idx ON parcels (status);

-- Append-only history of everything that happened to a parcel. event_id is globally unique,
-- so a status update that is sent twice (weak network, double tap) can only be stored once.
CREATE TABLE parcel_events (
  id           bigserial PRIMARY KEY,
  event_id     text NOT NULL UNIQUE,
  parcel_id    int NOT NULL REFERENCES parcels(id) ON DELETE CASCADE,
  kind         text NOT NULL CHECK (kind IN ('import','status','assign','retry','note')),
  status       text,
  from_status  text,
  attempt      int NOT NULL DEFAULT 1,
  occurred_at  timestamptz NOT NULL,
  received_at  timestamptz NOT NULL DEFAULT now(),
  actor        text,
  driver_id    int,
  note         text,
  reason       text,
  applied      boolean NOT NULL DEFAULT true,   -- false = recorded but ignored (arrived after a newer status)
  detail       text
);
CREATE INDEX parcel_events_parcel_idx ON parcel_events (parcel_id, id);
CREATE INDEX parcel_events_received_idx ON parcel_events (received_at DESC);

CREATE TABLE proofs (
  id          serial PRIMARY KEY,
  parcel_id   int NOT NULL REFERENCES parcels(id) ON DELETE CASCADE,
  event_id    text,
  mime        text NOT NULL,
  size_bytes  int NOT NULL,
  data        bytea NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX proofs_parcel_idx ON proofs (parcel_id);

-- Simulated SMS / email log. One row per (event, recipient, channel): the UNIQUE constraint
-- is what guarantees a customer is never notified twice for the same event.
CREATE TABLE notifications (
  id               bigserial PRIMARY KEY,
  event_id         text NOT NULL,
  parcel_id        int NOT NULL REFERENCES parcels(id) ON DELETE CASCADE,
  channel          text NOT NULL CHECK (channel IN ('sms','email')),
  recipient        text NOT NULL,
  trigger_status   text NOT NULL,
  subject          text,
  body             text NOT NULL,
  delivery_status  text NOT NULL DEFAULT 'queued' CHECK (delivery_status IN ('queued','sent','failed')),
  failure_reason   text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  sent_at          timestamptz,
  UNIQUE (event_id, recipient, channel)
);
CREATE INDEX notifications_parcel_idx ON notifications (parcel_id);
CREATE INDEX notifications_created_idx ON notifications (created_at DESC);

CREATE TABLE settings (
  key    text PRIMARY KEY,
  value  text NOT NULL
);
