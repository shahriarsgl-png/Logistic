-- v7: delivery priority and read/unread state for notifications (additive, safe on existing data)
ALTER TABLE parcels ADD COLUMN IF NOT EXISTS priority text NOT NULL DEFAULT 'standard' CHECK (priority IN ('standard','express'));
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS read_at timestamptz;
CREATE INDEX IF NOT EXISTS notifications_unread_idx ON notifications (id) WHERE read_at IS NULL;
