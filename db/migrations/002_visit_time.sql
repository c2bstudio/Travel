-- An optional time for each stop in a day plan. Safe to run again.
ALTER TABLE trip_items ADD COLUMN IF NOT EXISTS visit_time time;
