-- A review hidden by reports stays hidden, also after a reporter deletes their account. Safe to run again.
ALTER TABLE reviews ADD COLUMN IF NOT EXISTS hidden_at timestamptz;
-- runs as the owner: whoever reports may not write to someone else's review
CREATE OR REPLACE FUNCTION hide_reported_review() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  -- the row lock makes reports arriving at once count one after the other; NO KEY so it does not clash with the
  -- lock the other report's foreign key already holds
  PERFORM 1 FROM reviews WHERE id = NEW.review_id FOR NO KEY UPDATE;
  UPDATE reviews SET hidden_at = now()
   WHERE id = NEW.review_id AND hidden_at IS NULL AND (SELECT count(*) FROM review_reports x WHERE x.review_id = NEW.review_id) >= 3;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS review_reports_hide ON review_reports;
CREATE TRIGGER review_reports_hide AFTER INSERT ON review_reports FOR EACH ROW EXECUTE FUNCTION hide_reported_review();
UPDATE reviews r SET hidden_at = now() WHERE hidden_at IS NULL AND (SELECT count(*) FROM review_reports x WHERE x.review_id = r.id) >= 3;
-- the count stays in the view: it is what an older server relied on. Someone who checks a review clears hidden_at and its reports.
CREATE OR REPLACE VIEW visible_reviews AS
  SELECT r.* FROM reviews r WHERE r.deleted_at IS NULL AND r.hidden_at IS NULL
    AND (SELECT count(*) FROM review_reports x WHERE x.review_id = r.id) < 3;
