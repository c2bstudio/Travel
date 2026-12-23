-- The looked-up photo is kept, so a card shows it at once instead of asking Wikimedia again. Safe to run again.
ALTER TABLE places ADD COLUMN IF NOT EXISTS photo jsonb;
ALTER TABLE places ADD COLUMN IF NOT EXISTS photo_checked_at timestamptz;
