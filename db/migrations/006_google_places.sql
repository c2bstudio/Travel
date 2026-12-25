-- Google's id for a place may be kept (their terms allow only that); ratings and reviews are never stored.
ALTER TABLE places ADD COLUMN IF NOT EXISTS google_place_id text;
ALTER TABLE places ADD COLUMN IF NOT EXISTS google_checked_at timestamptz;
-- How many paid calls went out each day, so the free monthly allowance is not passed. Safe to run again.
CREATE TABLE IF NOT EXISTS google_usage (day date PRIMARY KEY, calls integer NOT NULL DEFAULT 0);
ALTER TABLE google_usage ENABLE ROW LEVEL SECURITY; -- no policies: only the server reads it
