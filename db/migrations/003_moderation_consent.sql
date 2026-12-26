-- Reporting reviews, and recording who accepted the terms. Safe to run again.
ALTER TABLE users ADD COLUMN IF NOT EXISTS terms_accepted_at timestamptz;
CREATE TABLE IF NOT EXISTS review_reports (
  review_id  uuid NOT NULL REFERENCES reviews(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason     text NOT NULL CHECK (reason IN ('spam', 'abuse', 'false', 'personal')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (review_id, user_id)
);
CREATE INDEX IF NOT EXISTS review_reports_user_idx ON review_reports (user_id);
ALTER TABLE review_reports ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS reports_own ON review_reports;
CREATE POLICY reports_own ON review_reports USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'trailmate_app') THEN
    GRANT SELECT, INSERT ON review_reports TO trailmate_app;
  END IF;
END $$;
-- a review three different people reported is hidden everywhere until someone checks it
CREATE OR REPLACE VIEW visible_reviews AS
  SELECT r.* FROM reviews r WHERE (SELECT count(*) FROM review_reports x WHERE x.review_id = r.id) < 3;
