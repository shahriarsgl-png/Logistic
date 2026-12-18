-- v13 Phase C1: international bookings (export from the home country), customs declarations and shipment milestones. Additive only.
CREATE TABLE IF NOT EXISTS customs_declarations (
  id              serial PRIMARY KEY,
  parcel_id       int NOT NULL UNIQUE REFERENCES parcels(id) ON DELETE CASCADE,
  content_type    text NOT NULL CHECK (content_type IN ('gift','commercial','sample','documents','personal','return_repair')),
  incoterm        text NOT NULL DEFAULT 'DAP' CHECK (incoterm IN ('DAP','DDP')),
  currency        text NOT NULL,
  total_value     numeric(12,2) NOT NULL CHECK (total_value >= 0),
  items           jsonb NOT NULL,
  receiver_tax_id text,
  accepted_at     timestamptz NOT NULL DEFAULT now(),
  created_at      timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE parcels ADD COLUMN IF NOT EXISTS intl_stage text;
ALTER TABLE parcel_events DROP CONSTRAINT IF EXISTS parcel_events_kind_check;
ALTER TABLE parcel_events ADD CONSTRAINT parcel_events_kind_check CHECK (kind IN ('import','status','assign','retry','note','booking','pickup','milestone'));
