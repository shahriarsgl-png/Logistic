-- v4: customer rating, notification preference
ALTER TABLE parcels
  ADD COLUMN IF NOT EXISTS rating        smallint CHECK (rating BETWEEN 1 AND 5),
  ADD COLUMN IF NOT EXISTS rating_comment text,
  ADD COLUMN IF NOT EXISTS rated_at      timestamptz,
  ADD COLUMN IF NOT EXISTS notify_pref   text NOT NULL DEFAULT 'both' CHECK (notify_pref IN ('both','sms','email','none'));
