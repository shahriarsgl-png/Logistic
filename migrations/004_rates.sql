-- v8 Phase A: configurable rate engine (services, zone rates, countries) and audit log.
-- SEEDED PRICES ARE PLACEHOLDERS for demonstration: an administrator must replace them with real contract rates.
CREATE TABLE IF NOT EXISTS ship_services (
  code              text PRIMARY KEY,
  name              text NOT NULL,
  scope             text NOT NULL CHECK (scope IN ('domestic','international','both')),
  tier              text NOT NULL DEFAULT 'standard',
  description       text,
  pickup_available  boolean NOT NULL DEFAULT true,
  use_volumetric    boolean NOT NULL DEFAULT true,
  max_kg_per_pkg    numeric(7,2) NOT NULL DEFAULT 30,
  min_packages      int NOT NULL DEFAULT 1,
  active            boolean NOT NULL DEFAULT true,
  sort              int NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS ship_rates (
  service_code  text NOT NULL REFERENCES ship_services(code) ON DELETE CASCADE,
  zone          int  NOT NULL CHECK (zone BETWEEN 0 AND 9),   -- 0 = domestic, 1..9 = international zones
  base_fee      numeric(10,2) NOT NULL CHECK (base_fee >= 0),
  per_kg        numeric(10,2) NOT NULL CHECK (per_kg >= 0),
  min_charge    numeric(10,2) NOT NULL DEFAULT 0 CHECK (min_charge >= 0),
  transit_min   int NOT NULL CHECK (transit_min >= 0),
  transit_max   int NOT NULL CHECK (transit_max >= transit_min),
  PRIMARY KEY (service_code, zone)
);
CREATE TABLE IF NOT EXISTS ship_countries (
  code              text PRIMARY KEY,
  name              text NOT NULL,
  zone              int  NOT NULL DEFAULT 1 CHECK (zone BETWEEN 1 AND 9),
  supported         boolean NOT NULL DEFAULT true,
  remote            boolean NOT NULL DEFAULT false,
  blocked_services  text[] NOT NULL DEFAULT '{}',
  note              text
);
CREATE TABLE IF NOT EXISTS audit_logs (
  id          bigserial PRIMARY KEY,
  actor       text NOT NULL,
  action      text NOT NULL,
  entity      text,
  detail      jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_logs_created_idx ON audit_logs (created_at DESC);

INSERT INTO ship_services(code, name, scope, tier, description, pickup_available, use_volumetric, max_kg_per_pkg, min_packages, sort) VALUES
 ('dom_std', 'Domestic Standard',      'domestic',      'standard', 'Reliable scheduled delivery within the country.', true, true, 30, 1, 1),
 ('dom_exp', 'Domestic Express',       'domestic',      'express',  'Priority handling for urgent domestic parcels.', true, true, 30, 1, 2),
 ('intl_eco','International Economy',  'international', 'economy',  'Cost-effective international shipping for non-urgent parcels.', true, true, 30, 1, 3),
 ('intl_exp','International Express',  'international', 'express',  'Faster international delivery with priority customs handling.', true, true, 30, 1, 4),
 ('bulk',    'Business Bulk Shipping', 'both',          'bulk',     'Discounted rates for businesses sending many parcels at once (minimum 5 packages).', true, true, 30, 5, 5)
ON CONFLICT (code) DO NOTHING;

INSERT INTO ship_rates(service_code, zone, base_fee, per_kg, min_charge, transit_min, transit_max) VALUES
 ('dom_std',0, 3.20,0.60, 3.50, 2,3), ('dom_exp',0, 5.50,0.95, 6.00, 1,1),
 ('intl_eco',1,12.00,4.00,14.00, 6,10), ('intl_eco',2,16.00,5.50,18.00, 8,12), ('intl_eco',3,20.00,7.00,22.00,10,14), ('intl_eco',4,26.00,9.00,28.00,12,18),
 ('intl_exp',1,22.00,7.00,24.00, 2,4),  ('intl_exp',2,28.00,9.00,30.00, 3,5),  ('intl_exp',3,34.00,11.50,36.00, 3,6), ('intl_exp',4,42.00,14.00,44.00, 4,7),
 ('bulk',0, 2.60,0.45, 3.00, 2,4), ('bulk',1, 9.50,3.20,11.00, 7,11), ('bulk',2,13.00,4.50,15.00, 9,13), ('bulk',3,16.50,5.80,18.00,11,15), ('bulk',4,21.00,7.50,23.00,13,19)
ON CONFLICT (service_code, zone) DO NOTHING;

-- Zones are relative to the home country (setting home_country). 1 = East Asia, 2 = South-East Asia / South Asia / Oceania, 3 = North America / Europe, 4 = rest of world.
INSERT INTO ship_countries(code, name, zone, remote) VALUES
 ('KR','South Korea',1,false),
 ('JP','Japan',1,false),('CN','China',1,false),('TW','Taiwan',1,false),('HK','Hong Kong',1,false),
 ('SG','Singapore',2,false),('TH','Thailand',2,false),('VN','Vietnam',2,false),('MY','Malaysia',2,false),('ID','Indonesia',2,false),('PH','Philippines',2,true),
 ('IN','India',2,false),('BD','Bangladesh',2,false),('AU','Australia',2,false),('NZ','New Zealand',2,true),
 ('US','United States',3,false),('CA','Canada',3,false),('GB','United Kingdom',3,false),('DE','Germany',3,false),('FR','France',3,false),('IT','Italy',3,false),('ES','Spain',3,false),('NL','Netherlands',3,false),
 ('AE','United Arab Emirates',4,false),('SA','Saudi Arabia',4,false),('BR','Brazil',4,true),('ZA','South Africa',4,true),('EG','Egypt',4,false)
ON CONFLICT (code) DO NOTHING;
