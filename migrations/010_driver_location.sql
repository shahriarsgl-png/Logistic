-- Latest shared position per driver. Only the newest point is kept (no location history).
CREATE TABLE IF NOT EXISTS driver_locations (
  driver_id  INTEGER PRIMARY KEY REFERENCES drivers(id) ON DELETE CASCADE,
  lat        DOUBLE PRECISION NOT NULL,
  lng        DOUBLE PRECISION NOT NULL,
  accuracy   REAL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
