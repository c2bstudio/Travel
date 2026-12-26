-- Onboarding answers and saved places. Safe to run again: db.mjs applies every migration on each start.
CREATE TABLE IF NOT EXISTS user_preferences (
  user_id    uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  traveller  text NOT NULL CHECK (traveller IN ('solo', 'couple', 'family', 'friends', 'work')),
  interests  text[] NOT NULL CHECK (cardinality(interests) <= 4 AND interests <@ ARRAY['attraction', 'restaurant', 'stay', 'viewpoint']),
  budget     text NOT NULL CHECK (budget IN ('low', 'medium', 'high')),
  transport  text NOT NULL CHECK (transport IN ('walk', 'bike', 'car', 'public')),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS saved_places (
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  place_id   uuid NOT NULL REFERENCES places(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, place_id)
);
CREATE INDEX IF NOT EXISTS saved_places_place_idx ON saved_places (place_id);
ALTER TABLE user_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE saved_places ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS preferences_own ON user_preferences;
CREATE POLICY preferences_own ON user_preferences USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
DROP POLICY IF EXISTS saved_own ON saved_places;
CREATE POLICY saved_own ON saved_places USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'trailmate_app') THEN
    GRANT SELECT, INSERT, UPDATE ON user_preferences TO trailmate_app;
    GRANT SELECT, INSERT, DELETE ON saved_places TO trailmate_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON reviews TO trailmate_app;
  END IF;
END $$;
